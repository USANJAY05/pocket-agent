// iOS 12 connector tools exposed to the chat model. Tools are filtered by the
// user's per-connector switches before a provider request is made.
export const CONNECTOR_TOOLS = [
  { connector: "flashlight", name: "set_flashlight", description: "Set the physical rear LED flashlight on this iPhone. Use only when the user explicitly asks to turn the flashlight or torch on or off. enabled=true turns it on; enabled=false turns it off. Report the native result; do not claim success before execution.", parameters: { type: "object", properties: { enabled: { type: "boolean", description: "True to turn on, false to turn off." } }, required: ["enabled"] } },
  { connector: "contacts", name: "search_contacts", description: "Search the user's on-device Apple Contacts by a person's name or a distinctive name fragment. Use for requests such as find/search/look up a contact, or asking for a person's saved phone number or email (for example, 'what is Maya's number?'). Pass the person's name in query. This reads contacts; it does not search messages or the internet.", parameters: { type: "object", properties: { query: { type: "string", description: "Person's name or distinctive name fragment to search in Apple Contacts." } }, required: ["query"] } },
  { connector: "contacts", name: "create_contact", description: "Create a new on-device Apple Contact. Use only for an explicit request to save/add/create a person. Include only user-provided fields; never invent a phone or email. givenName is required; familyName, phone and email are optional.", parameters: { type: "object", properties: { givenName: { type: "string", description: "Person's first name, explicitly supplied by the user." }, familyName: { type: "string", description: "Person's last name, if supplied." }, phone: { type: "string", description: "Phone number, if supplied." }, email: { type: "string", description: "Email address, if supplied." } }, required: ["givenName"] } },
  { connector: "contacts", name: "update_contact", description: "Edit an existing on-device Apple Contact. Identify it by Contacts identifier or unique exact full name and pass only fields the user wants changed. If a name may match multiple people, ask the user to disambiguate; do not guess. This action writes to Contacts.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Contacts identifier or unique exact full name." }, givenName: { type: "string" }, familyName: { type: "string" }, phone: { type: "string" }, email: { type: "string" } }, required: ["identifier"] } },
  { connector: "contacts", name: "delete_contact", description: "Delete an on-device Apple Contact only for an explicit delete request. The app will show a confirmation prompt before deletion; never claim deletion before confirmation and native success.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Contacts identifier or unique exact full name." }, confirmed: { type: "boolean", description: "Set true only after the app's user confirmation." } }, required: ["identifier", "confirmed"] } },
  { connector: "calendar", name: "list_calendar_events", description: "Read events from the user's on-device Apple Calendar. Use for asking what is on the calendar, today's/upcoming schedule, or listing events in a requested period. Use ISO 8601 timestamps with timezone offsets for from/to. If the user says today, tomorrow, this week or gives a date, resolve it using the current local date/time in the system instruction. If no range was stated, omit both fields; the app uses its default upcoming range. Never use this to create or change events.", parameters: { type: "object", properties: { from: { type: "string", description: "Optional ISO 8601 start timestamp with timezone offset. Omit when user did not specify a range." }, to: { type: "string", description: "Optional ISO 8601 end timestamp with timezone offset. Omit when user did not specify a range." } } } },
  { connector: "calendar", name: "create_calendar_event", description: "Add an event to the user's on-device Apple Calendar for an explicit create/add/schedule request. Require a clear title and both start and end date-times. Use ISO 8601 timestamps with timezone offsets, resolved from the current local date/time in the system instruction. Do not invent a date, time, duration or title: ask a follow-up if required details are missing. The app writes to the default Apple Calendar.", parameters: { type: "object", properties: { title: { type: "string", description: "Event title requested by the user." }, start: { type: "string", description: "Event start as ISO 8601 date-time with timezone offset." }, end: { type: "string", description: "Event end as ISO 8601 date-time with timezone offset, later than start." }, notes: { type: "string", description: "Optional notes the user explicitly supplied." } }, required: ["title", "start", "end"] } },
  { connector: "calendar", name: "update_calendar_event", description: "Edit an existing on-device Apple Calendar event when the user explicitly asks to change or move it. Identify by event identifier or unique exact event title, and pass only requested changes. Ask for date/details if the target is ambiguous or required new times are missing. Never change unrelated fields. This action writes to Calendar.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Event identifier or unique exact event title." }, title: { type: "string" }, start: { type: "string", description: "New start as ISO 8601 date-time with timezone offset." }, end: { type: "string", description: "New end as ISO 8601 date-time with timezone offset." }, notes: { type: "string" } }, required: ["identifier"] } },
  { connector: "calendar", name: "delete_calendar_event", description: "Delete an on-device Apple Calendar event only for an explicit delete/cancel request. Identify it by event identifier or unique exact title. The app asks for user confirmation before deletion; do not claim success before confirmation and native success.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Event identifier or unique exact event title." }, confirmed: { type: "boolean", description: "Set true only after the app's user confirmation." } }, required: ["identifier", "confirmed"] } },
  { connector: "reminders", name: "list_reminders", description: "List incomplete items in the user's on-device Apple Reminders app. Use for requests to show, find or list reminders/tasks. This does not list Calendar events.", parameters: { type: "object", properties: {} } },
  { connector: "reminders", name: "create_reminder", description: "Create an on-device Apple Reminder for an explicit request. Use the user's stated title and optional notes/due date; do not invent a due time.", parameters: { type: "object", properties: { title: { type: "string", description: "Reminder title explicitly requested by the user." }, notes: { type: "string" }, due: { type: "string", description: "Optional due date/time in ISO 8601 with timezone offset." } }, required: ["title"] } },
  { connector: "reminders", name: "update_reminder", description: "Update or complete an on-device Apple Reminder. Identify it by reminder identifier or unique exact title. Pass only the fields the user requested to change; set completed=true only when they ask to mark it done. Ask for clarification if multiple reminders match.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Reminder identifier or unique exact title." }, title: { type: "string" }, notes: { type: "string" }, completed: { type: "boolean" } }, required: ["identifier"] } },
  { connector: "reminders", name: "delete_reminder", description: "Delete an on-device Apple Reminder only for an explicit delete/remove request. Identify it by identifier or unique exact title. The app asks for user confirmation before deletion; do not claim success before confirmation and native success.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Reminder identifier or unique exact title." }, confirmed: { type: "boolean", description: "Set true only after the app's user confirmation." } }, required: ["identifier", "confirmed"] } },
  { connector: "steps", name: "get_step_count", description: "Read step totals from iPhone motion data for a requested ISO 8601 date range. If dates are omitted, read today's total. This is step activity data only; it does not read sleep, heart rate or other Health data. Requires iOS Motion permission.", parameters: { type: "object", properties: { from: { type: "string", description: "Optional ISO 8601 start date/time; omit for today." }, to: { type: "string", description: "Optional ISO 8601 end date/time; omit for today." } } } },
  { connector: "location", name: "get_current_location", description: "Read the current iPhone location only when the user explicitly asks where they are or requests their current location. iOS may ask for location permission. Return the actual coordinates and accuracy from the native result; do not infer an address.", parameters: { type: "object", properties: {} } },
  { connector: "notifications", name: "schedule_notification", description: "Schedule a local notification from this app when the user asks for a reminder/alert at a time. Requires notification permission. This does not create or control an Apple Clock alarm, and it does not create an Apple Reminders item.", parameters: { type: "object", properties: { title: { type: "string", description: "Short notification title." }, body: { type: "string", description: "Optional notification body." }, fireDate: { type: "string", description: "Fire date/time as ISO 8601 with timezone offset." } }, required: ["title", "fireDate"] } },
  { connector: "notifications", name: "cancel_notification", description: "Cancel a local notification that this app previously scheduled, using its returned identifier. This cannot cancel Apple Clock alarms or Apple Reminders.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Identifier returned when this app scheduled the notification." } }, required: ["identifier"] } },
  { connector: "media", name: "open_attachment_picker", description: "Open the native iOS file/photo picker when the user explicitly asks to attach, upload, or choose a photo or file for the chat. The user makes the selection; the tool does not search the library by itself.", parameters: { type: "object", properties: {} } },
  { connector: "camera", name: "capture_camera_photo", description: "Open the visible native iOS camera and capture one photo when the user asks to take a photo or, in Live speech, asks what they are showing, asks 'can you see this?', or asks you to identify/explain something in front of the camera. In Live speech, choose destination=live_analysis for visual questions so the photo is sent to Gemini; choose destination=photos only when the user explicitly asks to save it to Photos. If a Live request only says 'take a photo' and does not say whether to analyze or save, ask which they want. In text chat, use destination=composer so the user can review and send it. The user can cancel before capture.", parameters: { type: "object", properties: { destination: { type: "string", enum: ["composer", "live_analysis", "photos"], description: "Where the captured photo should go, based on explicit user intent and whether this is Live speech." }, question: { type: "string", description: "The user's question about the captured photo, if they asked one." } }, required: ["destination"] } },
  { connector: "camera", name: "record_camera_video", description: "Open the visible native iOS camera and record when the user asks for a video or asks you to inspect/explain what is happening in front of the camera. In Live speech, choose destination=live_analysis for visual questions so sampled frames are sent to Gemini; choose destination=photos only when the user explicitly asks to save it to Photos. If a Live request only says 'take a video' and does not say whether to analyze or save, ask which they want. In text chat, use destination=composer so the user can review and send it. The user can stop or cancel in the camera interface. Video is limited to 20 seconds at low quality for older iPhones.", parameters: { type: "object", properties: { destination: { type: "string", enum: ["composer", "live_analysis", "photos"], description: "Where the captured video should go, based on explicit user intent and whether this is Live speech." }, question: { type: "string", description: "The user's question about the captured video, if they asked one." } }, required: ["destination"] } },
  { connector: "audio", name: "start_audio_recording", description: "Start a user-requested standalone audio recording with the iPhone microphone. The user must stop it with the visible in-app stop control or a stop_audio_recording action. Recording is saved locally and is not uploaded or sent automatically. This cannot start while Gemini Live is already using the microphone.", parameters: { type: "object", properties: {} } },
  { connector: "audio", name: "stop_audio_recording", description: "Stop the active standalone Packet Agent audio recording and add the saved audio file to the chat composer for review. Do not upload or send it automatically. This cannot stop Gemini Live.", parameters: { type: "object", properties: {} } },
  { connector: "phone", name: "place_phone_call", description: "Open Apple's Phone app to dial a number only after an explicit user request. iOS displays a confirmation before placing the call. If the request names a contact rather than providing a number, use search_contacts first when that connector is enabled, then call only a unique matching number; ask if no unique number is available. This tool does not place the call silently or read call history.", parameters: { type: "object", properties: { phone_number: { type: "string", description: "Phone number supplied by the user or returned by a unique Contacts match." } }, required: ["phone_number"] } },
  { connector: "phone", name: "explain_phone_history_limit", description: "Use when asked to read or list recent calls, call history, Phone favorites, or voicemail. iOS 12 provides no public API for third-party apps to read that Phone data. Do not claim to have accessed it.", parameters: { type: "object", properties: { feature: { type: "string", enum: ["recent_calls", "favorites", "voicemail"], description: "Protected Phone data the user asked to view." } }, required: ["feature"] } },
  { connector: "messages", name: "share_message_text", description: "For an explicit request to send a text, open the iOS share sheet with the exact user-approved message text. The user chooses Messages and a recipient and taps Send. This app cannot verify delivery or read existing SMS/iMessage conversations.", parameters: { type: "object", properties: { message: { type: "string", description: "Exact message text the user asked to send." } }, required: ["message"] } },
  { connector: "messages", name: "open_messages_app", description: "Open Apple's Messages app when explicitly requested. This does not expose or read the user's conversations.", parameters: { type: "object", properties: {} } },
  { connector: "messages", name: "explain_message_history_limit", description: "Use when asked to read, search, or list existing SMS/iMessage conversations. iOS does not expose those message databases to this third-party app. Do not claim to have read them.", parameters: { type: "object", properties: {} } },
  { connector: "speech", name: "read_latest_response", description: "Read the latest completed assistant message aloud using iOS speech when the user explicitly asks to hear/read the answer aloud. Do not call this for a normal text response.", parameters: { type: "object", properties: {} } },
  { connector: "notes", name: "share_text_to_notes", description: "Open the iOS share sheet with the specified text when the user explicitly asks to save/share text to Apple Notes. The user must choose Notes in the share sheet; this tool cannot silently create a note or verify that the user saved it.", parameters: { type: "object", properties: { text: { type: "string", description: "Exact text the user asked to share/save." } }, required: ["text"] } },
  { connector: "touchid", name: "authenticate_with_touch_id", description: "Request iOS Touch ID authentication only when the user explicitly asks to authenticate. This confirms identity for this app request; it does not unlock the device or grant access to other apps.", parameters: { type: "object", properties: { reason: { type: "string", description: "Short reason shown in the native authentication prompt." } } } },
  { connector: "device", name: "get_battery_status", description: "Read the iPhone's current battery percentage and charging state from UIKit. Report exactly what the device returns.", parameters: { type: "object", properties: {} } },
  { connector: "device", name: "set_screen_brightness", description: "Set this iPhone screen's brightness while Packet Agent is open. Use a percentage from 0 to 100 explicitly requested by the user. iOS may restore the user's normal brightness after the device locks.", parameters: { type: "object", properties: { percent: { type: "integer", minimum: 0, maximum: 100, description: "Requested screen brightness percentage." } }, required: ["percent"] } },
  { connector: "device", name: "get_screen_brightness", description: "Read this iPhone screen's current brightness percentage from UIKit.", parameters: { type: "object", properties: {} } },
  { connector: "device", name: "get_low_power_mode", description: "Read whether iOS Low Power Mode is currently enabled. This app cannot switch Low Power Mode on or off; tell the user to use Settings or Control Center if they ask to change it.", parameters: { type: "object", properties: {} } },
  { connector: "device", name: "set_live_audio_gain", description: "Adjust only Packet Agent's Gemini Live playback gain, not the iPhone system volume. Accept a multiplier from 0.5 to 2.0. Use only for an explicit request to make the agent's Live voice louder or quieter.", parameters: { type: "object", properties: { multiplier: { type: "number", minimum: 0.5, maximum: 2, description: "Playback gain multiplier for Gemini Live speech inside this app." } }, required: ["multiplier"] } },
  { connector: "device", name: "set_live_microphone_muted", description: "Mute or unmute Packet Agent's microphone capture in an active Gemini Live session. This controls only this app's Live microphone; it does not change the iPhone's system microphone privacy setting.", parameters: { type: "object", properties: { muted: { type: "boolean", description: "True to mute the app's Live microphone, false to unmute it." } }, required: ["muted"] } },
  { connector: "device", name: "get_system_volume", description: "Read the current user-set iPhone output volume. iOS exposes this value as read-only; do not claim to change system volume. Use set_live_audio_gain only for Packet Agent Live speech volume.", parameters: { type: "object", properties: {} } },
  { connector: "openapps", name: "open_supported_application", description: "Open a supported iPhone app by its public URL scheme. Only Safari, Maps, Mail, and Messages are supported. This does not open arbitrary installed apps or Calculator. Use only when the user explicitly asks to open one of these apps.", parameters: { type: "object", properties: { app: { type: "string", enum: ["safari", "maps", "mail", "messages"], description: "Supported iPhone app to open." } }, required: ["app"] } },
  { connector: "focustube", name: "open_focus_tube_page", description: "Open one existing page in Focus Tube on this iPhone. This tool only navigates; it does not read Focus Tube data or change any setting. If the user asks to change a value, open the relevant page so the user can edit it in Focus Tube.", parameters: { type: "object", properties: { page: { type: "string", enum: ["usage_limits", "history", "youtube_connection", "shorts_management", "video_management", "link_management", "backup_restore"], description: "The Focus Tube page to open." } }, required: ["page"] } },
  { connector: "screenrecord", name: "start_app_screen_recording", description: "Start an explicit ReplayKit recording of Packet Agent's own app screen. iOS may show its recording permission/indicator. This does not start system-wide Control Center recording or record other apps.", parameters: { type: "object", properties: {} } },
  { connector: "screenrecord", name: "stop_app_screen_recording", description: "Stop Packet Agent's ReplayKit in-app screen recording and show Apple's native preview so the user can review, save, or share it. This does not stop a Control Center system recording.", parameters: { type: "object", properties: {} } },
  { connector: "screenrecord", name: "capture_app_screenshot", description: "Capture a still screenshot of Packet Agent's current app screen and open the native iOS share sheet so the user can save or share it. The tool only captures Packet Agent and never silently saves or captures other apps.", parameters: { type: "object", properties: {} } },
  { connector: "clock", name: "start_app_timer", description: "Start a Packet Agent app timer by scheduling a local notification for the requested duration. This does not create an Apple Clock timer or alarm. Require duration_seconds and use the user's requested duration; ask if missing.", parameters: { type: "object", properties: { duration_seconds: { type: "integer", minimum: 1, maximum: 86400, description: "Timer length in seconds." }, label: { type: "string", description: "Optional short timer label." } }, required: ["duration_seconds"] } },
  { connector: "clock", name: "list_app_timers", description: "List currently pending Packet Agent notification timers, including each label and remaining time. This does not list Apple Clock timers or alarms.", parameters: { type: "object", properties: {} } },
  { connector: "clock", name: "update_app_timer", description: "Change the duration of an existing Packet Agent notification timer. Identify it by exact identifier or label; if omitted, use the only pending timer. If there are several, ask which one. This does not change Apple Clock timers.", parameters: { type: "object", properties: { duration_seconds: { type: "integer", minimum: 1, maximum: 86400 }, identifier: { type: "string" }, label: { type: "string" } }, required: ["duration_seconds"] } },
  { connector: "clock", name: "cancel_app_timer", description: "Cancel a Packet Agent app timer by its label or notification identifier. This cannot cancel an Apple Clock timer or alarm.", parameters: { type: "object", properties: { identifier: { type: "string", description: "Optional notification identifier." }, label: { type: "string", description: "Optional timer label." } } } },
  { connector: "clock", name: "start_app_stopwatch", description: "Start Packet Agent's own persisted stopwatch. This is separate from Apple Clock. If it is already running, report that instead of resetting it.", parameters: { type: "object", properties: {} } },
  { connector: "clock", name: "stop_app_stopwatch", description: "Stop Packet Agent's own stopwatch and return the elapsed time. This does not operate Apple Clock.", parameters: { type: "object", properties: {} } },
  { connector: "clock", name: "get_app_stopwatch", description: "Read whether Packet Agent's own stopwatch is running and its current elapsed time. This does not read Apple Clock.", parameters: { type: "object", properties: {} } },
  { connector: "clock", name: "explain_clock_limit", description: "Use for explicit requests to set, delete, list, or change Apple Clock alarms; operate its stopwatch; or manage its bedtime schedule. On iOS 12 third-party apps cannot access or control those Apple Clock features. Explain this truthfully and offer the separate Packet Agent notification timer only when it fits. Never claim Apple Clock changed.", parameters: { type: "object", properties: { feature: { type: "string", enum: ["alarm", "stopwatch", "bedtime", "apple_clock_timer"], description: "Apple Clock feature requested by the user." } }, required: ["feature"] } },
];

