jest.mock("react-native", () => ({ NativeModules: {} }));
jest.mock("react-native-keychain", () => ({}));

import { runConnectorAgent, searchWeb } from "../providers";
import { APP_AGENT_TOOLS, appToolsForRequest, isAgentToolRequest, toolsForRequest } from "../connectors";

const tools = [{
  connector: "contacts",
  name: "search_contacts",
  description: "Search contacts",
  parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
}];

const response = (body) => ({ ok: true, text: async () => JSON.stringify(body) });

describe("native connector agent loop", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it("returns OpenRouter tool results to the model before showing the final answer", async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({
        choices: [{ message: {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call-1", type: "function", function: { name: "search_contacts", arguments: "{\"query\":\"Ari\"}" } }],
        } }],
      }))
      .mockResolvedValueOnce(response({ choices: [{ message: { role: "assistant", content: "I found Ari's saved contact." } }] }));

    const result = await runConnectorAgent({
      provider: "openrouter",
      model: "test/tool-model",
      keys: ["unit-test-key"],
      messages: [{ role: "user", text: "Find Ari in my contacts." }],
      tools,
      requireTool: true,
      executeTool: async (call) => `${call.arguments.query}: 555-0100`,
    });

    expect(result.text).toBe("I found Ari's saved contact.");
    expect(result.executed).toHaveLength(1);
    const secondRequest = JSON.parse(global.fetch.mock.calls[1][1].body);
    expect(secondRequest.messages[1].tool_calls[0].id).toBe("call-1");
    expect(secondRequest.messages[2]).toMatchObject({ role: "tool", tool_call_id: "call-1" });
    expect(secondRequest.messages[2].content).toContain("555-0100");
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).tool_choice).toBe("required");
  });

  it("returns Gemini function results to the model before showing the final answer", async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(response({ candidates: [{ content: {
        role: "model",
        parts: [{ functionCall: { name: "search_contacts", args: { query: "Ari" } } }],
      } }] }))
      .mockResolvedValueOnce(response({ candidates: [{ content: { role: "model", parts: [{ text: "I found Ari's saved contact." }] } }] }));

    const result = await runConnectorAgent({
      provider: "gemini",
      model: "gemini-3.8-flash",
      keys: ["unit-test-key"],
      messages: [{ role: "user", text: "Find Ari in my contacts." }],
      tools,
      requireTool: true,
      executeTool: async (call) => `${call.arguments.query}: 555-0100`,
    });

    expect(result.text).toBe("I found Ari's saved contact.");
    expect(result.executed).toHaveLength(1);
    const secondRequest = JSON.parse(global.fetch.mock.calls[1][1].body);
    expect(secondRequest.contents[1].parts[0].functionCall.name).toBe("search_contacts");
    expect(secondRequest.contents[2].parts[0].functionResponse.response.result).toContain("555-0100");
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).toolConfig.functionCallingConfig.mode).toBe("ANY");
  });

  it("sends only relevant enabled tools for a calendar request", () => {
    const allEnabled = { contacts: true, calendar: true, reminders: true };
    expect(toolsForRequest("Show my calendar events tomorrow", allEnabled).map((tool) => tool.name))
      .toEqual(["list_calendar_events"]);
    expect(toolsForRequest("Create a calendar event", allEnabled).map((tool) => tool.name))
      .toEqual(["create_calendar_event"]);
    expect(toolsForRequest("Show my calendar events tomorrow", allEnabled).map((tool) => tool.name))
      .not.toContain("search_contacts");
    expect(toolsForRequest("What's Maya's number?", allEnabled).map((tool) => tool.name))
      .toContain("search_contacts");
    expect(toolsForRequest("What is a calendar?", allEnabled)).toHaveLength(0);
  });

  it("executes multiple independent function calls from one model turn", async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(response({ candidates: [{ content: {
      role: "model",
      parts: [
        { functionCall: { name: "search_contacts", args: { query: "Ari" } } },
        { functionCall: { name: "search_contacts", args: { query: "Mia" } } },
      ],
    } }] })).mockResolvedValueOnce(response({ candidates: [{ content: {
      role: "model", parts: [{ text: "I checked both contacts." }],
    } }] }));
    const result = await runConnectorAgent({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      keys: ["unit-test-key"],
      messages: [{ role: "user", text: "Look up Ari and Mia in contacts." }],
      tools: [tools[0]],
      requireTool: true,
      executeTool: async (call) => `result for ${call.arguments.query}`,
    });
    expect(result.executed).toHaveLength(2);
    expect(result.text).toBe("I checked both contacts.");
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("does not imply that a connector action happened when the model returns plain text", async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(response({
      choices: [{ message: { role: "assistant", content: "Sure, I will do that." } }],
    }));
    const result = await runConnectorAgent({
      provider: "openrouter",
      model: "test/non-tool-model",
      keys: ["unit-test-key"],
      messages: [{ role: "user", text: "Find Ari in my contacts." }],
      tools,
      requireTool: true,
      executeTool: async () => "unexpected",
    });
    expect(result.executed).toHaveLength(0);
    expect(result.text).toMatch(/did not request an iOS connector action/i);
  });

  it("routes explicit app memory, profile, recent-chat, and decision requests", () => {
    expect(appToolsForRequest("Remember that my name is Sanjay").map((tool) => tool.name))
      .toContain("set_agent_memory");
    expect(appToolsForRequest("What do you remember about me?").map((tool) => tool.name))
      .toContain("list_agent_memory");
    expect(appToolsForRequest("Update my profile summary from this chat").map((tool) => tool.name))
      .toContain("update_profile_summary");
    expect(appToolsForRequest("List my recent chats").map((tool) => tool.name))
      .toContain("list_recent_chats");
    expect(appToolsForRequest("Choose between option A and B").map((tool) => tool.name))
      .toContain("evaluate_decision");
    expect(appToolsForRequest("List all connectors").map((tool) => tool.name))
      .toContain("list_connectors");
    expect(appToolsForRequest("Disable the Calendar connector").map((tool) => tool.name))
      .toContain("set_connector_enabled");
    expect(appToolsForRequest("Turn off the Bluetooth connector").map((tool) => tool.name))
      .toContain("set_connector_enabled");
    expect(appToolsForRequest("Search the web for Gemini API updates").map((tool) => tool.name))
      .toContain("search_web");
    expect(isAgentToolRequest("What is the capital of France?")).toBe(false);
  });

  it("exposes app tools with parameter schemas for provider tool calling", () => {
    const names = APP_AGENT_TOOLS.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining([
      "list_recent_chats",
      "list_agent_memory",
      "set_agent_memory",
      "delete_agent_memory",
      "update_profile_summary",
      "evaluate_decision",
      "list_connectors",
      "set_connector_enabled",
      "search_web",
    ]));
    expect(APP_AGENT_TOOLS.find((tool) => tool.name === "set_agent_memory").parameters.required)
      .toEqual(["key", "value"]);
    expect(APP_AGENT_TOOLS.find((tool) => tool.name === "set_connector_enabled").parameters.properties.connector_id.enum)
      .toContain("websearch");
  });

  it("uses keyless web search, bounds results, and preserves source URLs", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [
        { title: "One", url: "https://example.com/one", markdown: "Source one." },
        { title: "Two", url: "https://example.com/two", description: "Source two." },
        { title: "Three", url: "https://example.com/three", markdown: "Source three." },
        { title: "Four", url: "https://example.com/four", markdown: "Not returned." },
      ] }),
    });
    const result = await searchWeb("Gemini API updates");
    const request = global.fetch.mock.calls[0][1];
    expect(global.fetch.mock.calls[0][0]).toBe("https://api.firecrawl.dev/v2/search");
    expect(request.headers).not.toHaveProperty("Authorization");
    expect(JSON.parse(request.body)).toMatchObject({ query: "Gemini API updates", limit: 3, safe: true });
    expect(result.results.map((item) => item.url)).toEqual([
      "https://example.com/one", "https://example.com/two", "https://example.com/three",
    ]);
  });

  it("turns free search quota exhaustion into a clear message", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: "rate limit" }),
    });
    await expect(searchWeb("current news")).rejects.toThrow(/free web search daily limit/i);
  });
});
