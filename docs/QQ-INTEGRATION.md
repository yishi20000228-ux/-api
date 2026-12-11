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
1. Open AstrBot **机器人 → 创建机器人** and select **OneBot v11**.
2. Enable the platform and set reverse WebSocket host to `127.0.0.1`, port to `6199`.
3. If a reverse WebSocket token is configured, use the same token in the protocol client.
4. Save the platform. The protocol client connects to `ws://127.0.0.1:6199/ws`.
5. Check AstrBot logs for the OneBot v11 adapter-connected message, then verify with a private message.

AstrBot's OneBot v11 adapter documentation: https://github.com/AstrBotDevs/AstrBot/blob/master/docs/zh/platform/aiocqhttp.md

## Android status

- The Android branch provisions an app-private Ubuntu Noble ARM64 PRoot rootfs and manages AstrBot in a foreground service.
- The Robot Center now has a **一键准备 QQ 扫码登录** action. It downloads the original Tencent Linux QQ 3.2.34-53644 ARM64 package on explicit user action, verifies its pinned size and SHA-256, installs Xvfb/Fluxbox/x11vnc/noVNC/websockify from Ubuntu repositories, compiles the generic MIT-licensed PRoot compatibility helper, starts the desktop and launches Linux QQ.
- The noVNC desktop is shown in an API Hub WebView at `127.0.0.1:6081`. VNC and WebSocket services bind to loopback only. QQ account data stays in the app-private Ubuntu rootfs.
- Desktop installation, package pins, source attribution and runtime details are documented in [Android Linux QQ desktop and in-app QR login](ANDROID-LINUX-QQ-DESKTOP.md) and [Android desktop notices](ANDROID-DESKTOP-NOTICES.md).
- SnowLuma's optional native-library startup profile is not configured by this change. Its native component has separate EULA requirements for third-party automated deployment. Do not treat a visible QR or running Linux QQ process as a connected OneBot bridge.
- Once an authorized SnowLuma setup is present, configure AstrBot OneBot v11 with host `127.0.0.1`, port `6199`, and the same token used by SnowLuma at `ws://127.0.0.1:6199/ws`. Verify the adapter connection and an actual message round-trip.
- No APK build, automated tests or real-device acceptance has been run for this branch.

## Boundaries and operational notes
- OneBot v11 is a bridge protocol, not a QQ login client.
- API Hub does not read QQ passwords or extract browser cookies; login/session data stays in the selected protocol client.
- Personal-account protocol clients are unofficial and may cause account restrictions. Keep the protocol client, AstrBot WebUI and OneBot listener on loopback; do not expose ports `5099`, `6185` or `6199` to the LAN or public internet.
- Port availability does not prove that the account is logged in or that OneBot is connected. Verify the adapter connection in AstrBot logs.
