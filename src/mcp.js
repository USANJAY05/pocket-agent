import { NativeModules } from "react-native";
import * as Keychain from "react-native-keychain";

const supportedVersions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const keychainService = (id) => `packet-agent.mcp.${id}`;
export const MAX_MCP_CONNECTORS = 10;

export function validateMcpEndpoint(value) {
  const endpoint = String(value || "").trim();
  if (endpoint.length > 1024 || !/^https:\/\/[a-z0-9.[\]:-]+(?:\/[^\s?#\\]*)?$/i.test(endpoint)) {
    throw new Error("Enter a direct HTTPS MCP endpoint, such as https://example.com/mcp.");
  }
  return endpoint;
}

export async function readMcpToken(connector) {
  if (!connector.authenticated) return "";
  const record = await Keychain.getGenericPassword({ service: keychainService(connector.id) });
  let credential;
  try { credential = record && JSON.parse(record.password); } catch (_) {}
  if (credential?.endpoint !== connector.endpoint || !credential.token) {
    throw new Error("This connector needs a server token. Update it in Connectors.");
  }
  return credential.token;
}

export async function saveMcpToken(connector, token) {
  const service = keychainService(connector.id);
  if (!token) {
    await Keychain.resetGenericPassword({ service });
    return;
  }
  const saved = await Keychain.setGenericPassword(
    "mcp-token",
    JSON.stringify({ endpoint: connector.endpoint, token }),
    { service, accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
  );
  if (!saved) throw new Error("Could not save the server token in iOS Keychain.");
}

function parseReply(body, contentType, id) {
  if (!contentType.includes("text/event-stream")) return JSON.parse(body);
  for (const event of body.trimEnd().split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, "")).join("\n");
    if (!data) continue;
    const message = JSON.parse(data);
    if (message.id === id) return message;
  }
  throw new Error("The MCP stream ended without a reply to this request.");
}

function makeModelSchema(schema, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 5) return {};
  const allowed = ["object", "array", "string", "integer", "number", "boolean"];
  const type = typeof schema.type === "string" && allowed.includes(schema.type) ? schema.type : null;
  const result = type ? { type } : {};
  if (typeof schema.description === "string") result.description = schema.description.slice(0, 300);
  if (type === "object") {
    result.properties = Object.fromEntries(Object.entries(schema.properties || {}).slice(0, 40)
      .map(([key, value]) => [key, makeModelSchema(value, depth + 1)]));
    const required = Array.isArray(schema.required)
      ? schema.required.filter((key) => Object.prototype.hasOwnProperty.call(result.properties, key))
      : [];
    if (required.length) result.required = required;
  }
  if (type === "array") result.items = makeModelSchema(schema.items, depth + 1);
  if (type === "string" && Array.isArray(schema.enum) && schema.enum.every((value) => typeof value === "string")) {
    result.enum = schema.enum.slice(0, 40);
  }
  return result;
}

function normalizeTool(tool) {
  if (!tool || typeof tool.name !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name)) return null;
  return {
    name: tool.name,
    title: String(tool.title || tool.annotations?.title || tool.name).slice(0, 100),
    description: String(tool.description || "").slice(0, 1000),
    inputSchema: makeModelSchema({ ...tool.inputSchema, type: "object" }),
  };
}

export function normalizeMcpConnectors(entries) {
  if (!Array.isArray(entries)) return [];
  const ids = new Set();
  return entries.slice(0, MAX_MCP_CONNECTORS).flatMap((entry) => {
    if (!entry || !/^mcp_[a-z0-9]{6,26}$/.test(entry.id) || ids.has(entry.id)) return [];
    try {
      const endpoint = validateMcpEndpoint(entry.endpoint);
      ids.add(entry.id);
      const tools = (Array.isArray(entry.tools) ? entry.tools : []).slice(0, 120).map(normalizeTool).filter(Boolean);
      return [{
        id: entry.id, endpoint, title: String(entry.title || "MCP").trim().slice(0, 60),
        authenticated: entry.authenticated === true, enabled: entry.enabled === true, tools,
      }];
    } catch (_) {
      return [];
    }
  });
}

function toolAlias(connectorId, name) {
  let hash = 2166136261;
  for (let index = 0; index < name.length; index++) hash = Math.imul(hash ^ name.charCodeAt(index), 16777619);
  const label = name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 25);
  return `${connectorId}_${label}_${(hash >>> 0).toString(36)}`;
}

export function mcpAgentTools(connector) {
  const seen = new Set();
  return connector.tools.flatMap((tool) => {
    const name = toolAlias(connector.id, tool.name);
    if (seen.has(name)) return [];
    seen.add(name);
    return [{
      connector: connector.id,
      name,
      remoteName: tool.name,
      title: tool.title,
      description: `Tool from the ${connector.title} MCP connector. Use only when the user requests this action. ${tool.description}`.slice(0, 1000),
      parameters: tool.inputSchema,
    }];
  });
}