// App-level agent tools share the same structured call loop as iOS connectors.
// Memory writes/profile changes require explicit requests; web search also
// obeys its connector switch and is never inferred from unrelated chat.
export const APP_AGENT_TOOLS = [
  { connector: "app", name: "list_recent_chats", description: "List the user's saved recent chats when they explicitly ask to see, search, summarize, or recall recent/past chats. Return metadata and short previews only; do not claim to read the complete conversation from this tool.", parameters: { type: "object", properties: {} } },
  { connector: "app", name: "list_agent_memory", description: "Read the app-wide key/value memory only when the user explicitly asks what is remembered, asks to list memory, or asks to review saved facts. Never call this for ordinary questions if memory context is already supplied.", parameters: { type: "object", properties: {} } },
  { connector: "app", name: "set_agent_memory", description: "Save or update one app-wide key/value memory item only when the user explicitly asks to remember, save, or store that fact. Do not save information just because the user stated it. Use a short stable key (for example, 'name' or 'response_style') and a concise value using only facts the user explicitly supplied.", parameters: { type: "object", properties: { key: { type: "string", description: "Short stable label for the fact to remember." }, value: { type: "string", description: "Concise value explicitly supplied by the user." } }, required: ["key", "value"] } },
  { connector: "app", name: "delete_agent_memory", description: "Remove one saved memory item only when the user explicitly asks to forget or delete that saved fact. Identify it by its exact memory key. The app will ask the user to confirm before deleting.", parameters: { type: "object", properties: { key: { type: "string", description: "Exact key of the saved memory item to remove." } }, required: ["key"] } },
  { connector: "app", name: "update_profile_summary", description: "Update the app's persistent system prompt/profile summary only when the user explicitly asks to update, refresh, or summarize their profile/context based on this conversation. Review the existing system prompt and the complete current chat context supplied to you, then provide the merged replacement text: preserve existing durable preferences and behavior instructions that remain relevant, remove outdated or contradicted facts, and add only supported durable facts. Do not expose private chain-of-thought. Never update the profile after ordinary conversation unless asked.", parameters: { type: "object", properties: { summary: { type: "string", description: "Complete merged replacement for the saved system prompt/profile summary." } }, required: ["summary"] } },
  { connector: "app", name: "evaluate_decision", description: "Use the user's configured Gemini Decision model for an explicit request to choose between options or answer a yes/no decision question. Pass the requested question, relevant evidence from the current conversation, type 'choice' or 'noul' (yes/no), and at least two option labels for choice. Do not use for ordinary advice unless the user asks for an evaluation/decision. Return the model's actual answer and confidence without inventing criteria or results.", parameters: { type: "object", properties: { question: { type: "string", description: "The exact decision question being evaluated." }, input: { type: "string", description: "Relevant evidence from the user's current conversation; do not invent missing facts." }, type: { type: "string", enum: ["choice", "noul"], description: "Use choice for multiple options or noul for yes/no." }, options: { type: "array", items: { type: "string" }, description: "At least two user-provided choices, required only for choice." } }, required: ["question", "input", "type"] } },
  { connector: "app", name: "list_connectors", description: "List connectors configured in this app and report the exact count and names of agent tools currently available. Include each connector's enabled state, iOS support status, available tool names and permission limitations. An enabled switch does not grant Apple permission or make an unsupported iOS API available. Use for explicit questions about connector status or how many tools/actions the app can use.", parameters: { type: "object", properties: {} } },
  { connector: "app", name: "set_connector_enabled", description: "Enable or disable one connector's availability to this app's agent. This changes only the app's connector switch; it does not toggle iOS hardware, grant Apple permission, or perform a connector action. Use only when the user explicitly asks to enable/disable a connector. Return the actual resulting state.", parameters: { type: "object", properties: { connector_id: { type: "string", enum: ["flashlight", "bluetooth", "wifi", "airplane", "dnd", "contacts", "calendar", "reminders", "steps", "health", "location", "media", "camera", "audio", "phone", "messages", "speech", "notifications", "weather", "notes", "touchid", "websearch", "device", "clock", "openapps", "focustube", "screenrecord", "aiProviders"], description: "Exact connector ID from list_connectors." }, enabled: { type: "boolean", description: "True to expose this connector's supported app tools, false to hide them." } }, required: ["connector_id", "enabled"] } },
  { connector: "aiProviders", name: "list_ai_catalog", description: "List the locally cached AI provider catalog using the app's universal task categories (LLM, image generation, speech, decision, agents, other). Include each model's original provider and exact native model ID, supported modalities and tool support. Never present different providers' models as equivalent just because they share a category, and never expose API keys.", parameters: { type: "object", properties: { provider: { type: "string", enum: ["all", "gemini", "openrouter"], description: "Provider to list; defaults to all." }, category: { type: "string", enum: ["all", "language", "image", "speech", "decision", "agents", "other"], description: "Universal capability category to filter; defaults to all." } } } },
  { connector: "aiProviders", name: "get_ai_provider_limits", description: "Report provider-specific limits and usage only from actual provider data. Google AI Studio's Gemini API key interface has no aggregate RPM/TPM/RPD or remaining-usage API, so return those fields as unavailable and direct the user to AI Studio. For OpenRouter, fetch sanitized per-key usage and budget from its read-only key endpoint when a key is saved; never expose the key. Explain scope differences and never translate a provider's values into another provider's quota policy.", parameters: { type: "object", properties: { provider: { type: "string", enum: ["all", "gemini", "openrouter"], description: "Provider whose actual usage/limit data is requested." } }, required: ["provider"] } },
  { connector: "aiProviders", name: "refresh_ai_catalog", description: "Refresh the selected provider's available model catalog from that provider's official API and save compact model metadata locally. This transmits the saved API key only to its own provider endpoint. Preserve each model's native ID and map capabilities to the app's universal categories; do not infer quota, billing tier, or model compatibility from catalog membership.", parameters: { type: "object", properties: { provider: { type: "string", enum: ["gemini", "openrouter", "all"], description: "Catalog to refresh." } }, required: ["provider"] } },
  { connector: "websearch", name: "search_web", description: "Search the public web for an explicit request to browse, research, or get current facts. The app uses keyless Firecrawl general web search first, then can fall back to keyless DuckDuckGo Instant Answers when enabled. Firecrawl returns general result pages and excerpts; DuckDuckGo may return a topic answer or summary and is not a full search-results API. Cite only returned source URLs and do not invent results. Both services receive the query; each can be switched off separately under the Web search connector.", parameters: { type: "object", properties: { query: { type: "string", description: "A concise web search query based only on the user's request." } }, required: ["query"] } },
  { connector: "app", name: "explain_unavailable_ios_control", description: "Use only to accurately explain that iOS 12 does not allow this app to control system functions such as system volume, Low Power Mode toggling, arbitrary app launching, Calculator launching, or starting Apple's system-wide screen recording. Do not claim an action occurred. Pass the requested feature name.", parameters: { type: "object", properties: { feature: { type: "string", description: "The exact iOS control the user asked to perform." } }, required: ["feature"] } },
];

