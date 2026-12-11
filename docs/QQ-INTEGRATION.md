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
- SnowLuma's optional native-library startup profile is not configured by this change. Its native component has separate EULA requirements for third-party automated deployment; API Hub does not install or activate that native hook. A visible QR or running Linux QQ process is not a connected OneBot bridge.
- Android AstrBot startup now automatically writes the loopback-only OneBot v11 reverse-WebSocket server configuration (`127.0.0.1:6199`) while preserving unrelated platform entries. Status checks look for AstrBot's actual adapter-connected log marker rather than treating an open TCP port as a connected bridge.
- SnowLuma v2.2.1 configuration is merged automatically into `config/onebot.json` and any existing `onebot_<uin>.json` account snapshots. The managed `wsClients` entry uses `enabled: true`, `role: Universal`, array message format, 5-second reconnect, and `ws://127.0.0.1:6199/ws`; unrelated user endpoints are retained. This is based on SnowLuma's official `WsClientNetwork` schema and per-account config merge behavior.
- QQ startup will use an already-existing `compat-profile.json` if the device owner has configured one; API Hub does not create that native-hook profile. If no profile exists, it starts the original Linux QQ without third-party protocol loading and clearly reports that the OneBot bridge cannot receive QQ events.
- Final end-to-end acceptance still requires an authorized protocol-client setup, an ARM64 Android device, QQ QR login, the adapter-connected log, and a private-message round-trip. This cannot be certified from repository access alone.
- No APK build, automated tests or real-device acceptance has been run for this branch.

## Boundaries and operational notes
- OneBot v11 is a bridge protocol, not a QQ login client.
- API Hub does not read QQ passwords or extract browser cookies; login/session data stays in the selected protocol client.
- Personal-account protocol clients are unofficial and may cause account restrictions. Keep the protocol client, AstrBot WebUI and OneBot listener on loopback; do not expose ports `5099`, `6185` or `6199` to the LAN or public internet.
- Port availability does not prove that the account is logged in or that OneBot is connected. Verify the adapter connection in AstrBot logs.
