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
- The Android branch now includes an app-owned PRoot runtime path. APK packaging resolves pinned ARM64 PRoot + loader + shared libraries from official Termux package artifacts and verifies SHA-256 before bundling them as generated assets.
- The app can install a SHA-256-verified Ubuntu Noble ARM64 rootfs, install AstrBot with Python 3.12/uv, and manage its foreground process and local logs.
- The app can download and verify the SnowLuma v2.2.1 full ARM64 archive, extract it inside Ubuntu, configure its WebUI to `5099`, preconfigure the OneBot reverse-WebSocket client to `ws://127.0.0.1:6199/ws`, and manage its foreground process.
- The QQ page includes in-app runtime status and log viewing. After all three components are installed, **一键启动并打开协议端** checks the packaged PRoot, Ubuntu, AstrBot and protocol-client files, starts AstrBot and the protocol service in order, waits for each process, then opens the embedded protocol WebUI. It does not claim that a process start equals successful QQ login.
- After both services start, create an AstrBot OneBot v11 reverse-WebSocket adapter using host `127.0.0.1` and port `6199`; fresh SnowLuma installs already point their WS client to `ws://127.0.0.1:6199/ws`.
- Automatic attachment to the QQ native client and automatic QR generation/login are not implemented. The one-click action opens the protocol client WebUI. It does not create or display a QQ QR code by itself; that requires the compatible Linux QQ desktop and native-client integration, which are not yet implemented in API Hub. SnowLuma's own local QQ setup remains manual; API Hub does not deploy native process hooks or inject code into QQ.
- The implementation details, package pins and SHA-256 values are documented in [Android PRoot and personal QQ runtime research](ANDROID-PROOT-QQ-RESEARCH.md). No APK build or real-device acceptance has been run for this branch yet.

## Boundaries and operational notes
- OneBot v11 is a bridge protocol, not a QQ login client.
- API Hub does not read QQ passwords or extract browser cookies; login/session data stays in the selected protocol client.
- Personal-account protocol clients are unofficial and may cause account restrictions. Keep the protocol client, AstrBot WebUI and OneBot listener on loopback; do not expose ports `5099`, `6185` or `6199` to the LAN or public internet.
- Port availability does not prove that the account is logged in or that OneBot is connected. Verify the adapter connection in AstrBot logs.
