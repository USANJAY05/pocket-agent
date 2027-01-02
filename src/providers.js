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
      { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
      { id: "gemini-helium", label: "Gemini Helium" },
    ],
  },
};

export const MODEL_CATEGORIES = {
  language: "LLM",
  image: "Image generation",
  speech: "Speech",
  decision: "Decision",
  agents: "Agents",
  other: "Other models",
};

// Shared app vocabulary. Keep the native provider model ID for requests;
// universalCategory maps capability only and does not claim models are
// behaviorally interchangeable.
export const UNIVERSAL_MODEL_CATEGORIES = ["language", "image", "speech", "decision", "agents", "other"];
// Canonical names describe units/windows only. Providers may scope, expose, or
// omit these values differently; absent values must stay null/unavailable.
export const UNIVERSAL_LIMIT_FIELDS = {
  requestsPerMinute: { unit: "requests", window: "minute" },
  tokensPerMinute: { unit: "tokens", window: "minute" },
  requestsPerDay: { unit: "requests", window: "day" },
  spend: { unit: "provider currency", window: "provider-defined" },
};
export const PROVIDER_LIMIT_TERMS = {
  gemini: {
    label: "Google AI Studio",
    scope: "project + model",
    requestMinute: "RPM",
    tokenMinute: "TPM",
    requestDay: "RPD",
    liveSnapshot: "dashboard_only",
    modelFallback: "same_provider_client_retry",
    note: "Gemini API key endpoints do not return aggregate project quota or remaining usage.",
  },
  openrouter: {
    label: "OpenRouter",
    scope: "key + model/provider route",
    requestMinute: "X-Ratelimit-*-Requests response headers when a capacity policy applies; other 429 headers have a different scope",
    tokenMinute: "X-Ratelimit-*-Tokens response headers when a capacity policy applies",
    requestDay: "provider/account policy; not a universal fixed RPD field",
    liveSnapshot: "key_endpoint_and_response_headers",
    modelFallback: "server_side_models_array",
    note: "Key usage/budget fields and retry/rate-limit headers are available; account credits require a management credential.",
  },
};

const lastLimitObservations = Object.create(null);
export function getProviderLimitObservation(provider) {
  return lastLimitObservations[provider] || null;
}

function normalizeOpenRouterResponseLimits(response) {
  const get = (name) => response?.headers?.get?.(name) || response?.getResponseHeader?.(name) || null;
  const metric = (kind) => {
    const suffix = kind === "requests" ? "Requests" : "Tokens";
    const limit = get(`X-Ratelimit-Limit-${suffix}`);
    const remaining = get(`X-Ratelimit-Remaining-${suffix}`);
    const reset = get(`X-Ratelimit-Reset-${suffix}`);
    return limit == null && remaining == null && reset == null ? null : {
      limit: limit == null ? null : Number(limit),
      remaining: remaining == null ? null : Number(remaining),
      resetAt: reset,
      scope: "provider capacity policy for this response",
      source: "OpenRouter response headers",
    };
  };
  const requestLimit = metric("requests");
  const tokenLimit = metric("tokens");
  const generic = get("X-RateLimit-Limit") == null && get("X-RateLimit-Remaining") == null && get("X-RateLimit-Reset") == null ? null : {
    limit: get("X-RateLimit-Limit") == null ? null : Number(get("X-RateLimit-Limit")),
    remaining: get("X-RateLimit-Remaining") == null ? null : Number(get("X-RateLimit-Remaining")),
    resetAt: get("X-RateLimit-Reset"),
    scope: "OpenRouter platform limit; exact scope comes from error metadata",
    source: "OpenRouter response headers",
  };
  return requestLimit || tokenLimit || generic ? {
    provider: "openrouter",
    requestLimit,
    tokenLimit,
    platformLimit: generic,
    observedAt: Date.now(),
  } : null;
}

