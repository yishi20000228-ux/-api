# Android PRoot and personal QQ runtime research

Status: implementation research for the Android personal-QQ branch. This document distinguishes upstream evidence from work not yet integrated into API Hub.

## Findings from GitHub

### 1. Best architectural reference: AstrBot for Android

Repository: https://github.com/JunWan666/astrbot-for-android

- MIT-licensed Android application; README documents Android 8.0+ and ARM64.
- Its native manager runs AstrBot inside an app-private Ubuntu PRoot rootfs, with a foreground `RuntimeService`, lifecycle controller, logs, status, storage checks, and recovery.
- `BootstrapRuntime` extracts a versioned rootfs into a staging directory, checks SHA-256 and unpacked-size limits, verifies the guest before atomically committing it, and refuses to overwrite an existing guest.
- Its process builder launches the PRoot executable and loader from Android's `nativeLibraryDir`, binds app-private persistent/manager/shared directories, and uses an owned Process handle with bounded shutdown.
- This is a useful implementation pattern, not a drop-in Android library. It is a full application with a large runtime manager and packaged native/build inputs.
- Its current README explicitly says dedicated SnowLuma/NapCat install and lifecycle support were removed from v1.5.0. Do not copy its old QQ setup as current support.

Relevant source:
- `app/src/main/java/io/astrbot/android/runtime/BootstrapRuntime.kt`
- `app/src/main/java/io/astrbot/android/runtime/RuntimeService.kt`
- `app/src/main/java/io/astrbot/android/runtime/AstrBotStartup.kt`
- `app/src/main/AndroidManifest.xml`

### 2. PRoot native executable cannot be fetched from the generic Linux release

Repository: https://github.com/proot-me/proot

- The v5.5.0 release publishes a generic `proot` binary and SHA256SUMS, but its release workflow builds on `ubuntu-latest` using Ubuntu static dependencies. It is not an Android NDK/Termux binary and must not be copied into an Android APK as if it were one.
- The Termux package recipe is the more relevant Android reference: https://github.com/termux/termux-packages/blob/master/packages/proot/build.sh
- That recipe builds the Termux PRoot fork for Android and declares `libandroid-shmem` and `libtalloc` runtime dependencies. The accompanying `termux-chroot` script shows required Android system bindings such as `/system`, `/vendor`, `/apex`, `/linkerconfig`, `/proc`, and `/dev`.
- Therefore an API Hub-native PRoot runtime needs a reproducible Android/NDK build or a verified set of Termux ARM64 packages plus their dependent shared libraries. A random static Linux release is not a valid substitute.

### 3. Android PRoot + AstrBot + QQ integration precedent

Repository: https://github.com/motu001/termux-astrbot-napcat-guide

- The guide documents two PRoot distributions on one ARM64 phone: Ubuntu for AstrBot and Debian for the QQ-side service, with a local OneBot v11 reverse-WebSocket connection.
- It records a real device observation of AstrBot, NapCat and ARM64 Linux QQ running together, but explicitly does not claim a fresh-device, fully reproducible deployment or unattended cold-boot login.
- The guide uses Termux as the host process manager. It is useful evidence that the architecture is viable on ARM64, but it does not meet API Hub's goal of a single self-contained app.
- It also records that its then-current NapCat installer pointed at an obsolete ARM64 QQ package URL. That is not evidence that NapCat or the newer QQ package is compatible with SnowLuma.

### 5. Node.js runtime required by SnowLuma

Official release: https://nodejs.org/dist/v24.24.0/

- The SnowLuma runtime package contains `launcher.sh` and native addons, but not a Node executable. Its launcher requires Node.js 24+.
- API Hub installs official `node-v24.24.0-linux-arm64.tar.xz` (31,173,808 bytes), SHA-256 `1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31`.
- Node is installed into the Ubuntu guest at `/opt/node-v24.24.0`; `node`, `npm` and `npx` are linked into `/usr/local/bin`.

### 4. SnowLuma Android ARM64 release asset

Archived release source: https://github.com/XingYunStar/snowluma/releases/tag/v2.4.2

The release API currently exposes:
- `SnowLuma-v2.4.2-linux-arm64-lite.tar.gz`, SHA-256 `f3bc5cdc660fc23701d64e16082aead3159bf24968f7c08cff49933cba7b5753`, 8,064,625 bytes.
- `SnowLuma-v2.4.2-linux-arm64.tar.gz`, SHA-256 `c4bcff22828fb465d6fbd8caa375e82432fd3af684b297c43f2c428a2de2200c`, 52,545,976 bytes.

These are Linux ARM64 archives, not Android APK/native binaries. They still require a compatible ARM64 Linux userspace and the correct PRoot host executable. The smaller `lite` archive is a candidate for evaluation only; its runtime dependencies and WebUI/OneBot behavior have not been verified on Android.

## Integration decision

The Android implementation should follow this sequence:

