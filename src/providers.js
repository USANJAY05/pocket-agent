import { NativeModules } from "react-native";
import * as Keychain from "react-native-keychain";
import { runToolLoop } from "./agentLoop";

const Native = NativeModules.PocketAudio;
export const PROVIDERS = {
  openrouter: {
    label: "OpenRouter",
    models: [
      { id: "openai/gpt-4o-mini", label: "GPT-4o mini" },
      { id: "anthropic/claude-3.5-haiku", label: "Claude Haiku" },
    ],
  },
  gemini: {
    label: "Google Gemini",
    models: [
      { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite · Free tier" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite · Free tier" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash · Free tier" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash · Free tier" },
      { id: "gemini-helium", label: "Gemini Helium · Free tier" },
    ],
  },
};

export const MODEL_CATEGORIES = {
  language: "LLM",
  image: "Image generation",
  speech: "Speech",
  decision: "Decision",
};

export const IMAGE_MODELS = [
  { id: "gemini-nano-banana-3", label: "Nano Banana 3 · paid", provider: "gemini", freeTier: false },
  { id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1 · paid", provider: "gemini", freeTier: false },
  { id: "gemini-3.1-flash-image", label: "Nano Banana 2 · paid", provider: "gemini", freeTier: false },
  { id: "gemini-3.1-flash-lite-image", label: "Nano Banana 2 Lite · paid", provider: "gemini", freeTier: false },
];

export const SPEECH_MODELS = [
  { id: "gemini-3.8-live", label: "Gemini 3.8 Live · Free tier · Low latency", provider: "gemini" },
  { id: "gemini-live-1", label: "Gemini Live 1 · Free tier", provider: "gemini" },
];

export const DECISION_MODELS = [
  { id: "gemini-decision-2", label: "Gemini Decision 2", provider: "gemini" },
  { id: "gemini-decision-1", label: "Gemini Decision 1", provider: "gemini" },
];

const service = (id) => `pocketchat.api.${id}`;
export async function readKeys(id) {
  const value = await Keychain.getGenericPassword({ service: service(id) });
  if (!value) return [];
  try {
    const parsed = JSON.parse(value.password);
    if (Array.isArray(parsed))
      return parsed.filter((key) => typeof key === "string" && key.trim());
  } catch (_) {}
  return value.password.trim() ? [value.password.trim()] : [];
}

export async function saveKeys(id, keys) {
  const clean = (Array.isArray(keys) ? keys : [])
    .map((key) => String(key || "").trim())
    .filter((key, index, all) => key && all.indexOf(key) === index);
  if (clean.length) {
    return Keychain.setGenericPassword("api-keys", JSON.stringify(clean), {
      service: service(id),
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }
  return Keychain.resetGenericPassword({ service: service(id) });
}

function retryable(status, body) {
  return (
    [401, 403, 408, 429].includes(status) ||
    status >= 500 ||
    /quota|rate.?limit|resource_exhausted|api key not valid/i.test(
      String(body || "")
    )
  );
}

const keyCooldownId = (category, provider, index) => `${category}:${provider}:${index}`;

function rateLimited(error) {
  const status = Number(error && error.status) || 0;
  const detail = String(error && (error.message || error.body) || "");
  return status === 429 || /quota|resource[_ ]exhausted|rate.?limit|too many requests|requests per (minute|day)|token.*per minute|per.?minute.*token/i.test(detail);
}

function keysReady(keys, provider, category, cooldowns) {
  const all = (Array.isArray(keys) ? keys : [keys])
    .map((value, index) => ({ key: String(value || "").trim(), index }))
    .filter((entry) => entry.key);
  if (!all.length) return [];
  const now = Date.now();
  return all.filter((entry) => Number(cooldowns?.[keyCooldownId(category, provider, entry.index)] || 0) <= now);
}

function pauseLimitedKey(error, provider, category, index, keyCooldownDays, onKeyCooldown) {
  if (!rateLimited(error)) return null;
  const days = Math.max(1, Math.min(30, Number(keyCooldownDays?.[category]) || 2));
  const until = Date.now() + days * 24 * 60 * 60 * 1000;
  const id = keyCooldownId(category, provider, index);
  onKeyCooldown?.({ id, provider, category, index, until });
  error.keyCooldownUntil = until;
  error.keyCooldownId = id;
  return until;
}

function noReadyKeysError(provider, category, cooldowns) {
  const prefixes = Object.keys(cooldowns || {}).filter((id) => id.startsWith(`${category}:${provider}:`));
  const until = prefixes.reduce((earliest, id) => {
    const timestamp = Number(cooldowns[id]) || 0;
    return timestamp > Date.now() && (!earliest || timestamp < earliest) ? timestamp : earliest;
  }, 0);
  if (!until) return null;
  return new Error(`All saved ${PROVIDERS[provider].label} keys for ${category} are cooling down until ${new Date(until).toLocaleString()}.`);
}

function partText(parts) {
  return (Array.isArray(parts) ? parts : [])
    .map((part) => (part && part.text) || "")
    .join("");
}

export function parseSSEData(data, provider) {
  if (!data || data === "[DONE]") return "";
  let packet;
  try {
    packet = JSON.parse(data);
  } catch (_) {
    return "";
  }
  if (provider === "openrouter")
    return (
      (packet.choices &&
        packet.choices[0] &&
        packet.choices[0].delta &&
        packet.choices[0].delta.content) ||
      ""
    );
  const candidate = packet.candidates && packet.candidates[0];
  return candidate && candidate.content
    ? partText(candidate.content.parts)
    : "";
}

// Firecrawl keyless search is the general web-search path. DuckDuckGo's
// no-key Instant Answer endpoint is a limited fallback, not a SERP API.
// Keep both result sets small for iPhone 5s memory and context use.
async function searchFirecrawl(cleanQuery, signal) {
  let response;
  try {
    response = await fetch("https://api.firecrawl.dev/v2/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: cleanQuery,
        limit: 3,
        safe: true,
        scrapeOptions: { formats: ["markdown"] },
      }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw new Error("Web search cancelled.");
    throw new Error(`Web search could not connect: ${error.message || "check the internet connection"}`);
  }
  const raw = await response.text();
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
  if (!response.ok || payload.success === false) {
    if (response.status === 429)
      throw new Error("The free web search daily limit was reached. Try again later.");
    const detail = payload.error || payload.message;
    throw new Error(typeof detail === "string" ? detail : `Web search failed (${response.status}).`);
  }
  const rows = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.data?.web)
      ? payload.data.web
      : Array.isArray(payload.web)
        ? payload.web
        : [];
  const results = rows.slice(0, 3).map((item) => ({
    title: String(item.title || item.metadata?.title || "Untitled result").slice(0, 240),
    url: String(item.url || item.metadata?.sourceURL || "").slice(0, 1800),
    excerpt: String(item.markdown || item.description || item.content || "").replace(/\s+/g, " ").slice(0, 1800),
  })).filter((item) => /^https?:\/\//i.test(item.url));
  if (!results.length) throw new Error("Web search returned no usable results. Try a more specific query.");
  return { provider: "Firecrawl", category: "Web search", query: cleanQuery, results };
}

function ddgTopics(topics, output = []) {
  if (!Array.isArray(topics) || output.length >= 3) return output;
  for (const item of topics) {
    if (output.length >= 3) break;
    if (Array.isArray(item?.Topics)) {
      ddgTopics(item.Topics, output);
      continue;
    }
    const url = String(item?.FirstURL || item?.firstURL || "").trim();
    const text = String(item?.Text || item?.text || "").trim();
    if (/^https?:\/\//i.test(url) && text) {
      const separator = text.indexOf(" - ");
      output.push({
        title: separator > 0 ? text.slice(0, separator).slice(0, 240) : "DuckDuckGo related topic",
        url: url.slice(0, 1800),
        excerpt: text.slice(separator > 0 ? separator + 3 : 0, 1800),
      });
    }
  }
  return output;
}

async function searchDuckDuckGo(cleanQuery, signal) {
  let response;
  try {
    response = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`,
      { method: "GET", headers: { Accept: "application/json" }, signal }
    );
  } catch (error) {
    if (signal?.aborted) throw new Error("Web search cancelled.");
    throw new Error(`DuckDuckGo could not connect: ${error.message || "check the internet connection"}`);
  }
  if (!response.ok) throw new Error(`DuckDuckGo Instant Answers failed (${response.status}).`);
  let payload;
  try { payload = await response.json(); }
  catch (_) { throw new Error("DuckDuckGo returned an unreadable Instant Answer response."); }

  const results = [];
  const abstractUrl = String(payload.AbstractURL || "").trim();
  const abstractText = String(payload.AbstractText || "").trim();
  if (/^https?:\/\//i.test(abstractUrl) && abstractText) {
    results.push({
      title: String(payload.Heading || payload.AbstractSource || "DuckDuckGo answer").slice(0, 240),
      url: abstractUrl.slice(0, 1800),
      excerpt: abstractText.slice(0, 1800),
    });
  }
  for (const item of Array.isArray(payload.Results) ? payload.Results : []) {
    if (results.length >= 3) break;
    const url = String(item?.FirstURL || "").trim();
    const text = String(item?.Text || "").trim();
    if (/^https?:\/\//i.test(url) && text) results.push({ title: text.slice(0, 240), url: url.slice(0, 1800), excerpt: text.slice(0, 1800) });
  }
  ddgTopics(payload.RelatedTopics, results);
  if (!results.length) throw new Error("DuckDuckGo had no Instant Answer for this query. Try Firecrawl for general web results.");
  return { provider: "DuckDuckGo Instant Answers", category: "Web search", query: cleanQuery, results: results.slice(0, 3) };
}

export async function searchWeb(query, signal, providerSettings = {}) {
  const cleanQuery = String(query || "").trim().slice(0, 500);
  if (!cleanQuery) throw new Error("Enter a web search query.");
  const selected = {
    firecrawl: providerSettings?.firecrawl !== false,
    duckduckgo: providerSettings?.duckduckgo !== false,
  };
  const providers = [];
  if (selected.firecrawl) providers.push(searchFirecrawl);
  if (selected.duckduckgo) providers.push(searchDuckDuckGo);
  if (!providers.length) throw new Error("Both web search providers are turned off. Enable Firecrawl or DuckDuckGo in the Web search connector.");
  const failures = [];
  for (const provider of providers) {
    try { return await provider(cleanQuery, signal); }
    catch (error) {
      if (signal?.aborted) throw new Error("Web search cancelled.");
      failures.push(String(error?.message || "Search provider failed."));
    }
  }
  throw new Error(`Web search failed. ${failures.join(" ")}`);
}

function postSSE({ url, headers, body, signal, provider, onDelta }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let responseOffset = 0;
    let pending = "";
    let answer = "";
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", abort);
      error.received = answer.length > 0;
      reject(error);
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", abort);
      resolve(value);
    };
    const append = (chunk) => {
      if (!chunk) return;
      answer += chunk;
      if (onDelta) onDelta(chunk);
    };
    const consumeLines = (final) => {
      const lines = pending.split(/\r?\n/);
      const tail = final ? "" : lines.pop();
      lines.forEach((line) => {
        if (line.indexOf("data:") === 0)
          append(parseSSEData(line.slice(5).trim(), provider));
      });
      if (final && tail && tail.indexOf("data:") === 0)
        append(parseSSEData(tail.slice(5).trim(), provider));
      pending = tail;
    };
    const consumeResponse = (final) => {
      let text = "";
      try {
        text = xhr.responseText || "";
      } catch (_) {}
      if (text.length <= responseOffset) return;
      pending += text.slice(responseOffset);
      responseOffset = text.length;
      consumeLines(final);
    };
    const abort = () => {
      try {
        xhr.abort();
      } catch (_) {}
      fail(new Error("Request cancelled."));
    };
    xhr.open("POST", url, true);
    xhr.timeout = 90000;
    xhr.setRequestHeader("Content-Type", "application/json");
    Object.keys(headers || {}).forEach((name) =>
      xhr.setRequestHeader(name, headers[name])
    );
    xhr.onprogress = () => consumeResponse(false);
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const bodyText = xhr.responseText || "";
        let message = bodyText;
        try {
          message =
            (JSON.parse(bodyText).error &&
              JSON.parse(bodyText).error.message) ||
            bodyText;
        } catch (_) {}
        const error = new Error(
          message || `${provider} request failed (${xhr.status}).`
        );
        error.status = xhr.status;
        error.retryable = retryable(xhr.status, bodyText);
        fail(error);
        return;
      }
      consumeResponse(true);
      if (!answer && xhr.responseText) {
        try {
          const packet = JSON.parse(xhr.responseText);
          const fallback =
            provider === "openrouter"
              ? (packet.choices &&
                  packet.choices[0] &&
                  packet.choices[0].message &&
                  packet.choices[0].message.content) ||
                ""
              : packet.candidates &&
                packet.candidates[0] &&
                packet.candidates[0].content &&
                partText(packet.candidates[0].content.parts);
          append(fallback);
        } catch (_) {}
      }
      finish(answer);
    };
    xhr.onerror = () => {
      const error = new Error("Network request failed.");
      error.retryable = true;
      fail(error);
    };
    xhr.ontimeout = () => {
      const error = new Error("The request timed out.");
      error.retryable = true;
      fail(error);
    };
    if (signal) {
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener("abort", abort);
    }
    xhr.send(JSON.stringify(body));
  });
}

async function attachmentParts(message) {
  const files = Array.isArray(message && message.attachments)
    ? message.attachments.slice(0, 5)
    : message && message.imageUri
      ? [{ uri: message.imageUri, name: "Photo", mimeType: message.imageMimeType || "image/jpeg", data: message.imageData }]
      : [];
  const result = [];
  for (const file of files) {
    let data = file.data;
    if (!data && Native && Native.readAttachmentBase64)
      data = await Native.readAttachmentBase64(file.uri);
    if (!data && file.uri && Native && Native.readImageBase64)
      data = await Native.readImageBase64(file.uri);
    let text = file.text;
    if (!text && file.mimeType === "image/svg+xml" && Native && Native.readAttachmentText)
      text = await Native.readAttachmentText(file.uri);
    if (data) result.push({ ...file, data, text, mimeType: file.mimeType || "application/octet-stream" });
  }
  return result;
}

export async function generateImageReply({ model, keys, messages, signal, keyCooldowns = {}, keyCooldownDays, onKeyCooldown }) {
  const selectedModel = IMAGE_MODELS.find((item) => item.id === model) || IMAGE_MODELS[0];
  if (selectedModel.freeTier === false) {
    throw new Error("Google currently lists Nano Banana image models as unavailable on the Gemini API free tier. No request was sent. Image generation requires a billing-enabled project.");
  }
  const available = keysReady(keys, selectedModel.provider, "image", keyCooldowns);
  if (!available.length)
    throw noReadyKeysError(selectedModel.provider, "image", keyCooldowns) || new Error(`Add your ${PROVIDERS[selectedModel.provider].label} API key in Settings to use ${selectedModel.label}.`);

  if (selectedModel.provider === "openrouter") {
    const prompt = [];
    const references = [];
    for (const message of messages || []) {
      const text = String(message.text || message.content || "").trim();
      if (text) prompt.push(`${message.role === "assistant" ? "Assistant" : "User"}: ${text}`);
      const files = await attachmentParts(message);
      for (const file of files) {
        if (file.mimeType === "image/svg+xml" && file.text) {
          prompt.push(`SVG reference (${file.name || "file.svg"}):\n${file.text}`);
        } else if (file.mimeType.startsWith("image/")) {
          references.push({ type: "image_url", image_url: { url: `data:${file.mimeType};base64,${file.data}` } });
        } else {
          throw new Error("Image generation accepts image references. Remove other file types before generating.");
        }
      }
    }
    const imagePrompt = prompt.join("\n\n") || "Create an image based on the conversation.";
    let lastError;
    for (const entry of available) {
      const key = entry.key;
      try {
        const response = await fetch("https://openrouter.ai/api/v1/images", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://pocketchat.local",
            "X-Title": "Package Agent",
          },
          body: JSON.stringify({
            model: selectedModel.id,
            prompt: imagePrompt,
            response_format: "b64_json",
            size: "1024x1024",
            ...(references.length ? { input_references: references } : {}),
          }),
          signal,
        });
        const raw = await response.text();
        let payload = {};
        try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
        if (!response.ok) {
          const detail = payload.error && payload.error.message;
          const error = new Error(detail || `${selectedModel.label} request failed (${response.status}).`);
          error.status = response.status;
          error.retryable = retryable(response.status, raw);
          throw error;
        }
        const image = (payload.data || []).find((item) => item.b64_json);
        if (!image) throw new Error(`${selectedModel.label} returned no image. Try another image model or prompt.`);
        const mimeType = image.media_type || "image/png";
        if (!/^image\/(png|jpeg|webp)$/.test(mimeType))
          throw new Error(`${selectedModel.label} returned an unsupported image format (${mimeType}).`);
        const attachment = await Native.saveAttachmentBase64(
          image.b64_json,
          mimeType,
          mimeType === "image/jpeg" ? "seedream.jpg" : mimeType === "image/webp" ? "seedream.webp" : "seedream.png"
        );
        return { text: "Generated with Seedream 4.5.", attachment, model: selectedModel.id };
      } catch (error) {
        if (signal && signal.aborted) throw new Error("Request cancelled.");
        lastError = error;
        pauseLimitedKey(error, selectedModel.provider, "image", entry.index, keyCooldownDays, onKeyCooldown);
        if (!error.retryable) throw error;
      }
    }
    throw lastError || new Error("All saved OpenRouter API keys failed.");
  }

  const imageInput = [];
  for (const message of messages || []) {
    const files = await attachmentParts(message);
    const text = String(message.text || message.content || "");
    if (text) imageInput.push({ type: "text", text: `${message.role === "assistant" ? "Assistant" : "User"}: ${text}` });
    for (const file of files) {
      if (file.mimeType === "image/svg+xml") {
        imageInput.push({ type: "text", text: `Use this SVG as a visual reference (${file.name || "file.svg"}):\n${file.text || ""}` });
      } else if (file.mimeType.startsWith("image/")) {
        imageInput.push({ type: "image", mime_type: file.mimeType, data: file.data });
      } else {
        throw new Error("Nano Banana accepts image references in Image Studio. Remove other file types before generating.");
      }
    }
  }
  if (!imageInput.length) imageInput.push({ type: "text", text: "Create an image based on the conversation." });

  let lastError;
  for (const entry of available) {
    const key = entry.key;
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
          "Api-Revision": "2026-05-20",
        },
        body: JSON.stringify({ model: selectedModel.id, input: imageInput }),
        signal,
      });
      const raw = await response.text();
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
      if (!response.ok) {
        const detail = payload.error && payload.error.message;
        const error = new Error(detail || `${selectedModel.label} request failed (${response.status}).`);
        error.status = response.status;
        error.retryable = retryable(response.status, raw);
        throw error;
      }
      const interaction = payload.interaction || payload;
      const output = Array.isArray(interaction.output) ? interaction.output : [];
      const text = output.filter((part) => part && typeof part.text === "string").map((part) => part.text).join("").trim();
      const imagePart = interaction.output_image || interaction.outputImage || output.find((part) => part && (part.type === "image" || part.image));
      const imageData = imagePart && (imagePart.data || (imagePart.image && imagePart.image.data));
      let attachment = null;
      if (imageData) {
        const mimeType = imagePart.mime_type || imagePart.mimeType || "image/png";
        attachment = await Native.saveAttachmentBase64(
          imageData,
          mimeType,
          mimeType === "image/jpeg" ? "nano-banana.jpg" : "nano-banana.png"
        );
      }
      if (!attachment && !text) throw new Error(`${selectedModel.label} returned no image or text. Try a more specific prompt.`);
      return { text, attachment, model: selectedModel.id };
    } catch (error) {
      if (signal && signal.aborted) throw new Error("Request cancelled.");
      lastError = error;
      pauseLimitedKey(error, selectedModel.provider, "image", entry.index, keyCooldownDays, onKeyCooldown);
      if (!error.retryable) throw error;
    }
  }
  throw lastError || new Error("All saved Google API keys failed.");
}

export async function evaluateDecision({ model, keys, input, attachments, question, type, options, keyCooldowns = {}, keyCooldownDays, onKeyCooldown }) {
  const available = keysReady(keys, "gemini", "decision", keyCooldowns);
  if (!available.length)
    throw noReadyKeysError("gemini", "decision", keyCooldowns) || new Error("Add a Google Gemini API key in Settings to use Decision.");

  const prompt = String(question || "").trim();
  const source = String(input || "").trim();
  if (!prompt) throw new Error("Add the decision question first.");

  const declaredBytes = (Array.isArray(attachments) ? attachments : [])
    .reduce((total, file) => total + (Number(file && file.size) || 0), 0);
  if (declaredBytes > 20 * 1024 * 1024)
    throw new Error("Keep selected decision files under 20 MB total on iPhone 5s.");

  const files = await attachmentParts({ attachments });
  if (!source && !files.length) throw new Error("Add information or attach a file to evaluate.");
  const inputParts = source ? [{ type: "text", text: source }] : [];
  for (const file of files) {
    if (!file.data) continue;
    if (file.name) inputParts.push({ type: "text", text: `Attached file: ${file.name}` });
    if (file.mimeType === "image/svg+xml") {
      const svgText = file.text || (Native && Native.readAttachmentText ? await Native.readAttachmentText(file.uri) : "");
      if (svgText) inputParts.push({ type: "text", text: svgText });
    } else if (file.mimeType.startsWith("image/")) {
      inputParts.push({ type: "image", data: file.data, mime_type: file.mimeType });
    } else if (file.mimeType === "application/pdf") {
      inputParts.push({ type: "document", data: file.data, mime_type: file.mimeType });
    } else if (file.mimeType.startsWith("audio/")) {
      inputParts.push({ type: "audio", data: file.data, mime_type: file.mimeType });
    } else if (file.mimeType.startsWith("video/")) {
      inputParts.push({ type: "video", data: file.data, mime_type: file.mimeType });
    } else {
      throw new Error(`Decision cannot process this file type: ${file.mimeType}`);
    }
  }
  const decisionInput = inputParts.length === 1 && inputParts[0].type === "text"
    ? inputParts[0].text
    : inputParts;

  let decisionQuestion;
  if (type === "choice") {
    const choices = (Array.isArray(options) ? options : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    if (choices.length < 2) throw new Error("Enter at least two choices, separated by commas.");
    const criteria = {};
    choices.forEach((label, index) => {
      criteria[`option_${index + 1}`] = label;
    });
    decisionQuestion = { type: "choice", instructions: prompt, criteria };
  } else {
    decisionQuestion = { type: "noul", instructions: prompt };
  }

  let lastError;
  for (const entry of available) {
    const key = entry.key;
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/decisions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          model: model || DECISION_MODELS[0].id,
          input: decisionInput,
          questions: { decision: decisionQuestion },
        }),
      });
      const raw = await response.text();
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
      if (!response.ok) {
        const detail = payload.error && payload.error.message;
        const error = new Error(detail || `Gemini Decisions request failed (${response.status}).`);
        error.status = response.status;
        error.retryable = retryable(response.status, raw);
        throw error;
      }
      const answer = payload.answers && payload.answers.decision;
      if (!answer) throw new Error("Gemini Decisions returned no answer.");
      return { answer, type: decisionQuestion.type, model: model || DECISION_MODELS[0].id };
    } catch (error) {
      lastError = error;
      pauseLimitedKey(error, "gemini", "decision", entry.index, keyCooldownDays, onKeyCooldown);
      if (!error.retryable) throw error;
    }
  }
  throw lastError || new Error("All saved Google API keys failed.");
}

export async function requestConnectorCalls({ provider, model, keys, messages, conversation, systemPrompt, tools, signal, requireTool = false, keyCooldowns = {}, keyCooldownDays, onKeyCooldown }) {
  const available = keysReady(keys, provider, "llm", keyCooldowns);
  if (!available.length) throw noReadyKeysError(provider, "llm", keyCooldowns) || new Error(`Add your ${PROVIDERS[provider].label} API key in Settings first.`);
  const chatMessages = Array.isArray(conversation)
    ? conversation.map((message) => message.openRouterMessage ||
        (message.role === "tool" || message.tool_calls
          ? message
          : { role: message.role, content: String(message.text || message.content || "") }))
    : (messages || []).map((message) => ({
        role: message.role,
        content: String(message.text || message.content || ""),
      })).filter((message) => message.role === "user" || message.role === "assistant");

  let lastError;
  const geminiSchema = (schema) => {
    if (!schema || typeof schema !== "object") return schema;
    const converted = { ...schema };
    if (typeof converted.type === "string") converted.type = converted.type.toUpperCase();
    if (converted.properties && typeof converted.properties === "object") {
      converted.properties = Object.keys(converted.properties).reduce((result, name) => {
        result[name] = geminiSchema(converted.properties[name]);
        return result;
      }, {});
    }
    if (converted.items) converted.items = geminiSchema(converted.items);
    return converted;
  };
  for (const entry of available) {
    const key = entry.key;
    try {
      let response;
      if (provider === "openrouter") {
        response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://pocketchat.local",
            "X-Title": "Package Agent",
          },
          body: JSON.stringify({
            model,
            stream: false,
            messages: [
              ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
              ...chatMessages,
            ],
            tools: tools.map((tool) => ({
              type: "function",
              function: { name: tool.name, description: tool.description, parameters: tool.parameters },
            })),
            tool_choice: requireTool ? "required" : "auto",
          }),
          signal,
        });
      } else {
        const contents = Array.isArray(conversation)
          ? conversation.map((message) => message.geminiContent || {
              role: message.role === "assistant" || message.role === "model" ? "model" : "user",
              parts: [{ text: String(message.text || message.content || "") }],
            })
          : chatMessages.map((message) => ({
              role: message.role === "assistant" ? "model" : "user",
              parts: [{ text: message.content }],
            }));
        response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({
              contents,
              ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
              tools: [{ functionDeclarations: tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parameters: geminiSchema(tool.parameters),
              })) }],
              ...(requireTool ? { toolConfig: { functionCallingConfig: {
                mode: "ANY",
                allowedFunctionNames: tools.map((tool) => tool.name),
              } } } : {}),
            }),
            signal,
          }
        );
      }
      const raw = await response.text();
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
      if (!response.ok) {
        const detail = payload.error && payload.error.message;
        const error = new Error(detail || `${PROVIDERS[provider].label} connector request failed (${response.status}).`);
        error.status = response.status;
        error.retryable = retryable(response.status, raw);
        throw error;
      }
      if (provider === "openrouter") {
        const message = payload.choices && payload.choices[0] && payload.choices[0].message;
        const calls = (message && message.tool_calls || []).map((call) => {
          let args = {};
          try { args = JSON.parse(call.function && call.function.arguments || "{}"); } catch (_) {
            throw new Error(`The model returned invalid arguments for ${call.function && call.function.name || "a tool"}. Nothing was executed.`);
          }
          return { id: call.id, name: call.function && call.function.name, arguments: args };
        }).filter((call) => call.name);
        return { calls, text: message && message.content || "", assistantMessage: message || null };
      }
      const modelContent = (((payload.candidates || [])[0] || {}).content || null);
      const parts = (modelContent && modelContent.parts) || [];
      const calls = parts.filter((part) => part.functionCall && part.functionCall.name).map((part) => ({
        name: part.functionCall.name,
        arguments: part.functionCall.args || {},
      }));
      const text = parts.filter((part) => typeof part.text === "string").map((part) => part.text).join("");
      return { calls, text, assistantMessage: modelContent ? { geminiContent: modelContent } : null };
    } catch (error) {
      if (signal && signal.aborted) throw new Error("Request cancelled.");
      lastError = error;
      pauseLimitedKey(error, provider, "llm", entry.index, keyCooldownDays, onKeyCooldown);
      if (!error.retryable) throw error;
    }
  }
  throw lastError || new Error("All saved provider keys failed.");
}

export async function runConnectorAgent({
  provider,
  model,
  keys,
  messages,
  systemPrompt,
  tools,
  signal,
  executeTool,
  requireTool = false,
  maxRounds = 5,
  keyCooldowns = {},
  keyCooldownDays,
  onKeyCooldown,
}) {
  const activeCooldowns = { ...keyCooldowns };
  const recordCooldown = (entry) => {
    activeCooldowns[entry.id] = entry.until;
    onKeyCooldown?.(entry);
  };
  const initialConversation = (messages || []).map((message) => ({
    role: message.role,
    text: String(message.text || message.content || ""),
  })).filter((message) => message.role === "user" || message.role === "assistant");

  return runToolLoop({
    initialConversation,
    requireTool,
    maxRounds,
    request: (conversation, requestOptions) => requestConnectorCalls({
      provider,
      model,
      keys,
      conversation,
      systemPrompt,
      tools,
      signal,
      requireTool: !!(requestOptions && requestOptions.requireTool),
      keyCooldowns: activeCooldowns,
      keyCooldownDays,
      onKeyCooldown: recordCooldown,
    }),
    execute: executeTool,
    appendToolResults: (conversation, results) => {
      if (provider === "openrouter") {
        return conversation.concat(results.map(({ call, ok, result, error }) => ({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(ok ? { ok: true, result } : { ok: false, error }),
        })));
      }
      return conversation.concat({
        role: "user",
        geminiContent: {
          role: "user",
          parts: results.map(({ call, ok, result, error }) => ({
            functionResponse: {
              name: call.name,
              response: ok ? { ok: true, result } : { ok: false, error },
            },
          })),
        },
      });
    },
  });
}

export async function streamReply({
  provider,
  model,
  keys,
  messages,
  systemPrompt,
  signal,
  onDelta,
  keyCooldowns = {},
  keyCooldownDays,
  onKeyCooldown,
}) {
  const available = keysReady(keys, provider, "llm", keyCooldowns);
  if (!available.length)
    throw new Error(
      noReadyKeysError(provider, "llm", keyCooldowns)?.message || `Add your ${PROVIDERS[provider].label} API key in Settings first.`
    );
  const prepared = [];
  for (const message of messages || [])
    prepared.push({ message, attachments: await attachmentParts(message) });
  let lastError;
  for (const entry of available) {
    const key = entry.key;
    try {
      let url, headers, body;
      if (provider === "openrouter") {
        url = "https://openrouter.ai/api/v1/chat/completions";
        headers = {
          Authorization: `Bearer ${key}`,
          "HTTP-Referer": "https://pocketchat.local",
          "X-Title": "Package Agent",
        };
        body = {
          model,
          stream: true,
          messages: [
            ...(systemPrompt
              ? [{ role: "system", content: systemPrompt }]
              : []),
            ...prepared.map(({ message, attachments }) => {
              const text = String(message.text || message.content || "");
              if (!attachments.length) return { role: message.role, content: text };
              const content = [{ type: "text", text }];
              attachments.forEach((file) => {
                if (file.mimeType === "image/svg+xml")
                  content.push({ type: "text", text: `SVG attachment ${file.name || "file.svg"}; source follows:\n${file.text || ""}` });
                else if (file.mimeType.startsWith("image/"))
                  content.push({ type: "image_url", image_url: { url: `data:${file.mimeType};base64,${file.data}` } });
                else if (file.mimeType === "application/pdf")
                  content.push({ type: "file", file: { filename: file.name || "document.pdf", file_data: `data:application/pdf;base64,${file.data}` } });
                else if (file.mimeType.startsWith("audio/"))
                  content.push({ type: "input_audio", input_audio: { data: file.data, format: file.mimeType === "audio/wav" ? "wav" : file.mimeType === "audio/mpeg" ? "mp3" : file.mimeType.split("/")[1].split(";")[0] } });
                else if (file.mimeType.startsWith("video/"))
                  throw new Error("This OpenRouter chat endpoint does not accept video attachments. Select Gemini for video analysis.");
                else throw new Error(`This file type is not supported by the selected OpenRouter model: ${file.mimeType}`);
              });
              return {
                role: message.role,
                content,
              };
            }),
          ],
        };
      } else {
        url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
        headers = {};
        const contents = [];
        prepared.forEach(({ message, attachments }) => {
          if (message.role === "system") return;
          const parts = [];
          const text = String(message.text || message.content || "");
          if (text) parts.push({ text });
          attachments.forEach((file) => {
            if (file.mimeType === "image/svg+xml")
              parts.push({ text: `SVG attachment ${file.name || "file.svg"}; source follows:\n${file.text || ""}` });
            else if (/^(image\/|application\/pdf|audio\/|video\/)/.test(file.mimeType))
              parts.push({ inlineData: { mimeType: file.mimeType, data: file.data } });
            else throw new Error(`Gemini cannot process this attachment type: ${file.mimeType}`);
          });
          contents.push({
            role: message.role === "assistant" ? "model" : "user",
            parts,
          });
        });
        body = { contents };
        if (systemPrompt)
          body.systemInstruction = { parts: [{ text: systemPrompt }] };
      }
      return await postSSE({ url, headers, body, signal, provider, onDelta });
    } catch (error) {
      if (error.message === "Request cancelled.") throw error;
      lastError = error;
      pauseLimitedKey(error, provider, "llm", entry.index, keyCooldownDays, onKeyCooldown);
      if (!error.retryable || error.received) throw error;
    }
  }
  throw lastError || new Error("All saved provider keys failed.");
}
