# Personal QQ Integration (OneBot v11)

## Intended flow
API Hub manages AstrBot as the local bot runtime and embeds the personal QQ protocol client's local login console when that client exposes a WebUI.

`Personal QQ protocol client (QR login) → OneBot v11 reverse WebSocket → AstrBot → API Hub model gateway`

This is a personal QQ account integration. It is not QQ Open Platform / Official Bot.

## Local service ports
- Personal QQ protocol client WebUI: `http://127.0.0.1:5099/` (when supported by the selected client). API Hub can embed this local page.
- AstrBot WebUI: `http://127.0.0.1:6185/`.
- AstrBot OneBot v11 reverse WebSocket listener: `ws://127.0.0.1:6199/ws`.

## AstrBot OneBot configuration
1. Open the embedded AstrBot WebUI at `http://127.0.0.1:6185/`.
2. Open **机器人 → 创建机器人** and select **OneBot v11**.
3. Enable the platform and set reverse WebSocket host to `127.0.0.1`, port to `6199`.
4. If a reverse WebSocket token is configured, use the same token in the protocol client.
5. Save the platform. The protocol client connects to `ws://127.0.0.1:6199/ws`.
6. Open the personal QQ protocol client from the Robot Center at `http://127.0.0.1:5099/`, complete its QR/login flow, and verify the adapter-connected log in AstrBot.

AstrBot's OneBot v11 adapter documentation: https://github.com/AstrBotDevs/AstrBot/blob/master/docs/zh/platform/aiocqhttp.md

## Integration boundary
- OneBot v11 is a bridge protocol, not a QQ login client.
- API Hub embeds a compatible local protocol-client WebUI if it is already running. API Hub does not currently bundle a personal QQ protocol client binary.
- API Hub does not implement the QQ private protocol, inject into the official QQ client, bypass CAPTCHA/MFA/rate limits, or extract/replay QQ credentials.
- Complete QR/login only inside the chosen protocol client. Its login/session data remains in that client; API Hub does not read or upload it.
- Personal-account protocol clients are unofficial and may cause account restrictions or loss of access. Do not use a primary or valuable QQ account. Review the client's source, release provenance, license and security posture before use.
- Keep all three services bound to loopback. Do not expose ports 5099, 6185 or 6199 to LAN or the public internet.
- HTTP availability of the AstrBot WebUI does not prove that a QQ account is logged in. Confirm the OneBot adapter connection in AstrBot logs and test a private message.

## Platform status
- Windows: API Hub manages AstrBot and provides separate embedded windows for the local personal QQ protocol WebUI (5099) and AstrBot WebUI (6185). The protocol client itself must already be installed and running.
- Android: API Hub provides embedded WebViews for the local personal QQ protocol WebUI and AstrBot WebUI. The PRoot Ubuntu runtime bootstrap, AstrBot lifecycle service and protocol-client provisioning still need to be completed for an end-to-end self-contained Android install.