export function createMcpClient(endpoint, token = "") {
  const url = validateMcpEndpoint(endpoint);
  if (token && (!/^[a-zA-Z0-9._~+/-]+=*$/.test(token) || token.length > 8192)) {
    throw new Error("Enter the bearer token by itself, without the Bearer prefix.");
  }
  const native = NativeModules.PocketAudio;
  if (!native?.postMCPRequest) throw new Error("MCP transport is unavailable in this build.");
  let requestId = 0;
  let version = null;
  let session = null;
  let initializing = null;
  const redact = (value) => token ? value.split(token).join("[redacted]") : value;

  const post = async (method, params, signal, notification = false) => {
    if (signal?.aborted) throw new Error("MCP request cancelled.");
    const id = ++requestId;
    const headers = {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(session ? { "Mcp-Session-Id": session } : {}),
      ...(version ? { "MCP-Protocol-Version": version } : {}),
    };
    const response = await native.postMCPRequest(url, headers, JSON.stringify({
      jsonrpc: "2.0", method, ...(params ? { params } : {}), ...(notification ? {} : { id }),
    }));
    if (signal?.aborted) throw new Error("MCP request cancelled.");
    const status = Number(response.status);
    if (status === 401 || status === 403) throw new Error("The MCP server denied access. Check the server token and its permissions.");
    if (status === 404 && session) {
      version = null;
      session = null;
      initializing = null;
      throw new Error("The MCP session ended. Try the operation again.");
    }
    if (status >= 300 && status < 400) throw new Error("Use the final MCP endpoint URL. Redirects are blocked.");
    if (status < 200 || status >= 300) throw new Error(`The MCP server returned HTTP ${status}.`);
    if (notification) {
      if (status !== 202) throw new Error("The MCP server did not accept the initialized notification.");
      return null;
    }
    let message;
    try { message = parseReply(response.body, String(response.headers?.["content-type"] || "").toLowerCase(), id); }
    catch (_) { throw new Error("The MCP server did not return a valid JSON-RPC reply."); }
    if (message?.jsonrpc !== "2.0" || message.id !== id) throw new Error("The MCP server returned a reply for a different request.");
    if (message.error) {
      const code = Number(message.error.code);
      throw new Error(Number.isFinite(code) ? `The MCP server rejected the request (code ${code}).` : "The MCP server rejected the request.");
    }
    if (method === "initialize") {
      const sessionHeader = response.headers?.["mcp-session-id"];
      if (sessionHeader && !/^[\x21-\x7e]{1,256}$/.test(sessionHeader)) throw new Error("The MCP server returned an invalid session identifier.");
      session = sessionHeader || null;
    }
    if (!message.result || typeof message.result !== "object") throw new Error("The MCP server returned an invalid result.");
    return message.result;
  };

  const initialize = (signal) => {
    if (!initializing) {
      initializing = (async () => {
        const reply = await post("initialize", {
          protocolVersion: supportedVersions[0],
          capabilities: {},
          clientInfo: { name: "Packet Agent", version: "1.0" },
        }, signal);
        if (!supportedVersions.includes(reply.protocolVersion)) throw new Error("This MCP protocol version is not supported.");
        if (!reply.capabilities?.tools) throw new Error("This MCP server does not advertise tools.");
        version = reply.protocolVersion;
        await post("notifications/initialized", null, signal, true);
      })().catch((error) => {
        version = null;
        session = null;
        initializing = null;
        throw error;
      });
    }
    return initializing;
  };

  return {
    async listTools(signal) {
      await initialize(signal);
      const tools = new Map();
      const cursors = new Set();
      let cursor;
      do {
        const reply = await post("tools/list", cursor ? { cursor } : {}, signal);
        if (!Array.isArray(reply.tools)) throw new Error("The MCP server returned an invalid tool list.");
        for (const entry of reply.tools) {
          const tool = normalizeTool(token ? JSON.parse(redact(JSON.stringify(entry))) : entry);
          if (tool) tools.set(tool.name, tool);
        }
        cursor = reply.nextCursor;
        if (cursor) {
          if (typeof cursor !== "string" || cursor.length > 2048 || cursors.has(cursor)) throw new Error("The MCP server returned an invalid tool cursor.");
          cursors.add(cursor);
        }
        if (tools.size > 120 || (cursor && cursors.size >= 10)) throw new Error("The MCP catalog exceeds 120 tools or 10 pages.");
      } while (cursor);
      return [...tools.values()];
    },
    async callTool(name, args, signal) {
      await initialize(signal);
      const result = await post("tools/call", { name, arguments: args }, signal);
      const text = (Array.isArray(result.content) ? result.content : [])
        .filter((entry) => entry?.type === "text" && typeof entry.text === "string")
        .map((entry) => entry.text).join("\n");
      if (result.isError === true) throw new Error(redact(text).slice(0, 400) || "The MCP tool reported an error.");
      return JSON.stringify({
        ...(text ? { text: redact(text).slice(0, 6000) } : {}),
        ...(result.structuredContent ? { structuredContent: redact(JSON.stringify(result.structuredContent)).slice(0, 6000) } : {}),
        ...(!text && !result.structuredContent ? { message: "The server returned no text or structured content." } : {}),
      });
    },
  };
}
