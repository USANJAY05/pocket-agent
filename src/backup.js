import { normalizeChats } from "./history";

export const BACKUP_FORMAT = "MorrowBackup";
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_JSON_BYTES = 24 * 1024 * 1024;
export const MAX_BACKUP_IMAGE_BYTES = 16 * 1024 * 1024;

export function createBackup({ chats, settings, assets, createdAt }) {
  const safeSettings = settings || {};
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_VERSION,
    createdAt: createdAt || new Date().toISOString(),
    settings: {
      provider:
        safeSettings.provider === "openrouter" ? "openrouter" : "gemini",
      model: String(safeSettings.model || "").slice(0, 120),
      theme: safeSettings.theme === "light" ? "light" : "dark",
      systemPrompt: String(safeSettings.systemPrompt || "").slice(0, 6000),
      appWideMemory: String(safeSettings.appWideMemory || "").slice(0, 6000),
      startupMode: ["images", "live"].includes(safeSettings.startupMode)
        ? safeSettings.startupMode
        : "default",
      memory: (Array.isArray(safeSettings.memory) ? safeSettings.memory : [])
        .slice(0, 50)
        .map((entry) => ({
          key: String(entry && entry.key || "").trim().slice(0, 80),
          value: String(entry && entry.value || "").trim().slice(0, 500),
          updated: Number(entry && entry.updated || 0),
        }))
        .filter((entry) => entry.key && entry.value),
    },
    chats: normalizeChats(chats),
    assets: assets && typeof assets === "object" ? assets : {},
  };
}

export function parseBackup(json) {
  if (typeof json !== "string" || json.length > MAX_BACKUP_JSON_BYTES)
    throw new Error("Backup is invalid or too large.");
  let value;
  try {
    value = JSON.parse(json);
  } catch (_) {
    throw new Error("The selected file is not valid JSON.");
  }
  if (
    !value ||
    value.format !== BACKUP_FORMAT ||
    value.schemaVersion !== BACKUP_VERSION ||
    !Array.isArray(value.chats)
  ) {
    throw new Error("This is not a supported Package Agent backup.");
  }
  const assets =
    value.assets &&
    typeof value.assets === "object" &&
    !Array.isArray(value.assets)
      ? value.assets
      : {};
  let attachmentChars = 0;
  Object.values(assets).forEach((asset) => {
    const data = typeof asset === "string" ? asset : asset && asset.data;
    if (typeof data !== "string" || data.length > (MAX_BACKUP_IMAGE_BYTES * 4) / 3 + 8)
      throw new Error("This backup contains an invalid or oversized attachment.");
    attachmentChars += data.length;
  });
  if (attachmentChars > (MAX_BACKUP_IMAGE_BYTES * 4) / 3 + 8)
    throw new Error("Attachments in this backup exceed the 16 MB limit.");
  return {
    settings: {
      provider:
        value.settings && value.settings.provider === "openrouter"
          ? "openrouter"
          : "gemini",
      model: String((value.settings && value.settings.model) || "").slice(
        0,
        120
      ),
      theme:
        value.settings && value.settings.theme === "light" ? "light" : "dark",
      systemPrompt: String(
        (value.settings && value.settings.systemPrompt) || ""
      ).slice(0, 6000),
      appWideMemory: String(
        (value.settings && value.settings.appWideMemory) || ""
      ).slice(0, 6000),
      startupMode: ["images", "live"].includes(value.settings && value.settings.startupMode)
        ? value.settings.startupMode
        : "default",
      memory: (Array.isArray(value.settings && value.settings.memory)
        ? value.settings.memory
        : [])
        .slice(0, 50)
        .map((entry) => ({
          key: String(entry && entry.key || "").trim().slice(0, 80),
          value: String(entry && entry.value || "").trim().slice(0, 500),
          updated: Number(entry && entry.updated || 0),
        }))
        .filter((entry) => entry.key && entry.value),
    },
    chats: normalizeChats(value.chats),
    assets,
  };
}
