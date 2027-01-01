import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  ActionSheetIOS,
  AppState,
  Animated,
  NativeEventEmitter,
  useWindowDimensions,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  NativeModules,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Switch,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { normalizeChats, normalizeMessages, titleForMessages } from "./history";
import { createBackup, parseBackup } from "./backup";
import { inlineParts, parseMarkdown } from "./markdown";
import { PROVIDERS, IMAGE_MODELS, SPEECH_MODELS, DECISION_MODELS, MODEL_CATEGORIES, readKeys, saveKeys, streamReply, runConnectorAgent, generateImageReply, evaluateDecision, searchWeb } from "./providers";
import { startLiveVoice } from "./live";
import { routeTransition } from "./navigation";
import { APP_AGENT_TOOLS, CONNECTOR_TOOLS, appToolsForRequest, isAgentToolRequest, isConnectorRequest, toolsForEnabledConnectors, toolsForRequest } from "./connectors";

const Native = NativeModules.PocketAudio;
const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const CONNECTOR_ITEMS = [
  { id: "flashlight", title: "Flashlight", api: "AVFoundation torch", detail: "Switch the rear LED on or off while Packet Agent is open.", state: "ready", pattern: /\b(flashlight|torch)\b/ },
  { id: "bluetooth", title: "Bluetooth", api: "No radio toggle API", detail: "This app does not control Bluetooth or connect to accessories. iOS exposes no app switch for the system radio.", state: "limited", pattern: /\bbluetooth\b/ },
  { id: "wifi", title: "Wi-Fi", api: "No radio toggle API", detail: "This app cannot switch Wi-Fi on or off. Joining a named network would need a separate explicit flow, which is not implemented.", state: "limited", pattern: /\bwi[ -]?fi\b/ },
  { id: "airplane", title: "Airplane Mode", api: "No public toggle API", detail: "Only the user can change this in Control Center or Settings.", state: "blocked", pattern: /\bairplane mode\b/ },
  { id: "dnd", title: "Do Not Disturb", api: "No iOS 12 control API", detail: "Only the user can change this in Control Center or Settings.", state: "blocked", pattern: /\b(do not disturb|dnd)\b/ },
  { id: "contacts", title: "Contacts", api: "Contacts framework", detail: "Search, create, update, and delete contacts after permission; deletion asks you to confirm.", state: "ready", pattern: /\bcontacts?\b/ },
  { id: "calendar", title: "Apple Calendar", api: "EventKit", detail: "List, create, update, and delete events after Calendar permission; deletions ask you to confirm.", state: "ready", pattern: /\b(calendar|event|meeting|appointment)\b/ },
  { id: "reminders", title: "Reminders", api: "EventKit", detail: "List, create, update, complete, and delete reminders after permission; deletions ask you to confirm.", state: "ready", pattern: /\b(reminder|reminders|todo|to-do)\b/ },
  { id: "steps", title: "Steps and motion", api: "Core Motion", detail: "Read cached step, distance, and floor totals after motion permission.", state: "ready", pattern: /\b(steps?|pedometer|walking distance|floors climbed)\b/ },
  { id: "health", title: "Health and sleep", api: "HealthKit", detail: "Requires a supported HealthKit signing capability and your permission; sleep data must already exist in Health.", state: "limited", pattern: /\b(health|sleep|heart rate|calories)\b/ },
  { id: "location", title: "Location", api: "Core Location", detail: "Read a one-time location after you grant permission.", state: "ready", pattern: /\b(location|where am i|my position)\b/ },
  { id: "media", title: "Photos and files", api: "Photos / Document Picker", detail: "Open the iOS attachment picker from a direct chat request.", state: "ready", pattern: /\b(photo|photos|image|file|files|document)\b/ },
  { id: "camera", title: "Camera", api: "UIImagePickerController + Photos", detail: "Capture a photo or video. Chat captures remain in the composer; Live can send a photo or sampled video frames for analysis; an explicit save request writes directly to Photos.", state: "ready", pattern: /\b(camera|take (?:a )?(?:photo|picture|video)|record (?:a )?video)\b/ },
  { id: "audio", title: "Audio recording", api: "AVAudioRecorder", detail: "Record microphone audio locally, then stop and add the file to the composer. The agent does not upload or send it automatically; standalone recording cannot start while Gemini Live is using the microphone.", state: "limited", pattern: /\b(audio recording|record audio|voice memo|audio recorder)\b/ },
  { id: "phone", title: "Phone and dialer", api: "tel: URL scheme", detail: "Open Phone for a user-confirmed call. iOS does not expose call history, Phone favorites, or voicemail contents to this app.", state: "limited", pattern: /\b(call|dial|voicemail|voicemails|recent calls|call history|phone favorites)\b/ },
  { id: "messages", title: "Messages", api: "iOS share sheet", detail: "Open Messages or hand user-approved text to the share sheet so the user can choose a recipient and tap Send. Existing SMS/iMessage history cannot be read by this app.", state: "limited", pattern: /\b(messages?|texts?|sms|imessages?)\b/ },
  { id: "websearch", title: "Web search", api: "Firecrawl + DuckDuckGo", detail: "Keyless Firecrawl provides general web search. DuckDuckGo Instant Answers is a narrower fallback for direct facts and topic summaries; it is not a full search-results API.", state: "limited", pattern: /\b(web search|search the web|search online|search the internet|browse the web|research the web|research online|latest news|current news|recent news)\b/ },
  { id: "speech", title: "Speech", api: "Speech / AVFoundation", detail: "Voice typing and read-aloud are available in the app.", state: "ready", pattern: /\b(dictate|transcribe|read aloud|speak this|text to speech)\b/ },
  { id: "notifications", title: "App notifications", api: "UserNotifications", detail: "Schedule or cancel Packet Agent notifications after permission.", state: "ready", pattern: /\b(notification|wake me)\b/ },
  { id: "weather", title: "Weather", api: "Third-party weather service", detail: "Apple WeatherKit is unavailable on iOS 12; an external service would be needed.", state: "unavailable", pattern: /\b(weather|forecast|temperature outside)\b/ },
  { id: "notes", title: "Apple Notes", api: "iOS Share Sheet", detail: "Text can be shared to Notes for you to save; no direct Notes database API exists.", state: "limited", pattern: /\b(apple notes|notes app|save.*note|create.*note)\b/ },
  { id: "calculator", title: "Calculator", api: "No public iOS 12 app-launch API", detail: "Packet Agent can answer calculations in chat, but iOS 12 does not provide a supported way to open or control Apple Calculator.", state: "unavailable", pattern: /\bcalculator\b/ },
  { id: "touchid", title: "Touch ID", api: "Local Authentication", detail: "Request Touch ID authentication; the app never receives fingerprint data.", state: "ready", pattern: /\b(touch ?id|fingerprint|authenticate me)\b/ },
  { id: "github", title: "GitHub", api: "GitHub REST API + personal access token", detail: "List your repositories and issues, and create an issue after confirmation. The token is checked and stored in iOS Keychain; GitHub permissions still depend on the token you provide.", state: "ready", pattern: /\b(github|git hub|repositories|repository|pull requests?|issues?)\b/ },
  { id: "device", title: "Device controls", api: "UIKit / AVAudioSession", detail: "Read battery, brightness, Low Power Mode, and system volume; change screen brightness and Packet Agent Live playback gain or microphone mute. iOS keeps system volume and Low Power Mode switches under user control.", state: "limited", pattern: /\b(battery|brightness|screen brightness|low power mode|live audio|agent volume|voice volume|audio volume|system volume|iphone volume|device volume|microphone|mic)\b/ },
  { id: "clock", title: "Clock", api: "UserNotifications + local stopwatch", detail: "Start, list, update, and cancel Packet Agent notification timers; run a saved Packet Agent stopwatch. iOS 12 does not let third-party apps manage Apple Clock alarms, stopwatch, or bedtime.", state: "limited", pattern: /\b(clock|alarm|stopwatch|bedtime|timer|countdown)\b/ },
  { id: "focustube", title: "Focus Tube", api: "iOS page handoff", detail: "Open a selected Focus Tube page on this iPhone. Page handoff does not read app data or change settings.", state: "limited", pattern: /\bfocus\s*tube\b|\bfocustube\b/ },
  { id: "openapps", title: "Open apps", api: "Public iOS URL schemes", detail: "Open Safari, Maps, or Mail. iOS does not expose a general installed-app launcher; Calculator is not supported by a public iOS 12 URL scheme.", state: "limited", pattern: /\bopen\s+(?:the\s+)?(?:safari|maps|mail)\b/ },
  { id: "screenrecord", title: "Screen tools", api: "ReplayKit", detail: "Capture or record Packet Agent's own screen. iOS does not let the app record other apps.", state: "limited", pattern: /\b(screen recording|record my screen|record this app|screen capture|screenshot|take a screen shot)\b/ },
];
const DEFAULT_CONNECTORS = CONNECTOR_ITEMS.reduce((result, item) => {
  result[item.id] = !["github", "calculator"].includes(item.id);
  return result;
}, {});
const CONNECTOR_DISPLAY_ORDER = [
  "flashlight", "calendar", "reminders", "notes", "websearch", "camera", "calculator",
  "contacts", "messages", "media", "location", "steps", "health", "speech", "audio", "phone", "notifications",
  "clock", "device", "touchid", "github", "bluetooth", "wifi", "airplane", "dnd", "weather",
  "focustube", "openapps", "screenrecord",
];
const CONNECTOR_GLYPHS = {
  flashlight: "✦", calendar: "▦", reminders: "☷", notes: "▤", websearch: "⌕", camera: "◉",
  calculator: "▦", contacts: "◉", messages: "▱", media: "▤", location: "⌖", steps: "⌁",
  health: "♡", speech: "◖", notifications: "♧", clock: "◷", device: "◉", touchid: "◉",
  github: "⌘", bluetooth: "ᛒ", wifi: "⌁", airplane: "✈", dnd: "◉", weather: "☼",
  focustube: "▷", openapps: "↗", screenrecord: "▣",
};
const defaults = {
  provider: "gemini",
  model: "gemini-3.8-flash",
  defaultProvider: "gemini",
  defaultModel: "gemini-3.8-flash",
  imageModel: "gemini-nano-banana-3",
  speechModel: "gemini-3.8-live",
  decisionModel: "gemini-decision-2",
  theme: "dark",
  systemPrompt: "",
  appWideMemory: "",
  memory: [],
  startupMode: "default",
  floatingVoice: false,
  keyCooldownDays: { llm: 2, decision: 2, image: 2, live: 2 },
  connectors: DEFAULT_CONNECTORS,
  activeTimers: [],
  webSearchProviders: { firecrawl: true, duckduckgo: true },
  connectorSettingsVersion: 2,
};

const normalizeSettings = (raw = {}) => {
  const saved = raw && typeof raw === "object" ? raw : {};
  const merged = { ...defaults, ...saved };
  const provider = PROVIDERS[merged.provider] ? merged.provider : defaults.provider;
  const activeModel = PROVIDERS[provider].models.some(
    (model) => model.id === merged.model
  )
    ? merged.model
    : PROVIDERS[provider].models[0].id;
  const defaultProvider = PROVIDERS[saved.defaultProvider]
    ? saved.defaultProvider
    : provider;
  const requestedDefaultModel = saved.defaultModel ||
    (defaultProvider === provider ? activeModel : "");
  const defaultModel = PROVIDERS[defaultProvider].models.some(
    (model) => model.id === requestedDefaultModel
  )
    ? requestedDefaultModel
    : PROVIDERS[defaultProvider].models[0].id;
  const imageModel = IMAGE_MODELS.some((model) => model.id === saved.imageModel)
    ? saved.imageModel
    : defaults.imageModel;
  const speechModel = SPEECH_MODELS.some((model) => model.id === saved.speechModel)
    ? saved.speechModel
    : defaults.speechModel;
  const decisionModel = DECISION_MODELS.some((model) => model.id === saved.decisionModel)
    ? saved.decisionModel
    : defaults.decisionModel;
  const memory = (Array.isArray(saved.memory) ? saved.memory : [])
    .slice(0, 50)
    .map((entry) => ({
      key: String(entry?.key || "").trim().slice(0, 80),
      value: String(entry?.value || "").trim().slice(0, 500),
      updated: Number(entry?.updated || 0),
    }))
    .filter((entry) => entry.key && entry.value);
  const startupMode = ["default", "images", "live"].includes(saved.startupMode)
    ? saved.startupMode
    : "default";
  return {
    ...merged,
    connectors: saved.connectorSettingsVersion === 2
      ? {
        ...DEFAULT_CONNECTORS,
        ...(saved.connectors || {}),
        clock: typeof saved.connectors?.clock === "boolean" ? saved.connectors.clock : saved.connectors?.timer !== false,
      }
      : { ...DEFAULT_CONNECTORS },
    webSearchProviders: {
      firecrawl: saved.webSearchProviders?.firecrawl !== false,
      duckduckgo: saved.webSearchProviders?.duckduckgo !== false,
    },
    connectorSettingsVersion: 2,
    provider,
    model: activeModel,
    defaultProvider,
    defaultModel,
    imageModel,
    speechModel,
    decisionModel,
    appWideMemory: String(saved.appWideMemory || "").slice(0, 6000),
    keyCooldownDays: ["llm", "decision", "image", "live"].reduce((result, category) => {
      const value = Number(saved.keyCooldownDays?.[category]);
      result[category] = Number.isFinite(value) ? Math.max(1, Math.min(30, Math.round(value))) : 2;
      return result;
    }, {}),
    memory,
    activeTimers: (Array.isArray(saved.activeTimers) ? saved.activeTimers : [])
      .filter((timer) => timer && typeof timer.identifier === "string")
      .slice(-20)
      .map((timer) => ({ identifier: timer.identifier, label: String(timer.label || "Timer").slice(0, 100), fireDate: String(timer.fireDate || "") })),
    appStopwatchStartedAt: Number(saved.appStopwatchStartedAt) > 0 ? Number(saved.appStopwatchStartedAt) : 0,
    startupMode,
  };
};

const memoryPrompt = (items) => {
  const entries = (Array.isArray(items) ? items : [])
    .filter((item) => item && item.key && item.value)
    .map((item) => `- ${item.key}: ${item.value}`);
  return entries.length
    ? `User-approved app-wide memory (use as context; do not claim a fact beyond these saved entries):\n${entries.join("\n")}`
    : "";
};

const appWideMemoryPrompt = (value) => {
  const memory = String(value || "").trim();
  return memory ? `User-provided app-wide memory:\n${memory}` : "";
};

