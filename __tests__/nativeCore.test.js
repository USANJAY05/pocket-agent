jest.mock("react-native", () => ({ NativeModules: {} }));
jest.mock("react-native-keychain", () => ({}));

import {
  filterChats,
  normalizeChats,
  normalizeMessages,
  titleForMessages,
} from "../src/history";
import { inlineParts, parseMarkdown } from "../src/markdown";
import { parseSSEData } from "../src/providers";
import { createBackup, parseBackup } from "../src/backup";

describe("chat history normalization", () => {
  it("keeps only bounded, display-safe chat fields and recent records", () => {
    const chats = normalizeChats([
      { id: "old", updated: 2, messages: [{ role: "user", text: "old" }] },
      {
        id: "new",
        updated: 4,
        page: "Images",
        pinned: true,
        messages: [
          {
            role: "user",
            text: "photo",
            imageUri: "file:///a.jpg",
            secret: "discard",
          },
        ],
      },
    ]);
    expect(chats.map((chat) => chat.id)).toEqual(["new", "old"]);
    expect(chats[0].page).toBe("Images");
    expect(chats[0].messages[0]).not.toHaveProperty("secret");
    expect(
      normalizeMessages([{ role: "system", text: "hidden" }])[0].role
    ).toBe("user");
  });

  it("filters titles and derives a short title from the first user message", () => {
    const chats = [{ title: "Plan a trip" }, { title: "Write a note" }];
    expect(filterChats(chats, "trip")).toEqual([chats[0]]);
    expect(
      titleForMessages([
        { role: "assistant", text: "Hi" },
        { role: "user", text: "  Hello world  " },
      ])
    ).toBe("Hello world");
  });
});

describe("markdown rendering input", () => {
  it("recognizes headings, lists, tables and fenced code", () => {
    const blocks = parseMarkdown(
      "# Title\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- item\n\n```js\nconst x = 1;\n```"
    );
    expect(blocks.map((block) => block.type)).toEqual([
      "heading",
      "table",
      "unordered",
      "codeBlock",
    ]);
    expect(blocks[1].rows).toEqual([["1", "2"]]);
    expect(blocks[3].text).toBe("const x = 1;");
  });

  it("parses basic inline emphasis without changing surrounding text", () => {
    expect(inlineParts("a **bold** and `code`")).toEqual([
      { text: "a ", type: "text" },
      { text: "bold", type: "bold" },
      { text: " and ", type: "text" },
      { text: "code", type: "code" },
    ]);
  });

  it("keeps web source links as separately tappable markdown parts", () => {
    expect(inlineParts("Source: [Example](https://example.com/article)")).toEqual([
      { text: "Source: ", type: "text" },
      { text: "Example", type: "link", url: "https://example.com/article" },
    ]);
  });
});

describe("stream event decoding", () => {
  it("extracts provider text deltas and ignores completion markers", () => {
    expect(
      parseSSEData('{"choices":[{"delta":{"content":"hello"}}]}', "openrouter")
    ).toBe("hello");
    expect(
      parseSSEData(
        '{"candidates":[{"content":{"parts":[{"text":"hi"}]}}]}',
        "gemini"
      )
    ).toBe("hi");
    expect(parseSSEData("[DONE]", "openrouter")).toBe("");
  });
});

describe("portable backup format", () => {
  it("keeps chats, preferences and attachment data while excluding credentials", () => {
    const backup = createBackup({
      chats: [
        {
          id: "one",
          title: "Saved chat",
          updated: 1,
          messages: [
            { role: "user", text: "hello", imageUri: "file:///photo.jpg" },
          ],
        },
      ],
      settings: {
        provider: "gemini",
        model: "gemini-2.5-flash",
        theme: "light",
        systemPrompt: "Be concise",
        memory: [{ key: "name", value: "Sanjay", updated: 1 }],
        startupMode: "live",
        apiKey: "never export",
      },
      assets: { "file:///photo.jpg": "YWJj" },
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    const restored = parseBackup(JSON.stringify(backup));
    expect(restored.chats[0].messages[0].text).toBe("hello");
    expect(restored.settings.theme).toBe("light");
    expect(restored.settings.systemPrompt).toBe("Be concise");
    expect(restored.settings.memory).toEqual([{ key: "name", value: "Sanjay", updated: 1 }]);
    expect(restored.settings.startupMode).toBe("live");
    expect(restored.assets["file:///photo.jpg"]).toBe("YWJj");
    expect(JSON.stringify(backup)).not.toContain("never export");
  });

  it("rejects unknown backup formats", () => {
    expect(() =>
      parseBackup('{"format":"other","schemaVersion":1,"chats":[]}')
    ).toThrow("not a supported Morrow backup");
  });
});
