# Personal QQ Integration (OneBot v11)

## Intended flow
API Hub manages AstrBot and can launch a user-provided local personal QQ protocol-client distribution. The protocol client completes its own QR/login flow and connects to AstrBot through OneBot v11 reverse WebSocket.

`Personal QQ protocol client (QR login) → OneBot v11 reverse WebSocket → AstrBot → API Hub model gateway`

This is a personal QQ account integration, not QQ Open Platform / Official Bot.

## Windows Robot Center
1. Click **一键下载并安装 SnowLuma（Windows）**. API Hub downloads the archived v2.4.2 Windows x64 release to the current Windows user's private app-data directory, verifies the published SHA-256 (`0912926c…bad81a`), extracts it locally, and locates `launcher.bat` / `launcher.cmd` automatically.
2. Alternatively, select an existing compatible protocol-client folder.
3. Set the protocol client's own WebUI port in the Robot Center (default `5099`).
4. Click **启动个人 QQ 协议端**, then **打开个人 QQ 登录窗口** and complete the protocol client's own QR/login flow.
5. The Robot Center can stop the process it started, inspect its captured launcher output and open its local WebUI.
6. Start AstrBot and open its WebUI at `http://127.0.0.1:6185/`.

The installer is opt-in and does not run until the user confirms the non-commercial use notice. It downloads the original third-party release at runtime; no SnowLuma binary or native add-on is committed to or redistributed by the API Hub repository. The archive is checked against the GitHub release asset SHA-256 before extraction. SnowLuma source-available license: https://github.com/XingYunStar/snowluma/blob/main/LICENSE . The native add-on remains proprietary and is used only as included in the original package.

## AstrBot OneBot configuration
1. Open AstrBot **机器人 → 创建机器人** and select **OneBot v11**.
2. Enable the platform and set reverse WebSocket host to `127.0.0.1`, port to `6199`.
3. If a reverse WebSocket token is configured, use the same token in the protocol client.
4. Save the platform. The protocol client connects to `ws://127.0.0.1:6199/ws`.
5. Check AstrBot logs for the OneBot v11 adapter-connected message, then verify with a private message.

AstrBot's OneBot v11 adapter documentation: https://github.com/AstrBotDevs/AstrBot/blob/master/docs/zh/platform/aiocqhttp.md

## Android status
- Android embeds the local protocol-client WebUI at `127.0.0.1:5099` and AstrBot WebUI at `127.0.0.1:6185` when those services already exist.
- The PRoot Ubuntu bootstrap, AstrBot lifecycle service and personal QQ protocol-client provisioning are not yet integrated into the API Hub Android APK. The Android branch is not a self-contained personal QQ runtime yet.

## Boundaries and operational notes
- OneBot v11 is a bridge protocol, not a QQ login client.
- API Hub does not read QQ passwords or extract browser cookies; login/session data stays in the selected protocol client.
- Personal-account protocol clients are unofficial and may cause account restrictions. Keep the protocol client, AstrBot WebUI and OneBot listener on loopback; do not expose ports `5099`, `6185` or `6199` to the LAN or public internet.
- Port availability does not prove that the account is logged in or that OneBot is connected. Verify the adapter connection in AstrBot logs.