1. **Native PRoot layer:** build/package the Android ARM64 PRoot executable, loader, process runner and all required shared libraries. Keep the executable inputs versioned and hash-pinned in the build pipeline; do not download an unverified binary at first launch.
2. **Ubuntu rootfs bootstrap:** add a cancellable, resumable download + SHA-256 verification + path-safe extraction pipeline into app-private storage. Stage first, verify architecture and guest command execution, then atomically commit. Never reset or overwrite an existing guest.
3. **Foreground runtime supervisor:** one Android foreground service owns AstrBot and the QQ protocol child processes, with process handles, bounded stop, persistent status, logs, notification and explicit user stop. Avoid detached shell processes and broad `pkill`.
4. **AstrBot install:** install into a dedicated Ubuntu user-data directory, pin a compatible Python/runtime version, configure the dashboard and OneBot reverse-WebSocket listener to loopback only.
5. **SnowLuma ARM64 provisioning:** download the selected v2.4.2 archive only after explicit user confirmation, verify the release digest, inspect/extract safely into a separate directory, then validate launcher/dependencies before exposing Start. Keep QQ session data separate from app backups by default.
6. **Integration and acceptance:** show actual process state, WebUI state, QQ login state and AstrBot OneBot adapter connection as separate signals. A listening port is not proof of QR login or adapter connection.

## Current API Hub Android state

### Newly added lifecycle layer (PR #26)

- `AstrBotRuntimeService` is an app-owned Android foreground service. It starts only a child process it owns, captures output to the app-private `astrbot-runtime.log`, supports explicit stop, and waits before force-killing the child.
- `ProviderSessionPlugin` exposes start, stop and readiness/status methods to the UI.
- The QQ page now exposes Android-only start/stop/environment-check controls.
- The runtime checks for an Android PRoot executable, PRoot loader, Ubuntu rootfs and an installed AstrBot tree before attempting launch. It does not claim installation when those assets are missing.
- The launcher sets `PROOT_NO_SECCOMP=1` for Android 14+ compatibility and configures `PROOT_LOADER`, `LD_LIBRARY_PATH` and `PROOT_TMP_DIR`.

### Newly added Android deployment path

- APK packaging now runs `scripts/build_android_proot_runtime.py`: it resolves ARM64 .deb metadata from the Termux official package index, requires exact versions, verifies each package SHA-256, extracts the Android PRoot executable + loader + shared libraries, and writes a per-file SHA-256 manifest. The binaries are generated into build assets and are not committed to this repository.
- PRoot pins: `proot 5.1.107.105`, `libtalloc 2.5.0`, `libandroid-shmem 0.7`. These match the Termux package recipes and dependency declarations.
- Android can download and install the official Ubuntu Noble ARM64 PRoot-Distro rootfs (64,133,552 bytes), verify SHA-256 `91acaa786b8e2fbba56a9fd0f8a1188cee482b5c7baeed707b29ddaa9a294daa`, safely extract into a staging directory and atomically switch it into the app-private rootfs path.
- AstrBot installation uses its documented `uv` tool installation path with Python 3.12, then runs `astrbot init --yes`; the app-owned foreground service starts `astrbot run --port 6185` and keeps logs locally.
- SnowLuma v2.4.2 full ARM64 Linux release is downloaded on-device (52,545,976 bytes), verified against SHA-256 `c4bcff22828fb465d6fbd8caa375e82432fd3af684b297c43f2c428a2de2200c`, extracted inside Ubuntu, and managed by a separate foreground service. Its `launcher.sh` requires Node.js 24+, which is not bundled in the archive. The installer therefore also downloads the official Node.js 24.24.0 ARM64 archive (31,173,808 bytes), verifies SHA-256 `1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31`, installs it under `/opt/node-v24.24.0`, and places `node`, `npm` and `npx` on the guest PATH. The full SnowLuma archive is selected to retain its full Linux ARM64 integration payload; native QQ process attachment is still not automated.
- Fresh SnowLuma installs receive `config/runtime.json` with WebUI port `5099` and a global OneBot WS client entry targeting `ws://127.0.0.1:6199/ws`, role `Universal`, and 5-second reconnects. Existing user configuration is preserved.

### Remaining limitations

- The SnowLuma WebUI and process can be installed and managed, but automatic attachment to a QQ native client is not implemented. No native process injection, `wrapper.node` hook deployment, QQ credential extraction, or security-control bypass is performed. Follow SnowLuma's own documented local setup for its QQ process integration.
- End-to-end QR login, QQ message delivery, and AstrBot reverse-WebSocket handshake still require real-device acceptance; no APK has been built in this work session.

Implemented in PR #26:
- Loopback-only embedded WebViews for the personal QQ protocol WebUI and AstrBot console.
- Configurable SnowLuma WebUI port (default 5099), AstrBot dashboard port 6185 and OneBot reverse-WS port 6199.
- Build-time retrieval and SHA-256 verification of the Android ARM64 PRoot executable, loader and dependent libraries from Termux package artifacts.
- App-private extraction and per-file hash verification of PRoot runtime assets.
- SHA-256-verified Ubuntu Noble ARM64 rootfs download, staged extraction and atomic install.
- AstrBot foreground install/start/stop manager, Python 3.12 uv installation path, loopback dashboard launch and local log file.
- SnowLuma full ARM64 archive download, checksum verification, extraction inside Ubuntu, foreground process management and initial reverse-WebSocket client configuration to AstrBot.
- UI actions for Ubuntu install, AstrBot install/start/stop, SnowLuma install/start/stop and embedded protocol console.

Still not complete or verified:
- QQ native-client process attachment and QR login are not automated. API Hub does not deploy native process hooks or inject code into QQ.
- Real-device validation of the Termux PRoot executable/loader, Ubuntu extraction, AstrBot package installation and SnowLuma launcher has not been performed.
- The OneBot reverse-WebSocket handshake and end-to-end QQ message flow have not been verified.
- No APK build or tests have been run in this work session, per the current project instruction.

Keep PR #26 Draft until a real ARM64 Android device confirms installation, service lifecycle, WebUI access and the OneBot handshake.
