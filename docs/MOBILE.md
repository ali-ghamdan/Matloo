# Matloo Mobile (Android) — Implementation Plan

**Status:** Waves 1–8 done: Android scaffold, safe-area shell, touch selection, WebView audio/radio, the Tasmee backend (trait + Android plugin: model/storage/prefetch/diagnose/remove, and session streaming/finish/cancel/report via `tauri::ipc::Channel` → `tasmee:chunk`/`tasmee:download-progress` events), mobile-key support, release hardening, CI, and docs. Verified on physical arm64 `R38M603GWRK` with the mobile (`apps`-type) key: `open_model` succeeds (model v4.0.0, 74,673,420 bytes cached), `diagnose` reports key accepted / config fresh / model verified, `reference_units(1,1)` returns ids+word arrays, and a real microphone session starts and cancels cleanly (silence; no FATAL in logcat, app alive after). Residual cleanup: Android hardware BACK dismisses open dialogs/sidebar/selection/context menu and backgrounds at root; HUD offline download works end-to-end and plays locally in airplane mode; unsigned release APK manifest verified (networkSecurityConfig, minSdk 26, targetSdk 37, arm64-v8a/armeabi-v7a). Release signing has not been exercised (no keystore in repo or CI secrets yet); see §3 Phase 5 residuals.
  - Wave 1 (P0): `TasmeeEngine.kt` now uses a 15s silence timeout (`END_ON_SILENCE_MS = 15_000`) and emits a structured `tasmee:session-ended` event (reason + error code) for all `TajweedEvent.Ended` reasons and collector failures; the frontend pauses with an Arabic reason banner and one-tap Resume, and shows a 4-second no-chunk warning.

**Target:** Android first (API 26+), iOS later on the same abstractions
**Scope:** full feature parity, including local AI Tasmee'

## 0. Locked decisions

- Android first; iOS deferred.
- Full feature parity including Tasmee'.
- New dedicated mobile chrome (not the desktop titlebar at small width).
- Tasmee adapter: one Rust `TasmeeBackend` contract, engines behind it.
- Android microphone: **Option B-lite**, the SDK's `AndroidMicrophone` permission flow plus our own `AudioRecord` (`VOICE_COMMUNICATION`) → Android `NoiseSuppressor` → `model.session()` → `session.push(samples)`. Full Rust `nnnoiseless` (RNNoise) parity remains future work.
- Background playback: **enabled** via a `mediaPlayback` foreground service + platform `MediaSession` (notification and lock-screen controls).
- Toolchain installation is user-owned; this repository will not install Android SDK/NDK or JDK.

## 1. What already exists

Mobile groundwork is partially present, but no mobile target has ever been initialized.

- `src-tauri/src/lib.rs:17` already has `#[cfg_attr(mobile, tauri::mobile_entry_point)]`.
- `src-tauri/src/lib.rs:13` gates tray/menu imports with `#[cfg(desktop)]`; the updater and `souvlaki` are desktop-only in `Cargo.toml`.
- `src-tauri/src/tajweed/mod.rs:1357` already has a non-desktop stub backend returning "unsupported", and `build.rs` only links `tajweedformer-c` on Linux/Windows `x86_64`.
- `src-tauri/src/commands/audio.rs:888` already distinguishes a localhost audio URL (Windows) from a custom scheme.
- `@tauri-apps/api` and the frontend already run in a WebView, so the React app itself is portable.

The missing pieces are the Android project, platform gating, a touch UI shell, and the Tasmee backend for Android.

## 2. Tasmee adapter architecture

The goal: one contract, one set of payloads, one class callable from the app; the adapter chooses the engine.

```
useTasmeeSession / UI            (unchanged)
        │
src/lib/tajweedformer.ts         (single facade: native vs web)
        │
        ├─ native path ──► Rust commands ──► TasmeeBackend trait
        │                                      ├─ DesktopC   ffi (Linux/Win x86_64)  existing
        │                                      ├─ AndroidJvm Tauri mobile plugin     new
        │                                      └─ Unsupported stub                    existing
        │
        └─ web fallback ─► @quran-lab/tajweedformer (TS)   existing
```

