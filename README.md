# Packet Agent for iPhone 5s

## App screens

Generated iPhone 5s mockups of Packet Agent’s compact black-and-gray interface. These are illustrative product visuals, not screenshots from a running build.

| Chat | Settings |
| --- | --- |
| <img src="docs/images/packet-agent-iphone5s-chat.png" alt="Packet Agent home chat screen with centered model picker, quick prompts, and fixed composer on iPhone 5s" width="340"> | <img src="docs/images/packet-agent-iphone5s-settings.png" alt="Packet Agent settings categories on iPhone 5s" width="340"> |

| Sidebar and chat search | Live voice and photo analysis |
| --- | --- |
| <img src="docs/images/packet-agent-iphone5s-sidebar.png" alt="Packet Agent full-screen sidebar with search, pinned chats, recent chats, and account footer on iPhone 5s" width="340"> | <img src="docs/images/packet-agent-iphone5s-live-voice.png" alt="Packet Agent Live voice screen with arc visualizer and photo-analysis callout on iPhone 5s" width="340"> |

| Decisions | Image Studio |
| --- | --- |
| <img src="docs/images/packet-agent-iphone5s-decision.png" alt="Packet Agent decision form with options and yes-or-no modes on iPhone 5s" width="340"> | <img src="docs/images/packet-agent-iphone5s-image-studio.png" alt="Packet Agent Image Studio with Nano Banana model picker and image composer on iPhone 5s" width="340"> |

| Connectors | |
| --- | --- |
| <img src="docs/images/packet-agent-iphone5s-connectors.png" alt="Packet Agent connectors including calendar, reminders, Notes sharing, web search, flashlight, camera, and unavailable Calculator on iPhone 5s" width="340"> | |

## Version 1.0.0 and CI builds

Tag a release as `v1.0.0` or run **Build iOS IPAs** manually from GitHub Actions.
The workflow exports two unsigned IPAs as downloadable Actions artifacts:

- **iOS 12.4** uses Xcode 15.4 and requires a self-hosted macOS runner with the
  `xcode15_4` label. GitHub retired its macOS 14 hosted runners, which were the
  last hosted image carrying Xcode 15.4.
- **iOS 27 SDK** uses Xcode 27 and sets iOS 15 as its minimum deployment target.
  This build can run on an iPhone 13 with iOS 27, subject to an on-device check.

Both IPA files are unsigned. They must be signed before installation. The iOS 12
lane preserves iPhone 5s compatibility; the iOS 27 SDK build is a separate target
and does not produce an iOS 12-compatible build.

There is no Android Gradle project in this repository yet, so CI cannot produce
an APK today. Adding Android requires a native project and Android-compatible
implementations for the app's iOS-only connectors and audio features.

The GitHub Actions jobs restore only the versions pinned by `package-lock.json`
and `ios/Podfile.lock`. They do not use API keys or signing credentials.

## Feature overview

Packet Agent is tuned for the iPhone 5s 4-inch screen and uses a restrained black, white, and gray interface.

- **Chat and navigation:** compact chat, fixed composer, full-screen drawer, chat search, pinned chats, and recent chats.
- **Live voice:** voice activity orb and arc, speaker/earpiece routing, mute, and close controls. When you ask “Can you see this?”, Live can capture a photo and send it for analysis.
- **Image Studio:** a separate image conversation with its own image model picker and composer.
- **Connectors:** calendar, reminders, notes sharing, web search, flashlight, camera, and other available actions. Calculator is listed as unavailable because iOS 12 does not let third-party apps launch or control Apple Calculator.

## Compatibility choice

This starter pins React Native 0.72.17, whose iOS deployment floor is 12.4. React Native 0.73 raised that floor to 13.4, which excludes the iPhone 5s on iOS 12.5.8. The 0.72 line is old and should be treated as a compatibility pin; upgrading requires checking the iOS floor again. `react-native-keychain` stores provider credentials in the iOS Keychain.

## Providers

OpenRouter and Google Gemini requests are wired in `src/providers.js`. Multiple keys per provider are stored together in iOS Keychain and tried in order when a key fails. OpenRouter and Gemini currently return complete responses. React Native 0.72's built-in fetch does not provide a reliable response stream on iOS, so this starter uses ordinary JSON requests rather than claiming token streaming.

Gemini Live uses a native `AVAudioEngine` module in `ios/PocketChatNative/PocketAudio.m` for microphone capture and speaker playback. It converts microphone audio to 16 kHz mono PCM and connects through the free-tier `gemini-4-live` WebSocket using a short-lived session token. This avoids the Home Screen Safari media API limitation. The native voice path has not yet been exercised on the iPhone 5s.

## Memory choices

The UI uses native React Native views and text rather than large image assets or a web view. History is capped at 25 titles. The chat UI currently keeps the active conversation in memory only; it does not save full transcripts or generated image data. The 5s has 1 GB RAM, so keeping long histories out of memory helps avoid pressure.

## Focus Tube handoff

The Focus Tube connector uses iOS URL links and requires no App Group or backend. From chat, ask to open a specific page, such as Usage Limits, History, YouTube Connection, Shorts Management, Video Management, Link Management, or Backup and Restore. Focus Tube must be installed; it opens in the foreground on that page. This handoff only navigates: it cannot read Focus Tube data or change settings. The app-to-app launch still needs an iPhone build/device check.

## Build and install

The native Xcode project and CocoaPods workspace are included. The app’s JavaScript bundle was generated successfully with Metro. Build iOS 12.4 with Xcode 15.4: Apple lists that toolchain as supporting iOS 12 deployment and device debugging. This Mac has Xcode 27.3/iOS 27.3 SDK, whose minimum deployment target is iOS 15. An iOS 27 build is a separate lane; the current local probe could not validate it because this checkout's workspace was rejected by `xcodebuild`, and a direct project build could not link the CocoaPods libraries. [Xcode version and device support matrix](https://developer.apple.com/xcode/system-requirements) · [Xcode 15.4 release notes](https://developer.apple.com/documentation/xcode-release-notes/xcode-15_4-release-notes)

The `Build iOS IPAs` workflow packages unsigned builds. On a local Mac with
Xcode 15.4 installed, from this project directory:

```sh
npm ci
cd ios && pod install && cd ..
npx react-native run-ios --device
```

Xcode may ask you to select a development team for local device signing. The CI workflow only creates unsigned artifacts. This project remains targeted at iOS 12.4 for the iPhone 5s build.

## Camera and audio tools

Chat camera captures stay in the composer until the user sends them. In Gemini
Live, a capture requested for visual analysis is sent as a JPEG photo or as
low-resolution JPEG frames sampled from a video at no more than one frame per
second. Explicit “save to Photos” requests save the capture without analysis;
ambiguous Live capture requests ask whether to analyze or save. Video capture
is capped at 20 seconds for the iPhone 5s.

The standalone audio recorder saves an AAC/M4A clip locally and adds it to the
composer after it is stopped. It does not upload or send the clip on its own,
stops automatically after five minutes, and cannot run at the same time as
Gemini Live or keyboard dictation because those features share the microphone.
