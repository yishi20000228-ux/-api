# Personal QQ Integration (OneBot v11)

## Intended flow
API Hub manages AstrBot and can launch a user-provided local personal QQ protocol-client distribution. The protocol client completes its own QR/login flow and connects to AstrBot through OneBot v11 reverse WebSocket.

`Personal QQ protocol client (QR login) → OneBot v11 reverse WebSocket → AstrBot → API Hub model gateway`

This is a personal QQ account integration, not QQ Open Platform / Official Bot.

## Windows Robot Center
1. Obtain and extract a Windows distribution of a protocol client that supports OneBot v11 reverse WebSocket and provides a `launcher.bat` or `launcher.cmd`.
2. In API Hub Robot Center, select that extracted folder. API Hub stores the selected path in its per-user app data; it does not copy the protocol client or its account database into API Hub.
3. Set the protocol client's own WebUI port in the Robot Center (default `5099`). The selected distribution must be configured to use the same port.
4. Click **启动个人 QQ 协议端**, then **打开个人 QQ 登录窗口** and complete QR/login inside the protocol client's own WebUI.
5. The Robot Center can stop the process it started, inspect its captured launcher output and open its local WebUI.
6. Start AstrBot and open its WebUI at `http://127.0.0.1:6185/`.

The API Hub desktop manager only launches the user-selected local distribution. It does not silently download or redistribute third-party QQ protocol binaries.

## AstrBot OneBot configuration
On Android, API Hub now writes a managed `aiocqhttp` platform entry into AstrBot `data/cmd_config.json` before startup. It preserves unrelated platform entries, binds the dashboard and reverse-WebSocket listener to `127.0.0.1`, and uses port `6199`. No token is configured; the listener is loopback-only. The protocol client target is `ws://127.0.0.1:6199/ws`.

On Windows or an unmanaged AstrBot installation, use **机器人 → 创建机器人 → OneBot v11**, enable it, set host `127.0.0.1`, port `6199`, and save. If you choose to configure a token, set the same value at both ends.

API Hub status now distinguishes a listening TCP port from the actual AstrBot adapter-connected log line. A connected log still does not prove message delivery; verify by sending a private message and receiving a reply.

AstrBot's OneBot v11 adapter documentation: https://github.com/AstrBotDevs/AstrBot/blob/master/docs/zh/platform/aiocqhttp.md

## Android status

- The Android branch provisions an app-private Ubuntu Noble ARM64 PRoot rootfs and manages AstrBot in a foreground service.
- The Robot Center now has a **一键准备 QQ 扫码登录** action. It downloads the original Tencent Linux QQ 3.2.34-53644 ARM64 package on explicit user action, verifies its pinned size and SHA-256, installs Xvfb/Fluxbox/x11vnc/noVNC/websockify from Ubuntu repositories, compiles the generic MIT-licensed PRoot compatibility helper, starts the desktop and launches Linux QQ.
- The noVNC desktop is shown in an API Hub WebView at `127.0.0.1:6081`. VNC and WebSocket services bind to loopback only. QQ account data stays in the app-private Ubuntu rootfs.
- Desktop installation, package pins, source attribution and runtime details are documented in [Android Linux QQ desktop and in-app QR login](ANDROID-LINUX-QQ-DESKTOP.md) and [Android desktop notices](ANDROID-DESKTOP-NOTICES.md).
- The Android one-click flow now installs the pinned SnowLuma ARM64 runtime after the Linux desktop is prepared, verifies its archive and Node.js runtime, then creates the documented `guest-compat` startup profile for `native/snowluma-linux-arm64.so` and `wrapper.node`. This automated native-component deployment is intended only for a deployment covered by the user's stated prior written authorization; the authorization itself is not included in the repository.
- Android AstrBot startup now automatically writes the loopback-only OneBot v11 reverse-WebSocket server configuration (`127.0.0.1:6199`) while preserving unrelated platform entries. Status checks look for AstrBot's actual adapter-connected log marker rather than treating an open TCP port as a connected bridge.
- After the user scans QQ, API Hub logs into SnowLuma's loopback WebUI REST API, discovers all online UINs through `/api/qq-list`, and uses `/api/config/{uin}` to upsert the `api-hub-astrbot` reverse-WebSocket client. It no longer edits SnowLuma's OneBot JSON files directly. The official API validates, persists and hot-reloads each account's config; `/api/connections` is used for connection status.
- The first launch displays the current SnowLuma EULA and privacy documents. The user must explicitly confirm acceptance. API Hub then rotates the bootstrap password and stores the encrypted password under Android `getNoBackupFilesDir()` using an Android Keystore AES-GCM key. Session tokens remain in memory only.
- The one-click flow installs/configures the native startup profile before launching Linux QQ, then starts SnowLuma and automatically waits for the account and AstrBot adapter connection. If the agreement gate is pending, the user must review the displayed documents and explicitly accept them before account sync continues.
- Final end-to-end acceptance still requires an ARM64 Android device, the user's authorized deployment, QQ QR login, the adapter-connected log, and a private-message round-trip. This cannot be certified from repository access alone.
- No APK build, automated tests or real-device acceptance has been run for this branch.

## Boundaries and operational notes
- OneBot v11 is a bridge protocol, not a QQ login client.
- API Hub does not read QQ passwords or extract browser cookies; login/session data stays in the selected protocol client.
- Personal-account protocol clients are unofficial and may cause account restrictions. Keep the protocol client, AstrBot WebUI and OneBot listener on loopback; do not expose ports `5099`, `6185` or `6199` to the LAN or public internet.
- Port availability does not prove that the account is logged in or that OneBot is connected. Verify the adapter connection in AstrBot logs.


### Android 15+ PRoot 执行位置

PRoot 与 loader 不再从 `filesDir/proot-runtime` 执行。Android 15+ 可能对应用可写数据目录中的普通文件实施执行限制，即使文件具有 `0755` 权限也会返回 `EACCES`。构建时将二者以 `libapi_hub_proot.so` / `libapi_hub_proot_loader.so` 名称打包到 `jniLibs/arm64-v8a`，由 Android 安装到 `ApplicationInfo.nativeLibraryDir`；运行前按 APK 内清单校验 SHA-256，并从该原生库目录执行，动态依赖也从同一目录加载。Gradle 使用 `packagingOptions.jniLibs.useLegacyPackaging = true`，由 Android 安装器提取原生文件。