Contract rules:

- Event names and payload shapes stay exactly as today: `tasmee:chunk`, `tasmee:download-progress`; `finish` returns `NativeFinishResult` (`heads` as base64 float buffers + WAV base64).
- Rust owns lifecycle: `storage_summary`, `prefetch`, `open_model`, `reference_units`, `reference_ayah_prefixes`, `remove_models`, `diagnose`, `start_session`, `finish_session`, `cancel_session`, `report_recited`.
- Platform selection stays automatic: `isNativeTajweedBackend()` asks Rust; Android returns `true` once the plugin is registered; the web SDK remains the fallback (web, and non-`x86_64` desktop).
- Keys never enter the repo or Gradle files. Rust resolves credentials from runtime env, `.env.quranlab`, or build-time `option_env!` (`src-tauri/src/tajweed/mod.rs`); on Android `QURANLAB_KEY_MOBILE` is preferred over the desktop key and the baked app id must be `com.matloo.app`; the Android manager forwards the resolved key and app id to the Kotlin plugin at model-open time.

Android plugin layout (new workspace member):

```
plugins/tauri-plugin-tasmee-android/
  Cargo.toml
  src/lib.rs                      # PluginHandle::run_mobile_plugin calls
  android/build.gradle.kts
  android/src/main/AndroidManifest.xml
  android/src/main/java/com/matloo/tasmee/TasmeePlugin.kt
  android/src/main/java/com/matloo/tasmee/TasmeeEngine.kt
```

`TasmeeEngine.kt` wraps `ai.quranlab:tajweedformer:4.1.2` (web/Android 4.1.2; native `tajweedformer-c` stays on 4.1.1 until 4.1.2 is published):

- `TajweedClient.create(...)`, `client.model()`, `model.listen(...)` (the SDK requests `RECORD_AUDIO` itself and captures the microphone).
- Collect `session.chunks` and emit each chunk serialized to the exact `NativeChunkPayload` shape.
- `finish()` returns Heads and the take WAV; `cancel()` drops the take.
- Model download/storage is the SDK's own encrypted, verified cache; nothing model-related is copied, bundled, or inspected (NPL-1.3).

### 2.1 Microphone and denoise on Android

Desktop captures the mic in Rust (`cpal`) and denoises with `nnnoiseless` before pushing to `tajweedformer-c`. Android now captures with `AudioRecord` (`MediaRecorder.AudioSource.VOICE_COMMUNICATION`, 16 kHz mono PCM16), enables the platform `NoiseSuppressor` effect, and pushes float frames into `model.session(options)` via `session.push(samples)`. Permission is requested through the SDK's `AndroidMicrophone` helper so the system prompt flow is unchanged.

- **Remaining parity gap:** Android uses the platform `NoiseSuppressor` rather than `nnnoiseless` (RNNoise). Rust `cpal`/AAudio → `nnnoiseless` → `session.push(samples)` stays the target for full RNNoise parity.

## 3. Phases

### Phase 0 — Toolchain and scaffold (user-owned prerequisites)