function App() {
  const { width: screenWidth } = useWindowDimensions();
  const [chats, setChats] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [page, setPage] = useState("Home");
  const [settingsSection, setSettingsSection] = useState("");
  const [settings, setSettings] = useState(defaults);
  const [keyCooldowns, setKeyCooldowns] = useState({});
  const [keyRoutingLoaded, setKeyRoutingLoaded] = useState(false);
  const [keyProvider, setKeyProvider] = useState("gemini");
  const [decisionType, setDecisionType] = useState("choice");
  const [decisionInput, setDecisionInput] = useState("");
  const [decisionQuestion, setDecisionQuestion] = useState("");
  const [decisionOptions, setDecisionOptions] = useState([]);
  const [decisionOptionDraft, setDecisionOptionDraft] = useState("");
  const [decisionAttachments, setDecisionAttachments] = useState([]);
  const [decisionResult, setDecisionResult] = useState(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [keys, setKeys] = useState({ gemini: [], openrouter: [] });
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [audioRecording, setAudioRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState("");
  const [incognito, setIncognito] = useState(false);
  const [editIndex, setEditIndex] = useState(-1);
  const [keyDraft, setKeyDraft] = useState("");
  const [githubTokenDraft, setGithubTokenDraft] = useState("");
  const [githubCredentialModal, setGithubCredentialModal] = useState(false);
  const [githubCredentialBusy, setGithubCredentialBusy] = useState(false);
  const [voice, setVoice] = useState(false);
  const [voiceSpeaker, setVoiceSpeaker] = useState(true);
  const [voiceDebugExpanded, setVoiceDebugExpanded] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("Connecting to Gemini Live…");
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceDiagnostics, setVoiceDiagnostics] = useState({ sentAudioFrames: 0, receivedServerMessages: 0, responseLatencyMs: null, native: null });
  const [speakingKey, setSpeakingKey] = useState(null);
  const [toast, setToast] = useState(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [keyboardDictationHint, setKeyboardDictationHint] = useState(false);
  const [expandedActivity, setExpandedActivity] = useState({});
  const voiceSession = useRef(null);
  const voiceStartup = useRef(null);
  const voiceTranscriptRef = useRef([]);
  const voiceActivityRef = useRef([]);
  const voiceSpeakerRef = useRef(true);
  const startupHandled = useRef(false);
  const appStateRef = useRef(AppState.currentState || "active");
  const messagesRef = useRef(messages);
  const chatsRef = useRef(chats);
  const providerKeysRef = useRef(keys);
  const activeRef = useRef(activeId);
  const speakingKeyRef = useRef(null);
  const drawerX = useRef(new Animated.Value(-screenWidth)).current;
  const drawerWidthRef = useRef(screenWidth);
  const drawerOpenRef = useRef(drawer);
  drawerWidthRef.current = screenWidth;
  drawerOpenRef.current = drawer;
  const streamController = useRef(null);
  const toastTimer = useRef(null);
  const tableTouch = useRef(false);
  const focusedInputTarget = useRef(null);
  const composerInputRef = useRef(null);
  const floatingStart = useRef({ x: 0, y: 0 });
  const bodyScrollRef = useRef(null);
  const awayFromBottom = useRef(false);
  const jumpHideTimer = useRef(null);
  messagesRef.current = messages;
  chatsRef.current = chats;
  providerKeysRef.current = keys;
  activeRef.current = activeId;
  speakingKeyRef.current = speakingKey;

  const navigate = (target) => {
    const transition = routeTransition(page, target);
    const next = transition.name;
    if (transition.changed) stopReadAloud();
    if (next !== "Settings") setSettingsSection("");
    setMenu("");
    setPage(next);
  };

  const stopReadAloud = () => {
    Native?.stopSpeaking?.();
    speakingKeyRef.current = null;
    setSpeakingKey(null);
  };
  const showToast = (message, kind = "info") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ message: String(message || ""), kind });
    toastTimer.current = setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, 3000);
  };
  const recordKeyCooldown = ({ id, until, category }) => {
    setKeyCooldowns((previous) => ({ ...previous, [id]: until }));
    const days = settings.keyCooldownDays?.[category] || 2;
    showToast(`This ${category} API key is paused for ${days} days after a rate limit.`, "info");
  };
  const providerRoutingOptions = {
    keyCooldowns,
    keyCooldownDays: settings.keyCooldownDays,
    onKeyCooldown: recordKeyCooldown,
  };

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (jumpHideTimer.current) clearTimeout(jumpHideTimer.current);
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () =>
      setKeyboardVisible(true)
    );
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardVisible(false);
      setKeyboardDictationHint(false);
      focusedInputTarget.current = null;
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const trackInputFocus = (event) => {
    focusedInputTarget.current = event?.nativeEvent?.target ?? null;
  };
  const dismissKeyboardOutsideInput = (event) => {
    if (!keyboardVisible) return;
    const target = event?.nativeEvent?.target;
    if (target != null && target === focusedInputTarget.current) return;
    focusedInputTarget.current = null;
    Keyboard.dismiss();
  };
  const openKeyboardDictation = () => {
    if (voice || voiceStartup.current || voiceSession.current) {
      showToast("End Gemini Live before opening the keyboard.");
      return;
    }
    setKeyboardDictationHint(true);
    const focusComposer = () => composerInputRef.current?.focus?.();
    if (page !== "Home" && page !== "Images") {
      navigate("Home");
      setTimeout(focusComposer, 180);
    } else {
      focusComposer();
    }
  };
  const openFloatingDictation = () => {
    openKeyboardDictation();
  };

  useEffect(() => {
    let alive = true;
    let launchTimer = null;
    const handleVoiceLink = (url) => {
      if (url === "pocketchat://voice-typing") {
        navigate("Home");
        Keyboard.dismiss();
        launchTimer = setTimeout(() => {
          if (alive) openKeyboardDictation();
        }, 500);
        return;
      }
    };
    Linking.getInitialURL().then(handleVoiceLink).catch(() => {});
    const subscription = Linking.addEventListener("url", ({ url }) =>
      handleVoiceLink(url)
    );
    return () => {
      alive = false;
      if (launchTimer) clearTimeout(launchTimer);
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    awayFromBottom.current = false;
    setShowJumpToLatest(false);
    if (jumpHideTimer.current) clearTimeout(jumpHideTimer.current);
  }, [activeId, page]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const raw =
          Native && Native.readAppState ? await Native.readAppState() : null;
        const saved = raw ? JSON.parse(raw) : {};
        if (!alive) return;
        const restoredChats = normalizeChats(saved.chats);
        const restoredSettings = normalizeSettings(saved.settings || {});
        setChats(restoredChats);
        setSettings(restoredSettings);
        const record = restoredChats.find((item) => item.id === saved.activeId);
        if (record) {
          setActiveId(record.id);
          setMessages(record.messages);
          navigate(record.page);
        }
      } catch (_) {}
      try {
        const routingRaw = Native && Native.readProviderRouting ? await Native.readProviderRouting() : null;
        const routingSaved = routingRaw ? JSON.parse(routingRaw) : {};
        if (alive && routingSaved && typeof routingSaved === "object") {
          setKeyCooldowns(Object.keys(routingSaved).reduce((result, id) => {
            const until = Number(routingSaved[id]);
            if (Number.isFinite(until) && until > Date.now()) result[id] = until;
            return result;
          }, {}));
        }
      } catch (_) {} finally {
        if (alive) setKeyRoutingLoaded(true);
      }
      try {
        const [gemini, openrouter, github] = await Promise.all([
          readKeys("gemini"),
          readKeys("openrouter"),
          readKeys("github"),
        ]);
        if (alive) setKeys({ gemini, openrouter, github });
      } catch (_) {}
      if (alive) {
        setLoaded(true);
      }
    })();
    return () => {
      alive = false;
      if (streamController.current) streamController.current.navigationCancelled = true;
      streamController.current?.abort();
      voiceStartup.current?.abort();
      voiceSession.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!loaded || incognito || !Native || !Native.writeAppState) return;
    const timer = setTimeout(
      () =>
        Native.writeAppState(
          JSON.stringify({ chats, activeId, settings })
        ).catch(() => {}),
      260
    );
    return () => clearTimeout(timer);
  }, [loaded, chats, activeId, settings, incognito]);

  useEffect(() => {
    if (!loaded || !keyRoutingLoaded || !Native || !Native.writeProviderRouting) return;
    Native.writeProviderRouting(JSON.stringify(keyCooldowns)).catch(() => {});
  }, [loaded, keyRoutingLoaded, keyCooldowns]);

  useEffect(() => {
    if (!voice || !Native) return undefined;
    const audioEvents = new NativeEventEmitter(Native);
    const sub = audioEvents.addListener("PocketAudioFrame", (frame) =>
      setAudioLevel(Number(frame.level) || 0)
    );
    return () => sub.remove();
  }, [voice]);

  // Speech belongs to the currently visible conversation. Stop the synthesizer
  // as soon as the user changes chats or leaves the chat page.
  useEffect(() => {
    stopReadAloud();
  }, [activeId, page]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        stopReadAloud();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!Native) return undefined;
    const audioEvents = new NativeEventEmitter(Native);
    const sub = audioEvents.addListener("PocketSpeechFinished", () => {
      speakingKeyRef.current = null;
      setSpeakingKey(null);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!Native) return undefined;
    const audioEvents = new NativeEventEmitter(Native);
    const sub = audioEvents.addListener("PocketAudioRecordingFinished", (recording) => {
      setAudioRecording(false);
      if (recording?.uri) {
        setAttachments((previous) => [...previous, recording].slice(0, 5));
        showToast("Audio recording added to the composer", "success");
      }
    });
    return () => sub.remove();
  }, []);

  const light = settings.theme === "light";
  const theme = useMemo(() => (light ? palette.light : palette.dark), [light]);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const currentProvider = PROVIDERS[settings.provider] || PROVIDERS.gemini;
  const currentModel = page === "Images"
    ? IMAGE_MODELS.find((model) => model.id === settings.imageModel) || IMAGE_MODELS[0]
    : page === "Decision"
    ? DECISION_MODELS.find((model) => model.id === settings.decisionModel) || DECISION_MODELS[0]
    : currentProvider.models.find((model) => model.id === settings.model) || currentProvider.models[0];
  const toggleTheme = () =>
    setSettings((previous) => ({
      ...previous,
      theme: previous.theme === "light" ? "dark" : "light",
    }));
  const startChatSearch = () => {
    setSearch("");
    setSearching(true);
    setMenu("");
  };
  const stopChatSearch = () => {
    setSearch("");
    setSearching(false);
  };
  useEffect(() => {
    if (!drawerOpenRef.current) drawerX.setValue(-screenWidth);
  }, [drawerX, screenWidth]);
  const searchTerm = search.trim().toLowerCase();
  const visibleChats = chats
    .filter(
      (chat) =>
        !searchTerm ||
        chat.title.toLowerCase().includes(searchTerm) ||
        chat.messages.some((item) =>
          item.text.toLowerCase().includes(searchTerm)
        )
    )
    .filter((chat) => chat.id !== activeId || messages.length > 0);

  const persistConversation = (id, next, targetPage) => {
    if (!id || incognito) return;
    const previous = chatsRef.current;
    const prior = previous.find((chat) => chat.id === id);
    const title =
      prior && prior.title !== "New chat"
        ? prior.title
        : titleForMessages(next);
    const updated = {
      id,
      title,
      page: targetPage === "Images" ? "Images" : "Home",
      ...(targetPage === "Images" ? { imageModel: settings.imageModel } : {}),
      pinned: !!(prior && prior.pinned),
      updated: Date.now(),
      messages: normalizeMessages(next),
    };
    const nextChats = [updated, ...previous.filter((chat) => chat.id !== id)].slice(0, 24);
    chatsRef.current = nextChats;
    setChats(nextChats);
  };
  const changeMessages = (next, targetPage = page) => {
    setMessages(next);
    messagesRef.current = next;
    persistConversation(activeRef.current, next, targetPage);
  };
  const beginNewChat = (targetPage = "Home") => {
    stopReadAloud();
    if (streamController.current) streamController.current.navigationCancelled = true;
    streamController.current?.abort();
    setMessages([]);
    messagesRef.current = [];
    setSettings((previous) => {
      const provider = PROVIDERS[previous.defaultProvider]
        ? previous.defaultProvider
        : defaults.defaultProvider;
      const model = PROVIDERS[provider].models.some(
        (item) => item.id === previous.defaultModel
      )
        ? previous.defaultModel
        : PROVIDERS[provider].models[0].id;
      return { ...previous, provider, model };
    });
    setActiveId(null);
    activeRef.current = null;
    setDraft("");
    setAttachments([]);
    setEditIndex(-1);
    setIncognito(false);
    navigate(targetPage === "Images" ? "Images" : "Home");
    awayFromBottom.current = false;
    setShowJumpToLatest(false);
    setDrawer(false);
  };
  const chooseChat = (chat) => {
    stopReadAloud();
    if (streamController.current) streamController.current.navigationCancelled = true;
    streamController.current?.abort();
    setMessages(chat.messages || []);
    messagesRef.current = chat.messages || [];
    setActiveId(chat.id);
    activeRef.current = chat.id;
    navigate(chat.page || "Home");
    if (chat.page === "Images" && chat.imageModel)
      setSettings((previous) => ({ ...previous, imageModel: chat.imageModel }));
    awayFromBottom.current = false;
    setShowJumpToLatest(false);
    setIncognito(false);
    setDrawer(false);
    setDraft("");
    setAttachments([]);
  };
  const handleDisabledConnectorRequest = (rawText) => {
    const text = String(rawText || "").toLowerCase();
    if (appToolsForRequest(rawText).some((tool) => tool.name === "set_connector_enabled")) return null;
    if (appToolsForRequest(rawText).some((tool) => tool.name === "search_web") && !settings.connectors?.websearch)
      return "Web search is turned off in More → Connectors. No web request was sent.";
    const connectors = CONNECTOR_ITEMS.filter((item) => item.pattern.test(text));
    if (!connectors.length) return null;
    const asksForAction = /\b(turn|switch|enable|disable|activate|deactivate|toggle|set|put|create|add|update|delete|remove|complete|schedule|read|show|get|check|count|find|search|open|save|transcribe|dictate|tell me|list|how many)\b/.test(text) || /\b(turn|switch)\s+(it|that)\s+(on|off)\b/.test(text);
    if (!asksForAction) return null;
    const disabled = connectors.find((item) => !settings.connectors?.[item.id]);
    if (disabled)
      return `${disabled.title} connector is off. No iOS action was attempted. Turn it on in More → Connectors if you want the agent to use it.`;
    return null;
  };
  const handleUnavailableConnectorRequest = (rawText) => {
    const text = String(rawText || "").toLowerCase();
    if (appToolsForRequest(rawText).some((tool) => tool.name === "set_connector_enabled")) return null;
    const changesSystemControl = /\b(turn|switch|enable|disable|activate|deactivate|toggle|set|put)\b/.test(text);
    const asksSystemState = /\b(status|state|is it on|is it off|turned on|turned off|enabled|disabled|connected)\b/.test(text);
    if ((changesSystemControl || asksSystemState) && /\bbluetooth\b/.test(text))
      return "No action was taken. This iOS 12 app has no Bluetooth radio toggle or accessory connection tool, so it cannot read or change Bluetooth state. Use Control Center or Settings to check or change it.";
    if ((changesSystemControl || asksSystemState) && /\bwi[ -]?fi\b/.test(text))
      return "No action was taken. This app cannot read or switch Wi-Fi radio state. Use Control Center or Settings to check or change it.";
    if ((changesSystemControl || asksSystemState) && /\bairplane mode\b/.test(text))
      return "No action was taken. iOS does not let third-party apps read or change Airplane Mode state. Use Control Center or Settings.";
    if ((changesSystemControl || asksSystemState) && /\b(do not disturb|dnd|focus mode)\b/.test(text))
      return "No action was taken. iOS 12 does not let this app read or change Do Not Disturb state. Use Control Center or Settings.";
    if (/\b(weather|forecast|temperature outside)\b/.test(text))
      return "Weather is not connected in this build. WeatherKit does not support iOS 12, and no external weather service is configured.";
    if (/\b(health|healthkit|sleep data|sleep tracking|heart rate|calories)\b/.test(text))
      return "Health data is not connected in this build. HealthKit needs an app entitlement in the signing profile and user permission; this build does not include that capability.";
    return null;
  };
  const confirmConnectorDeletion = (title) => new Promise((resolve) => {
    Alert.alert(
      `Delete ${title}?`,
      "This action changes data in the selected Apple app and cannot be undone.",
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Delete", style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
  const confirmMemoryDeletion = (key) => new Promise((resolve) => {
    Alert.alert(
      "Forget saved memory?",
      `Remove “${key}” from this app's memory?`,
      [
        { text: "Keep", style: "cancel", onPress: () => resolve(false) },
        { text: "Forget", style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
  const confirmGitHubIssueCreation = (owner, repo, title) => new Promise((resolve) => {
    Alert.alert(
      "Create GitHub issue?",
      `Create “${title}” in ${owner}/${repo}? This will write to your GitHub account.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Create issue", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
  const saveGitHubCredential = async () => {
    const token = githubTokenDraft.trim();
    if (!token) {
      showToast("Enter a GitHub personal access token", "error");
      return;
    }
    setGithubCredentialBusy(true);
    try {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      if (!response.ok) {
        const message = response.status === 401
          ? "GitHub did not accept this token. Check it and try again."
          : response.status === 403
            ? "GitHub denied this token. Check its repository permissions or rate limit."
            : `GitHub could not verify this token (HTTP ${response.status}).`;
        throw new Error(message);
      }
      await saveKeys("github", [token]);
      setKeys((previous) => ({ ...previous, github: [token] }));
      setSettings((previous) => ({ ...previous, connectors: { ...(previous.connectors || {}), github: true } }));
      setGithubTokenDraft("");
      setGithubCredentialModal(false);
      showToast("GitHub connected. Token saved in iOS Keychain.", "success");
    } catch (error) {
      showToast(error.message || "Could not connect GitHub", "error");
    } finally {
      setGithubCredentialBusy(false);
    }
  };
  const requestGitHub = async (token, path, options = {}, signal) => {
    const response = await fetch(`https://api.github.com${path}`, {
      ...options,
      signal,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.headers || {}),
      },
    });
    const raw = await response.text();
    let payload = null;
    try { payload = raw ? JSON.parse(raw) : null; } catch (_) {}
    if (!response.ok) {
      if (response.status === 401) throw new Error("GitHub rejected the saved token. Update it in More → Connectors.");
      if (response.status === 403) throw new Error("GitHub denied this request. Check token permissions or GitHub rate limits.");
      if (response.status === 404) throw new Error("GitHub could not find that repository, or this token cannot access it.");
      throw new Error(`GitHub request failed (HTTP ${response.status}).`);
    }
    return payload;
  };
  const stopLocalAudioRecording = async () => {
    if (!Native?.stopAudioRecording) throw new Error("Audio recording is unavailable in this build.");
    const recording = await Native.stopAudioRecording();
    setAudioRecording(false);
    if (recording?.uri) {
      setAttachments((previous) => {
        const combined = [...previous, recording];
        if (combined.length > 5) showToast("Up to 5 attachments per message", "info");
        return combined.slice(0, 5);
      });
      return true;
    }
    return false;
  };
  const executeConnectorCall = async (call, signal, context = {}) => {
    const args = call.arguments || {};
    const name = call.name;
    const toolDefinition = [...APP_AGENT_TOOLS, ...CONNECTOR_TOOLS].find((tool) => tool.name === name);
    if (!toolDefinition) throw new Error("The model requested a tool that this app does not expose.");
    if (toolDefinition.connector !== "app" && !settings.connectors?.[toolDefinition.connector])
      throw new Error(`${toolDefinition.connector} connector is off. No iOS action was attempted.`);
    if (name === "list_recent_chats") {
      const records = chatsRef.current.slice(0, 24).map((chat) => {
        const latestUser = [...(chat.messages || [])].reverse().find((item) => item.role === "user");
        const latestAssistant = [...(chat.messages || [])].reverse().find((item) => item.role === "assistant");
        return {
          title: chat.title,
          page: chat.page || "Home",
          updated: chat.updated ? new Date(chat.updated).toISOString() : "unknown",
          messageCount: (chat.messages || []).length,
          latestUserMessage: String(latestUser?.text || "").slice(0, 180),
          latestAssistantReply: String(latestAssistant?.text || "").slice(0, 180),
        };
      });
      return JSON.stringify({ count: records.length, chats: records });
    }
    if (name === "list_agent_memory")
      return JSON.stringify({ memory: settings.memory || [] });
    if (name === "set_agent_memory") {
      const key = String(args.key || "").trim().slice(0, 80);
      const value = String(args.value || "").trim().slice(0, 500);
      if (!key || !value) throw new Error("Memory needs both a short key and a value.");
      setSettings((previous) => {
        const entries = Array.isArray(previous.memory) ? previous.memory : [];
        const existing = entries.findIndex((item) => String(item.key).toLowerCase() === key.toLowerCase());
        const next = entries.filter((_, index) => index !== existing);
        next.unshift({ key, value, updated: Date.now() });
        return { ...previous, memory: next.slice(0, 50) };
      });
      return JSON.stringify({ saved: true, key, value });
    }
    if (name === "delete_agent_memory") {
      const key = String(args.key || "").trim();
      const exists = (settings.memory || []).some((item) => String(item.key).toLowerCase() === key.toLowerCase());
      if (!exists) return `No saved memory item has the key “${key}”.`;
      if (!(await confirmMemoryDeletion(key))) return "Cancelled. The memory item was kept.";
      setSettings((previous) => ({
        ...previous,
        memory: (previous.memory || []).filter((item) => String(item.key).toLowerCase() !== key.toLowerCase()),
      }));
      return `Forgot the saved memory item “${key}”.`;
    }
    if (name === "update_profile_summary") {
      const summary = String(args.summary || "").trim().slice(0, 6000);
      if (!summary) throw new Error("The updated profile summary cannot be empty.");
      setSettings((previous) => ({ ...previous, systemPrompt: summary }));
      return "Updated the saved system prompt/profile summary for future chats.";
    }
    if (name === "evaluate_decision") {
      const result = await evaluateDecision({
        model: settings.decisionModel,
        keys: providerKeysRef.current.gemini,
        input: String(args.input || "").trim(),
        question: String(args.question || "").trim(),
        type: args.type === "choice" ? "choice" : "noul",
        options: Array.isArray(args.options) ? args.options : [],
        attachments: [],
        ...providerRoutingOptions,
      });
      return JSON.stringify({ model: result.model, type: result.type, answer: result.answer });
    }
    if (name === "list_connectors") {
      const availableTools = [
        ...APP_AGENT_TOOLS.filter((tool) => tool.connector === "app"),
        ...APP_AGENT_TOOLS.filter((tool) => tool.connector !== "app" && settings.connectors?.[tool.connector]),
        ...CONNECTOR_TOOLS.filter((tool) => settings.connectors?.[tool.connector]),
      ];
      const connectors = CONNECTOR_ITEMS.map((item) => ({
        id: item.id,
        name: item.title,
        enabled: !!settings.connectors?.[item.id],
        support: item.state,
        api: item.api,
        detail: item.detail,
        tools: [...CONNECTOR_TOOLS, ...APP_AGENT_TOOLS].filter((tool) => tool.connector === item.id).map((tool) => tool.name),
      }));
      return JSON.stringify({
        availableToolCount: availableTools.length,
        availableTools: availableTools.map((tool) => ({ name: tool.name, connector: tool.connector, description: tool.description })),
        connectors,
        webSearchProviders: {
          Firecrawl: settings.webSearchProviders?.firecrawl !== false,
          "DuckDuckGo Instant Answers": settings.webSearchProviders?.duckduckgo !== false,
          note: "DuckDuckGo Instant Answers is not a full web-results API.",
        },
        note: "Enabled is the app's agent-tool switch. It does not grant iOS permission or bypass platform limitations.",
      });
    }
    if (name === "set_connector_enabled") {
      const connectorId = String(args.connector_id || "").trim();
      const item = CONNECTOR_ITEMS.find((entry) => entry.id === connectorId);
      if (!item) throw new Error("Unknown connector. List connectors to see supported IDs.");
      const enabled = !!args.enabled;
      if (connectorId === "github" && enabled && !providerKeysRef.current.github?.length)
        throw new Error("Add and verify a GitHub personal access token in More → Connectors before enabling GitHub.");
      setSettings((previous) => ({
        ...previous,
        connectors: { ...(previous.connectors || {}), [connectorId]: enabled },
      }));
      showToast(`${item.title} agent tool ${enabled ? "enabled" : "disabled"}`, "success");
      return JSON.stringify({ connector: item.title, enabled, support: item.state, detail: item.detail });
    }
    if (name === "search_web") {
      const result = await searchWeb(String(args.query || ""), signal, settings.webSearchProviders);
      return JSON.stringify(result);
    }
    if (name === "explain_unavailable_ios_control") {
      return `No action was taken. iOS 12 does not provide this app a supported way to ${String(args.feature || "control that system feature")}. System volume can be changed by the user with iPhone buttons or an MPVolumeView control; Low Power Mode and system-wide screen recording must be operated by the user. Packet Agent cannot launch arbitrary apps or the built-in Calculator.`;
    }
    if (name === "get_battery_status") {
      if (!Native?.getBatteryStatus) throw new Error("Battery status is unavailable in this build.");
      return JSON.stringify(await Native.getBatteryStatus());
    }
    if (name === "get_low_power_mode") {
      if (!Native?.getLowPowerMode) throw new Error("Low Power Mode status is unavailable in this build.");
      return JSON.stringify(await Native.getLowPowerMode());
    }
    if (name === "get_system_volume") {
      if (!Native?.getSystemVolume) throw new Error("System volume status is unavailable in this build.");
      return JSON.stringify(await Native.getSystemVolume());
    }
    if (name === "open_supported_application") {
      const app = String(args.app || "").toLowerCase();
      if (!["safari", "maps", "mail"].includes(app)) throw new Error("This app launcher supports Safari, Maps, and Mail only. Use the Messages connector to open Messages.");
      if (!Native?.openSupportedApplication) throw new Error("App launching is unavailable in this build.");
      return JSON.stringify(await Native.openSupportedApplication(app));
    }
    if (name === "open_focus_tube_page") {
      const page = String(args.page || "");
      const pagePaths = {
        usage_limits: "usage",
        history: "history",
        youtube_connection: "youtube",
        shorts_management: "shorts",
        video_management: "video",
        link_management: "links",
        backup_restore: "backup",
      };
      const path = pagePaths[page];
      if (!path) throw new Error("Choose a Focus Tube page to open.");
      const url = `focustube://settings/${path}`;
      try {
        const canOpenFocusTube = await Linking.canOpenURL(url);
        if (!canOpenFocusTube) throw new Error("Focus Tube is not installed or does not register its focustube:// link.");
        await Linking.openURL(url);
      } catch (error) {
        throw new Error(error?.message || "Could not open Focus Tube. Check that it is installed on this iPhone.");
      }
      const pageNames = {
        usage_limits: "Usage Limits",
        history: "History",
        youtube_connection: "YouTube Connection",
        shorts_management: "Shorts Management",
        video_management: "Video Management",
        link_management: "Link Management",
        backup_restore: "Backup and Restore",
      };
      return `Opened Focus Tube ${pageNames[page]}. No settings were changed.`;
    }
    if (name === "open_messages_app") {
      if (!Native?.openSupportedApplication) throw new Error("Messages is unavailable in this build.");
      return JSON.stringify(await Native.openSupportedApplication("messages"));
    }
    if (name === "place_phone_call") {
      const phoneNumber = String(args.phone_number || "").trim();
      if (!phoneNumber) throw new Error("A phone number is required. Search for a unique Contacts match or ask the user for the number.");
      if (!Native?.openDialer) throw new Error("Phone dialing is unavailable in this build.");
      return JSON.stringify(await Native.openDialer(phoneNumber));
    }
    if (name === "explain_phone_history_limit") {
      const feature = String(args.feature || "recent_calls");
      const labels = { recent_calls: "recent calls and call history", favorites: "Phone favorites", voicemail: "voicemail messages" };
      return `No Phone data was read. iOS 12 does not give third-party apps a public API to access ${labels[feature] || "this Phone data"}. You can open Apple's Phone app to view it yourself.`;
    }
    if (name === "share_message_text") {
      const message = String(args.message || "").trim();
      if (!message) throw new Error("Message text is required.");
      if (!Native?.shareText) throw new Error("The iOS share sheet is unavailable in this build.");
      const result = await Native.shareText(message);
      return result?.completed
        ? "The share sheet finished. Choose Messages and a recipient, then tap Send. Delivery was not verified."
        : "The share sheet was dismissed. No message was sent.";
    }
    if (name === "explain_message_history_limit")
      return "No Messages history was read. iOS does not expose the existing SMS or iMessage database to this third-party app. You can open Messages to view your conversations yourself.";
    if (name === "start_app_screen_recording") {
      if (!Native?.startAppScreenRecording) throw new Error("ReplayKit recording is unavailable in this build.");
      const result = await Native.startAppScreenRecording();
      if (!result?.recording) throw new Error("iOS did not confirm that screen recording started.");
      return JSON.stringify(result);
    }
    if (name === "stop_app_screen_recording") {
      if (!Native?.stopAppScreenRecording) throw new Error("ReplayKit recording is unavailable in this build.");
      return JSON.stringify(await Native.stopAppScreenRecording());
    }
    if (name === "capture_app_screenshot") {
      if (!Native?.captureAppScreenshot) throw new Error("App screenshot capture is unavailable in this build.");
      const result = await Native.captureAppScreenshot();
      if (!result?.shareSheetPresented) throw new Error("iOS did not open the screenshot save/share sheet.");
      return JSON.stringify(result);
    }
    if (name === "set_screen_brightness") {
      if (!Native?.setScreenBrightness) throw new Error("Screen brightness control is unavailable in this build.");
      const percent = Number(args.percent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error("Brightness must be between 0 and 100 percent.");
      return JSON.stringify(await Native.setScreenBrightness(percent));
    }
    if (name === "get_screen_brightness") {
      if (!Native?.getScreenBrightness) throw new Error("Screen brightness status is unavailable in this build.");
      return JSON.stringify(await Native.getScreenBrightness());
    }
    if (name === "set_live_audio_gain") {
      if (!Native?.setLiveOutputGain) throw new Error("Live playback gain control is unavailable in this build.");
      const multiplier = Number(args.multiplier);
      if (!Number.isFinite(multiplier) || multiplier < 0.5 || multiplier > 2) throw new Error("Live playback gain must be between 0.5 and 2.0.");
      return JSON.stringify(await Native.setLiveOutputGain(multiplier));
    }
    if (name === "set_live_microphone_muted") {
      if (!voiceSession.current) throw new Error("There is no active Live voice session to mute or unmute.");
      const nextMuted = !!args.muted;
      voiceSession.current.setMuted(nextMuted);
      setMuted(nextMuted);
      return JSON.stringify({ microphoneMuted: nextMuted });
    }
    if (name === "start_app_timer") {
      if (!Native?.scheduleLocalNotification) throw new Error("App timers are unavailable in this build.");
      const seconds = Math.floor(Number(args.duration_seconds));
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86400) throw new Error("Timer duration must be between 1 second and 24 hours.");
      const label = String(args.label || "Timer").trim().slice(0, 100) || "Timer";
      const fireDate = new Date(Date.now() + seconds * 1000).toISOString();
      const result = await Native.scheduleLocalNotification({ title: `${label} finished`, body: "Your Packet Agent timer is done.", fireDate, category: "timer", label });
      if (result?.identifier) setSettings((previous) => ({
        ...previous,
        activeTimers: [...(previous.activeTimers || []), { identifier: result.identifier, label, fireDate }].slice(-20),
      }));
      return JSON.stringify({ timer: label, durationSeconds: seconds, notification: result, note: "This uses Packet Agent notifications, not Apple Clock." });
    }
    if (name === "cancel_app_timer") {
      if (!Native?.cancelLocalNotification) throw new Error("App timer cancellation is unavailable in this build.");
      const activeTimers = settings.activeTimers || [];
      const requestedIdentifier = String(args.identifier || "").trim();
      const requestedLabel = String(args.label || "").trim().toLowerCase();
      const timer = activeTimers.find((item) => item.identifier === requestedIdentifier)
        || (requestedLabel ? activeTimers.find((item) => item.label.toLowerCase() === requestedLabel) : activeTimers[activeTimers.length - 1]);
      if (!requestedIdentifier && !timer) return "There is no active Packet Agent timer to cancel.";
      const identifier = requestedIdentifier || timer.identifier;
      if (!timer) return "That identifier is not an active Packet Agent timer. Apple Clock timers cannot be cancelled by this app.";
      const result = await Native.cancelLocalNotification(identifier);
      setSettings((previous) => ({ ...previous, activeTimers: (previous.activeTimers || []).filter((item) => item.identifier !== identifier) }));
      return JSON.stringify({ cancelled: true, timer: timer?.label || "Timer", result });
    }
    if (name === "list_app_timers") {
      if (!Native?.listLocalNotifications) throw new Error("Timer listing is unavailable in this build.");
      const pending = await Native.listLocalNotifications();
      const knownIds = new Set((settings.activeTimers || []).map((item) => item.identifier));
      const now = Date.now();
      const timers = (Array.isArray(pending) ? pending : [])
        .filter((item) => item.kind === "timer" || knownIds.has(item.identifier))
        .map((item) => {
          const old = (settings.activeTimers || []).find((entry) => entry.identifier === item.identifier);
          const fireDate = item.fireDate || old?.fireDate || "";
          return { identifier: item.identifier, label: item.label || old?.label || item.title || "Timer", fireDate, remainingSeconds: Math.max(0, Math.ceil((new Date(fireDate).getTime() - now) / 1000)) };
        })
        .filter((item) => Number.isFinite(new Date(item.fireDate).getTime()) && new Date(item.fireDate).getTime() > now);
      setSettings((previous) => ({ ...previous, activeTimers: timers.map(({ identifier, label, fireDate }) => ({ identifier, label, fireDate })) }));
      return timers.length ? JSON.stringify({ timers, count: timers.length, scope: "Packet Agent timers only" }) : "There are no pending Packet Agent timers.";
    }
    if (name === "update_app_timer") {
      if (!Native?.listLocalNotifications || !Native?.scheduleLocalNotification || !Native?.cancelLocalNotification)
        throw new Error("Timer updates are unavailable in this build.");
      const seconds = Math.floor(Number(args.duration_seconds));
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86400) throw new Error("Timer duration must be between 1 second and 24 hours.");
      const pending = await Native.listLocalNotifications();
      const knownIds = new Set((settings.activeTimers || []).map((item) => item.identifier));
      const timers = (Array.isArray(pending) ? pending : []).filter((item) => item.kind === "timer" || knownIds.has(item.identifier));
      const requestedId = String(args.identifier || "").trim();
      const requestedLabel = String(args.label || "").trim().toLowerCase();
      const matches = timers.filter((item) => (!requestedId || item.identifier === requestedId) && (!requestedLabel || String(item.label || "").toLowerCase() === requestedLabel));
      const target = matches.length === 1 ? matches[0] : !requestedId && !requestedLabel && timers.length === 1 ? timers[0] : null;
      if (!target) throw new Error(timers.length > 1 ? "Several app timers are pending. Specify the timer label to change." : "There is no matching pending Packet Agent timer to change.");
      const label = String(target.label || "Timer").trim().slice(0, 100) || "Timer";
      const fireDate = new Date(Date.now() + seconds * 1000).toISOString();
      const created = await Native.scheduleLocalNotification({ title: `${label} finished`, body: "Your Packet Agent timer is done.", fireDate, category: "timer", label });
      await Native.cancelLocalNotification(target.identifier);
      setSettings((previous) => ({ ...previous, activeTimers: [...(previous.activeTimers || []).filter((item) => item.identifier !== target.identifier), { identifier: created.identifier, label, fireDate }].slice(-20) }));
      return JSON.stringify({ updated: true, timer: label, durationSeconds: seconds, note: "Packet Agent timer; separate from Apple Clock." });
    }
    if (name === "start_app_stopwatch") {
      if (Number(settings.appStopwatchStartedAt) > 0) {
        return JSON.stringify({ running: true, elapsedSeconds: Math.max(0, Math.floor((Date.now() - Number(settings.appStopwatchStartedAt)) / 1000)), note: "The existing Packet Agent stopwatch was already running; it was not reset." });
      }
      const startedAt = Date.now();
      setSettings((previous) => Number(previous.appStopwatchStartedAt) > 0
        ? previous
        : { ...previous, appStopwatchStartedAt: startedAt });
      return JSON.stringify({ running: true, elapsedSeconds: 0, note: "Packet Agent stopwatch started; separate from Apple Clock." });
    }
    if (name === "get_app_stopwatch") {
      const startedAt = Number(settings.appStopwatchStartedAt) || 0;
      return JSON.stringify({ running: startedAt > 0, elapsedSeconds: startedAt > 0 ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0, note: "Packet Agent stopwatch; separate from Apple Clock." });
    }
    if (name === "stop_app_stopwatch") {
      const startedAt = Number(settings.appStopwatchStartedAt) || 0;
      if (startedAt <= 0) return JSON.stringify({ running: false, elapsedSeconds: 0, note: "The Packet Agent stopwatch was not running." });
      const elapsedSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      setSettings((previous) => ({ ...previous, appStopwatchStartedAt: 0 }));
      return JSON.stringify({ running: false, elapsedSeconds, note: "Packet Agent stopwatch stopped; separate from Apple Clock." });
    }
    if (["github_list_repositories", "github_list_issues", "github_create_issue"].includes(name)) {
      const token = providerKeysRef.current.github?.[0];
      if (!token) throw new Error("GitHub is not connected. Add a personal access token in More → Connectors.");
      if (name === "github_list_repositories") {
        const repos = await requestGitHub(token, "/user/repos?per_page=50&sort=updated", {}, signal);
        const query = String(args.query || "").trim().toLowerCase();
        return JSON.stringify((Array.isArray(repos) ? repos : [])
          .filter((repo) => !query || String(repo.full_name || "").toLowerCase().includes(query))
          .slice(0, 30)
          .map((repo) => ({ name: repo.name, fullName: repo.full_name, private: !!repo.private, url: repo.html_url, description: repo.description || "" })));
      }
      const owner = encodeURIComponent(String(args.owner || "").trim());
      const repo = encodeURIComponent(String(args.repo || "").trim());
      if (!owner || !repo) throw new Error("GitHub owner and repository are required.");
      if (name === "github_list_issues") {
        const state = ["open", "closed", "all"].includes(args.state) ? args.state : "open";
        const issues = await requestGitHub(token, `/repos/${owner}/${repo}/issues?state=${state}&per_page=30`, {}, signal);
        return JSON.stringify((Array.isArray(issues) ? issues : [])
          .filter((issue) => !issue.pull_request)
          .map((issue) => ({ number: issue.number, title: issue.title, state: issue.state, url: issue.html_url, body: String(issue.body || "").slice(0, 1600) })));
      }
      const title = String(args.title || "").trim();
      if (!title) throw new Error("A GitHub issue title is required.");
      if (!(await confirmGitHubIssueCreation(decodeURIComponent(owner), decodeURIComponent(repo), title))) return "Cancelled. No GitHub issue was created.";
      const created = await requestGitHub(token, `/repos/${owner}/${repo}/issues`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body: String(args.body || "") }),
      }, signal);
      return JSON.stringify({ created: true, number: created.number, title: created.title, url: created.html_url });
    }
    if (["delete_contact", "delete_calendar_event", "delete_reminder"].includes(name)) {
      const label = name === "delete_contact" ? `contact ${args.identifier || ""}` : name === "delete_calendar_event" ? `calendar event ${args.identifier || ""}` : `reminder ${args.identifier || ""}`;
      if (!(await confirmConnectorDeletion(label))) return "Cancelled. Nothing was deleted.";
      args.confirmed = true;
    }
    if (["set_bluetooth_state", "set_wifi_state", "set_airplane_mode", "set_do_not_disturb"].includes(name))
      return "iOS does not let third-party apps change that system switch. Please use Control Center or Settings.";
    if (!Native) throw new Error("Native connector bridge is not available in this build.");
    let result;
    switch (name) {
      case "set_flashlight": result = await Native.setFlashlight(!!args.enabled); break;
      case "search_contacts": result = await Native.searchContacts(String(args.query || "")); break;
      case "create_contact": result = await Native.createContact(args); break;
      case "update_contact": result = await Native.updateContact(String(args.identifier || ""), args); break;
      case "delete_contact": result = await Native.deleteContact(String(args.identifier || ""), true); break;
      case "list_calendar_events": result = await Native.listCalendarEvents(String(args.from || ""), String(args.to || "")); break;
      case "create_calendar_event": result = await Native.createCalendarEvent(args); break;
      case "update_calendar_event": result = await Native.updateCalendarEvent(String(args.identifier || ""), args); break;
      case "delete_calendar_event": result = await Native.deleteCalendarEvent(String(args.identifier || ""), true); break;
      case "list_reminders": result = await Native.listReminders(); break;
      case "create_reminder": result = await Native.createReminder(args); break;
      case "update_reminder": result = await Native.updateReminder(String(args.identifier || ""), args); break;
      case "delete_reminder": result = await Native.deleteReminder(String(args.identifier || ""), true); break;
      case "get_step_count": result = await Native.getStepCount(String(args.from || ""), String(args.to || "")); break;
      case "get_health_sleep_data": return "HealthKit data is not connected in this build. It requires a HealthKit entitlement in the signing profile and user permission; the iPhone itself does not create sleep records.";
      case "get_weather": return "Weather data is not connected. Apple WeatherKit does not support iOS 12, and no third-party weather provider is configured.";
      case "get_current_location": result = await Native.getCurrentLocation(); break;
      case "schedule_notification": result = await Native.scheduleLocalNotification(args); break;
      case "cancel_notification": result = await Native.cancelLocalNotification(String(args.identifier || "")); break;
      case "explain_clock_limit": {
        const feature = String(args.feature || "alarm");
        const featureLabel = ({ alarm: "alarms", stopwatch: "the stopwatch", bedtime: "Bedtime", apple_clock_timer: "timers" })[feature] || "this feature";
        return `No Apple Clock action was performed. iOS 12 does not expose a public API for this app to manage Apple Clock ${featureLabel}. Packet Agent can start and cancel its own notification timers, but they are separate from Apple Clock.`;
      }
      case "open_attachment_picker": {
        const picked = await Native.pickAttachments();
        const incoming = Array.isArray(picked && picked.attachments) ? picked.attachments : [];
        setAttachments((previous) => [...previous, ...incoming].slice(0, 5));
        return picked && picked.cancelled ? "Attachment picker cancelled." : `Added ${incoming.length} attachment${incoming.length === 1 ? "" : "s"} to the composer.`;
      }
      case "capture_camera_photo":
      case "record_camera_video": {
        if (!Native.captureCamera) throw new Error("The native camera is unavailable in this build.");
        const mode = name === "capture_camera_photo" ? "photo" : "video";
        const liveSession = context.live ? voiceSession.current : null;
        if (liveSession?.pauseInput) await liveSession.pauseInput();
        let capture;
        try {
          capture = await Native.captureCamera(mode);
        } catch (error) {
          if (liveSession?.resumeInput) await liveSession.resumeInput().catch(() => {});
          throw error;
        }
        if (!capture || capture.cancelled) {
          if (liveSession?.resumeInput) await liveSession.resumeInput();
          return "The camera was closed without capturing media.";
        }
        if (!capture.uri || !capture.mimeType) {
          if (liveSession?.resumeInput) await liveSession.resumeInput();
          throw new Error("iOS did not return a captured media file.");
        }
        if (args.destination === "photos") {
          if (!Native.saveMediaToPhotos) {
            if (liveSession?.resumeInput) await liveSession.resumeInput();
            throw new Error("Saving captures to Photos is unavailable in this build.");
          }
          try { await Native.saveMediaToPhotos(capture.uri, mode); }
          finally { if (liveSession?.resumeInput) await liveSession.resumeInput(); }
          return mode === "photo" ? "The photo was saved to Photos. It was not sent for analysis." : "The video was saved to Photos. It was not sent for analysis.";
        }
        if (context.live && args.destination === "live_analysis") {
          let frames = [];
          try {
            if (mode === "photo") frames = [await Native.readImageBase64(capture.uri)];
            else if (Native.readVideoFramesBase64) frames = await Native.readVideoFramesBase64(capture.uri);
          } finally {
            if (liveSession?.resumeInput) await liveSession.resumeInput();
          }
          if (!frames.length) throw new Error("The capture produced no image frames to analyze.");
          return {
            message: mode === "photo" ? `Captured one photo for analysis. User question: ${String(args.question || "Describe what is visible.")}` : `Captured ${frames.length} low-resolution video frames for analysis. User question: ${String(args.question || "Describe what happens in this video.")}`,
            liveMedia: { frames, mimeType: "image/jpeg" },
          };
        }
        if (liveSession?.resumeInput) await liveSession.resumeInput();
        setAttachments((previous) => {
          const combined = [...previous, capture];
          if (combined.length > 5) showToast("Up to 5 attachments per message", "info");
          return combined.slice(0, 5);
        });
        return mode === "photo"
          ? "A photo was captured and added to the composer. It has not been sent yet."
          : "A video was recorded and added to the composer. It has not been sent yet.";
      }
      case "start_audio_recording": {
        if (voiceSession.current || voiceStartup.current) throw new Error("End Gemini Live before starting a separate audio recording; both need the microphone.");
        if (!Native.startAudioRecording) throw new Error("Audio recording is unavailable in this build.");
        await Native.startAudioRecording();
        setAudioRecording(true);
        return "Audio recording started. The recording stays on this iPhone until you stop it; it is not sent automatically.";
      }
      case "stop_audio_recording": {
        return (await stopLocalAudioRecording())
          ? "Recording stopped and added to the composer. It has not been uploaded or sent."
          : "There is no active audio recording.";
      }
      case "read_latest_response": {
        const latest = [...messagesRef.current].reverse().find((item) => item.role === "assistant" && !item.pending && String(item.text || "").trim());
        if (!latest) return "There is no completed assistant response to read yet.";
        stopReadAloud();
        await Native.speakText(latest.text);
        return "Reading the latest assistant response aloud.";
      }
      case "share_text_to_notes": {
        const shared = await Native.shareText(String(args.text || ""));
        return shared.completed ? "The share sheet finished. Choose Notes there if you want to save the text." : "The share sheet was dismissed without saving.";
      }
      case "authenticate_with_touch_id": {
        await Native.authenticateWithTouchID(String(args.reason || "Confirm this request"));
        return "Touch ID authentication succeeded.";
      }
      default: throw new Error(`Unknown connector tool: ${name}`);
    }
    // Native access and mutations happen on-device. The returned result is
    // passed to the selected AI provider for its final natural-language reply.
    if (name === "search_contacts") {
      return result.length ? result.map((item) => `${item.name}${item.phones?.length ? ` — ${item.phones.join(", ")}` : ""}${item.emails?.length ? ` — ${item.emails.join(", ")}` : ""}`).join("\n") : "No matching contacts found.";
    }
    if (name === "list_calendar_events")
      return result.length ? result.map((item) => `${item.title} — ${item.start} to ${item.end}`).join("\n") : "No calendar events found in that date range.";
    if (name === "list_reminders")
      return result.length ? result.map((item) => `${item.completed ? "✓" : "•"} ${item.title}${item.notes ? ` — ${item.notes}` : ""}`).join("\n") : "No incomplete reminders found.";
    if (name === "get_step_count")
      return `${Number(result.steps || 0)} steps; ${Math.round(Number(result.distanceMeters || 0))} metres; ${Number(result.floorsAscended || 0)} floors up and ${Number(result.floorsDescended || 0)} down.`;
    if (name === "get_current_location") return `Current location: latitude ${result.latitude}, longitude ${result.longitude} (accuracy ±${Math.round(Number(result.accuracyMeters || 0))} m).`;
    if (name === "schedule_notification") return `Scheduled an app notification. Reference: ${result.identifier}.`;
    if (name === "cancel_notification") return "Cancelled the app notification.";
    if (name === "delete_contact" || name === "delete_calendar_event" || name === "delete_reminder") return "Deleted successfully.";
    if (name === "create_contact" || name === "update_contact") return `${name === "create_contact" ? "Created" : "Updated"} contact: ${result.name || "Contact"}.`;
    if (name === "create_calendar_event" || name === "update_calendar_event") return `${name === "create_calendar_event" ? "Created" : "Updated"} calendar event: ${result.title}.`;
    if (name === "create_reminder" || name === "update_reminder") return `${name === "create_reminder" ? "Created" : "Updated"} reminder: ${result.title}.`;
    return "Done.";
  };
  const send = async (textValue) => {
    const text = String(textValue == null ? draft : textValue).trim();
    if ((!text && !attachments.length) || busy) return;
    const id = activeRef.current || makeId();
    setActiveId(id);
    activeRef.current = id;
    const targetPage = page === "Images" ? "Images" : "Home";
    let base = messagesRef.current.slice();
    if (editIndex >= 0) base = base.slice(0, editIndex);
    const user = {
      role: "user",
      text,
      time: Date.now(),
      ...(attachments.length ? { attachments: attachments.slice(0, 5) } : {}),
    };
    const next = [...base, user];
    const assistantSystemPrompt = [
      settings.systemPrompt,
      appWideMemoryPrompt(settings.appWideMemory),
      memoryPrompt(settings.memory),
      `You are the action planner for a mobile assistant. Current local date and time: ${new Date().toString()}. Timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "device local timezone"}. For an explicit request involving an enabled iOS connector, call the matching tool; the app requires a tool call for connector actions. Use app connector-list and connector-toggle tools only for requests about the app's connector switches; those tools do not control iOS hardware or grant Apple permissions. For explicit web search, call search_web, use the returned result excerpts, and cite source URLs in Markdown links; do not invent sources or present unsupported claims as search-backed. For multi-part requests, complete every requested supported action: issue independent tool calls together when possible, then use additional rounds for dependent steps. After each action, inspect its actual result before deciding the next step. Do not repeat a completed action. Never invent contact, calendar, reminder, or device data; never invent missing event times or titles. Ask a concise follow-up when a required detail is missing or an item is ambiguous. Explain tool errors accurately. Never claim success unless the tool result confirms it. Tool descriptions define exactly what each action reads or changes. Save facts to app-wide memory only when the user explicitly asks you to remember/store/save them. Update the system prompt/profile summary only when explicitly asked, merging its prior contents with this full current chat context. Use the configured Gemini Decision model when a user explicitly asks for a structured yes/no or choice evaluation. Do not expose private chain-of-thought; report concise conclusions and actual tool actions/results.`,
    ].filter(Boolean).join("\n\n");
    awayFromBottom.current = false;
    setShowJumpToLatest(false);
    setEditIndex(-1);
    setDraft("");
    setAttachments([]);
    setBusy(true);
    changeMessages(next, targetPage);
    if (incognito) {
      /* memory only; no persisted chat record */
    }
    const controller =
      typeof AbortController !== "undefined"
        ? new AbortController()
        : { signal: undefined, abort() {} };
    streamController.current = controller;
    let accumulated = "";
    let activityTrace = null;
    const pending = [
      ...next,
      { role: "assistant", text: "", time: Date.now(), pending: true },
    ];
    setMessages(pending);
    messagesRef.current = pending;
    try {
      let generatedImage = null;
      let response;
      const disabledToolResult = handleDisabledConnectorRequest(text);
      const unavailableToolResult = handleUnavailableConnectorRequest(text);
      if (disabledToolResult) {
        response = disabledToolResult;
      } else if (unavailableToolResult) {
        response = unavailableToolResult;
      } else if (targetPage === "Home" && !user.attachments?.length) {
        const requestTools = [
          ...(appToolsForRequest(text).some((tool) => tool.name === "set_connector_enabled")
            ? []
            : toolsForRequest(text, settings.connectors)),
          ...appToolsForRequest(text),
        ];
        if (!requestTools.length) {
          response = await streamReply({
            provider: settings.provider,
            model: settings.model,
            keys: providerKeysRef.current[settings.provider],
            messages: next,
            systemPrompt: assistantSystemPrompt,
            signal: controller.signal,
            ...providerRoutingOptions,
            onDelta: (chunk) => {
              accumulated += chunk;
              const streamed = [...next, { role: "assistant", text: accumulated, time: Date.now(), pending: true }];
              setMessages(streamed);
              messagesRef.current = streamed;
            },
          });
        } else {
          const executedSummaries = [];
          const activitySteps = [];
          const publishActivity = (summary) => {
            activityTrace = { summary, steps: activitySteps.slice() };
            const pendingAssistant = {
              role: "assistant",
              text: accumulated,
              time: pending[pending.length - 1].time,
              pending: true,
              activity: activityTrace,
            };
            const withActivity = [...next, pendingAssistant];
            setMessages(withActivity);
            messagesRef.current = withActivity;
          };
          let agentReply;
          try {
            agentReply = await runConnectorAgent({
          provider: settings.provider,
          model: settings.model,
          keys: providerKeysRef.current[settings.provider],
          messages: next,
          systemPrompt: assistantSystemPrompt,
          tools: requestTools,
          signal: controller.signal,
          ...providerRoutingOptions,
              requireTool: isAgentToolRequest(text),
              executeTool: async (call) => {
                const tool = requestTools.find((entry) => entry.name === call.name);
                if (!tool || (tool.connector !== "app" && !settings.connectors?.[tool.connector]))
                  throw new Error("This tool is disabled or unavailable. Nothing was changed.");
                const step = { name: call.name, arguments: call.arguments || {}, status: "running", detail: "Running on this iPhone…" };
                activitySteps.push(step);
                publishActivity(`Running ${activitySteps.length} action${activitySteps.length === 1 ? "" : "s"}`);
                try {
                  const result = await executeConnectorCall(call, controller.signal);
                  step.status = "success";
                  step.detail = String(result || "Completed successfully.");
                  executedSummaries.push(`${call.name}: ${result}`);
                  publishActivity(`Completed ${activitySteps.filter((item) => item.status === "success").length} action${activitySteps.filter((item) => item.status === "success").length === 1 ? "" : "s"}`);
                  return result;
                } catch (error) {
                  step.status = "error";
                  step.detail = String(error.message || "The iOS action failed.");
                  publishActivity("An action needs attention");
                  throw error;
                }
              },
          });
          if (agentReply) {
            if (agentReply.executed?.length) {
              activityTrace = {
                summary: agentReply.stoppedAtLimit
                  ? "Stopped at the action limit"
                  : `${agentReply.executed.length} action${agentReply.executed.length === 1 ? "" : "s"} processed`,
                steps: agentReply.executed.map(({ call, ok, result, error }) => ({
                  name: call?.name || "Connector action",
                  arguments: call?.arguments || {},
                  status: ok ? "success" : "error",
                  detail: String(ok ? result : error || "Action failed."),
                })),
                ...(agentReply.stoppedAtLimit ? { stoppedAtLimit: true } : {}),
              };
            } else if (agentReply.toolRequested === false && isAgentToolRequest(text)) {
              activityTrace = { summary: "No connector action was requested", steps: [] };
            }
          }
          } catch (agentError) {
            if (activitySteps.length) {
              activityTrace = { summary: "Tool request stopped before a final answer", steps: activitySteps.slice() };
            } else if (isAgentToolRequest(text)) {
              activityTrace = {
                summary: "Tool request failed",
                steps: [{ name: "Provider tool request", status: "error", detail: String(agentError.message || "The provider request failed.") }],
              };
            }
            if (!executedSummaries.length) throw agentError;
            response = `The local action ran, but the model could not finish its reply.\n\n${executedSummaries.join("\n")}`;
          }
          if (!response) {
            response = agentReply && agentReply.text;
            if (!response && executedSummaries.length)
              response = `Completed on this iPhone:\n${executedSummaries.join("\n")}`;
            if (!response) response = "The model returned no final answer.";
          }
        }
      } else if (targetPage === "Images") {
        const imageModel = IMAGE_MODELS.find((item) => item.id === settings.imageModel) || IMAGE_MODELS[0];
        generatedImage = await generateImageReply({
          model: imageModel.id,
          keys: providerKeysRef.current[imageModel.provider],
          messages: next,
          signal: controller.signal,
          ...providerRoutingOptions,
        });
        response = generatedImage.text;
      } else {
        response = await streamReply({
          provider: settings.provider,
          model: settings.model,
          keys: providerKeysRef.current[settings.provider],
          messages: next,
          systemPrompt: assistantSystemPrompt,
          signal: controller.signal,
          ...providerRoutingOptions,
          onDelta: (chunk) => {
            accumulated += chunk;
            const streamed = [
              ...next,
              { role: "assistant", text: accumulated, time: Date.now(), pending: true },
            ];
            setMessages(streamed);
            messagesRef.current = streamed;
          },
        });
      }
      const done = [
        ...next,
        {
          role: "assistant",
          text: response || accumulated || (generatedImage && generatedImage.attachment ? "Generated with Nano Banana." : "The model returned no reply or result. Try again or choose another model; no tool action was run unless shown in the activity details."),
          time: Date.now(),
          ...(generatedImage && generatedImage.attachment ? { attachments: [generatedImage.attachment] } : {}),
          ...(activityTrace ? { activity: activityTrace } : {}),
        },
      ];
      changeMessages(done, targetPage);
    } catch (error) {
      if (controller.navigationCancelled) {
        // Navigation owns the new message list; discard this stale request.
      } else if (controller.cancelled || error.message === "Request cancelled.") {
        changeMessages(next, targetPage);
        showToast("Response stopped", "info");
      } else {
        const partial = accumulated || activityTrace
          ? [...next, {
              role: "assistant",
              text: accumulated,
              time: Date.now(),
              ...(activityTrace ? { activity: activityTrace } : {}),
            }]
          : next;
        changeMessages(partial, targetPage);
        const detail = String(error.message || "Request failed.");
        const lower = detail.toLowerCase();
        const message =
          error.status === 429 || /rate.?limit|too many requests/.test(lower)
            ? detail.slice(0, 220)
            : /quota|resource_exhausted/.test(lower)
            ? detail.slice(0, 220)
            : detail;
        showToast(message, "error");
      }
    } finally {
      setBusy(false);
      if (streamController.current === controller) streamController.current = null;
    }
  };
  const cancelStream = () => {
    const controller = streamController.current;
    if (!controller) return;
    controller.cancelled = true;
    controller.abort();
  };
  const handleBodyScroll = (event) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const nearBottom =
      contentOffset.y + layoutMeasurement.height >= contentSize.height - 44;
    awayFromBottom.current = !nearBottom;
    if (jumpHideTimer.current) clearTimeout(jumpHideTimer.current);
    if (nearBottom) {
      setShowJumpToLatest(false);
      jumpHideTimer.current = null;
      return;
    }
    setShowJumpToLatest(true);
    jumpHideTimer.current = setTimeout(() => {
      setShowJumpToLatest(false);
      jumpHideTimer.current = null;
    }, 1700);
  };
  const jumpToLatest = () => {
    awayFromBottom.current = false;
    if (jumpHideTimer.current) clearTimeout(jumpHideTimer.current);
    setShowJumpToLatest(false);
    bodyScrollRef.current?.scrollToEnd({ animated: true });
  };
  const openDrawer = () => {
    setDrawer(true);
    Animated.spring(drawerX, {
      toValue: 0,
      useNativeDriver: true,
      speed: 22,
      bounciness: 3,
    }).start();
  };
  const closeDrawer = () =>
    Animated.timing(drawerX, {
      toValue: -drawerWidthRef.current,
      duration: 190,
      useNativeDriver: true,
    }).start(() => setDrawer(false));
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        !tableTouch.current &&
        ((g.dx > 14 && g.x0 < 22) ||
          (drawerOpenRef.current && g.dx < -12)),
      onPanResponderMove: (_, g) => {
        const width = drawerWidthRef.current;
        if (!drawerOpenRef.current && g.dx > 0)
          drawerX.setValue(Math.min(0, g.dx - width));
        else if (drawerOpenRef.current && g.dx < 0)
          drawerX.setValue(Math.max(-width, g.dx));
      },
      onPanResponderRelease: (_, g) => {
        if (g.dx > 80 && !drawerOpenRef.current) openDrawer();
        else if (g.dx < -70 && drawerOpenRef.current) closeDrawer();
        else
          Animated.spring(drawerX, {
            toValue: drawerOpenRef.current ? 0 : -drawerWidthRef.current,
            useNativeDriver: true,
          }).start();
      },
    })
  ).current;
  const floatingPosition = useRef(new Animated.ValueXY()).current;
  const floatingPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4,
      onPanResponderGrant: () => {
        floatingPosition.stopAnimation((position) => {
          floatingStart.current = position;
          floatingPosition.setOffset({ x: 0, y: 0 });
          floatingPosition.setValue({ x: 0, y: 0 });
        });
      },
      onPanResponderMove: (_, gesture) => {
        const x = Math.max(
          -screenWidth + 62,
          Math.min(0, floatingStart.current.x + gesture.dx)
        );
        const y = Math.max(
          -240,
          Math.min(280, floatingStart.current.y + gesture.dy)
        );
        floatingPosition.setValue({
          x,
          y,
        });
      },
      onPanResponderRelease: () =>
        floatingPosition.stopAnimation((position) => {
          floatingStart.current = position;
          floatingPosition.flattenOffset();
        }),
      onPanResponderTerminate: () =>
        floatingPosition.stopAnimation((position) => {
          floatingStart.current = position;
          floatingPosition.flattenOffset();
        }),
    })
  ).current;

  const setVoiceKeepAwake = (active) => {
    try {
      const request = Native?.setVoiceSessionActive?.(active);
      if (request && typeof request.catch === "function") request.catch(() => {});
    } catch (_) {}
  };

  const startVoice = async () => {
    if (voiceStartup.current || voiceSession.current) return;
    if (audioRecording) {
      showToast("Stop the audio recording before starting Gemini Live", "info");
      return;
    }
    Keyboard.dismiss();
    setKeyboardDictationHint(false);
    // Each new Live session should open with the microphone unmuted. The
    // previous session's mute choice must not silently suppress all audio.
    setMuted(false);
    voiceSpeakerRef.current = true;
    setVoiceSpeaker(true);
    const startup = new AbortController();
    voiceStartup.current = startup;
    setVoice(true);
    setVoiceStatus("Connecting to Gemini Live…");
    setVoiceDebugExpanded(false);
    setAudioLevel(0);
    setVoiceDiagnostics({ sentAudioFrames: 0, receivedServerMessages: 0, responseLatencyMs: null, native: null });
    voiceTranscriptRef.current = [];
    voiceActivityRef.current = [];
    const chatContext = messagesRef.current
      .filter((message) => message.role === "user" || message.role === "assistant")
      .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${String(message.text || "").slice(0, 1000)}`)
      .filter((line) => !line.endsWith(": "))
      .slice(-24)
      .join("\n")
      .slice(-12000);
    const voiceSystemPrompt = [
      settings.systemPrompt,
      appWideMemoryPrompt(settings.appWideMemory),
      memoryPrompt(settings.memory),
      chatContext ? `Recent conversation context for continuity:\n${chatContext}\nUse it to resolve references and continue the current chat when relevant.` : "",
      `You are the voice-mode agent for this app. Current local date and time: ${new Date().toString()}. Timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "device local timezone"}. Use the declared functions for explicit requests involving app memory, recent chats, profile summary, decisions, web search, or enabled iOS actions. All listed app and enabled connector tools are available in this Live session. For camera requests: if the user asks you to look at, identify, inspect, or explain what is seen, capture with destination=live_analysis so the app sends a photo or sampled video frames to you; if they explicitly ask to save to Photos, use destination=photos and do not analyze; if they simply ask to take a photo/video without saying what to do with it, ask whether to analyze or save. Audio recording is a separate standalone recorder and cannot run while this Live call is using the microphone. For an explicit action, call the matching function, wait for its actual result, and describe failures accurately; never claim success before a successful result. Ask a short follow-up when required details are missing. Never reveal private chain-of-thought. If the user clearly says goodbye, bye, see you later, that's all, asks to hang up, says to stop/end the call, or otherwise clearly ends the conversation, give a brief natural goodbye and call end_voice_conversation so the app closes the Live connection after that goodbye turn completes. Do not end the call for an ordinary pause or a quoted mention of a farewell.`,
    ].filter(Boolean).join("\n\n");
    const voiceTools = [
      ...APP_AGENT_TOOLS.filter((tool) => tool.connector === "app" || !!settings.connectors?.[tool.connector]),
      ...toolsForEnabledConnectors(settings.connectors),
    ];
    if (!incognito && !activeRef.current) {
      const id = makeId();
      activeRef.current = id;
      setActiveId(id);
    }
    try {
      // Keep the audio session active while Live is connected. UIBackgroundModes
      // audio allows iOS 12 to continue an active call after the app is hidden.
      // System interruptions and force quit can still end the session.
      await Native?.setVoiceSessionActive?.(true);
      voiceSession.current = await startLiveVoice(
        providerKeysRef.current.gemini,
        {
          onStatus: setVoiceStatus,
          onDiagnostics: setVoiceDiagnostics,
          onTranscript: (text, role) => {
            voiceTranscriptRef.current = [
              ...voiceTranscriptRef.current.slice(-49),
              { role, text: String(text || "").trim() },
            ];
            const existing = messagesRef.current.slice();
            let activity;
            if (role === "assistant" && voiceActivityRef.current.length) {
              const steps = voiceActivityRef.current.slice();
              activity = {
                summary: `${steps.length} voice action${steps.length === 1 ? "" : "s"} processed`,
                steps,
              };
              voiceActivityRef.current = [];
            }
            if (role === "user")
              existing.push({ role: "user", text, time: Date.now() });
            else existing.push({ role: "assistant", text, time: Date.now(), ...(activity ? { activity } : {}) });
            changeMessages(existing, "Home");
          },
          onToolStatus: (status) => setVoiceStatus(String(status || "Using an app action…")),
          onToolResult: ({ call, ok, result, error }) => {
            voiceActivityRef.current = [
              ...voiceActivityRef.current,
              {
                name: call?.name || "Voice tool",
                arguments: call?.arguments || {},
                status: ok ? "success" : "error",
                detail: String(ok ? result == null ? "Completed." : result : error || "Action failed."),
              },
            ].slice(-12);
          },
          executeTool: async (call) => {
            if (call.name === "end_voice_conversation") return "The user asked to end the live conversation.";
            const tool = voiceTools.find((entry) => entry.name === call.name);
            if (!tool) throw new Error("Gemini requested an action this app did not expose.");
            if (tool.connector !== "app" && !settings.connectors?.[tool.connector])
              throw new Error("This connector is disabled. No action was attempted.");
            return executeConnectorCall(call, startup.signal, { live: true });
          },
          onEndRequested: () => stopVoice(),
        },
        voiceSystemPrompt,
        startup.signal,
        settings.speechModel,
        { ...providerRoutingOptions, speaker: true, tools: voiceTools }
      );
      if (startup.signal.aborted) {
        await voiceSession.current.stop();
        voiceSession.current = null;
      } else {
        await voiceSession.current.setSpeaker?.(voiceSpeakerRef.current);
        voiceSession.current.setMuted(false);
      }
    } catch (error) {
      setVoiceKeepAwake(false);
      if (!startup.signal.aborted)
        setVoiceStatus(error.message || "Gemini Live could not connect.");
    } finally {
      if (voiceStartup.current === startup) voiceStartup.current = null;
    }
  };
  const toggleVoiceSpeaker = async () => {
    const next = !voiceSpeakerRef.current;
    voiceSpeakerRef.current = next;
    setVoiceSpeaker(next);
    try {
      if (voiceSession.current) await voiceSession.current.setSpeaker(next);
      else if (Native && Native.setLiveSpeaker) await Native.setLiveSpeaker(next);
    } catch (error) {
      showToast(error.message || "Could not change Live audio output", "error");
    }
  };
  const summarizeVoiceSession = async (transcript) => {
    const transcriptText = transcript
      .map((item) => `${item.role === "user" ? "User" : "Assistant"}: ${item.text}`)
      .join("\n")
      .slice(-14000);
    if (!transcriptText.trim()) return;
    const controller = typeof AbortController !== "undefined"
      ? new AbortController()
      : { signal: undefined, abort() {} };
    streamController.current = controller;
    const summaryBase = messagesRef.current.slice();
    const summaryTime = Date.now();
    const summaryText = "Summarizing the voice conversation…";
    setBusy(true);
    changeMessages([...summaryBase, { role: "assistant", text: summaryText, time: summaryTime, pending: true }], "Home");
    try {
      const result = await streamReply({
        provider: settings.provider,
        model: settings.model,
        keys: providerKeysRef.current[settings.provider],
        messages: [{
          role: "user",
          text: `Summarize this completed live voice conversation for continuation in the current text chat. Capture the user's goals, important facts, decisions, actions, and unresolved questions. Do not invent details. Return only the useful summary.\n\n${transcriptText}`,
        }],
        systemPrompt: [settings.systemPrompt, appWideMemoryPrompt(settings.appWideMemory), memoryPrompt(settings.memory)].filter(Boolean).join("\n\n"),
        signal: controller.signal,
        ...providerRoutingOptions,
      });
      if (controller.navigationCancelled || controller.signal?.aborted) return;
      const finalText = String(result || "").trim();
      if (!finalText) throw new Error("The model returned an empty summary.");
      changeMessages([
        ...summaryBase,
        { role: "assistant", text: `Voice conversation summary\n\n${finalText}`, time: Date.now() },
      ], "Home");
      showToast("Voice summary added to chat", "success");
    } catch (error) {
      if (!controller.navigationCancelled && !controller.signal?.aborted) {
        changeMessages([
          ...summaryBase,
          {
            role: "assistant",
            text: `Voice conversation transcript\n\nAutomatic summarization failed (${String(error?.message || "provider unavailable")}). The transcript is preserved below.\n\n${transcriptText}`,
            time: Date.now(),
          },
        ], "Home");
        showToast("Summary could not be generated; voice transcript was saved", "error");
      }
    } finally {
      if (streamController.current === controller) streamController.current = null;
      setBusy(false);
    }
  };
  const stopVoice = async (options = {}) => {
    const hadSession = !!voiceSession.current;
    voiceStartup.current?.abort();
    voiceStartup.current = null;
    try {
      await voiceSession.current?.stop();
    } finally {
      voiceSession.current = null;
      setVoiceKeepAwake(false);
      setVoice(false);
      setMuted(false);
      setAudioLevel(0);
      const transcript = voiceTranscriptRef.current.slice();
      voiceTranscriptRef.current = [];
      if (hadSession && options.summarize !== false && transcript.length)
        await summarizeVoiceSession(transcript);
    }
  };

  useEffect(() => {
    if (!loaded || startupHandled.current) return undefined;
    startupHandled.current = true;
    if (settings.startupMode === "images") {
      beginNewChat("Images");
      return undefined;
    }
    if (settings.startupMode === "live") {
      beginNewChat("Home");
      const timer = setTimeout(() => startVoice(), 700);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [loaded, settings.startupMode]);

  useEffect(() => {
    let resumeTimer = null;
    const subscription = AppState.addEventListener("change", (state) => {
      const wasActive = appStateRef.current === "active";
      appStateRef.current = state;
      if (state === "background") {
        if (resumeTimer) clearTimeout(resumeTimer);
        resumeTimer = null;
      } else if (settings.startupMode === "live" && !wasActive && loaded && !voiceSession.current && !voiceStartup.current) {
        resumeTimer = setTimeout(() => startVoice(), 600);
      }
    });
    return () => {
      if (resumeTimer) clearTimeout(resumeTimer);
      subscription?.remove?.();
    };
  }, [loaded, settings.startupMode]);

  const addPhoto = async () => {
    if (!Native || !Native.pickImage) {
      Alert.alert(
        "Photos unavailable",
        "This build does not include the iPhone photo picker."
      );
      return;
    }
    try {
      const result = await Native.pickImage();
      if (result && result.uri) setAttachments((old) => [...old, result].slice(0, 5));
    } catch (error) {
      Alert.alert("Could not open Photos", error.message || "Try again.");
    }
  };
  const addFiles = async () => {
    if (!Native || !Native.pickAttachments) {
      showToast("Files picker is missing in this build", "error");
      return;
    }
    try {
      const result = await Native.pickAttachments();
      if (!result || result.cancelled) return;
      const incoming = Array.isArray(result.attachments) ? result.attachments : [];
      setAttachments((old) => {
        const combined = [...old, ...incoming];
        if (combined.length > 5) showToast("Up to 5 attachments per message", "info");
        return combined.slice(0, 5);
      });
    } catch (error) {
      showToast(error.message || "Could not open Files", "error");
    }
  };
  const addDecisionFiles = async () => {
    if (!Native || !Native.pickAttachments) {
      showToast("Files picker is missing in this build", "error");
      return;
    }
    try {
      const result = await Native.pickAttachments();
      if (!result || result.cancelled) return;
      const incoming = Array.isArray(result.attachments) ? result.attachments : [];
      setDecisionAttachments((previous) => {
        const combined = [...previous, ...incoming];
        if (combined.length > 5) showToast("Up to 5 decision attachments", "info");
        return combined.slice(0, 5);
      });
      setDecisionResult(null);
    } catch (error) {
      showToast(error.message || "Could not open Files", "error");
    }
  };
  const openAttachmentChooser = () => {
    const options = ["Photos", "Browse Files (select multiple)", "Cancel"];
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Add to message", options, cancelButtonIndex: 2, userInterfaceStyle: light ? "light" : "dark" },
      (index) => { if (index === 0) addPhoto(); else if (index === 1) addFiles(); }
    );
  };
  const saveKeyList = async (provider, next) => {
    const clean = [
      ...new Set(next.map((value) => value.trim()).filter(Boolean)),
    ];
    try {
      await saveKeys(provider, clean);
      setKeys((previous) => ({ ...previous, [provider]: clean }));
      setKeyCooldowns((previous) => Object.keys(previous).reduce((next, id) => {
        if (id.split(":")[1] !== provider) next[id] = previous[id];
        return next;
      }, {}));
      showToast(clean.length ? "API key saved securely" : "API keys removed", "success");
      return true;
    } catch (_) {
      showToast("Could not save API key to Keychain", "error");
      return false;
    }
  };

  const saveIncognitoChat = () => {
    const current = messagesRef.current.slice();
    if (!incognito || !current.length) return;
    Alert.prompt(
      "Save incognito chat",
      "Choose a name for this chat.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Save",
          onPress: (value) => {
            const title = String(value || "").trim().slice(0, 80);
            if (!title) {
              showToast("Enter a name to save this chat", "error");
              return;
            }
            const id = makeId();
            setChats((previous) => [
              {
                id,
                title,
                page: page === "Images" ? "Images" : "Home",
                pinned: false,
                updated: Date.now(),
                messages: normalizeMessages(current),
              },
              ...previous,
            ].slice(0, 24));
            setActiveId(id);
            activeRef.current = id;
            setIncognito(false);
            showToast("Chat saved to your history", "success");
          },
        },
      ],
      "plain-text",
      titleForMessages(current)
    );
  };

  const exportBackup = async () => {
    if (!Native || !Native.exportBackup) {
      Alert.alert(
        "Backup unavailable",
        "The Files backup picker is missing in this build."
      );
      return;
    }
    try {
      const assets = {};
      let total = 0;
      const all = chatsRef.current.flatMap((chat) => chat.messages || []);
      for (const message of all) {
        const files = [
          ...(message.imageUri ? [{ uri: message.imageUri, name: "Photo.jpg", mimeType: message.imageMimeType || "image/jpeg", legacyImage: true }] : []),
          ...(Array.isArray(message.attachments) ? message.attachments : []),
        ];
        for (const file of files) if (file.uri && !assets[file.uri]) {
          const base64 = file.legacyImage
            ? await Native.readImageBase64(file.uri)
            : await Native.readAttachmentBase64(file.uri);
          total += base64.length;
          if (total > 16 * 1024 * 1024 * 4 / 3)
            throw new Error("Attachments exceed the 16 MB backup limit.");
          assets[file.uri] = { data: base64, name: file.name || "Attachment", mimeType: file.mimeType || "application/octet-stream" };
        }
      }
      const json = JSON.stringify(
        createBackup({ chats: chatsRef.current, settings, assets })
      );
      await Native.exportBackup(json);
      Alert.alert(
        "Backup ready",
        "Choose a location in Files. API keys are not included."
      );
    } catch (error) {
      Alert.alert("Backup failed", error.message || "Could not create backup.");
    }
  };
  const restoreBackup = async () => {
    if (!Native || !Native.importBackup) {
      Alert.alert(
        "Restore unavailable",
        "The Files backup picker is missing in this build."
      );
      return;
    }
    try {
      const result = await Native.importBackup();
      if (!result || result.cancelled) return;
      const parsed = parseBackup(result.json || "");
      const restored = parsed.chats;
      Alert.alert(
        "Restore backup?",
        `Replace local chats and preferences with ${restored.length} saved chats? API keys in Keychain will stay as they are.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Restore",
            style: "destructive",
            onPress: async () => {
              try {
                const uriMap = {};
                for (const [oldUri, value] of Object.entries(parsed.assets || {})) {
                  const asset = typeof value === "string" ? { data: value, name: "Photo.jpg", mimeType: "image/jpeg" } : value;
                  uriMap[oldUri] = await Native.saveAttachmentBase64(asset.data, asset.mimeType, asset.name);
                }
                const restoredChats = restored.map((chat) => ({
                  ...chat,
                  messages: chat.messages.map((message) => ({
                    ...message,
                    ...(message.imageUri && uriMap[message.imageUri] ? { imageUri: uriMap[message.imageUri].uri } : {}),
                    ...(Array.isArray(message.attachments) ? { attachments: message.attachments.map((file) => uriMap[file.uri] || file) } : {}),
                  })),
                }));
                setChats(restoredChats);
                setMessages([]);
                setActiveId(null);
                setSettings(normalizeSettings(parsed.settings || {}));
                navigate("Home");
                Alert.alert(
                  "Restore complete",
                  "Your saved chats and preferences are restored."
                );
              } catch (error) {
                Alert.alert(
                  "Restore failed",
                  error.message || "Could not restore this backup."
                );
              }
            },
          },
        ]
      );
    } catch (error) {
      Alert.alert(
        "Restore failed",
        error.message || "Could not read this backup."
      );
    }
  };

  const openChatMenu = (chat) =>
    Alert.alert(chat.title || "Chat", undefined, [
      {
        text: chat.pinned ? "Unpin" : "Pin",
        onPress: () =>
          setChats((previous) =>
            previous.map((item) =>
              item.id === chat.id ? { ...item, pinned: !item.pinned } : item
            )
          ),
      },
      {
        text: "Rename",
        onPress: () =>
          Alert.prompt(
            "Rename chat",
            undefined,
            (value) => {
              if (value && value.trim())
                setChats((previous) =>
                  previous.map((item) =>
                    item.id === chat.id
                      ? { ...item, title: value.trim().slice(0, 80) }
                      : item
                  )
                );
            },
            "plain-text",
            chat.title
          ),
      },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          setChats((previous) =>
            previous.filter((item) => item.id !== chat.id)
          );
          if (activeId === chat.id) beginNewChat();
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  const openMessageMenu = (index) =>
    Alert.alert("Message", undefined, [
      {
        text: "Copy",
        onPress: () => Native?.copyText?.(messages[index].text || ""),
      },
      {
        text: "Edit",
        onPress: () => {
          const item = messages[index];
          setMessages(messages.slice(0, index));
          setEditIndex(index);
          setDraft(item.text || "");
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);

  const textColor = theme.text;
  const renderInline = (text, key) => (
    <Text key={key} style={{ color: textColor }}>
      {inlineParts(text).map((part, index) => (
        <Text
          key={index}
          style={
            part.type === "bold"
              ? styles.bold
              : part.type === "italic"
              ? styles.italic
              : part.type === "strike"
              ? styles.strike
              : part.type === "code"
              ? styles.inlineCode
              : part.type === "link"
              ? styles.inlineLink
              : null
          }
          onPress={part.type === "link" && part.url
            ? () => Linking.openURL(part.url).catch(() => showToast("Could not open source link", "error"))
            : undefined}
          accessibilityRole={part.type === "link" ? "link" : undefined}
        >
          {part.text}
        </Text>
      ))}
    </Text>
  );
  const renderMarkdown = (text) =>
    parseMarkdown(text).map((block, index) => {
      if (block.type === "table")
        return (
          <ScrollView
            horizontal
            key={index}
            style={styles.tableScroll}
            showsHorizontalScrollIndicator={false}
            directionalLockEnabled
            onTouchStartCapture={() => { tableTouch.current = true; }}
            onTouchStart={() => { tableTouch.current = true; }}
            onTouchEnd={() => { tableTouch.current = false; }}
            onTouchCancel={() => { tableTouch.current = false; }}
          >
            <View style={styles.table}>
              {[block.headers, ...block.rows].map((row, rowIndex) => (
                <View
                  key={rowIndex}
                  style={[styles.tableRow, rowIndex === 0 && styles.tableHead]}
                >
                  {row.map((cell, cellIndex) => (
                    <View key={cellIndex} style={styles.tableCell}>
                      {renderInline(cell, `${index}-${rowIndex}-${cellIndex}`)}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        );
      if (block.type === "rule")
        return <View key={index} style={styles.rule} />;
      if (block.type === "codeBlock")
        return (
          <ScrollView key={index} horizontal style={styles.codeBlock}>
            <Text selectable style={styles.codeText}>
              {block.text}
            </Text>
          </ScrollView>
        );
      const value = `${
        block.type === "unordered"
          ? "• "
          : block.type === "ordered"
          ? `${block.marker}. `
          : block.type === "quote"
          ? "│ "
          : ""
      }${block.text || ""}`;
      return (
        <Text
          key={index}
          style={[
            styles.mdBlock,
            block.type === "heading" && styles.heading,
            block.type === "quote" && styles.quote,
          ]}
        >
          {renderInline(value, `${index}-inline`)}
        </Text>
      );
    });

  const renderMessages = (list) => (
    <View style={styles.messageList}>
      {list.map((item, index) => (
        <View
          key={`${item.time || index}-${index}`}
          style={[styles.messageRow, item.role === "user" && styles.userRow]}
        >
          {item.role === "assistant" && (
            <Text style={styles.assistantMark}>✦</Text>
          )}
          <Pressable
            onLongPress={
              item.role === "user" ? () => openMessageMenu(index) : undefined
            }
            delayLongPress={520}
            style={[
              styles.bubble,
              item.role === "user" ? styles.userBubble : styles.assistantBubble,
            ]}
          >
          {item.imageUri && (
              <Image
                source={{ uri: item.imageUri }}
                style={styles.messageImage}
                resizeMode="cover"
              />
            )}
          {Array.isArray(item.attachments) && item.attachments.length > 0 && (
            <View style={styles.messageAttachments}>
              {item.attachments.map((file, fileIndex) => (
                file.mimeType && file.mimeType.indexOf("image/") === 0 ? (
                  <Image key={`${file.uri}-${fileIndex}`} source={{ uri: file.uri }} style={styles.messageImage} resizeMode="cover" />
                ) : (
                  <View key={`${file.uri}-${fileIndex}`} style={styles.messageFile}>
                    <Text style={styles.messageFileIcon}>▤</Text>
                    <Text numberOfLines={1} style={styles.messageFileName}>{file.name || "Attachment"}</Text>
                  </View>
                )
              ))}
            </View>
          )}
            {item.text ? (
              item.role === "assistant" ? (
                renderMarkdown(item.text)
              ) : (
                <Text selectable style={styles.userText}>
                  {item.text}
                </Text>
              )
            ) : item.pending ? (
              <Text style={styles.muted}>Thinking…</Text>
            ) : null}
          </Pressable>
          {item.role === "assistant" && item.activity && (
            <View style={styles.activityWrap}>
              {(() => {
                const activityKey = `${item.time || index}-${index}`;
                const isOpen = !!expandedActivity[activityKey];
                const trace = item.activity || {};
                const steps = Array.isArray(trace.steps) ? trace.steps : [];
                return (
                  <>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`${isOpen ? "Hide" : "Show"} agent activity`}
                      onPress={() => setExpandedActivity((previous) => ({ ...previous, [activityKey]: !previous[activityKey] }))}
                      style={styles.activityToggle}
                    >
                      <Text style={styles.activityChevron}>{isOpen ? "⌄" : "›"}</Text>
                      <Text numberOfLines={1} style={styles.activityToggleText}>
                        Agent activity · {trace.summary || `${steps.length} actions`}
                      </Text>
                    </TouchableOpacity>
                    {isOpen && (
                      <View style={styles.activityPanel}>
                        {steps.length ? steps.map((step, stepIndex) => (
                          <View key={`${step.name || "tool"}-${stepIndex}`} style={styles.activityStep}>
                            <View style={styles.activityStepHeader}>
                              <Text style={[
                                styles.activityStatus,
                                step.status === "success" ? styles.activitySuccess : null,
                                step.status === "error" ? styles.activityError : null,
                              ]}>
                                {step.status === "success" ? "✓" : step.status === "error" ? "!" : "…"}
                              </Text>
                              <Text style={styles.activityName}>
                                {String(step.name || "Tool call").replace(/_/g, " ")}
                              </Text>
                            </View>
                            {!!step.arguments && Object.keys(step.arguments).length > 0 && (
                              <Text selectable style={styles.activityDetail}>
                                Request: {JSON.stringify(step.arguments)}
                              </Text>
                            )}
                            {!!step.detail && <Text selectable style={styles.activityDetail}>{String(step.detail)}</Text>}
                          </View>
                        )) : (
                          <Text style={styles.activityDetail}>
                            {trace.summary === "No connector action was requested"
                              ? "The model replied without issuing an iOS tool call. No device or Apple data was changed."
                              : "No tool calls were recorded for this response."}
                          </Text>
                        )}
                        {trace.stoppedAtLimit && (
                          <Text style={styles.activityLimit}>The model reached the action limit before it returned a final reply. The action results above are the completed work.</Text>
                        )}
                        <Text style={styles.activityPrivacy}>Action trace only; private model reasoning is not displayed.</Text>
                      </View>
                    )}
                  </>
                );
              })()}
            </View>
          )}
          {item.role === "assistant" && !item.pending && (
            <View style={styles.responseActions}>
              <TouchableOpacity
                onPress={() => Native?.copyText?.(item.text || "")}
              >
                <Text style={styles.actionText}>Copy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  const key = `${item.time || index}-${index}`;
                  if (speakingKeyRef.current === key) {
                    stopReadAloud();
                    return;
                  }
                  stopReadAloud();
                  speakingKeyRef.current = key;
                  setSpeakingKey(key);
                  Promise.resolve(Native?.speakText?.(item.text || "")).catch(
                    () => stopReadAloud()
                  );
                }}
              >
                <Text style={styles.actionText}>
                  {speakingKey === `${item.time || index}-${index}`
                    ? "Stop reading"
                    : "Read aloud"}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      ))}
    </View>
  );

  const composer = (
    <View style={styles.composerDock}>
      {audioRecording && (
        <View style={styles.keyboardDictationHint}>
          <Text style={styles.keyboardDictationHintText}>Recording audio…</Text>
          <TouchableOpacity
            onPress={() => stopLocalAudioRecording().catch((error) => showToast(error.message || "Could not stop recording", "error"))}
            accessibilityLabel="Stop audio recording"
          >
            <Text style={styles.keyboardDictationHintClose}>■ Stop</Text>
          </TouchableOpacity>
        </View>
      )}
      {keyboardDictationHint && (
        <View style={styles.keyboardDictationHint}>
          <Text style={styles.keyboardDictationHintText}>
            Tap the microphone on the iPhone keyboard to dictate
          </Text>
          <TouchableOpacity
            onPress={() => setKeyboardDictationHint(false)}
            accessibilityLabel="Dismiss dictation hint"
          >
            <Text style={styles.keyboardDictationHintClose}>×</Text>
          </TouchableOpacity>
        </View>
      )}
      {attachments.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.attachmentStrip}>
          {attachments.map((file, index) => (
            <View key={`${file.uri}-${index}`} style={styles.attachmentRow}>
              {file.mimeType && file.mimeType.indexOf("image/") === 0
                ? <Image source={{ uri: file.uri }} style={styles.attachmentThumb} />
                : <Text style={styles.attachmentFileIcon}>▤</Text>}
              <Text style={styles.attachmentName} numberOfLines={1}>{file.name || "Attachment"}</Text>
              <TouchableOpacity onPress={() => setAttachments((old) => old.filter((_, i) => i !== index))}>
                <Text style={styles.removeAttachment}>×</Text>
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
      )}
      <View style={styles.composer}>
        <TouchableOpacity
          style={styles.plusButton}
          onPress={openAttachmentChooser}
          accessibilityLabel="Add photos or files"
        >
          <Text style={styles.plusText}>＋</Text>
        </TouchableOpacity>
        <TextInput
          ref={composerInputRef}
          value={draft}
          onChangeText={(text) => {
            setDraft(text);
            if (text) setKeyboardDictationHint(false);
          }}
          placeholder={
            page === "Images"
              ? "Describe or ask about an image…"
              : "Message Packet Agent…"
          }
          placeholderTextColor={theme.subtle}
          style={styles.input}
          multiline
          maxLength={6000}
          returnKeyType="default"
          onSubmitEditing={() => {}}
          onFocus={trackInputFocus}
          onBlur={() => {
            if (!keyboardVisible) focusedInputTarget.current = null;
          }}
        />
        {busy ? (
          <TouchableOpacity
            style={styles.stopButton}
            onPress={cancelStream}
            accessibilityLabel="Stop response"
          >
            <Text style={styles.stopIcon}>■</Text>
          </TouchableOpacity>
        ) : draft.trim() || attachments.length ? (
          <TouchableOpacity
            style={styles.sendButton}
            onPress={() => send()}
          >
            <Text style={styles.sendIcon}>↑</Text>
          </TouchableOpacity>
        ) : page === "Images" ? null : (
          <View style={styles.micActions}>
            <TouchableOpacity
              style={styles.liveVoiceButton}
              onPress={startVoice}
              accessibilityLabel="Start Gemini Live voice chat"
            >
              <Text style={styles.liveVoiceIcon}>◉</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );

  const openModelPicker = () => {
    if (page === "Decision") {
      const options = [...DECISION_MODELS.map((model) => model.label), "Google API settings…", "Cancel"];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: "Decision model",
          message: "Gemini Decisions API",
          options,
          cancelButtonIndex: options.length - 1,
          userInterfaceStyle: light ? "light" : "dark",
        },
        (index) => {
          if (index < DECISION_MODELS.length) {
            setSettings((previous) => ({ ...previous, decisionModel: DECISION_MODELS[index].id }));
            setDecisionResult(null);
          } else if (index === DECISION_MODELS.length) navigate("Settings");
        }
      );
      return;
    }
    if (page === "Images") {
      const imageOptions = IMAGE_MODELS.map(
        (model) => `${model.label} · ${PROVIDERS[model.provider].label}`
      );
      const options = [
        ...imageOptions,
        "Google API settings…",
        "OpenRouter API settings…",
        "Cancel",
      ];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: MODEL_CATEGORIES.image,
          message: "Choose an image generation model",
          options,
          cancelButtonIndex: options.length - 1,
          userInterfaceStyle: light ? "light" : "dark",
        },
        (index) => {
          if (index < IMAGE_MODELS.length)
            setSettings((previous) => ({ ...previous, imageModel: IMAGE_MODELS[index].id }));
          else if (index < options.length - 1) {
            const provider = index === IMAGE_MODELS.length ? "gemini" : "openrouter";
            setSettings((previous) => ({
              ...previous,
              provider,
              model: PROVIDERS[provider].models.some((model) => model.id === previous.model)
                ? previous.model
                : PROVIDERS[provider].models[0].id,
            }));
            navigate("Settings");
          }
        }
      );
      return;
    }
    const models = currentProvider.models;
    const options = [
      ...models.map((model) => model.label),
      "Provider settings…",
      "Cancel",
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `${MODEL_CATEGORIES.language} model`,
        message: currentProvider.label,
        options,
        cancelButtonIndex: options.length - 1,
        userInterfaceStyle: light ? "light" : "dark",
      },
      (index) => {
        if (index < models.length)
          setSettings((previous) => ({ ...previous, model: models[index].id }));
        else if (index === models.length) navigate("Settings");
      }
    );
  };
  const modelPicker = (
    <View style={styles.modelWrap}>
      <TouchableOpacity
        style={styles.modelButton}
        onPress={openModelPicker}
        accessibilityRole="button"
        accessibilityLabel={`Choose model. Current model: ${currentModel.label}`}
      >
        <Text style={styles.modelGem}>✦</Text>
        <Text style={styles.modelLabel} numberOfLines={1}>
          {page === "Images" ? "Nano Banana" : currentModel.label}
        </Text>
        <Text style={styles.modelCaret}>⌄</Text>
      </TouchableOpacity>
    </View>
  );

  const saveSettings = async () => {
    if (keyDraft.trim()) {
      const next = [...keys[keyProvider], keyDraft.trim()];
      const saved = await saveKeyList(keyProvider, next);
      if (!saved) return;
      setKeyDraft("");
    }
    setSettingsSection("");
    navigate("Home");
  };
  const renderSettings = () => {
    const folderInfo = {
      appearance: "Choose the black or white theme and set up quick access to voice mode.",
      startup: "Choose what Packet Agent opens when it starts. Live Speech needs microphone permission and a working Google AI Studio key.",
      models: "Choose defaults for chat, image generation, Live Speech, and decisions. Provider keys are saved in iOS Keychain.",
      limits: "Set how many days a rate-limited key is paused for each feature. Other available keys can be tried during that request.",
      assistant: "Manage saved app-wide key/value memory and the profile instructions sent with new requests.",
      backup: "Export or restore chats and preferences using a location you choose. Provider keys stay in iOS Keychain.",
    };
    const pageInfo = {
      appearance: "Theme changes apply across Packet Agent. The voice widget can open Live Speech from the iOS Today View; iOS does not allow a floating button over other apps.",
      startup: "Chat opens a normal new chat. Image Studio opens a new image conversation. Live Speech starts a Gemini Live session after the app loads.",
      models: "Model choices are separated by task. API keys are stored securely in iOS Keychain and are not included in backups.",
      limits: "A cooldown is applied only after a provider reports a rate or quota limit. Cooldowns are separate for chat, decisions, image generation, and Live Speech.",
      assistant: "Memory and profile text can be included in requests to your chosen AI provider. Memory changes only when you save them or explicitly ask the agent to do so.",
      backup: "Backups include chats and preferences. API keys remain in Keychain and must be entered again if you restore on another installation.",
    };
    const infoButton = (title, message) => (
      <TouchableOpacity
        style={styles.infoButton}
        onPress={() => Alert.alert(title, message, [{ text: "OK" }])}
        accessibilityRole="button"
        accessibilityLabel={`Show information about ${title}`}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <View style={styles.eyeOuter}><View style={styles.eyePupil} /></View>
      </TouchableOpacity>
    );
    return (
    <ScrollView
      style={styles.pageScroll}
      contentContainerStyle={styles.settingsContent}
      keyboardShouldPersistTaps="handled"
    >
      {!settingsSection ? (
        <View style={styles.settingsFolders}>
          {[
            ["Appearance & voice", "Theme, voice access", "appearance", "◐"],
            ["Startup behavior", "Choose what opens on launch", "startup", "◉"],
            ["Models & providers", "Defaults, models and API keys", "models", "▱"],
            ["Rate limits", "Pause limited API keys by feature", "limits", "◴"],
            ["Assistant", "Memory and profile", "assistant", "◯"],
            ["Backup & restore", "Chats and preferences", "backup", "⟳"],
          ].map(([title, summary, id, glyph]) => (
            <View
              key={id}
              style={styles.settingsFolder}
            >
              <View style={styles.settingsFolderGlyph}><Text style={styles.settingsFolderGlyphText}>{glyph}</Text></View>
              <TouchableOpacity
                style={styles.settingsFolderCopy}
                onPress={() => setSettingsSection(id)}
                accessibilityRole="button"
                accessibilityLabel={title}
              >
                <Text style={styles.settingsFolderTitle}>{title}</Text>
              </TouchableOpacity>
              {infoButton(title, `${summary}. ${folderInfo[id]}`)}
              <TouchableOpacity style={styles.folderOpen} onPress={() => setSettingsSection(id)} accessibilityRole="button" accessibilityLabel={`Open ${title}`}>
                <Text style={styles.settingsFolderChevron}>›</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : (
        <>
          <TouchableOpacity
            style={styles.settingsBack}
            onPress={() => setSettingsSection("")}
            accessibilityRole="button"
            accessibilityLabel="Back to settings"
          >
            <Text style={styles.settingsBackText}>‹  Settings</Text>
          </TouchableOpacity>
          <View style={styles.settingsPageTitleRow}><Text style={styles.settingsPageTitle}>{({
            appearance: "Appearance & voice",
            startup: "Startup behavior",
            models: "Models & providers",
            limits: "Rate limits",
            assistant: "Assistant",
            backup: "Backup & restore",
          })[settingsSection]}</Text>{infoButton(({ appearance: "Appearance & voice", startup: "Startup behavior", models: "Models & providers", limits: "Rate limits", assistant: "Assistant", backup: "Backup & restore" })[settingsSection], pageInfo[settingsSection])}</View>
          {settingsSection === "startup" && (
            <View style={styles.settingsGroup}>
              {[
                ["default", "Chat"],
                ["images", "Image Studio"],
                ["live", "Live Speech"],
              ].map(([value, label]) => (
                <TouchableOpacity
                  key={value}
                  onPress={() => setSettings((previous) => ({ ...previous, startupMode: value }))}
                  style={styles.pickerRow}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: settings.startupMode === value }}
                >
                  <Text style={styles.settingLabel}>{label}</Text>
                  <Text style={styles.check}>{settings.startupMode === value ? "✓" : ""}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          {settingsSection === "limits" && (
            <View style={styles.settingsGroup}>
              {[
                ["llm", "Chat / LLM"],
                ["decision", "Decision"],
                ["image", "Image generation"],
                ["live", "Live Speech"],
              ].map(([category, label]) => (
                <View key={category} style={styles.cooldownRow}>
                  <Text style={styles.settingLabel}>{label}</Text>
                  <TouchableOpacity
                    style={styles.cooldownAdjust}
                    onPress={() => setSettings((previous) => ({
                      ...previous,
                      keyCooldownDays: { ...previous.keyCooldownDays, [category]: Math.max(1, (previous.keyCooldownDays?.[category] || 2) - 1) },
                    }))}
                    accessibilityLabel={`Decrease ${label} cooldown duration`}
                  ><Text style={styles.cooldownAdjustText}>−</Text></TouchableOpacity>
                  <Text style={styles.cooldownValue}>{settings.keyCooldownDays?.[category] || 2} days</Text>
                  <TouchableOpacity
                    style={styles.cooldownAdjust}
                    onPress={() => setSettings((previous) => ({
                      ...previous,
                      keyCooldownDays: { ...previous.keyCooldownDays, [category]: Math.min(30, (previous.keyCooldownDays?.[category] || 2) + 1) },
                    }))}
                    accessibilityLabel={`Increase ${label} cooldown duration`}
                  ><Text style={styles.cooldownAdjustText}>+</Text></TouchableOpacity>
                </View>
              ))}
            </View>
          )}
          {settingsSection === "appearance" && (
            <View style={styles.settingsGroup}>
      <View style={styles.inlineInfoTitle}><Text style={styles.sectionTitle}>Appearance</Text>{infoButton("Appearance", pageInfo.appearance)}</View>
      <TouchableOpacity
        style={styles.settingRow}
        onPress={toggleTheme}
        accessibilityRole="switch"
        accessibilityState={{ checked: light }}
        accessibilityLabel="Light theme"
      >
        <Text style={styles.settingLabel}>Light theme</Text>
        <View style={[styles.toggle, light && styles.toggleOn]}>
          <View style={[styles.toggleKnob, light && styles.toggleKnobOn]} />
        </View>
      </TouchableOpacity>
      <View style={styles.inlineInfoTitle}><Text style={styles.sectionTitle}>Voice access</Text>{infoButton("Voice access", "The in-app button opens Live Speech. To launch it from outside Packet Agent, add the Packet Agent Voice widget from the iOS Today View. iOS does not allow an app to float over other apps.")}</View>
      <TouchableOpacity
        style={styles.settingRow}
        onPress={() =>
          setSettings((previous) => ({
            ...previous,
            floatingVoice: !previous.floatingVoice,
          }))
        }
        accessibilityRole="switch"
        accessibilityState={{ checked: !!settings.floatingVoice }}
        accessibilityLabel="In-app floating voice button"
      >
        <Text style={styles.settingLabel}>In-app floating voice button</Text>
        <View style={[styles.toggle, settings.floatingVoice && styles.toggleOn]}>
          <View style={[styles.toggleKnob, settings.floatingVoice && styles.toggleKnobOn]} />
        </View>
      </TouchableOpacity>
            </View>
          )}
          {settingsSection === "models" && (
            <View style={styles.settingsGroup}>
      {(() => {
        const choose = (title, entries, current, onChoose) => {
          const labels = entries.map((entry) => entry.label);
          ActionSheetIOS.showActionSheetWithOptions({
            title,
            options: [...labels, "Cancel"],
            cancelButtonIndex: labels.length,
            userInterfaceStyle: light ? "light" : "dark",
          }, (index) => { if (index < entries.length) onChoose(entries[index].value); });
        };
        const row = (title, value, entries, onChoose) => (
          <TouchableOpacity style={styles.pickerRow} onPress={() => choose(title, entries, value, onChoose)} accessibilityRole="button">
            <Text style={styles.settingLabel}>{title}</Text>
            <Text numberOfLines={1} style={styles.pickerValue}>{entries.find((entry) => entry.value === value)?.label || "Select"}  ›</Text>
          </TouchableOpacity>
        );
        const providers = Object.keys(PROVIDERS).map((provider) => ({ value: provider, label: PROVIDERS[provider].label }));
        const modelEntries = (models) => models.map((model) => ({ value: model.id, label: model.label }));
        const allModels = [...Object.values(PROVIDERS).flatMap((provider) => provider.models), ...IMAGE_MODELS, ...SPEECH_MODELS, ...DECISION_MODELS];
        const modelLabel = (id) => allModels.find((model) => model.id === id)?.label || id;
        const specificRow = (title, value, models, onChoose) => (
          <TouchableOpacity style={styles.pickerRow} onPress={() => choose(title, modelEntries(models), value, onChoose)} accessibilityRole="button">
            <Text style={styles.settingLabel}>{title}</Text>
            <Text numberOfLines={1} style={styles.pickerValue}>{modelLabel(value)}  ›</Text>
          </TouchableOpacity>
        );
        return <>
          <View style={styles.inlineInfoTitle}><Text style={styles.sectionTitle}>Chat</Text>{infoButton("Chat models", "Choose the provider and language model used for new text chats.")}</View>
          {row("Default provider", settings.defaultProvider, providers, (provider) => setSettings((previous) => ({
            ...previous,
            defaultProvider: provider,
            defaultModel: PROVIDERS[provider].models.some((model) => model.id === previous.defaultModel) ? previous.defaultModel : PROVIDERS[provider].models[0].id,
          })))}
          {specificRow("Default model", settings.defaultModel, PROVIDERS[settings.defaultProvider].models, (model) => setSettings((previous) => ({ ...previous, defaultModel: model })))}
          <View style={styles.inlineInfoTitle}><Text style={styles.sectionTitle}>Other model types</Text>{infoButton("Other model types", "Choose separate defaults for image generation, Live Speech, and decision requests.")}</View>
          {specificRow("Image generation", settings.imageModel, IMAGE_MODELS, (model) => setSettings((previous) => ({ ...previous, imageModel: model })))}
          {specificRow("Live speech", settings.speechModel, SPEECH_MODELS, (model) => setSettings((previous) => ({ ...previous, speechModel: model })))}
          {specificRow("Decision", settings.decisionModel, DECISION_MODELS, (model) => setSettings((previous) => ({ ...previous, decisionModel: model })))}
          <View style={styles.inlineInfoTitle}><Text style={styles.sectionTitle}>API keys</Text>{infoButton("API keys", "Keys are stored in iOS Keychain. They are not included in a chat backup.")}</View>
          {row("Provider", keyProvider, providers, (provider) => { setKeyProvider(provider); setKeyDraft(""); })}
        </>;
      })()}
      {keys[keyProvider].map((key, index) => (
        <View key={`${keyProvider}-${index}-${key.length}`} style={styles.keyRow}>
          <Text style={styles.keyLabel}>
            {PROVIDERS[keyProvider].label} key {index + 1} ····{key.slice(-4)}
          </Text>
          <TouchableOpacity
            onPress={() => Alert.alert(
              "Remove API key?",
              `Remove key ${index + 1} from Keychain?`,
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Remove",
                  style: "destructive",
                  onPress: () => saveKeyList(keyProvider, keys[keyProvider].filter((_, i) => i !== index)),
                },
              ]
            )}
          >
            <Text style={styles.removeKey}>Remove</Text>
          </TouchableOpacity>
        </View>
      ))}
      <View style={styles.addKey}>
        <TextInput
          value={keyDraft}
          onChangeText={setKeyDraft}
          placeholder={`Add ${PROVIDERS[keyProvider].label} API key`}
          placeholderTextColor={theme.subtle}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.keyInput}
          onFocus={trackInputFocus}
          onBlur={() => { if (!keyboardVisible) focusedInputTarget.current = null; }}
        />
        <TouchableOpacity
          onPress={() => saveKeyList(keyProvider, [...keys[keyProvider], keyDraft]).then((saved) => { if (saved) setKeyDraft(""); })}
        >
          <Text style={styles.addKeyText}>Add</Text>
        </TouchableOpacity>
      </View>
            </View>
          )}
          {settingsSection === "assistant" && (
            <View style={styles.settingsGroup}>
              <View style={styles.assistantCard}>
                <View style={styles.inlineInfoTitle}>
                  <Text style={styles.sectionTitle}>System prompt / profile summary</Text>
                  {infoButton("System prompt / profile summary", "This text guides the assistant in future chats. Edit it here or ask the agent to summarize your context.")}
                </View>
                <TextInput
                  value={settings.systemPrompt}
                  onChangeText={(value) => setSettings((previous) => ({ ...previous, systemPrompt: value }))}
                  multiline
                  placeholder="Guide how the assistant should respond"
                  placeholderTextColor={theme.subtle}
                  style={styles.promptInput}
                  onFocus={trackInputFocus}
                  onBlur={() => { if (!keyboardVisible) focusedInputTarget.current = null; }}
                />
              </View>
              <View style={styles.assistantCard}>
                <View style={styles.inlineInfoTitle}>
                  <Text style={styles.sectionTitle}>App-wide memory</Text>
                  {infoButton("App-wide memory", "This note is included with future chat and Live Speech requests. Do not put secrets here; it is sent to the selected AI provider.")}
                </View>
                <TextInput
                  value={settings.appWideMemory}
                  onChangeText={(value) => setSettings((previous) => ({ ...previous, appWideMemory: value.slice(0, 6000) }))}
                  multiline
                  maxLength={6000}
                  placeholder="Add context available across chats"
                  placeholderTextColor={theme.subtle}
                  style={[styles.promptInput, { minHeight: 104 }]}
                  onFocus={trackInputFocus}
                  onBlur={() => { if (!keyboardVisible) focusedInputTarget.current = null; }}
                />
              </View>
              <View style={styles.assistantCard}>
                <View style={styles.inlineInfoTitle}>
                  <Text style={styles.sectionTitle}>Memory key-value pairs</Text>
                  {infoButton("Memory key-value pairs", "Save a short fact under a name such as “name” or “response style”. These saved pairs are available across chats until you remove them.")}
                </View>
                <TouchableOpacity
                  style={styles.addMemoryButton}
                  onPress={async () => {
                    try {
                      if (!Native?.promptMemoryPair) throw new Error("The native memory dialog is unavailable in this build.");
                      const pair = await Native.promptMemoryPair();
                      if (!pair || pair.cancelled) return;
                      const key = String(pair.key || "").trim().slice(0, 80);
                      const value = String(pair.value || "").trim().slice(0, 500);
                      if (!key || !value) { showToast("Enter both a key and value", "error"); return; }
                      setSettings((previous) => {
                        const entries = previous.memory || [];
                        const match = entries.findIndex((item) => item.key.toLowerCase() === key.toLowerCase());
                        return { ...previous, memory: [{ key, value, updated: Date.now() }, ...entries.filter((_, index) => index !== match)].slice(0, 50) };
                      });
                      showToast("Memory pair saved", "success");
                    } catch (error) {
                      showToast(error.message || "Could not add memory pair", "error");
                    }
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.addMemoryButtonText}>＋  Add key-value pair</Text>
                </TouchableOpacity>
                {(settings.memory || []).length ? (settings.memory || []).map((entry) => (
                  <View key={`memory-${entry.key}`} style={styles.memoryEntryRow}>
                    <View style={{ flex: 1, paddingRight: 12 }}>
                      <Text style={styles.settingLabel}>{entry.key}</Text>
                      <Text selectable style={styles.memoryValue}>{entry.value}</Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => Alert.alert("Remove memory pair?", `Remove “${entry.key}” from app-wide memory?`, [
                        { text: "Cancel", style: "cancel" },
                        { text: "Remove", style: "destructive", onPress: () => setSettings((previous) => ({ ...previous, memory: (previous.memory || []).filter((item) => item.key !== entry.key) })) },
                      ])}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove memory pair ${entry.key}`}
                    ><Text style={styles.removeKey}>Remove</Text></TouchableOpacity>
                  </View>
                )) : <Text style={styles.emptyMemory}>No saved pairs</Text>}
              </View>
            </View>
          )}
          {settingsSection === "backup" && (
            <View style={styles.settingsGroup}>
      <TouchableOpacity style={styles.backupButton} onPress={exportBackup}>
        <Text style={styles.backupText}>Export backup…</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.backupButton} onPress={restoreBackup}>
        <Text style={styles.backupText}>Restore backup…</Text>
      </TouchableOpacity>
            </View>
          )}
          <TouchableOpacity style={styles.saveButton} onPress={saveSettings}>
            <Text style={styles.saveText}>Done</Text>
          </TouchableOpacity>
        </>
      )}
    </ScrollView>
    );
  };

  const renderDrawer = () => (
    <Modal
      transparent
      visible={drawer}
      animationType="none"
      onRequestClose={closeDrawer}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.drawerKeyboardRoot}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.drawerRoot}>
          <Pressable style={styles.drawerShade} onPress={closeDrawer} />
          <Animated.View
            style={[styles.drawer, { transform: [{ translateX: drawerX }] }]}
          >
            <View style={styles.drawerHeader}>
              {searching ? (
                <Text style={styles.drawerBrand}>Search chats</Text>
              ) : (
                <View style={styles.drawerBrandRow}>
                  <Image
                    source={require("../web/icon.png")}
                    style={styles.drawerLogo}
                  />
                  <Text style={styles.drawerBrand}>Packet Agent</Text>
                </View>
              )}
              <TouchableOpacity
                onPress={searching ? stopChatSearch : closeDrawer}
                accessibilityLabel={
                  searching ? "Close search" : "Close sidebar"
                }
              >
                <Text style={styles.closeIcon}>×</Text>
              </TouchableOpacity>
            </View>
            {searching && (
              <View style={styles.drawerSearchBox}>
                <View style={styles.searchGlyph}>
                  <View style={styles.searchGlyphLens} />
                  <View style={styles.searchGlyphHandle} />
                </View>
                <TextInput
                  autoFocus
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search chats"
                  placeholderTextColor={theme.subtle}
                  style={styles.searchInput}
                  returnKeyType="search"
                  clearButtonMode="while-editing"
                  accessibilityLabel="Search chats"
                  onFocus={trackInputFocus}
                  onBlur={() => {
                    if (!keyboardVisible) focusedInputTarget.current = null;
                  }}
                />
              </View>
            )}
            <ScrollView
              style={styles.drawerScroll}
              contentContainerStyle={styles.drawerScrollContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
              {!searching && (
                <>
                  <TouchableOpacity
                    style={styles.newChatButton}
                    onPress={beginNewChat}
                    accessibilityLabel="New chat"
                  >
                    <View style={styles.newChatGlyph}>
                      <Text style={styles.newChatGlyphText}>＋</Text>
                    </View>
                    <Text style={styles.newChatText}>New chat</Text>
                  </TouchableOpacity>
                  {[
                    ["Images", "▧"],
                    ["More", "···"],
                  ].map(([item, glyph]) => (
                    <TouchableOpacity
                      key={item}
                      style={styles.drawerLink}
                      onPress={() => {
                        if (item === "Images") beginNewChat("Images");
                        else navigate(item);
                        setMenu("");
                        if (item !== "Images") closeDrawer();
                      }}
                    >
                      <Text style={styles.drawerLinkIcon}>{glyph}</Text>
                      <Text style={styles.drawerLinkText}>{item}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    style={styles.drawerLink}
                    onPress={startChatSearch}
                  >
                    <View style={styles.searchGlyph}>
                      <View style={styles.searchGlyphLens} />
                      <View style={styles.searchGlyphHandle} />
                    </View>
                    <Text style={styles.drawerLinkText}>Search chats</Text>
                  </TouchableOpacity>
                  <Text style={styles.drawerSection}>PINNED</Text>
                  {visibleChats
                    .filter((chat) => chat.pinned)
                    .map((chat) => (
                      <TouchableOpacity
                        key={chat.id}
                        onPress={() => chooseChat(chat)}
                        onLongPress={() => openChatMenu(chat)}
                        style={[
                          styles.chatItem,
                          activeId === chat.id && styles.chatSelected,
                        ]}
                      >
                        <Text numberOfLines={1} style={styles.chatTitle}>
                          {chat.title}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  <Text style={styles.drawerSection}>RECENT CHATS</Text>
                  {visibleChats
                    .filter((chat) => !chat.pinned)
                    .map((chat) => (
                      <TouchableOpacity
                        key={chat.id}
                        onPress={() => chooseChat(chat)}
                        onLongPress={() => openChatMenu(chat)}
                        style={[
                          styles.chatItem,
                          activeId === chat.id && styles.chatSelected,
                        ]}
                      >
                        <Text numberOfLines={1} style={styles.chatTitle}>
                          {chat.title}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  {!visibleChats.length && (
                    <Text style={styles.emptyHistory}>No saved chats</Text>
                  )}
                </>
              )}
              {searching &&
                visibleChats.length > 0 &&
                visibleChats.map((chat) => (
                  <TouchableOpacity
                    key={chat.id}
                    onPress={() => chooseChat(chat)}
                    onLongPress={() => openChatMenu(chat)}
                    style={[
                      styles.chatItem,
                      activeId === chat.id && styles.chatSelected,
                    ]}
                  >
                    <Text numberOfLines={1} style={styles.chatTitle}>
                      {chat.title}
                    </Text>
                  </TouchableOpacity>
                ))}
              {searching && !visibleChats.length && (
                <Text style={styles.emptyHistory}>
                  {search.trim() ? "No matching chats" : "No saved chats"}
                </Text>
              )}
            </ScrollView>
            {!searching && (
              <View style={styles.profileArea}>
                <TouchableOpacity
                  style={styles.profileRow}
                  onPress={() => {
                    const options = ["Settings", `Light theme: ${light ? "On" : "Off"}`, "Cancel"];
                    ActionSheetIOS.showActionSheetWithOptions(
                      { title: "Sanjay", options, cancelButtonIndex: 2, userInterfaceStyle: light ? "light" : "dark" },
                      (index) => {
                        if (index === 0) { navigate("Settings"); closeDrawer(); }
                        else if (index === 1) toggleTheme();
                      }
                    );
                  }}
                  accessibilityLabel="Sanjay account menu"
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>S</Text>
                  </View>
                  <Text style={styles.profileName}>Sanjay</Text>
                  <Text style={styles.profileChevron}>⌃</Text>
                </TouchableOpacity>
              </View>
            )}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );

  const runDecision = async () => {
    if (decisionBusy) return;
    setDecisionBusy(true);
    setDecisionResult(null);
    try {
      const result = await evaluateDecision({
        model: settings.decisionModel,
        keys: providerKeysRef.current.gemini,
        input: decisionInput,
        question: decisionQuestion,
        type: decisionType,
        options: decisionOptions,
        attachments: decisionAttachments,
        ...providerRoutingOptions,
      });
      setDecisionResult({ ...result, labels: decisionOptions });
    } catch (error) {
      showToast(String(error && error.message || "Decision request failed.").slice(0, 220), "error");
    } finally {
      setDecisionBusy(false);
    }
  };

  const renderDecision = () => {
    const answer = decisionResult && decisionResult.answer;
    const labels = decisionResult ? decisionResult.labels : [];
    const winnerId = answer && answer.choice;
    const winnerMatch = winnerId && /^option_(\d+)$/.exec(winnerId);
    const winnerLabel = winnerMatch ? labels[Number(winnerMatch[1]) - 1] : winnerId;
    return (
      <ScrollView
        style={styles.pageScroll}
        contentContainerStyle={styles.settingsContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.segment}>
          {[["choice", "Options"], ["noul", "Yes or no"]].map(([value, label]) => (
            <TouchableOpacity
              key={value}
              style={[styles.segmentItem, decisionType === value && styles.segmentActive]}
              onPress={() => { setDecisionType(value); setDecisionResult(null); }}
            >
              <Text style={[styles.segmentText, decisionType === value && styles.segmentTextActive]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.fieldLabel}>Information to evaluate</Text>
        <TextInput
          value={decisionInput}
          onChangeText={(value) => { setDecisionInput(value); setDecisionResult(null); }}
          placeholder="Enter information…"
          placeholderTextColor={theme.subtle}
          style={[styles.promptInput, { minHeight: 112, marginTop: 5 }]}
          multiline
          maxLength={12000}
          textAlignVertical="top"
        />

        <TouchableOpacity
          style={styles.decisionAttachButton}
          onPress={addDecisionFiles}
          accessibilityRole="button"
          accessibilityLabel="Add image, video, audio, or document files"
        >
          <Text style={styles.decisionAttachIcon}>＋</Text>
          <Text style={styles.decisionAttachText}>Add files</Text>
        </TouchableOpacity>
        {decisionAttachments.map((file, index) => (
          <View key={`${file.uri}-${index}`} style={styles.decisionFileRow}>
            <Text style={styles.decisionFileName} numberOfLines={1}>{file.name || "Attachment"}</Text>
            <TouchableOpacity
              onPress={() => {
                setDecisionAttachments((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
                setDecisionResult(null);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${file.name || "attachment"}`}
            >
              <Text style={styles.choiceChipRemove}>×</Text>
            </TouchableOpacity>
          </View>
        ))}

        <Text style={styles.fieldLabel}>Question</Text>
        <TextInput
          value={decisionQuestion}
          onChangeText={(value) => { setDecisionQuestion(value); setDecisionResult(null); }}
          placeholder="Enter question…"
          placeholderTextColor={theme.subtle}
          style={[styles.promptInput, { minHeight: 96, marginTop: 5 }]}
          multiline
          maxLength={1000}
          textAlignVertical="top"
        />

        {decisionType === "choice" && (
          <>
            <Text style={styles.fieldLabel}>Options</Text>
            <View style={styles.choiceInputBox}>
              <View style={styles.choiceChipList}>
                {decisionOptions.map((option, index) => (
                  <View key={`${option}-${index}`} style={styles.choiceChip}>
                    <Text style={styles.choiceChipText} numberOfLines={1}>{option}</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setDecisionOptions((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
                        setDecisionResult(null);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove option ${option}`}
                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    >
                      <Text style={styles.choiceChipRemove}>×</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
              <TextInput
                value={decisionOptionDraft}
                onChangeText={setDecisionOptionDraft}
                onSubmitEditing={() => {
                  const next = decisionOptionDraft.trim();
                  if (next && !decisionOptions.some((option) => option.toLowerCase() === next.toLowerCase())) {
                    setDecisionOptions((previous) => [...previous, next].slice(0, 255));
                    setDecisionResult(null);
                  }
                  setDecisionOptionDraft("");
                }}
                placeholder={decisionOptions.length ? "Add option" : "Type an option and press Return"}
                placeholderTextColor={theme.subtle}
                style={styles.choiceOptionInput}
                returnKeyType="done"
                blurOnSubmit={false}
                maxLength={120}
              />
            </View>
          </>
        )}

        <TouchableOpacity
          style={[styles.saveButton, decisionBusy && { opacity: 0.55 }]}
          onPress={runDecision}
          disabled={decisionBusy}
        >
          <Text style={styles.saveText}>{decisionBusy ? "Evaluating…" : "Evaluate decision"}</Text>
        </TouchableOpacity>

        {answer && (
          <View style={[styles.settingsGroup, { marginTop: 16, paddingTop: 13 }]}>
            <Text style={styles.sectionTitle}>Result</Text>
            {decisionResult.type === "choice" ? (
              <>
                <Text style={[styles.settingLabel, { fontSize: 16, fontWeight: "700", marginBottom: 8 }]}>{winnerLabel || "No choice returned"}</Text>
                {Object.keys(answer.probabilities || {}).map((key) => {
                  const match = /^option_(\d+)$/.exec(key);
                  const label = match ? labels[Number(match[1]) - 1] : key;
                  return (
                    <View key={key} style={styles.settingRow}>
                      <Text style={styles.settingLabel}>{label || key}</Text>
                      <Text style={styles.settingLabel}>{`${Math.round((Number(answer.probabilities[key]) || 0) * 100)}%`}</Text>
                    </View>
                  );
                })}
              </>
            ) : (
              <Text style={[styles.settingLabel, { fontSize: 16, fontWeight: "700" }]}>
                {`Yes probability: ${Math.round((Number(answer.noul) || 0) * 100)}%`}
              </Text>
            )}
            <Text style={[styles.hint, { marginTop: 9, marginBottom: 0 }]}>
              {`Confidence: ${Math.round((Number(answer.confidence) || 0) * 100)}%`}
            </Text>
          </View>
        )}
      </ScrollView>
    );
  };

  const renderConnectors = () => {
    const toolNames = (item) => [...CONNECTOR_TOOLS, ...APP_AGENT_TOOLS]
      .filter((tool) => tool.connector === item.id)
      .map((tool) => tool.name.replace(/_/g, " "));
    const summary = (item) => {
      if (item.state === "unavailable") return "Unavailable on iOS 12";
      if (item.id === "notes") return "Share sheet";
      if (item.id === "websearch") return "Firecrawl + DuckDuckGo";
      if (item.id === "camera") return "Photo and video";
      const count = toolNames(item).length;
      return `${count} ${count === 1 ? "tool" : "tools"}`;
    };
    const orderedItems = [...CONNECTOR_ITEMS].sort((a, b) =>
      CONNECTOR_DISPLAY_ORDER.indexOf(a.id) - CONNECTOR_DISPLAY_ORDER.indexOf(b.id));
    const connectorIcon = (id) => {
      if (id === "flashlight") return <View style={styles.torchIcon}><View style={styles.torchHead} /><View style={styles.torchBody} /></View>;
      if (id === "calendar") return <View style={styles.calendarIcon}><View style={styles.calendarPinLeft} /><View style={styles.calendarPinRight} /><View style={styles.calendarDivider} /><View style={styles.calendarDots}><View style={styles.calendarDot} /><View style={styles.calendarDot} /><View style={styles.calendarDot} /></View></View>;
      if (id === "reminders") return <View style={styles.listIcon}>{[0, 1, 2].map((key) => <View key={key} style={styles.listIconRow}><View style={styles.listIconDot} /><View style={styles.listIconLine} /></View>)}</View>;
      if (id === "notes") return <View style={styles.noteIcon}>{[0, 1, 2].map((key) => <View key={key} style={styles.noteIconLine} />)}</View>;
      if (id === "websearch") return <View style={styles.searchIconShape}><View style={styles.searchIconLens} /><View style={styles.searchIconHandle} /></View>;
      if (id === "camera") return <View style={styles.cameraIconShape}><View style={styles.cameraTop} /><View style={styles.cameraLens} /></View>;
      if (id === "calculator") return <View style={styles.calculatorIconShape}>{[0, 1, 2, 3, 4, 5].map((key) => <View key={key} style={styles.calculatorDot} />)}</View>;
      return <Text style={styles.connectorIconText}>{CONNECTOR_GLYPHS[id] || "◦"}</Text>;
    };
    return (
      <ScrollView style={styles.pageScroll} contentContainerStyle={styles.settingsContent} showsVerticalScrollIndicator={false}>
        {orderedItems.map((item) => (
          <View key={item.id} style={styles.connectorCard}>
            <View style={styles.connectorMainRow}>
              <View style={styles.connectorIcon}>
                {connectorIcon(item.id)}
              </View>
              <View style={styles.connectorCopy}>
                <Text style={[styles.settingLabel, item.state === "unavailable" && styles.connectorUnavailable]}>{item.title}</Text>
                <Text style={[styles.connectorToolsText, item.state === "unavailable" && styles.connectorUnavailable]} numberOfLines={1}>{summary(item)}</Text>
              </View>
              <Switch
                value={!!settings.connectors?.[item.id]}
                disabled={item.state === "unavailable"}
                trackColor={{ false: theme.border, true: theme.subtle }}
                thumbColor={settings.connectors?.[item.id] ? theme.text : theme.background}
                ios_backgroundColor={theme.border}
                onValueChange={(value) => {
                  if (item.id === "github" && value && !keys.github?.length) {
                    setGithubTokenDraft("");
                    setGithubCredentialModal(true);
                    return;
                  }
                  setSettings((previous) => ({ ...previous, connectors: { ...(previous.connectors || {}), [item.id]: value } }));
                }}
                accessibilityLabel={`${settings.connectors?.[item.id] ? "Disable" : "Enable"} ${item.title} connector`}
                accessibilityRole="switch"
              />
            </View>
            {item.id === "github" ? (
              <View style={styles.connectorCredentialBox}>
                <Text style={styles.hint}>{keys.github?.length ? "Token saved" : "No token added"}</Text>
                <View style={styles.connectorCredentialActions}>
                  <TouchableOpacity
                    style={styles.connectorCredentialButton}
                    onPress={() => { setGithubTokenDraft(""); setGithubCredentialModal(true); }}
                  >
                    <Text style={styles.connectorCredentialButtonText}>{keys.github?.length ? "Change token" : "Add token"}</Text>
                  </TouchableOpacity>
                  {!!keys.github?.length && (
                    <TouchableOpacity
                      style={styles.connectorCredentialButton}
                      onPress={() => Alert.alert("Remove GitHub token?", "This deletes the saved token from iOS Keychain and turns off the GitHub connector.", [
                        { text: "Cancel", style: "cancel" },
                        { text: "Remove", style: "destructive", onPress: async () => {
                          const removed = await saveKeyList("github", []);
                          if (removed) setSettings((previous) => ({ ...previous, connectors: { ...(previous.connectors || {}), github: false } }));
                        } },
                      ])}
                    >
                      <Text style={styles.connectorCredentialButtonText}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : null}
            {item.id === "websearch" ? (
              <View style={{ marginTop: 8 }}>
                {[
                  ["firecrawl", "Firecrawl"],
                  ["duckduckgo", "DuckDuckGo"],
                ].map(([id, title, detail]) => (
                  <View key={id} style={[styles.settingRow, { marginTop: 9 }]}>
                    <Text style={styles.settingLabel}>{title}</Text>
                    <Switch
                      value={settings.webSearchProviders?.[id] !== false}
                      onValueChange={(value) => setSettings((previous) => ({
                        ...previous,
                        webSearchProviders: {
                          firecrawl: previous.webSearchProviders?.firecrawl !== false,
                          duckduckgo: previous.webSearchProviders?.duckduckgo !== false,
                          [id]: value,
                        },
                      }))}
                      accessibilityLabel={`${settings.webSearchProviders?.[id] !== false ? "Disable" : "Enable"} ${title}`}
                      accessibilityRole="switch"
                    />
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ))}
      </ScrollView>
    );
  };

  const renderMore = () => (
    <View style={styles.moreGrid}>
      {[
        ["▧", "Images", "Images"],
        ["⌨", "Speech to text", "STT"],
        ["◖", "Text to speech", "TTS"],
        ["◈", "Custom bots", "Custom bots"],
        ["⌘", "Connectors", "Connectors"],
        ["◇", "Decision", "Decision"],
      ].map(([icon, label, action]) => (
        <TouchableOpacity
          key={label}
          style={styles.moreCard}
          onPress={() => {
            if (action === "STT") {
              openKeyboardDictation();
            } else if (action === "TTS") {
              const latest = [...messagesRef.current].reverse().find(
                (item) => item.role === "assistant" && !item.pending && String(item.text || "").trim()
              );
              if (!latest) {
                showToast("No assistant response to read yet.");
              } else if (speakingKeyRef.current === "more-tts") {
                stopReadAloud();
              } else {
                stopReadAloud();
                speakingKeyRef.current = "more-tts";
                setSpeakingKey("more-tts");
                Promise.resolve(Native?.speakText?.(latest.text)).catch(() => stopReadAloud());
              }
            } else if (action === "Images") beginNewChat("Images");
            else navigate(action);
          }}
        >
          <Text style={styles.moreIcon}>{icon}</Text>
          <Text style={styles.moreLabel}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  const homeBody = () => (
    <ScrollView
      ref={bodyScrollRef}
      style={styles.bodyScroll}
      contentContainerStyle={styles.bodyContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={80}
      onScroll={handleBodyScroll}
      onContentSizeChange={() => {
        if (messages.length && !awayFromBottom.current)
          bodyScrollRef.current?.scrollToEnd({ animated: false });
      }}
    >
      {messages.length ? (
        renderMessages(messages)
      ) : incognito ? (
        <View style={styles.welcome}>
          <Text style={styles.incognitoIcon}>◉</Text>
          <Text style={styles.welcomeTitle}>Incognito mode</Text>
          <Text style={styles.welcomeHint}>
            Chats here are not saved to your history.
          </Text>
        </View>
      ) : (
        <View style={styles.welcome}>
          <Text style={styles.welcomeTitle}>What can I help with?</Text>
          <View style={styles.suggestions}>
            {[
              "Plan my week",
              "Explain a topic",
            ].map((label, index) => (
              <TouchableOpacity
                key={label}
                style={styles.suggestion}
                onPress={() => {
                  setDraft(label);
                  setKeyboardDictationHint(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Use prompt: ${label}`}
              >
                <Text style={styles.suggestionGlyph}>
                  {["◌", "✧", "⌁", "↗"][index]}
                </Text>
                <Text style={styles.suggestionText}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}
    </ScrollView>
  );

  const imageBody = () => (
    <ScrollView
      ref={bodyScrollRef}
      style={styles.bodyScroll}
      contentContainerStyle={styles.bodyContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={80}
      onScroll={handleBodyScroll}
      onContentSizeChange={() => {
        if (messages.length && !awayFromBottom.current)
          bodyScrollRef.current?.scrollToEnd({ animated: false });
      }}
    >
      {messages.length ? (
        renderMessages(messages)
      ) : (
        <View style={styles.welcome}>
          <Text style={styles.imageMark}>▧</Text>
          <Text style={styles.welcomeTitle}>Image Studio</Text>
          <Text style={styles.welcomeHint}>
            Create or edit images with {currentModel.label}. Describe what you want, or attach an image as a reference.
          </Text>
        </View>
      )}
    </ScrollView>
  );

  const voiceOrbScale = 1 + Math.min(0.25, audioLevel * 0.4);
  const voiceIsListening = /^\s*listening\b/i.test(voiceStatus);
  return (
    <SafeAreaView
      style={styles.safe}
      {...pan.panHandlers}
      onTouchStartCapture={dismissKeyboardOutsideInput}
    >
      <StatusBar
        barStyle={light ? "dark-content" : "light-content"}
        backgroundColor={theme.background}
      />
      <KeyboardAvoidingView
        style={styles.keyboardShell}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          {page === "Connectors" ? (
            <TouchableOpacity
              onPress={() => navigate("More")}
              style={styles.connectorBackButton}
              accessibilityRole="button"
              accessibilityLabel="Back to More"
            >
              <Text style={styles.connectorBackArrow}>‹</Text>
              <Text style={styles.connectorBackLabel}>Packet Agent</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={openDrawer} style={styles.menuButton} accessibilityLabel="Open sidebar">
              <Text style={styles.menuGlyph}>☰</Text>
            </TouchableOpacity>
          )}
          {page === "More" ? (
            <Text style={styles.headerCenteredTitle}>More</Text>
          ) : page === "Settings" ? (
            <Text style={styles.headerCenteredTitle}>{page}</Text>
          ) : page === "Connectors" ? (
            <Text style={styles.headerConnectorTitle}>{page}</Text>
          ) : page === "Custom bots" ? (
            <Text style={styles.headerTitle}>{page}</Text>
          ) : (
            modelPicker
          )}
          {page === "Connectors" ? <View style={styles.headerAction} /> : <TouchableOpacity
            style={[styles.headerAction, incognito && styles.headerActionActive]}
            onPress={() => {
              if (["Settings", "Custom bots", "Connectors", "More", "Recent", "Decision"].includes(page)) navigate("Home");
              else if (incognito && messages.length) saveIncognitoChat();
              else if (messages.length || activeId || draft.trim() || attachments.length)
                beginNewChat(page === "Images" ? "Images" : "Home");
              else {
                setIncognito(!incognito);
                setMessages([]);
                messagesRef.current = [];
                setActiveId(null);
                activeRef.current = null;
              }
            }}
            accessibilityLabel={
              ["Settings", "Custom bots", "Connectors", "More", "Recent", "Decision"].includes(page)
                ? "Go home"
                : incognito && messages.length
                ? "Save incognito chat"
                : messages.length || activeId || draft.trim() || attachments.length
                ? "New chat"
                : "Toggle incognito mode"
            }
          >
            {["Settings", "Custom bots", "Connectors", "More", "Recent", "Decision"].includes(page) ? (
              <Text style={styles.headerActionText}>⌂</Text>
            ) : incognito && messages.length ? (
              <View style={styles.saveGlyph}>
                <View style={styles.saveSlot} />
                <View style={styles.saveLabel} />
              </View>
            ) : messages.length || activeId || draft.trim() || attachments.length ? (
              <Text style={styles.headerActionText}>✎</Text>
            ) : (
              <View style={styles.incognitoGlyph}>
                <View style={styles.incognitoHat} />
                <View style={styles.incognitoGlasses}>
                  <View style={styles.incognitoLens} />
                  <View style={styles.incognitoBridge} />
                  <View style={styles.incognitoLens} />
                </View>
              </View>
            )}
          </TouchableOpacity>}
        </View>
        {page === "Settings" ? (
          renderSettings()
        ) : page === "More" ? (
          renderMore()
        ) : page === "Home" ? (
          homeBody()
        ) : page === "Images" ? (
          imageBody()
        ) : page === "Decision" ? (
          renderDecision()
        ) : page === "Connectors" ? (
          renderConnectors()
        ) : page === "Custom bots" ? (
          <View style={styles.welcome}>
            <Text style={styles.welcomeTitle}>{page}</Text>
            <Text style={styles.welcomeHint}>Coming soon</Text>
          </View>
        ) : page === "Recent" ? (
          <ScrollView
            style={styles.pageScroll}
            contentContainerStyle={styles.settingsContent}
          >
            <Text style={styles.sectionTitle}>Recent chats</Text>
            {chats.map((chat) => (
              <TouchableOpacity
                key={chat.id}
                style={styles.settingRow}
                onPress={() => chooseChat(chat)}
                onLongPress={() => openChatMenu(chat)}
              >
                <Text numberOfLines={1} style={styles.settingLabel}>
                  {chat.title}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        ) : (
          homeBody()
        )}
        {showJumpToLatest && messages.length > 0 &&
          (page === "Home" || page === "Images") && (
            <TouchableOpacity
              style={styles.jumpLatest}
              onPress={jumpToLatest}
              accessibilityRole="button"
              accessibilityLabel="Jump to latest message"
            >
              <Text style={styles.jumpLatestIcon}>↓</Text>
            </TouchableOpacity>
          )}
        {(page === "Home" || page === "Images") && composer}
        {settings.floatingVoice && !voice && (
          <Animated.View
            style={[
              styles.floatingVoice,
              { transform: floatingPosition.getTranslateTransform() },
            ]}
            {...floatingPan.panHandlers}
          >
            <TouchableOpacity
              style={styles.floatingVoiceButton}
              onPress={openFloatingDictation}
              accessibilityLabel="Open voice typing"
            >
              <Text style={styles.floatingVoiceIcon}>🎙</Text>
            </TouchableOpacity>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
      {renderDrawer()}
      {!!toast && (
        <View
          pointerEvents="none"
          style={[styles.toast, styles[`toast_${toast.kind}`]]}
        >
          <Text style={styles.toastText} numberOfLines={3}>
            {toast.message}
          </Text>
        </View>
      )}
      <Modal
        visible={githubCredentialModal}
        transparent
        animationType="fade"
        onRequestClose={() => { setGithubCredentialModal(false); setGithubTokenDraft(""); }}
      >
        <View style={styles.githubModalShade}>
          <View style={styles.githubModalCard}>
            <Text style={styles.githubModalTitle}>Connect GitHub</Text>
            <Text style={styles.hint}>
              Paste a personal access token. Packet Agent checks it with GitHub and stores it in iOS Keychain. For a fine-grained token, grant repository Metadata read and Issues read; add Issues write only if you want issue creation.
            </Text>
            <TextInput
              value={githubTokenDraft}
              onChangeText={setGithubTokenDraft}
              style={styles.githubTokenInput}
              placeholder="GitHub personal access token"
              placeholderTextColor={theme.subtle}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              textContentType="password"
              editable={!githubCredentialBusy}
              accessibilityLabel="GitHub personal access token"
            />
            <TouchableOpacity
              style={styles.githubTokenHelp}
              onPress={() => Linking.openURL("https://github.com/settings/personal-access-tokens").catch(() => showToast("Could not open GitHub token settings", "error"))}
            >
              <Text style={styles.connectorCredentialButtonText}>Open GitHub token settings</Text>
            </TouchableOpacity>
            <View style={styles.githubModalActions}>
              <TouchableOpacity
                style={styles.connectorCredentialButton}
                disabled={githubCredentialBusy}
                onPress={() => { setGithubCredentialModal(false); setGithubTokenDraft(""); }}
              >
                <Text style={styles.connectorCredentialButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.githubConnectButton, githubCredentialBusy && { opacity: 0.55 }]}
                disabled={githubCredentialBusy}
                onPress={saveGitHubCredential}
              >
                <Text style={styles.githubConnectButtonText}>{githubCredentialBusy ? "Checking…" : "Connect"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={voice}
        animationType="fade"
        onRequestClose={stopVoice}
        statusBarTranslucent
      >
        <View style={styles.voiceScreen}>
          <View style={styles.voiceTopBar}>
            <View style={styles.voiceRouteSwitch}>
              <TouchableOpacity
                style={[styles.voiceRouteChoice, voiceSpeaker && styles.voiceRouteChoiceActive]}
                onPress={() => { if (!voiceSpeaker) toggleVoiceSpeaker(); }}
                accessibilityRole="button"
                accessibilityState={{ selected: voiceSpeaker }}
                accessibilityLabel="Use speaker output"
              >
                <View style={styles.voiceSpeakerGlyph}>
                  <View style={[styles.voiceSpeakerBox, voiceSpeaker && styles.voiceRouteShapeActive]} />
                  <View style={[styles.voiceSpeakerCone, voiceSpeaker && styles.voiceRouteConeActive]} />
                  <Text style={[styles.voiceSpeakerWaves, voiceSpeaker && styles.voiceRouteIconActive]}>)</Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.voiceRouteChoice, !voiceSpeaker && styles.voiceRouteChoiceActive]}
                onPress={() => { if (voiceSpeaker) toggleVoiceSpeaker(); }}
                accessibilityRole="button"
                accessibilityState={{ selected: !voiceSpeaker }}
                accessibilityLabel="Use earpiece output"
              >
                <View style={styles.voiceEarpieceGlyph}>
                  <View style={[styles.voiceEarArc, !voiceSpeaker && styles.voiceEarArcActive]} />
                  <View style={[styles.voiceEarStem, !voiceSpeaker && styles.voiceRouteShapeActive]} />
                </View>
              </TouchableOpacity>
            </View>
            <Text style={styles.voiceBrand}>Packet Agent</Text>
            <TouchableOpacity style={styles.voiceClose} onPress={stopVoice} accessibilityLabel="Close live voice">
              <Text style={styles.voiceCloseText}>×</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.voiceCenter}>
            <View style={styles.voiceVisual} accessibilityLabel={`Live audio activity ${Math.round(audioLevel * 100)} percent`}>
              <View style={styles.voiceOuterRing} />
              <View style={styles.voiceInnerRing} />
              <View style={styles.voiceArc}>
                {Array.from({ length: 21 }, (_, i) => {
                  const centerBias = 1 - Math.abs(i - 10) / 10;
                  const barHeight = 3 + centerBias * (7 + Math.min(30, audioLevel * 42)) * (0.58 + ((i * 5) % 9) / 18);
                  return (
                    <View
                      key={i}
                      style={[
                        styles.voiceArcBar,
                        {
                          height: barHeight,
                          opacity: 0.62 + Math.min(0.35, audioLevel),
                        },
                      ]}
                    />
                  );
                })}
              </View>
              <View style={styles.voiceOrbGlow} />
              <View
                style={[
                  styles.voiceOrb,
                  {
                    transform: [{ scale: voiceOrbScale }],
                    opacity: 0.74 + Math.min(0.26, audioLevel),
                  },
                ]}
              ><View style={styles.voiceOrbHighlight} /></View>
            </View>
            <Text
              style={styles.voiceStatus}
              selectable
              accessibilityLabel={`Voice connection status: ${voiceStatus}. Microphone ${Math.round(audioLevel * 100)} percent. Native tap buffers ${voiceDiagnostics.native?.tapBuffers ?? 0}; converted frames ${voiceDiagnostics.native?.convertedFrames ?? 0}; native events ${voiceDiagnostics.native?.emittedFrames ?? 0}; audio chunks sent ${voiceDiagnostics.sentAudioFrames}; server content messages received ${voiceDiagnostics.receivedServerMessages}.`}
            >
              {voiceIsListening ? "Listening" : voiceStatus}
            </Text>
            <Text style={styles.voiceSubtitle}>
              {voiceIsListening ? "Live · 16 kHz · low latency" : "Gemini Live · 16 kHz"}
            </Text>
            <TouchableOpacity
              style={styles.voiceDetailsToggle}
              onPress={() => setVoiceDebugExpanded((previous) => !previous)}
              accessibilityRole="button"
              accessibilityLabel={voiceDebugExpanded ? "Hide live diagnostics" : "Show live diagnostics"}
            >
              <Text style={styles.voiceDetailsText}>{voiceDebugExpanded ? "Hide details  ⌃" : "Connection details  ⌄"}</Text>
            </TouchableOpacity>
            {voiceDebugExpanded && <View style={styles.voiceDebugPanel}>
              <Text style={styles.voiceDiagnostics}>
                Mic {Math.round((voiceDiagnostics.native?.inputLevel ?? audioLevel) * 100)}%{muted ? " · MUTED" : ""} · tap {voiceDiagnostics.native?.tapBuffers ?? 0} · PCM {voiceDiagnostics.native?.convertedFrames ?? 0} · events {voiceDiagnostics.native?.emittedFrames ?? 0} · sent {voiceDiagnostics.sentAudioFrames} · replies {voiceDiagnostics.receivedServerMessages}
              </Text>
              {voiceDiagnostics.responseLatencyMs != null && (
              <Text style={styles.voiceDiagnostics}>
                First audio after speech: {voiceDiagnostics.responseLatencyMs} ms
              </Text>
              )}
              <Text style={styles.voiceDiagnostics}>
                Mic {voiceDiagnostics.native?.recordPermission || "checking"} · engine {voiceDiagnostics.native?.engineRunning ? "on" : "off"} · input {voiceDiagnostics.native?.inputSampleRate || 0} Hz {voiceDiagnostics.native?.inputFormat || "checking"} · errors {voiceDiagnostics.native?.conversionErrors ?? 0}
              </Text>
            </View>}
          </View>
          <TouchableOpacity
            style={styles.muteControl}
            onPress={() => {
              const next = !muted;
              setMuted(next);
              voiceSession.current?.setMuted(next);
            }}
          >
            <View style={styles.muteControlIcon}>
              <View style={styles.micCapsule} />
              <View style={styles.micBase} />
              {muted && <View style={styles.micSlash} />}
            </View>
            <Text style={styles.muteControlText}>{muted ? "Unmute" : "Mute"}</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const palette = {
  dark: {
    background: "#08090b",
    panel: "#111317",
    elevated: "#191c21",
    text: "#f4f5f7",
    subtle: "#858b95",
    border: "#24272d",
    accent: "#dddfe4",
    user: "#202329",
    shade: "rgba(0,0,0,0.58)",
  },
  light: {
    background: "#f8f8fa",
    panel: "#ffffff",
    elevated: "#f0f1f4",
    text: "#17191d",
    subtle: "#727782",
    border: "#e1e3e7",
    accent: "#30343b",
    user: "#eceef2",
    shade: "rgba(0,0,0,0.38)",
  },
};
const makeStyles = (t) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: t.background },
    keyboardShell: { flex: 1 },
    header: {
      height: 48,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: t.background,
      zIndex: 5,
    },
    menuButton: { width: 42, height: 40, justifyContent: "center" },
    menuGlyph: { fontSize: 22, color: t.text },
    headerAction: {
      width: 42,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    headerActionActive: {
      backgroundColor: t.elevated,
      borderRadius: 19,
      borderWidth: 1,
      borderColor: t.border,
    },
    headerActionText: { fontSize: 25, color: t.text },
    incognitoGlyph: {
      width: 30,
      height: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    incognitoHat: {
      width: 22,
      height: 6,
      borderTopWidth: 2,
      borderLeftWidth: 4,
      borderRightWidth: 4,
      borderColor: t.text,
      borderTopLeftRadius: 12,
      borderTopRightRadius: 12,
      marginBottom: 2,
    },
    incognitoGlasses: { flexDirection: "row", alignItems: "center" },
    incognitoLens: {
      width: 8,
      height: 7,
      borderWidth: 1.5,
      borderColor: t.text,
      borderRadius: 5,
    },
    incognitoBridge: { width: 3, height: 1.5, backgroundColor: t.text },
    saveGlyph: {
      width: 21,
      height: 21,
      borderRadius: 4,
      backgroundColor: t.text,
      alignItems: "center",
      justifyContent: "space-around",
      paddingVertical: 3,
    },
    saveSlot: {
      width: 10,
      height: 5,
      backgroundColor: t.background,
      borderBottomLeftRadius: 2,
      borderBottomRightRadius: 2,
    },
    saveLabel: {
      width: 12,
      height: 5,
      borderRadius: 1,
      backgroundColor: t.background,
    },
    headerTitle: { fontSize: 16, fontWeight: "600", color: t.text },
    headerCenteredTitle: {
      position: "absolute",
      left: 56,
      right: 56,
      textAlign: "center",
      fontSize: 16,
      fontWeight: "600",
      color: t.text,
      zIndex: 0,
    },
    headerConnectorTitle: {
      position: "absolute",
      left: 112,
      right: 44,
      textAlign: "center",
      fontSize: 16,
      fontWeight: "600",
      color: t.text,
    },
    connectorBackButton: { width: 108, height: 40, flexDirection: "row", alignItems: "center" },
    connectorBackArrow: { color: t.text, fontSize: 31, lineHeight: 34, marginRight: 3 },
    connectorBackLabel: { color: t.text, fontSize: 13, flexShrink: 1 },
    settingsFolders: { paddingTop: 8 },
    settingsFolder: {
      minHeight: 62,
      marginBottom: 10,
      paddingHorizontal: 12,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      backgroundColor: t.panel,
      flexDirection: "row",
      alignItems: "center",
    },
    settingsFolderGlyph: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 12,
    },
    settingsFolderGlyphText: { color: t.accent, fontSize: 18, fontWeight: "600", includeFontPadding: false },
    settingsFolderCopy: { flex: 1 },
    settingsFolderTitle: { color: t.text, fontSize: 14, fontWeight: "600" },
    settingsFolderChevron: { color: t.subtle, fontSize: 22, marginLeft: 8 },
    folderOpen: { paddingLeft: 8, paddingVertical: 8 },
    infoButton: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: 2,
    },
    eyeOuter: {
      width: 17,
      height: 12,
      borderWidth: 1.4,
      borderColor: t.subtle,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      transform: [{ rotate: "-8deg" }],
    },
    eyePupil: { width: 4, height: 4, borderRadius: 2, backgroundColor: t.subtle },
    settingsPageTitleRow: { minHeight: 42, flexDirection: "row", alignItems: "center", marginBottom: 10 },
    settingsBack: { alignSelf: "flex-start", paddingVertical: 10, paddingRight: 14 },
    settingsBackText: { color: t.accent, fontSize: 15, fontWeight: "600" },
    settingsPageTitle: { color: t.text, fontSize: 22, fontWeight: "700", marginTop: 2, flex: 1 },
    inlineInfoTitle: { minHeight: 37, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    settingsGroup: {
      paddingHorizontal: 0,
      paddingBottom: 8,
      borderRadius: 0,
      borderWidth: 0,
      backgroundColor: "transparent",
    },
    assistantCard: {
      padding: 13,
      marginBottom: 12,
      borderRadius: 15,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      backgroundColor: t.panel,
    },
    addMemoryButton: {
      minHeight: 42,
      marginTop: 5,
      marginBottom: 5,
      paddingHorizontal: 13,
      borderRadius: 12,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
    },
    addMemoryButtonText: { color: t.text, fontSize: 14, fontWeight: "600" },
    memoryEntryRow: {
      minHeight: 52,
      paddingVertical: 9,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border,
      flexDirection: "row",
      alignItems: "center",
    },
    memoryValue: { color: t.subtle, fontSize: 13, lineHeight: 18, marginTop: 2 },
    emptyMemory: { color: t.subtle, fontSize: 13, paddingTop: 7, paddingBottom: 2 },
    pickerRow: {
      minHeight: 48,
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.border,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    pickerValue: {
      color: t.subtle,
      fontSize: 13,
      maxWidth: "58%",
      textAlign: "right",
    },
    connectorCard: {
      paddingVertical: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.border,
    },
    connectorMainRow: { minHeight: 52, flexDirection: "row", alignItems: "center" },
    connectorIcon: {
      width: 37,
      height: 37,
      borderRadius: 11,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 12,
    },
    connectorIconText: { color: t.text, fontSize: 19, fontWeight: "500", includeFontPadding: false },
    torchIcon: { width: 22, height: 27, alignItems: "center", justifyContent: "flex-start" },
    torchHead: { width: 15, height: 7, borderWidth: 1.6, borderColor: t.text, borderRadius: 3, marginBottom: 2 },
    torchBody: { width: 10, height: 16, borderWidth: 1.6, borderColor: t.text, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
    calendarIcon: { width: 23, height: 21, borderWidth: 1.6, borderColor: t.text, borderRadius: 4, marginTop: 3 },
    calendarPinLeft: { position: "absolute", top: -4, left: 5, width: 2, height: 6, borderRadius: 1, backgroundColor: t.text },
    calendarPinRight: { position: "absolute", top: -4, right: 5, width: 2, height: 6, borderRadius: 1, backgroundColor: t.text },
    calendarDivider: { height: 1.3, marginTop: 5, backgroundColor: t.text },
    calendarDots: { flexDirection: "row", justifyContent: "space-evenly", marginTop: 3 },
    calendarDot: { width: 2.5, height: 2.5, borderRadius: 2, backgroundColor: t.text },
    listIcon: { width: 23, height: 22, justifyContent: "space-around" },
    listIconRow: { flexDirection: "row", alignItems: "center" },
    listIconDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: t.text, marginRight: 4 },
    listIconLine: { width: 15, height: 1.5, borderRadius: 1, backgroundColor: t.text },
    noteIcon: { width: 18, height: 24, borderWidth: 1.6, borderColor: t.text, borderRadius: 2, justifyContent: "space-evenly", paddingHorizontal: 3 },
    noteIconLine: { height: 1.3, borderRadius: 1, backgroundColor: t.text },
    searchIconShape: { width: 24, height: 24, alignItems: "flex-start", justifyContent: "flex-start" },
    searchIconLens: { width: 16, height: 16, borderWidth: 1.7, borderColor: t.text, borderRadius: 9 },
    searchIconHandle: { position: "absolute", left: 14, top: 15, width: 9, height: 1.7, borderRadius: 1, backgroundColor: t.text, transform: [{ rotate: "48deg" }] },
    cameraIconShape: { width: 24, height: 17, borderWidth: 1.6, borderColor: t.text, borderRadius: 4, alignItems: "center", justifyContent: "center", marginTop: 3 },
    cameraTop: { position: "absolute", top: -4, left: 4, width: 8, height: 4, borderWidth: 1.4, borderColor: t.text, borderBottomWidth: 0, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
    cameraLens: { width: 8, height: 8, borderWidth: 1.5, borderColor: t.text, borderRadius: 5 },
    calculatorIconShape: { width: 19, height: 24, borderWidth: 1.5, borderColor: t.text, borderRadius: 3, flexDirection: "row", flexWrap: "wrap", alignContent: "center", justifyContent: "center", padding: 3 },
    calculatorDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: t.text, margin: 1.3 },
    connectorCopy: { flex: 1, paddingRight: 8 },
    connectorUnavailable: { opacity: 0.5 },
    connectorToolsText: {
      color: t.subtle,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 3,
    },
    modelWrap: {
      position: "absolute",
      left: 56,
      right: 56,
      alignItems: "center",
      zIndex: 10,
    },
    modelButton: {
      height: 36,
      minWidth: 142,
      maxWidth: 198,
      paddingHorizontal: 12,
      borderRadius: 18,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: t.panel,
    },
    modelGem: { color: t.text, marginRight: 6 },
    modelLabel: {
      color: t.text,
      fontSize: 13,
      fontWeight: "600",
      maxWidth: 130,
    },
    modelCaret: { color: t.subtle, marginLeft: 7, fontSize: 14 },
    check: { color: t.text, fontSize: 15 },
    bodyScroll: { flex: 1 },
    bodyContent: {
      flexGrow: 1,
      paddingHorizontal: 15,
      paddingTop: 12,
      paddingBottom: 16,
    },
    welcome: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      paddingBottom: 38,
    },
    welcomeTitle: {
      fontSize: 20,
      fontWeight: "600",
      color: t.text,
      marginTop: 12,
    },
    welcomeHint: {
      fontSize: 14,
      color: t.subtle,
      textAlign: "center",
      marginTop: 8,
    },
    suggestions: {
      width: "100%",
      flexDirection: "column",
      justifyContent: "center",
      marginTop: 18,
    },
    suggestion: {
      width: "100%",
      minHeight: 58,
      marginVertical: 5,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 17,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      backgroundColor: t.panel,
      justifyContent: "center",
    },
    suggestionGlyph: { width: 28, fontSize: 17, color: t.text },
    suggestionText: { fontSize: 13, color: t.text, marginLeft: 7 },
    incognitoIcon: { fontSize: 32, color: t.text },
    imageMark: { fontSize: 34, color: t.text },
    messageList: { paddingBottom: 12 },
    messageRow: { marginBottom: 12, maxWidth: "100%" },
    userRow: { alignItems: "flex-end" },
    assistantMark: { color: t.text, fontSize: 15, marginBottom: 5 },
    bubble: {
      maxWidth: "95%",
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 16,
    },
    userBubble: { backgroundColor: t.user, borderBottomRightRadius: 5 },
    assistantBubble: { paddingHorizontal: 1, paddingVertical: 3 },
    userText: { fontSize: 15, lineHeight: 21, color: t.text },
    mdBlock: { fontSize: 15, lineHeight: 22, marginBottom: 7, color: t.text },
    heading: { fontWeight: "700", fontSize: 18, marginTop: 4 },
    quote: {
      borderLeftWidth: 2,
      borderLeftColor: t.subtle,
      paddingLeft: 9,
      color: t.subtle,
    },
    bold: { fontWeight: "700" },
    italic: { fontStyle: "italic" },
    strike: { textDecorationLine: "line-through" },
    inlineLink: { color: t.accent, textDecorationLine: "underline" },
    inlineCode: {
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      fontSize: 13,
      backgroundColor: t.elevated,
    },
    codeBlock: {
      backgroundColor: t.panel,
      borderRadius: 10,
      padding: 10,
      marginBottom: 9,
      maxHeight: 220,
    },
    codeText: { fontFamily: "Menlo", fontSize: 12, color: t.text },
    tableScroll: { marginBottom: 10 },
    table: {
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 8,
      overflow: "hidden",
    },
    tableRow: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderColor: t.border,
    },
    tableHead: { backgroundColor: t.elevated },
    tableCell: { minWidth: 74, maxWidth: 140, padding: 8 },
    rule: { height: 1, backgroundColor: t.border, marginVertical: 8 },
    responseActions: { flexDirection: "row", marginTop: 7, gap: 18 },
    actionText: { fontSize: 12, color: t.subtle },
    activityWrap: { marginTop: 6, maxWidth: "95%" },
    activityToggle: {
      minHeight: 30,
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      paddingHorizontal: 8,
      borderRadius: 12,
      backgroundColor: t.panel,
      borderWidth: 1,
      borderColor: t.border,
    },
    activityChevron: { width: 15, color: t.subtle, fontSize: 17, textAlign: "center" },
    activityToggleText: { maxWidth: 250, color: t.subtle, fontSize: 11 },
    activityPanel: {
      marginTop: 5,
      padding: 9,
      borderRadius: 11,
      backgroundColor: t.panel,
      borderWidth: 1,
      borderColor: t.border,
    },
    activityStep: { paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: t.border },
    activityStepHeader: { flexDirection: "row", alignItems: "center" },
    activityStatus: { width: 18, color: t.subtle, fontSize: 12, fontWeight: "700" },
    activitySuccess: { color: "#4fc792" },
    activityError: { color: "#ff777f" },
    activityName: { flex: 1, color: t.text, fontSize: 11, fontWeight: "600", textTransform: "capitalize" },
    activityDetail: { marginTop: 3, marginLeft: 18, color: t.subtle, fontSize: 11, lineHeight: 15 },
    activityLimit: { marginTop: 7, color: "#e6b75b", fontSize: 11, lineHeight: 15 },
    activityPrivacy: { marginTop: 7, color: t.subtle, fontSize: 9 },
    muted: { color: t.subtle, fontSize: 14 },
    messageImage: {
      width: 176,
      height: 140,
      borderRadius: 10,
      marginBottom: 6,
    },
    jumpLatest: {
      position: "absolute",
      left: 14,
      bottom: 73,
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: t.panel,
      borderWidth: 1,
      borderColor: t.border,
      zIndex: 8,
      elevation: 8,
      shadowColor: "#000",
      shadowOpacity: 0.18,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 2 },
    },
    jumpLatestIcon: { color: t.text, fontSize: 22, lineHeight: 24 },
    composerDock: {
      paddingHorizontal: 10,
      paddingTop: 7,
      paddingBottom: 12,
      backgroundColor: t.background,
    },
    keyboardDictationHint: {
      minHeight: 30,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    keyboardDictationHintText: { flex: 1, color: t.subtle, fontSize: 11 },
    keyboardDictationHintClose: { color: t.subtle, fontSize: 18, paddingLeft: 10 },
    toast: {
      position: "absolute",
      top: 7,
      left: 14,
      right: 14,
      minHeight: 42,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 11,
      zIndex: 100,
      elevation: 100,
      shadowColor: "#000",
      shadowOpacity: 0.2,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    },
    toast_info: { backgroundColor: t.elevated },
    toast_success: { backgroundColor: "#245a47" },
    toast_error: { backgroundColor: "#71383d" },
    toastText: { color: "#fff", fontSize: 13, textAlign: "center" },
    composer: {
      minHeight: 56,
      maxHeight: 116,
      marginHorizontal: 8,
      marginBottom: 8,
      paddingHorizontal: 7,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 25,
      backgroundColor: t.panel,
      flexDirection: "row",
      alignItems: "center",
    },
    plusButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
    },
    plusText: { fontSize: 24, color: t.text, lineHeight: 28 },
    input: {
      flex: 1,
      maxHeight: 98,
      color: t.text,
      paddingHorizontal: 5,
      paddingVertical: 7,
      fontSize: 15,
    },
    sendButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: t.text,
      alignItems: "center",
      justifyContent: "center",
    },
    sendIcon: {
      fontSize: 25,
      lineHeight: 29,
      color: t.background,
      fontWeight: "700",
      textAlign: "center",
      includeFontPadding: false,
    },
    stopButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: t.text,
      alignItems: "center",
      justifyContent: "center",
    },
    stopIcon: { fontSize: 13, color: t.background },
    micActions: { flexDirection: "row", alignItems: "center", marginLeft: 2 },
    liveVoiceButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
      marginLeft: 2,
    },
    liveVoiceIcon: { fontSize: 18, color: t.text },
    floatingVoice: {
      position: "absolute",
      right: 14,
      bottom: 82,
      width: 48,
      height: 48,
      zIndex: 30,
      elevation: 8,
    },
    floatingVoiceButton: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: t.text,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#000",
      shadowOpacity: 0.22,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 2 },
    },
    floatingVoiceIcon: { fontSize: 21, color: t.background },
    attachmentRow: {
      height: 44,
      marginRight: 7,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 8,
      backgroundColor: t.panel,
      borderRadius: 12,
      maxWidth: 220,
    },
    attachmentStrip: { marginBottom: 6, maxHeight: 46 },
    attachmentThumb: { width: 34, height: 34, borderRadius: 7 },
    attachmentFileIcon: { width: 34, textAlign: "center", color: t.subtle, fontSize: 20 },
    attachmentName: {
      flex: 1,
      marginHorizontal: 9,
      color: t.text,
      fontSize: 13,
    },
    removeAttachment: { fontSize: 24, color: t.subtle },
    messageAttachments: { marginBottom: 6 },
    messageFile: { flexDirection: "row", alignItems: "center", backgroundColor: t.panel, borderRadius: 8, padding: 7, marginTop: 4, maxWidth: 230 },
    messageFileIcon: { color: t.subtle, fontSize: 18, marginRight: 7 },
    messageFileName: { color: t.text, fontSize: 12, flexShrink: 1 },
    pageScroll: { flex: 1 },
    settingsContent: {
      paddingHorizontal: 18,
      paddingTop: 8,
      paddingBottom: 32,
    },
    sectionTitle: {
      color: t.text,
      fontSize: 16,
      fontWeight: "700",
      marginTop: 20,
      marginBottom: 10,
    },
    settingRow: {
      minHeight: 47,
      paddingVertical: 9,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
    },
    settingLabel: { color: t.text, fontSize: 14, flex: 1 },
    cooldownRow: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
    },
    cooldownAdjust: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
    },
    cooldownAdjustText: { color: t.text, fontSize: 20, lineHeight: 24 },
    cooldownValue: { color: t.text, fontSize: 13, width: 58, textAlign: "center" },
    toggle: {
      width: 44,
      height: 25,
      borderRadius: 14,
      backgroundColor: t.elevated,
      padding: 3,
      justifyContent: "center",
    },
    toggleOn: { backgroundColor: "#506a9a" },
    toggleKnob: {
      width: 19,
      height: 19,
      borderRadius: 10,
      backgroundColor: "#fff",
    },
    toggleKnobOn: { alignSelf: "flex-end" },
    segment: {
      flexDirection: "row",
      backgroundColor: t.panel,
      borderRadius: 12,
      padding: 3,
    },
    segmentItem: {
      flex: 1,
      minHeight: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 9,
      paddingHorizontal: 4,
    },
    segmentActive: { backgroundColor: t.elevated },
    segmentText: { fontSize: 11, color: t.subtle },
    segmentTextActive: { color: t.text, fontWeight: "600" },
    fieldLabel: {
      color: t.subtle,
      fontSize: 12,
      marginTop: 12,
      marginBottom: 2,
    },
    hint: { color: t.subtle, fontSize: 12, lineHeight: 17, marginBottom: 7 },
    keyRow: {
      minHeight: 40,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      flexDirection: "row",
      alignItems: "center",
    },
    keyLabel: { flex: 1, fontSize: 12, color: t.text },
    removeKey: { fontSize: 12, color: "#e17b7b" },
    addKey: {
      minHeight: 43,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: t.panel,
      borderRadius: 11,
      paddingHorizontal: 10,
      marginTop: 9,
    },
    keyInput: { flex: 1, height: 42, color: t.text, fontSize: 13 },
    addKeyText: {
      fontSize: 13,
      fontWeight: "600",
      color: t.text,
      paddingLeft: 8,
    },
    promptInput: {
      minHeight: 88,
      borderRadius: 12,
      backgroundColor: t.panel,
      color: t.text,
      textAlignVertical: "top",
      padding: 11,
      fontSize: 14,
    },
    choiceInputBox: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: t.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      paddingHorizontal: 9,
      paddingVertical: 7,
      marginTop: 5,
    },
    choiceChipList: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
    },
    choiceChip: {
      maxWidth: "100%",
      minHeight: 30,
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 16,
      backgroundColor: t.elevated,
      paddingLeft: 11,
      paddingRight: 9,
      marginRight: 6,
      marginBottom: 5,
    },
    choiceChipText: { maxWidth: 210, color: t.text, fontSize: 12 },
    choiceChipRemove: {
      color: t.subtle,
      fontSize: 18,
      lineHeight: 20,
      marginLeft: 7,
      includeFontPadding: false,
    },
    choiceOptionInput: {
      minWidth: 130,
      height: 35,
      color: t.text,
      fontSize: 13,
      paddingVertical: 3,
    },
    decisionAttachButton: {
      minHeight: 40,
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      paddingHorizontal: 12,
      marginTop: 8,
    },
    decisionAttachIcon: { color: t.text, fontSize: 20, marginRight: 6 },
    decisionAttachText: { color: t.text, fontSize: 13, fontWeight: "600" },
    decisionFileRow: {
      minHeight: 36,
      flexDirection: "row",
      alignItems: "center",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      paddingHorizontal: 4,
    },
    decisionFileName: { flex: 1, color: t.text, fontSize: 12 },
    backupButton: {
      minHeight: 43,
      marginTop: 7,
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 12,
      justifyContent: "center",
      paddingHorizontal: 12,
    },
    backupText: { fontSize: 14, color: t.text },
    saveButton: {
      marginTop: 20,
      height: 46,
      backgroundColor: t.text,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    saveText: { color: t.background, fontWeight: "700" },
    drawerKeyboardRoot: { flex: 1 },
    drawerRoot: { flex: 1, flexDirection: "row" },
    drawerShade: { ...StyleSheet.absoluteFillObject, backgroundColor: t.shade },
    drawer: {
      width: "100%",
      maxWidth: "100%",
      height: "100%",
      backgroundColor: t.background,
      paddingTop: Platform.OS === "ios" ? 18 : 10,
    },
    drawerHeader: {
      height: 52,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    drawerBrandRow: { flexDirection: "row", alignItems: "center" },
    drawerLogo: { width: 28, height: 28, borderRadius: 7, marginRight: 8 },
    drawerBrand: { fontSize: 17, fontWeight: "700", color: t.text },
    closeIcon: { fontSize: 26, color: t.subtle },
    drawerScroll: { flex: 1, paddingHorizontal: 10 },
    drawerScrollContent: { paddingBottom: 10 },
    drawerSearchBox: {
      minHeight: 46,
      marginHorizontal: 16,
      marginBottom: 9,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 14,
      backgroundColor: t.panel,
      borderWidth: 1,
      borderColor: t.border,
    },
    searchGlyph: {
      width: 20,
      height: 20,
      marginRight: 10,
      alignItems: "flex-start",
      justifyContent: "flex-start",
      position: "relative",
    },
    searchGlyphLens: {
      width: 13,
      height: 13,
      borderRadius: 7,
      borderWidth: 1.7,
      borderColor: t.subtle,
    },
    searchGlyphHandle: {
      position: "absolute",
      left: 11,
      top: 12,
      width: 7,
      height: 1.7,
      borderRadius: 1,
      backgroundColor: t.subtle,
      transform: [{ rotate: "45deg" }],
    },
    newChatButton: {
      height: 44,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 12,
      backgroundColor: t.panel,
      marginBottom: 8,
    },
    newChatGlyph: {
      width: 25,
      height: 25,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: t.border,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 11,
    },
    newChatGlyphText: {
      color: t.text,
      fontSize: 18,
      lineHeight: 21,
      includeFontPadding: false,
    },
    newChatText: { color: t.text, fontSize: 14, fontWeight: "600" },
    drawerLink: {
      height: 41,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 10,
      borderRadius: 10,
    },
    drawerLinkIcon: {
      width: 25,
      color: t.subtle,
      fontSize: 17,
      marginRight: 11,
      textAlign: "center",
    },
    drawerLinkText: { color: t.text, fontSize: 14, flex: 1 },
    drawerSection: {
      fontSize: 10,
      letterSpacing: 1,
      color: t.subtle,
      marginTop: 16,
      marginBottom: 5,
      paddingHorizontal: 9,
    },
    chatItem: {
      height: 38,
      justifyContent: "center",
      paddingHorizontal: 10,
      borderRadius: 9,
    },
    chatSelected: { backgroundColor: t.elevated },
    chatTitle: { fontSize: 13, color: t.text },
    emptyHistory: { fontSize: 12, color: t.subtle, padding: 10 },
    profileArea: {
      borderTopWidth: 1,
      borderColor: t.border,
      paddingHorizontal: 12,
      paddingTop: 9,
      paddingBottom: Platform.OS === "ios" ? 15 : 9,
    },
    profileRow: {
      height: 46,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 7,
    },
    avatar: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: t.elevated,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { color: t.text, fontWeight: "700" },
    profileName: { flex: 1, color: t.text, marginLeft: 9, fontSize: 14 },
    profileChevron: { color: t.subtle },
    searchInput: {
      flex: 1,
      height: 42,
      paddingHorizontal: 0,
      color: t.text,
      fontSize: 13,
    },
    moreGrid: {
      flex: 1,
      padding: 16,
      flexDirection: "row",
      flexWrap: "wrap",
      alignContent: "center",
      justifyContent: "space-between",
    },
    moreCard: {
      width: "48%",
      height: 108,
      borderRadius: 19,
      backgroundColor: t.panel,
      padding: 14,
      marginBottom: 12,
      justifyContent: "space-between",
    },
    moreIcon: { fontSize: 23, color: t.text },
    moreLabel: { fontSize: 14, color: t.text, fontWeight: "600" },
    voiceScreen: {
      flex: 1,
      backgroundColor: "#08090b",
      alignItems: "center",
      justifyContent: "space-between",
      paddingTop: 34,
      paddingBottom: 26,
    },
    voiceTopBar: {
      width: "100%",
      minHeight: 44,
      paddingHorizontal: 18,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    voiceRouteSwitch: {
      width: 86,
      height: 40,
      borderRadius: 20,
      backgroundColor: "#1b1e23",
      flexDirection: "row",
      alignItems: "center",
      padding: 3,
    },
    voiceRouteChoice: { width: 39, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
    voiceRouteChoiceActive: { backgroundColor: "#e7e8eb" },
    voiceRouteIconActive: { color: "#15171a" },
    voiceSpeakerGlyph: { height: 22, flexDirection: "row", alignItems: "center" },
    voiceSpeakerBox: { width: 4, height: 9, backgroundColor: "#9499a2", borderRadius: 1 },
    voiceRouteShapeActive: { backgroundColor: "#15171a" },
    voiceSpeakerCone: { width: 0, height: 0, borderTopWidth: 6, borderBottomWidth: 6, borderRightWidth: 7, borderTopColor: "transparent", borderBottomColor: "transparent", borderRightColor: "#9499a2" },
    voiceRouteConeActive: { borderRightColor: "#15171a" },
    voiceSpeakerWaves: { color: "#9499a2", fontSize: 17, lineHeight: 20, marginLeft: -2, fontWeight: "300" },
    voiceEarpieceGlyph: { width: 23, height: 22, alignItems: "center", justifyContent: "center" },
    voiceEarArc: { width: 18, height: 11, borderTopWidth: 1.8, borderLeftWidth: 1.2, borderRightWidth: 1.2, borderColor: "#9499a2", borderTopLeftRadius: 11, borderTopRightRadius: 11 },
    voiceEarArcActive: { borderColor: "#15171a" },
    voiceEarStem: { width: 4, height: 6, borderWidth: 1.3, borderTopWidth: 0, borderColor: "#9499a2", borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
    voiceBrand: {
      position: "absolute",
      left: 96,
      right: 62,
      textAlign: "center",
      color: "#f5f5f6",
      fontSize: 18,
      fontWeight: "600",
    },
    voiceClose: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: "#1b1e23",
      alignItems: "center",
      justifyContent: "center",
    },
    voiceCloseText: { color: "#fff", fontSize: 29, lineHeight: 33 },
    voiceCenter: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
    voiceVisual: { width: 280, height: 300, alignItems: "center", justifyContent: "center" },
    voiceOuterRing: {
      position: "absolute", top: 7, alignSelf: "center", width: 242, height: 242,
      borderRadius: 121, borderWidth: 1.5, borderColor: "rgba(218,220,224,0.36)",
    },
    voiceInnerRing: {
      position: "absolute", top: 24, alignSelf: "center", width: 208, height: 208,
      borderRadius: 104, borderWidth: 1.5, borderColor: "rgba(218,220,224,0.28)",
    },
    voiceArc: {
      position: "absolute", bottom: 8, alignSelf: "center", width: 208, height: 34,
      flexDirection: "row", alignItems: "flex-end", justifyContent: "center",
    },
    voiceArcBar: {
      width: 3,
      borderRadius: 3,
      marginHorizontal: 2,
      backgroundColor: "#dfe0e2",
    },
    voiceOrbGlow: {
      position: "absolute", top: 58, alignSelf: "center", width: 142, height: 142,
      borderRadius: 71, backgroundColor: "rgba(222,224,228,0.23)",
      shadowColor: "#fff", shadowOpacity: 0.56, shadowRadius: 35, shadowOffset: { width: 0, height: 0 },
    },
    voiceOrb: {
      position: "absolute", top: 72, alignSelf: "center", width: 116, height: 116,
      borderRadius: 58,
      backgroundColor: "#aeb0b4",
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#fff",
      shadowOpacity: 0.42,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 0 },
    },
    voiceOrbHighlight: {
      width: 78, height: 78, borderRadius: 39,
      backgroundColor: "rgba(245,246,248,0.24)",
      borderWidth: 1, borderColor: "rgba(255,255,255,0.14)",
    },
    voiceStatus: {
      color: "#f1f2f4",
      fontSize: 21,
      fontWeight: "500",
      marginTop: 3,
      textAlign: "center",
      maxWidth: 260,
      lineHeight: 27,
    },
    voiceSubtitle: { color: "#858a92", fontSize: 13, marginTop: 8, textAlign: "center" },
    voiceDetailsToggle: { marginTop: 8, paddingHorizontal: 10, paddingVertical: 4 },
    voiceDetailsText: { color: "#777d86", fontSize: 11 },
    voiceDebugPanel: { marginTop: 5, paddingHorizontal: 12, maxWidth: 360 },
    voiceDiagnostics: {
      color: "#777d86",
      fontSize: 10,
      marginTop: 3,
      textAlign: "center",
      lineHeight: 14,
    },
    muteControl: {
      height: 52,
      minWidth: 148,
      borderRadius: 26,
      backgroundColor: "#111317",
      borderWidth: 1.5,
      borderColor: "#747982",
      justifyContent: "center",
      alignItems: "center",
      flexDirection: "row",
      paddingHorizontal: 20,
    },
    muteControlIcon: { width: 22, height: 24, alignItems: "center", justifyContent: "center", marginRight: 9 },
    micCapsule: { width: 9, height: 14, borderRadius: 5, borderWidth: 1.7, borderColor: "#f5f5f6", marginTop: -4 },
    micBase: { position: "absolute", bottom: 2, width: 16, height: 9, borderBottomWidth: 1.5, borderLeftWidth: 1.5, borderRightWidth: 1.5, borderColor: "#f5f5f6", borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
    micSlash: { position: "absolute", width: 25, height: 1.5, backgroundColor: "#f5f5f6", transform: [{ rotate: "-48deg" }] },
    muteControlText: { color: "#f5f5f6", fontSize: 15, fontWeight: "600" },
    connectorCredentialBox: {
      marginTop: 10,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.border,
    },
    connectorCredentialActions: { flexDirection: "row", alignItems: "center", marginTop: 8 },
    connectorCredentialButton: {
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 18,
      backgroundColor: t.elevated,
      justifyContent: "center",
      alignItems: "center",
      marginRight: 8,
    },
    connectorCredentialButtonText: { color: t.text, fontSize: 12, fontWeight: "600" },
    githubModalShade: {
      flex: 1,
      padding: 20,
      backgroundColor: "rgba(0,0,0,0.62)",
      justifyContent: "center",
      alignItems: "center",
    },
    githubModalCard: {
      width: "100%",
      maxWidth: 420,
      borderRadius: 20,
      padding: 18,
      backgroundColor: t.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
    },
    githubModalTitle: { color: t.text, fontSize: 20, fontWeight: "700", marginBottom: 8 },
    githubTokenInput: {
      height: 48,
      marginTop: 14,
      paddingHorizontal: 12,
      borderRadius: 12,
      color: t.text,
      backgroundColor: t.elevated,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
    },
    githubTokenHelp: { alignSelf: "flex-start", paddingVertical: 12 },
    githubModalActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", marginTop: 4 },
    githubConnectButton: {
      minHeight: 38,
      minWidth: 86,
      paddingHorizontal: 16,
      borderRadius: 19,
      backgroundColor: t.text,
      justifyContent: "center",
      alignItems: "center",
    },
    githubConnectButtonText: { color: t.background, fontSize: 13, fontWeight: "700" },
  });

export default App;