export function toolsForEnabledConnectors(enabled = {}) {
  return CONNECTOR_TOOLS.filter((tool) => !!enabled[tool.connector]);
}

export function isConnectorRequest(text) {
  return connectorsForRequest(text).length > 0;
}

// Route only the tools relevant to the user's request. This reduces the chance
// that a model selects a similarly named but unrelated tool when tool choice is required.
export function connectorsForRequest(text) {
  const value = String(text || "");
  const categories = [];
  const add = (name, pattern) => { if (pattern.test(value)) categories.push(name); };
  const action = "(?:find|search|look up|show|list|check|read|get|what(?:'s| are| do i have)|tell me|create|add|save|update|change|edit|delete|remove|cancel|schedule|move|reschedule|turn|switch|open|attach|pick|choose|read aloud|speak)";
  add("flashlight", /\b(?:turn|switch|enable|disable|toggle)\b.{0,30}\b(flashlight|torch)\b|\b(flashlight|torch)\b.{0,30}\b(on|off)\b/i);
  add("contacts", new RegExp(`\\b${action}\\b.{0,45}\\b(contact|contacts|phone number|email address)\\b|\\b(contact|contacts)\\b.{0,45}\\b${action}\\b|\\bwhat(?:'s| is) [\\w'-]+(?:'s)? (?:saved )?(?:phone )?number\\b|\\bnumber for [\\w'-]+\\b`, "i"));
  add("calendar", new RegExp(`\\b${action}\\b.{0,55}\\b(calendar|event|events|meeting|appointment|schedule)\\b|\\b(calendar|event|events|meeting|appointment)\\b.{0,55}\\b${action}\\b|\\b(?:what(?:'s| is) on|upcoming)\\b.{0,25}\\b(calendar|schedule|events?)\\b|\\bwhat(?:'s| is) on my (?:calendar|schedule)\\b|\\bwhen is my (?:next )?(?:meeting|event|appointment)\\b`, "i"));
  add("reminders", new RegExp(`\\b${action}\\b.{0,45}\\b(reminder|reminders|task|tasks)\\b|\\b(reminder|reminders|task|tasks)\\b.{0,45}\\b${action}\\b`, "i"));
  add("steps", new RegExp(`\\b${action}\\b.{0,35}\\b(steps?|pedometer|step count)\\b|\\b(steps?|pedometer|step count)\\b.{0,35}\\b${action}\\b`, "i"));
  add("location", /\b(where am i|find my location|show my location|get my location|current location)\b/i);
  add("notifications", new RegExp(`\\b${action}\\b.{0,35}\\bnotification\\b|\\bwake me\\b`, "i"));
  add("media", /\b(?:attach|upload|pick|choose|select)\b.{0,35}\b(photo|photos|image|file|files|document)\b/i);
  add("camera", /\b(?:take|capture|snap)\b.{0,25}\b(?:a )?(?:photo|picture)\b|\b(?:record|take)\b.{0,25}\b(?:a )?video\b|\bopen\b.{0,15}\bcamera\b/i);
  add("audio", /\b(?:record|start|stop|finish|save)\b.{0,25}\b(?:audio|voice memo|sound)\b|\b(?:audio|voice memo)\b.{0,25}\b(?:recording|recorder)\b/i);
  add("phone", /\b(?:call|dial)\b|\b(?:recent calls?|call history|call log|voicemail|voicemails|phone favorites|favorites in (?:my )?phone)\b/i);
  add("messages", /\b(?:read|show|list|search|find|check|send|compose|write|open)\b.{0,35}\b(?:messages?|texts?|sms|imessages?)\b|\b(?:sms|imessage)\b.{0,35}\b(?:read|show|list|search|find|check|send|compose|write)\b|\btext\s+(?:my\s+)?[\w'-]+\b/i);
  add("speech", /\b(read aloud|speak|text to speech)\b/i);
  add("notes", /\b(?:save|create|share|send|add)\b.{0,30}\b(?:apple )?notes?\b|\b(?:apple notes|notes app)\b.{0,30}\b(?:save|create|share|send|add)\b/i);
  add("touchid", /\b(touch ?id|fingerprint|authenticate me)\b/i);
  add("device", /\b(battery|brightness|bright(?:er)?|dim(?:mer)?|screen|low power mode|live audio|agent volume|voice volume|audio volume)\b|\b(mute|unmute)\b.{0,20}\b(mic|microphone|live voice|voice input)\b|\b(mic|microphone|live voice|voice input)\b.{0,20}\b(mute|unmute)\b/i);
  add("clock", /\b(clock|alarm|stopwatch|bedtime|timer|countdown)\b/i);
  add("openapps", /\bopen\s+(?:the\s+)?(?:safari|maps|mail)\b/i);
  add("focustube", /\bfocus\s*tube\b|\bfocustube\b/i);
  add("screenrecord", /\b(screen recording|record my screen|record this app|screen capture|screenshot|take a screen shot)\b/i);
  return [...new Set(categories)];
}

export function toolsForRequest(text, enabled = {}) {
  const requested = connectorsForRequest(text);
  const value = String(text || "");
  const selectedNames = new Set();
  const addIf = (pattern, ...names) => { if (pattern.test(value)) names.forEach((name) => selectedNames.add(name)); };

  const destructive = /\b(delete|remove|cancel)\b/i;
  const update = /\b(update|change|edit|move|reschedule|complete|mark.{0,20}done)\b/i;
  const create = /\b(create|add|save|schedule|book)\b/i;
  const read = /\b(find|search|look up|show|list|check|read|get|what(?:'s| are| do i have)|tell me|when is|upcoming|what is on)\b/i;

  if (requested.includes("contacts")) {
    addIf(destructive, "delete_contact");
    addIf(update, "update_contact");
    addIf(create, "create_contact");
    addIf(read, "search_contacts");
    if (![...selectedNames].some((name) => /_(?:contact|contacts)$/.test(name))) {
      CONNECTOR_TOOLS.filter((tool) => tool.connector === "contacts").forEach((tool) => selectedNames.add(tool.name));
    }
  }
  if (requested.includes("calendar")) {
    addIf(destructive, "delete_calendar_event");
    addIf(update, "update_calendar_event");
    addIf(create, "create_calendar_event");
    addIf(read, "list_calendar_events");
    if (![...selectedNames].some((name) => /_calendar_events?$/.test(name))) {
      CONNECTOR_TOOLS.filter((tool) => tool.connector === "calendar").forEach((tool) => selectedNames.add(tool.name));
    }
  }
  if (requested.includes("reminders")) {
    addIf(destructive, "delete_reminder");
    addIf(update, "update_reminder");
    addIf(create, "create_reminder");
    addIf(read, "list_reminders");
    if (![...selectedNames].some((name) => /_reminders?$/.test(name))) {
      CONNECTOR_TOOLS.filter((tool) => tool.connector === "reminders").forEach((tool) => selectedNames.add(tool.name));
    }
  }
  if (requested.includes("notifications")) {
    addIf(destructive, "cancel_notification");
    if (!destructive.test(value)) selectedNames.add("schedule_notification");
  }
  if (requested.includes("device")) {
    const lowPowerChange = /\b(low power mode|battery saver)\b/i.test(value) && /\b(enable|disable|turn|switch|set)\b/i.test(value);
    if (/\b(brightness|bright|dim|screen)\b/i.test(value) && /\b(set|make|raise|increase|lower|decrease|dim|bright)\b/i.test(value)) selectedNames.add("set_screen_brightness");
    else if (/\b(brightness|bright|dim|screen)\b/i.test(value)) selectedNames.add("get_screen_brightness");
    else if (/\b(low power mode|battery saver)\b/i.test(value) && !lowPowerChange) selectedNames.add("get_low_power_mode");
    else if (/\b(audio|voice|agent).{0,20}\b(louder|quieter|volume|gain)\b|\b(louder|quieter)\b.{0,20}\b(audio|voice|agent)\b/i.test(value)) selectedNames.add("set_live_audio_gain");
    else if (/\b(mute|unmute)\b.{0,20}\b(mic|microphone|live voice|voice input)\b|\b(mic|microphone|live voice|voice input)\b.{0,20}\b(mute|unmute)\b/i.test(value)) selectedNames.add("set_live_microphone_muted");
    else if (/\b(system|iphone|device)\b.{0,20}\bvolume\b|\bvolume\b.{0,20}\b(system|iphone|device)\b/i.test(value)) selectedNames.add("get_system_volume");
    else if (/\b(mute|unmute)\b.{0,20}\b(mic|microphone|live voice|voice input)\b|\b(mic|microphone|live voice|voice input)\b.{0,20}\b(mute|unmute)\b/i.test(value)) selectedNames.add("set_live_microphone_muted");
    else selectedNames.add("get_battery_status");
  }
  if (requested.includes("clock")) {
    const appleClockTimer = /\b(?:apple|iphone)\s+clock\b.{0,30}\b(timer|countdown)\b|\b(timer|countdown)\b.{0,30}\b(?:apple|iphone)\s+clock\b/i.test(value);
    const appleClockExplicit = /\b(?:apple|iphone)\s+clock\b/i.test(value);
    const unsupportedClockFeature = /\b(alarm|bedtime)\b/i.test(value) || appleClockTimer || (appleClockExplicit && /\bstopwatch\b/i.test(value));
    if (unsupportedClockFeature) selectedNames.add("explain_clock_limit");
    else if (/\bstopwatch\b/i.test(value)) {
      if (/\b(stop|pause|end|finish)\b/i.test(value)) selectedNames.add("stop_app_stopwatch");
      else if (/\b(start|begin|resume|run)\b/i.test(value)) selectedNames.add("start_app_stopwatch");
      else selectedNames.add("get_app_stopwatch");
    }
    else if (/\b(list|show|what|which)\b.{0,25}\b(?:my )?(?:app )?timers?\b|\bhow many\b.{0,25}\b(?:my )?(?:app )?timers?\b|\b(?:my )?(?:app )?timers?\b.{0,25}\b(?:running|active|left|remain)\b/i.test(value)) selectedNames.add("list_app_timers");
    else if (/\b(update|change|adjust|extend|shorten|reschedule)\b.{0,30}\b(timer|countdown)\b/i.test(value)) selectedNames.add("update_app_timer");
    else selectedNames.add(/\b(cancel|stop|clear|delete)\b.{0,20}\b(timer|countdown)\b/i.test(value) ? "cancel_app_timer" : "start_app_timer");
  }
  if (requested.includes("phone")) {
    if (/\b(recent calls?|call history|call log|voicemail|voicemails|phone favorites|favorites in (?:my )?phone)\b/i.test(value)) {
      selectedNames.add("explain_phone_history_limit");
    } else {
      selectedNames.add("place_phone_call");
      const hasNumber = /\+?\d[\d\s().-]{5,}\d/.test(value);
      if (!hasNumber && enabled.contacts) selectedNames.add("search_contacts");
    }
  }
  if (requested.includes("messages")) {
    if (/\b(read|show|list|search|find|check)\b.{0,35}\b(?:messages?|texts?|sms|imessages?)\b|\b(?:sms|imessage)\b.{0,35}\b(read|show|list|search|find|check)\b/i.test(value)) selectedNames.add("explain_message_history_limit");
    else if (/\b(send|compose|write|text)\b/i.test(value)) selectedNames.add("share_message_text");
    else if (/\bopen\b.{0,20}\bmessages?\b/i.test(value)) selectedNames.add("open_messages_app");
  }
  if (requested.includes("camera")) selectedNames.add(/\b(?:record|take)\b.{0,25}\b(?:a )?video\b/i.test(value) ? "record_camera_video" : "capture_camera_photo");
  if (requested.includes("audio")) selectedNames.add(/\b(?:stop|finish|end|save)\b.{0,25}\b(?:audio|voice memo|sound)?\s*recording\b/i.test(value) ? "stop_audio_recording" : "start_audio_recording");
  if (requested.includes("openapps")) selectedNames.add("open_supported_application");
  if (requested.includes("focustube")) selectedNames.add("open_focus_tube_page");
  if (requested.includes("screenrecord")) {
    if (/\b(screenshot|screen shot|take a picture of (?:this|the) screen)\b/i.test(value)) selectedNames.add("capture_app_screenshot");
    else selectedNames.add(/\b(stop|finish|end|save)\b.{0,25}\b(recording|capture)\b/i.test(value) ? "stop_app_screen_recording" : "start_app_screen_recording");
  }
  const fixedToolByConnector = {
    flashlight: ["set_flashlight"], steps: ["get_step_count"], location: ["get_current_location"],
    media: ["open_attachment_picker"], speech: ["read_latest_response"],
    notes: ["share_text_to_notes"], touchid: ["authenticate_with_touch_id"],
  };
  requested.forEach((connector) => (fixedToolByConnector[connector] || []).forEach((name) => selectedNames.add(name)));

  return toolsForEnabledConnectors(enabled).filter((tool) =>
    (requested.includes(tool.connector) || (tool.name === "search_contacts" && requested.includes("phone") && enabled.contacts)) && selectedNames.has(tool.name));
}

export function appToolsForRequest(text) {
  const value = String(text || "");
  const names = new Set();
  if (/\b(recent|previous|past|older|history|last)\b.{0,35}\b(chats?|conversations?)\b|\b(chats?|conversations?)\b.{0,35}\b(recent|previous|past|older|history)\b/i.test(value))
    names.add("list_recent_chats");
  if (/\b(memory|remember|remembered|what do you know about me)\b/i.test(value)) {
    names.add("list_agent_memory");
    if (/\b(remember|save|store|add|update)\b/i.test(value)) names.add("set_agent_memory");
    if (/\b(forget|delete|remove|clear)\b/i.test(value)) names.add("delete_agent_memory");
  }
  if (/\b(update|refresh|rewrite|revise|summari[sz]e|save)\b.{0,45}\b(profile|system prompt|summary|context|preferences|how i like)\b|\b(profile|system prompt|summary|context|preferences)\b.{0,45}\b(update|refresh|rewrite|revise|summari[sz]e)\b/i.test(value))
    names.add("update_profile_summary");
  if (/\b(decide|decision|choose between|help me choose|which (?:one|option)|yes or no|should i|is it better to|compare (?:these|the) options?)\b|\b(?:choose|pick|recommend)\b.{0,30}\b(?:option|between|or)\b/i.test(value))
    names.add("evaluate_decision");
  if (/\b(?:list|show|inspect|check|what|which|available)\b.{0,30}\bconnectors?\b|\bconnectors?\b.{0,30}\b(?:list|show|available|enabled|status)\b/i.test(value))
    names.add("list_connectors");
  if (/\b(?:ai studio|gemini|openrouter|model catalog|model list|model provider|rate limits?|quota|token limits?|api usage|credits?)\b/i.test(value)) {
    if (/\b(refresh|update|fetch|sync)\b.{0,35}\b(?:models?|catalog)|\b(?:models?|catalog)\b.{0,35}\b(?:refresh|update|fetch|sync)\b/i.test(value)) names.add("refresh_ai_catalog");
    else if (/\b(?:rate limits?|quota|usage|credits?|rpm|tpm|rpd|billing)\b/i.test(value)) names.add("get_ai_provider_limits");
    else names.add("list_ai_catalog");
  }
  if (/\b(?:enable|disable|turn on|turn off|switch on|switch off|activate|deactivate)\b.{0,45}\b(?:[\w -]+ )?connector\b|\bconnector\b.{0,35}\b(?:enable|disable|turn on|turn off|switch on|switch off|activate|deactivate)\b/i.test(value))
    names.add("set_connector_enabled");
  if (/\b(?:how many|count|number of|list|show|what|which)\b.{0,35}\b(?:tools?|actions?)\b|\b(?:tools?|actions?)\b.{0,35}\b(?:available|enabled|in (?:the|our) app|do we have|can you use)\b/i.test(value))
    names.add("list_connectors");
  if (/\b(system volume|volume on my iphone|calculator|system-wide screen recording|record other apps|open app|open application)\b/i.test(value) || /\b(low power mode|battery saver)\b.{0,35}\b(enable|disable|turn|switch|set)\b|\b(enable|disable|turn|switch|set)\b.{0,35}\b(low power mode|battery saver)\b/i.test(value))
    names.add("explain_unavailable_ios_control");
  if (!names.has("set_connector_enabled") && /\b(?:search|look up|browse|research)\b.{0,40}\b(?:the )?(?:web|internet|online|news)\b|\b(?:web search|search online|search the internet|browse the web|research online|research the web)\b|\b(?:latest|current|recent|today's)\b.{0,35}\b(?:news|price|weather|release|version|updates?)\b/i.test(value))
    names.add("search_web");
  return APP_AGENT_TOOLS.filter((tool) => names.has(tool.name));
}

export function isAgentToolRequest(text) {
  return isConnectorRequest(text) || appToolsForRequest(text).length > 0;
}

export function connectorForRequest(text) {
  return connectorsForRequest(text)[0] || null;
}