const classifyGeminiModel = (model) => {
  const id = String(model.baseModelId || model.name || "").replace(/^models\//, "").toLowerCase();
  const label = String(model.displayName || id).toLowerCase();
  const methods = (Array.isArray(model.supportedGenerationMethods) ? model.supportedGenerationMethods : [])
    .map((method) => String(method).toLowerCase());
  const joined = `${id} ${label} ${methods.join(" ")}`;
  if (/decision/.test(joined) || methods.some((method) => /decision/.test(method))) return "decision";
  if (/agent|deep research/.test(joined)) return "agents";
  if (/bidi|live|audio|transcrib|\btts\b|speech/.test(joined) || methods.some((method) => /bidigeneratecontent/.test(method))) return "speech";
  if (/image|imagen|banana|\bveo\b/.test(joined) || methods.some((method) => /image/.test(method))) return "image";
  if (methods.some((method) => /generatecontent|generatemessage/.test(method))) return "language";
  return "other";
};

/** Fetch the live Gemini API model inventory, following every ListModels page.
 * Google returns model metadata/capabilities here, not project RPM/TPM/RPD. */
export async function fetchGeminiModelCatalog(apiKey, { signal, pageSize = 100 } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Add a Google AI Studio API key before refreshing the Gemini model catalog.");
  const models = [];
  const seen = new Set();
  let pageToken = "";
  let pages = 0;
  do {
    const requestedPageSize = Math.max(1, Math.min(1000, Number(pageSize) || 100));
    const query = `pageSize=${requestedPageSize}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    let response;
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?${query}`, {
        method: "GET",
        headers: { Accept: "application/json", "x-goog-api-key": key },
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw new Error("Model catalog refresh cancelled.");
      throw new Error(`Could not reach Google model catalog: ${error.message || "check the internet connection"}`);
    }
    const raw = await response.text();
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
    if (!response.ok) {
      const detail = payload.error?.message || `Google model catalog request failed (${response.status}).`;
      const error = new Error(detail);
      error.status = response.status;
      throw error;
    }
    for (const model of Array.isArray(payload.models) ? payload.models : []) {
      const id = String(model.baseModelId || model.name || "").replace(/^models\//, "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const methods = Array.isArray(model.supportedGenerationMethods)
        ? model.supportedGenerationMethods.map((method) => String(method)).slice(0, 20)
        : [];
      const category = classifyGeminiModel({ ...model, baseModelId: id });
      models.push({
        id,
        label: String(model.displayName || id).slice(0, 128),
        description: String(model.description || "").slice(0, 500),
        provider: "gemini",
        category,
        universalCategory: category,
        nativeProvider: "gemini",
        nativeName: id,
        supportedMethods: methods,
        supportsLiveAudio: methods.some((method) => /bidiGenerateContent/i.test(method)) || /(?:^|[-_ ])(?:live|native-audio|audio-dialog)(?:$|[-_ ])/i.test(`${id} ${model.displayName || ""}`),
        inputTokenLimit: Number(model.inputTokenLimit) || 0,
        outputTokenLimit: Number(model.outputTokenLimit) || 0,
      });
    }
    pageToken = typeof payload.nextPageToken === "string" ? payload.nextPageToken : "";
    pages += 1;
    if (pages >= 100 && pageToken) throw new Error("Google returned too many model pages; refresh again later.");
  } while (pageToken);
  return { models, pages, refreshedAt: Date.now() };
}

function openRouterCategory(model) {
  const input = (model.architecture?.input_modalities || []).map((value) => String(value).toLowerCase());
  const output = (model.architecture?.output_modalities || []).map((value) => String(value).toLowerCase());
  const search = `${model.id || ""} ${model.name || ""} ${model.description || ""}`.toLowerCase();
  if (output.some((value) => value === "decisions" || value.includes("decision"))) return "decision";
  const endpoints = (model.endpoints || []).map((endpoint) => String(endpoint));
  if (output.includes("image") && endpoints.some((endpoint) => endpoint.includes("/images"))) return "image";
  if (output.some((value) => ["speech", "audio", "transcription"].includes(value))) return "speech";
  if (/deep research|agent/.test(search)) return "agents";
  if (output.includes("text") || model.endpoints?.some((endpoint) => String(endpoint).includes("chat/completions"))) return "language";
  if (input.some((value) => ["text", "image", "audio", "file"].includes(value))) return "language";
  return "other";
}

/** OpenRouter's catalog is offset/limit paginated; only compact metadata is cached. */
export async function fetchOpenRouterModelCatalog(apiKey, { signal, pageSize = 500 } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Add an OpenRouter API key before refreshing its model catalog.");
  const limit = Math.max(1, Math.min(1000, Number(pageSize) || 500));
  const models = [];
  const seen = new Set();
  let offset = 0;
  let pages = 0;
  while (pages < 100) {
    const query = `limit=${limit}&offset=${offset}&output_modalities=all`;
    let response;
    try {
      response = await fetch(`https://openrouter.ai/api/v1/models?${query}`, {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw new Error("Model catalog refresh cancelled.");
      throw new Error(`Could not reach OpenRouter model catalog: ${error.message || "check the internet connection"}`);
    }
    const raw = await response.text();
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
    if (!response.ok) {
      const error = new Error(payload.error?.message || `OpenRouter model catalog request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    const page = Array.isArray(payload.data) ? payload.data : [];
    for (const model of page) {
      const id = String(model.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const supportedParameters = (Array.isArray(model.supported_parameters) ? model.supported_parameters : []).map(String).slice(0, 40);
      const inputModalities = (model.architecture?.input_modalities || []).map(String).slice(0, 12);
      const outputModalities = (model.architecture?.output_modalities || []).map(String).slice(0, 12);
      const category = openRouterCategory(model);
      models.push({
        id,
        label: String(model.name || id).slice(0, 128),
        description: String(model.description || "").slice(0, 400),
        provider: "openrouter",
        category,
        universalCategory: category,
        nativeProvider: "openrouter",
        nativeName: id,
        supportedMethods: supportedParameters,
        supportsTools: supportedParameters.includes("tools"),
        inputModalities,
        outputModalities,
        endpoints: (Array.isArray(model.endpoints) ? model.endpoints : []).map(String).slice(0, 20),
        inputTokenLimit: Number(model.context_length) || 0,
        outputTokenLimit: Number(model.top_provider?.max_completion_tokens) || 0,
        promptPricePerToken: Number(model.pricing?.prompt) || 0,
        completionPricePerToken: Number(model.pricing?.completion) || 0,
        pricingKnown: !!model.pricing && model.pricing.prompt != null && model.pricing.completion != null,
      });
    }
    pages += 1;
    offset += page.length;
    if (page.length < limit) return { models, pages, refreshedAt: Date.now() };
  }
  throw new Error("OpenRouter returned too many catalog pages; refresh again later.");
}

/** Returns sanitized per-key usage/budget fields. The secret itself is never returned. */
export async function fetchOpenRouterKeyStatus(apiKey, { signal } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Add an OpenRouter API key to inspect its usage.");
  const response = await fetch("https://openrouter.ai/api/v1/key", {
    method: "GET",
    headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
    signal,
  });
  const raw = await response.text();
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch (_) {}
  if (!response.ok) {
    const error = new Error(payload.error?.message || `OpenRouter key usage request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  const data = payload.data || {};
  return {
    provider: "openrouter",
    scope: "key",
    usage: Number(data.usage) || 0,
    usageDaily: Number(data.usage_daily) || 0,
    usageWeekly: Number(data.usage_weekly) || 0,
    usageMonthly: Number(data.usage_monthly) || 0,
    limit: data.limit == null ? null : Number(data.limit),
    limitReset: data.limit_reset == null ? null : String(data.limit_reset),
    limitRemaining: data.limit_remaining == null ? null : Number(data.limit_remaining),
    isLimitless: data.limit == null && data.limit_remaining == null || !!data.is_limitless,
    freeModelDailyRequests: data.free_model_daily_requests && typeof data.free_model_daily_requests === "object" ? {
      used: Number(data.free_model_daily_requests.used) || 0,
      limit: Number(data.free_model_daily_requests.limit) || 0,
      remaining: Number(data.free_model_daily_requests.remaining) || 0,
      window: "UTC day",
    } : null,
    budgets: Array.isArray(data.budgets) ? data.budgets.slice(0, 20).map((budget) => ({
      scope: String(budget.scope || "unknown").slice(0, 80),
      limitUSD: budget.limit_usd == null ? null : Number(budget.limit_usd),
      remainingUSD: budget.remaining_usd == null ? null : Number(budget.remaining_usd),
      spendUSD: budget.spend_usd == null ? null : Number(budget.spend_usd),
      resetsAt: budget.resets_at == null ? null : String(budget.resets_at).slice(0, 80),
      resetInterval: budget.reset_interval == null ? null : String(budget.reset_interval).slice(0, 40),
      includesBYOK: !!budget.include_byok,
    })) : [],
    effectiveBudget: data.effective_budget && typeof data.effective_budget === "object" ? {
      scope: String(data.effective_budget.scope || "unknown").slice(0, 80),
      limitUSD: data.effective_budget.limit_usd == null ? null : Number(data.effective_budget.limit_usd),
      remainingUSD: data.effective_budget.remaining_usd == null ? null : Number(data.effective_budget.remaining_usd),
      spendUSD: data.effective_budget.spend_usd == null ? null : Number(data.effective_budget.spend_usd),
      resetsAt: data.effective_budget.resets_at == null ? null : String(data.effective_budget.resets_at).slice(0, 80),
      resetInterval: data.effective_budget.reset_interval == null ? null : String(data.effective_budget.reset_interval).slice(0, 40),
    } : null,
    observedAt: Date.now(),
  };
}

export const IMAGE_MODELS = [
      { id: "gemini-nano-banana-3", label: "Nano Banana 3", provider: "gemini" },
      { id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1", provider: "gemini" },
      { id: "gemini-3.1-flash-image", label: "Nano Banana 2", provider: "gemini" },
  { id: "gemini-3.1-flash-lite-image", label: "Nano Banana 2 Lite", provider: "gemini" },
];

export const SPEECH_MODELS = [
  { id: "gemini-3.8-live", label: "Gemini 3.8 Live · low latency", provider: "gemini", supportsLiveAudio: true },
  { id: "gemini-live-1", label: "Gemini Live 1", provider: "gemini", supportsLiveAudio: true },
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

function providerRetryAfterMs(response, bodyText = "") {
  const getHeader = (name) => response?.headers?.get?.(name) || response?.getResponseHeader?.(name);
  const rawHeader = getHeader("Retry-After");
  if (rawHeader) {
    const seconds = Number(rawHeader);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const date = Date.parse(rawHeader);
    if (Number.isFinite(date) && date > Date.now()) return date - Date.now();
  }
  // OpenRouter documents X-RateLimit-Reset as a Unix epoch in milliseconds.
  const resetAt = Number(getHeader("X-RateLimit-Reset"));
  if (Number.isFinite(resetAt) && resetAt > Date.now()) return resetAt - Date.now();
  try {
    const payload = JSON.parse(bodyText || "{}");
    const retry = (payload.error?.details || []).map((detail) => String(detail.retryDelay || "")).find(Boolean);
    const match = retry && retry.match(/^(\d+(?:\.\d+)?)s$/i);
    if (match) return Number(match[1]) * 1000;
  } catch (_) {}
  return 0;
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
  const retryAfter = Math.max(0, Math.min(30 * 86400000, Number(error.retryAfterMs) || 0));
  const until = Date.now() + (retryAfter || days * 24 * 60 * 60 * 1000);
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
  if (provider === "openrouter" && packet.error) {
    const detail = packet.error;
    const error = new Error(String(detail.message || "OpenRouter returned a streamed error."));
    error.status = Number(detail.code || detail.status) || 0;
    error.limitSource = String(detail.metadata?.limit_source || "").slice(0, 100) || null;
    error.retryable = retryable(error.status, data);
    error.body = data;
    throw error;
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
    const recordLimits = () => {
      if (provider !== "openrouter") return;
      lastLimitObservations.openrouter = normalizeOpenRouterResponseLimits(xhr) || {
        provider: "openrouter",
        requestLimit: null,
        tokenLimit: null,
        platformLimit: null,
        note: "This response did not include rate-limit headers for these fields.",
        observedAt: Date.now(),
      };
      lastLimitObservations.openrouter.model = body.model || (Array.isArray(body.models) ? body.models[0] : null) || null;
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", abort);
      error.received = answer.length > 0;
      error.partialText = answer;
      error.normalizedLimits = getProviderLimitObservation(provider);
      reject(error);
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", abort);
      resolve(value);
    };
    const append = (chunk) => {
      if (!chunk || settled) return;
      answer += chunk;
      if (onDelta) onDelta(chunk);
    };
    const consumeLines = (final) => {
      const lines = pending.split(/\r?\n/);
      const tail = final ? "" : lines.pop();
      lines.forEach((line) => {
        if (settled || line.indexOf("data:") !== 0) return;
        const data = line.slice(5).trim();
        try {
          append(parseSSEData(data, provider));
        } catch (error) {
          error.retryAfterMs = providerRetryAfterMs(xhr, data);
          fail(error);
        }
      });
      if (final && !settled && tail && tail.indexOf("data:") === 0) {
        const data = tail.slice(5).trim();
        try {
          append(parseSSEData(data, provider));
        } catch (error) {
          error.retryAfterMs = providerRetryAfterMs(xhr, data);
          fail(error);
        }
      }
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
    xhr.onprogress = () => {
      recordLimits();
      consumeResponse(false);
    };
    xhr.onload = () => {
      recordLimits();
      if (xhr.status < 200 || xhr.status >= 300) {
        const bodyText = xhr.responseText || "";
        let message = bodyText;
        let parsed = {};
        try {
          parsed = JSON.parse(bodyText);
          message = (parsed.error && parsed.error.message) || bodyText;
        } catch (_) {}
        const error = new Error(
          message || `${provider} request failed (${xhr.status}).`
        );
        error.status = xhr.status;
        error.limitSource = String(parsed.error?.metadata?.limit_source || "").slice(0, 100) || null;
        error.retryAfterMs = providerRetryAfterMs(xhr, bodyText);
        error.normalizedLimits = getProviderLimitObservation(provider);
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

export async function generateImageReply({ model, modelCatalog = [], keys, messages, signal, keyCooldowns = {}, keyCooldownDays, onKeyCooldown }) {
  const selectedModel = [...IMAGE_MODELS, ...(Array.isArray(modelCatalog) ? modelCatalog : [])]
    .find((item) => item.id === model && (item.category === "image" || IMAGE_MODELS.some((seed) => seed.id === item.id))) || IMAGE_MODELS[0];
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
            "X-Title": "Packet Agent",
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
          error.retryAfterMs = providerRetryAfterMs(response, raw);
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
        error.retryAfterMs = providerRetryAfterMs(response, raw);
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
        error.retryAfterMs = providerRetryAfterMs(response, raw);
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

export async function requestConnectorCalls({ provider, model, keys, messages, conversation, systemPrompt, tools, signal, requireTool = false, keyCooldowns = {}, keyCooldownDays, onKeyCooldown, fallbackModels = [] }) {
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
            "X-Title": "Packet Agent",
          },
          body: JSON.stringify({
            ...(fallbackModels.length ? { models: [model, ...fallbackModels] } : { model }),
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
        error.retryAfterMs = providerRetryAfterMs(response, raw);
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
  fallbackModels = [],
  onModelFallback,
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
      fallbackModels,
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
  fallbackModels = [],
  onModelFallback,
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
  const candidates = [model, ...fallbackModels].filter((value, index, all) => typeof value === "string" && value && all.indexOf(value) === index);
  let partialText = "";
  for (let modelIndex = 0; modelIndex < candidates.length; modelIndex += 1) {
    const attemptModel = candidates[modelIndex];
    const attemptMessages = prepared.slice();
    if (partialText) {
      attemptMessages.push({ message: { role: "assistant", text: partialText }, attachments: [] });
      attemptMessages.push({ message: { role: "user", text: "Continue the interrupted answer from its last words. Do not repeat the text already given; finish the same response." }, attachments: [] });
    }
    let modelFallbackAllowed = false;
    for (const entry of available) {
      const key = entry.key;
      try {
      let url, headers, body;
      if (provider === "openrouter") {
        url = "https://openrouter.ai/api/v1/chat/completions";
        headers = {
          Authorization: `Bearer ${key}`,
          "HTTP-Referer": "https://pocketchat.local",
          "X-Title": "Packet Agent",
        };
        const routerFallbacks = candidates.slice(modelIndex);
        body = {
          ...(routerFallbacks.length > 1 ? { models: routerFallbacks } : { model: attemptModel }),
          stream: true,
          messages: [
            ...(systemPrompt
              ? [{ role: "system", content: systemPrompt }]
              : []),
            ...attemptMessages.map(({ message, attachments }) => {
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
          attemptModel
        )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
        headers = {};
        const contents = [];
        attemptMessages.forEach(({ message, attachments }) => {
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
      if (modelIndex < candidates.length - 1 && (
        error.retryable || Number(error.status) === 429 || Number(error.status) >= 500 || !!error.received || /network request failed|timed out/i.test(String(error.message || ""))
      )) {
        if (error.partialText) partialText = partialText ? `${partialText}\n${error.partialText}` : error.partialText;
        modelFallbackAllowed = true;
        break;
      }
      if (!error.retryable || error.received) throw error;
      }
    }
    if (modelFallbackAllowed) {
      onModelFallback?.({ provider, from: attemptModel, to: candidates[modelIndex + 1], continuedPartial: !!partialText });
      continue;
    }
    if (lastError) throw lastError;
  }
  throw lastError || new Error("All saved provider keys failed.");
}