Current machine: Rust Android targets installed (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`), `adb` present, but **no Android SDK/NDK**, `ANDROID_HOME` unset, and system JDK is 27 (AGP 8.x supports 17–21).

Tasks:

1. Install JDK 21, Android command-line tools, platform 36, build-tools, NDK 27.x; export `ANDROID_HOME`/`NDK_HOME`.
2. `pnpm tauri android init` → commit `src-tauri/gen/android`.
3. `tauri.conf.json`: `bundle.android.minSdkVersion: 26` (TajweedFormer requires API 26), release `abiFilters` `arm64-v8a` + `armeabi-v7a` (drop emulator ABI from release).
4. Git-ignore signing keystore and properties.

Gate: `pnpm tauri android dev` boots the current app on an emulator, pages render, no Rust link errors.

### Phase 1 — Platform gating (Rust)

1. `src-tauri/src/lib.rs`: wrap manual `WebviewWindowBuilder::from_config(...).data_directory(...)` (`:86`) and close-to-hide (`:23`) in `#[cfg(desktop)]`; mobile builds its own webview.
2. Move `tray-icon` to a desktop-only `tauri` dependency feature; confirm remaining crates build for Android (`cpal`, `reqwest`/rustls, `rusqlite` bundled, `tauri-plugin-log`, `dialog`, `process`).
3. Decide `audio_stream.rs` (Rust cpal output): if `cpal` Android is unsuitable, compile it desktop-only and use WebView audio on Android.
4. `commands/audio.rs:888`: Android must use `http://matloo-audio.localhost/...` (Tauri serves custom protocols on localhost on Android). Extend the CSP for that host and confirm no mixed-content block.
5. Capabilities: keep desktop permissions valid; add mobile-safe capability/platform filter.
6. New command `get_runtime_platform` returning `std::env::consts::OS` (no new dependency) for frontend gating.

Gate: app boots on Android without native-feature crashes; page restore, bookmarks, search, and surah index work.

### Phase 2 — Mobile UI shell

**Status:** Wave 4 done — Wave 3 shell plus touch selection: tap select, 450ms long-press context menu, and a mobile multi-select bar (تحديد نطاق / نسخ / تفسير / تشغيل / مسح) with range-select mode. Verified on a physical arm64 device (tap, long-press menu, range to ٤ آيات, نسخ/تفسير/مسح, no crashes); desktop Shift+Click/context menu unchanged.

1. `src/lib/platform.ts`: cached `isMobilePlatform()` from `get_runtime_platform`.
2. New `MobileChrome.tsx`:
   - compact top bar: current surah/juz + search entry;
   - bottom navigation: الفهرس، البحث، الفواصل، الصوت، الإعدادات;
   - safe-area padding, no drag regions, no window controls, no updater banner.
3. `index.html`: `viewport-fit=cover`; CSS `overscroll-behavior: none`, tap-highlight removal, touch-action tuning.
4. Mushaf sizing: `useReadingMode` mobile branch → single page fit to viewport width (`min(viewportWidth - 24, 552)`), continuous vertical scroll. Desktop keeps locked 100%.
5. Touch interaction in `MushafPageCanvas`: done — tap = select, long-press (450ms, cancelled on move >10px/up/cancel/leave, skipped during Tasmee overlay or multi-touch) = synthetic `contextmenu` at the touch point, with the following click suppressed so it cannot overwrite the context selection; `MobileSelectionBar` replaces `Shift+Click` on Android (range mode via تحديد نطاق, reset after the range tap or on clear; a mobile range tap does not auto-open the context menu). Android hardware BACK now dismisses the topmost UI surface (dialogs, sidebar, mobile selection/range bar, context menu) and backgrounds the app at root (verified on `R38M603GWRK`: no FATAL, process alive). Residual: clipboard contents after نسخ were not verified end-to-end on device.
6. Hide keyboard shortcuts/Kbd hints, focus mode, tray-related UI on mobile.

Gate: usable on 360×800 and 390×844; no horizontal scroll; scrolling at 60fps; ayah menu reachable one-handed.

### Phase 3 — Audio, radio, resources, tafsir

**Status:** Wave 5 done — remote recitation playback and offline surah playback through `http://matloo-audio.localhost/...` verified on the phone (play, pause, seek/next, local Range serving); radio toggles from mobile settings; the audio HUD now sits above the bottom nav. Resource/tafsir dialogs open on mobile. `MediaPlaybackService` and Android `MediaSession` bridge code now exist in source (`d6e5ad2`, with unit/contract tests passing), while full physical-device background lifecycle verification remains open (Wave 2.2). Residual cleanup verified on device: trusted click on the HUD surah download button enters the disabled/spinner state, completes, hides the button, writes the offline file, resolves an `http://matloo-audio.localhost/...` URL, and plays locally in airplane mode.

1. Verify playback through `matloo-audio.localhost` (Range support already implemented server-side).
2. Downloads (resources, recitations, tafsir) use `reqwest` in Rust — works on Android; verify storage paths and progress events.
3. Media controls use `souvlaki` on desktop and `MediaPlaybackService`/`MediaSession` on Android (bridge committed in `d6e5ad2`; physical lifecycle verification pending in Wave 2.2).
4. Background playback is wired via `mediaPlayback` foreground service; lock-screen, Bluetooth/headset, notification-denial, and process-recreation verification remain open until physical-device testing completes.

Gate: recitation audio plays, radio and download manager work, tafsir opens.

### Phase 4 — Tasmee adapter and Android plugin

**Status:** Wave 7 done (sessions) — `plugins/tauri-plugin-tasmee-android` gains `startSession`/`finishSession`/`cancelSession`/`reportRecited`: Kotlin builds `TajweedSessionOptions(context, heads, endOnSilenceMs=1500)` from the Rust args, calls `model.listen(...)`, collects `session.chunks`/`session.events` in a coroutine and sends each chunk serialized to the exact `NativeChunkPayload` shape over a `tauri::ipc::Channel` (`@InvokeArg` `onChunk`); Rust `AndroidBackend` creates that channel and re-emits `tasmee:chunk` to the frontend listener (not Kotlin `Plugin.trigger`, which only reaches plugin-registered JS listeners). `finishSession` calls `session.finish()` off the UI thread, joins the chunk/event collectors, and returns `NativeFinishResult` (`heads` as little-endian float32 base64; `audioWavBase64` null — the SDK exposes no take audio, none is fabricated) while retaining the finished session so a following `reportRecited` still reaches the SDK; `cancelSession` is idempotent. `prefetch` progress now also flows over a `Channel` (`onProgress`) re-emitted as `tasmee:download-progress`. Verified on `R38M603GWRK` (Wave 6 foundation: trait, `DesktopC` FFI unchanged, 65 Rust tests pass, `native_tajweed_is_supported=true`, `storage`/`diagnose` work): `native_tajweed_start_session` now returns the SDK's `model_missing`/key error instead of Wave 6's `session_unsupported` stub, and `native_tajweed_cancel_session` is safe with no session. Session streaming implemented. Wave 8 update: with `QURANLAB_KEY_MOBILE` preferred on Android and the baked app id `com.matloo.app`, the model opens and verifies on device, reference word arrays reconstruct correctly, and mic session start/cancel works (see status above). Reference word arrays are reconstructed from `TajweedReference.words()` offsets (`wordOfUnit` is SDK-internal); if `words()` is unavailable the command errors `reference_unavailable` instead of returning wrong data.

1. Extract `TasmeeBackend` trait from `NativeTajweedManager` (`src-tauri/src/tajweed/mod.rs`); keep `DesktopC` behavior byte-identical. — done (Wave 6)
2. Create `plugins/tauri-plugin-tasmee-android`; register in `lib.rs` with `register_android_plugin`; add Gradle dependency `ai.quranlab:tajweedformer:4.1.2` (Maven Central).
3. `AndroidJvm` manager implementing the trait through `PluginHandle::run_mobile_plugin`.
4. Kotlin emits `tasmee:chunk` and `tasmee:download-progress` with the existing payload shapes; Rust manager exposes `is_supported() = true` on Android when the plugin is present.
5. Verify runtime permission flow, manifest merge (`RECORD_AUDIO` from the AAR), and study-aid disclaimer placement.
6. Test paths: `model.listen(clip)` on emulator, real mic on an arm64 phone, model prefetch/resume/remove, `report_recited`.

Gate: a full Tasmee session on a physical Android device produces the same UI feedback as desktop.

### Phase 5 — Release and docs

**Status:** Wave 8 done — scoped cleartext config (`network_security_config.xml`: only `matloo-audio.localhost`/`localhost`), release ABI filters (`arm64-v8a`, `armeabi-v7a`), optional signing via git-ignored `keystore.properties` + `scripts/setup-android-signing.sh`, `.github/workflows/android.yml` (JDK 21 Temurin, SDK platform 37.0, NDK 27.1.12297006, debug APK always; signed release APK/AAB only when keystore secrets exist), and docs (`docs/DEVELOPMENT.md` §5, `AGENTS.md`, `DESIGN.md` §1.5, README pointer). Mobile-key resolution: Android prefers `QURANLAB_KEY_MOBILE` (runtime → `.env.quranlab` → build-time) over the desktop chain; the baked `QURANLAB_APP_ID` must be `com.matloo.app` (a value meant for other surfaces is refused as `app_not_allowed` — verified on device: first attempt with the env app-id failed `app_not_allowed`, rebuild with `com.matloo.app` succeeded).

Remaining residuals:

- Release signing still not exercised: no keystore committed (by design) and no CI signing secrets present yet; the signed release path in CI is presence-gated and untested end-to-end. Unsigned release build and manifest were verified: `pnpm tauri android build --target aarch64 --apk` produced `app-universal-release-unsigned.apk` (apksigner: does not verify, expected without keystore) with `networkSecurityConfig`, `usesCleartextTraffic=false`, minSdk 26, targetSdk 37, and ABIs `arm64-v8a`/`armeabi-v7a` only; it was not installed to avoid overwriting debug app state.
- Session verification used silence after `pm grant RECORD_AUDIO`; no recitation audio was captured or scored on device, and `finish`/`reportRecited` were not exercised with real speech.
- CI workflow has not run on GitHub yet (not triggered from this environment).
- Pre-existing host Clippy failures (`-D warnings`) in untouched files (`src/lib.rs`, `src/commands/audio.rs`, `src/audio_cache.rs`, resample helper) — `cargo check`/`cargo test` pass.
- Clipboard contents after نسخ not verified on device.

Play data-safety notes (for the store form; plain text):

- Microphone: used only when the user starts a Tasmee session in-app; audio is processed on-device by the Quran Lab SDK. No microphone access in the background, no foreground service.
- Quran Lab SDK: sends key/lease validation and model-download requests to Quran Lab endpoints (`api.quranlab.ai`, `cdn.quranlab.ai`); the SDK may emit analytics/diagnostic signals per its own policy. Recitation audio is not uploaded by Matloo itself.
- Optional recording sharing: only if the user explicitly shares a take from the in-app recording-sharing sheet; nothing is shared by default.
- Audio playback (recitation/radio) can continue in the background while the foreground media playback service is active; notification and lock-screen controls map to in-app play/pause/next/previous.

## 4. Risks and gotchas

- **JDK 27** will likely break AGP; use JDK 21 explicitly for Gradle.
- **Tauri mobile plugins**: Kotlin event emission and command registration are the fragile part; build a hello-world plugin first, then wrap the SDK.
- **NPL-1.3**: never extract, convert, or bundle model files; always go through the AAR. Keep the study-aid disclaimer.
- **Emulator**: `x86_64` builds are dev-key only (`server_rejected` with production keys); real testing needs an arm64 device.
- **55.5 MB model download**: prompt on cellular, resumable, progress UI already exists.
- **Custom protocol on Android** differs from desktop; must be verified early (Phase 1) because audio and Tasmee review playback depend on it.
- **APK size** grows with the AAR; ABI filters and release minification required.
- **iOS later**: WKWebView + `tajweedformer-apple` needs its own plugin but the same `TasmeeBackend` trait and facade; no iOS build on this Linux machine.

## 5. Out of scope (v1)

- iOS build and signing.
- Play Store publishing automation (build + artifact only).
- Android Auto / Wear integration.
- Tablet 2-page mobile layout (desktop breakpoint remains).
- PWA/mobile web target.

## 6. Open decisions

1. Approve adding the Gradle dependency `ai.quranlab:tajweedformer:4.1.2` when Phase 4 starts.
2. Android release signing ownership (keystore location, CI secrets) before Phase 5.
