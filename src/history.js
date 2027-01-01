export const MAX_CHATS = 24;
export const MAX_MESSAGES_PER_CHAT = 32;
const MAX_MESSAGE_LENGTH = 6000;

export function normalizeMessages(messages) {
  return (Array.isArray(messages) ? messages : [])
    .slice(-MAX_MESSAGES_PER_CHAT)
    .map((message) => ({
      role: message && message.role === "assistant" ? "assistant" : "user",
      text: String((message && (message.text || message.content)) || "").slice(
        0,
        MAX_MESSAGE_LENGTH
      ),
      time: Number((message && message.time) || Date.now()),
      ...(message && message.imageUri
        ? { imageUri: String(message.imageUri) }
        : {}),
      ...(message && message.imageMimeType
        ? { imageMimeType: String(message.imageMimeType) }
        : {}),
      ...(message && Array.isArray(message.attachments)
        ? { attachments: message.attachments.slice(0, 5).filter((file) => file && typeof file.uri === "string").map((file) => ({
            uri: String(file.uri),
            name: String(file.name || "Attachment").slice(0, 180),
            mimeType: String(file.mimeType || "application/octet-stream").slice(0, 100),
            size: Math.max(0, Number(file.size || 0)),
          })) }
        : {}),
    }));
}

export function normalizeChats(chats) {
  if (!Array.isArray(chats)) return [];
  return chats
    .filter((chat) => chat && typeof chat.id === "string")
    .map((chat) => ({
      id: chat.id,
      title: String(chat.title || "New chat").slice(0, 80),
      page: chat.page === "Images" ? "Images" : "Home",
      pinned: !!chat.pinned,
      updated: Number(chat.updated || 0),
      messages: normalizeMessages(chat.messages),
    }))
    .sort((a, b) => b.updated - a.updated)
    .slice(0, MAX_CHATS);
}

export function titleForMessages(messages) {
  const first = (messages || []).find(
    (message) => message && message.role === "user"
  );
  return (
    String((first && first.text) || "Image chat")
      .trim()
      .slice(0, 48) || "New chat"
  );
}

export function filterChats(chats, query) {
  const term = String(query || "")
    .trim()
    .toLowerCase();
  if (!term) return chats || [];
  return (chats || []).filter((chat) =>
    String(chat.title || "")
      .toLowerCase()
      .includes(term)
  );
}
