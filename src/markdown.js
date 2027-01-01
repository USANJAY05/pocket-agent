function inlineParts(text) {
  const parts = [];
  const pattern =
    /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\*[^*]+\*|_[^_]+_)/g;
  let index = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > index)
      parts.push({ text: text.slice(index, match.index), type: "text" });
    const token = match[0];
    let type = "italic";
    let value = token.slice(1, -1);
    let url;
    if (token.startsWith("[")) {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      type = "link";
      value = link ? link[1] : token;
      url = link ? link[2] : undefined;
    } else if (token.startsWith("**") || token.startsWith("__")) {
      type = "bold";
      value = token.slice(2, -2);
    } else if (token.startsWith("~~")) {
      type = "strike";
      value = token.slice(2, -2);
    } else if (token.startsWith("`")) type = "code";
    parts.push({ text: value, type, ...(url ? { url } : {}) });
    index = pattern.lastIndex;
  }
  if (index < text.length)
    parts.push({ text: text.slice(index), type: "text" });
  return parts;
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableDivider(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

export function parseMarkdown(source) {
  const lines = String(source || "")
    .replace(/\r/g, "")
    .split("\n");
  const blocks = [];
  let paragraph = [];
  let code = [];
  let inCode = false;
  const flush = () => {
    if (paragraph.length)
      blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      if (inCode) blocks.push({ type: "codeBlock", text: code.join("\n") });
      code = [];
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (
      i + 1 < lines.length &&
      line.includes("|") &&
      isTableDivider(lines[i + 1])
    ) {
      flush();
      const headers = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      i--;
      blocks.push({ type: "table", headers, rows });
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (heading) {
      flush();
      blocks.push({
        type: "heading",
        level: heading[1].length,
        text: heading[2],
      });
      continue;
    }
    const quote = line.match(/^\s{0,3}>\s?(.*)$/);
    if (quote) {
      flush();
      blocks.push({ type: "quote", text: quote[1] });
      continue;
    }
    if (/^\s*([-*_]\s*){3,}$/.test(line)) {
      flush();
      blocks.push({ type: "rule" });
      continue;
    }
    const list = line.match(/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/);
    if (list) {
      flush();
      blocks.push({
        type: list[2] ? "ordered" : "unordered",
        marker: list[2] || "•",
        text: list[3],
      });
      continue;
    }
    paragraph.push(line.trim());
  }
  if (inCode) blocks.push({ type: "codeBlock", text: code.join("\n") });
  flush();
  return blocks;
}

export { inlineParts };
