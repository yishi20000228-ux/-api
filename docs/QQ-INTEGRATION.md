# Personal QQ Integration (OneBot v11)

## Intended flow
API Hub integrates AstrBot as the local bot runtime. Personal QQ is connected through a separate QQ protocol client that implements the OneBot v11 reverse-WebSocket protocol. This is deliberately different from the QQ Official Bot / Open Platform API.

`Personal QQ client → OneBot v11 reverse WebSocket → AstrBot → API Hub model gateway`

## AstrBot OneBot configuration
1. Open the embedded AstrBot WebUI at `http://127.0.0.1:6185/`.
2. Open **机器人 → 创建机器人** and select **OneBot v11**.
3. Enable the platform and set reverse WebSocket host to `127.0.0.1`, port to `6199`.
4. If a reverse WebSocket token is configured, use the same token in the protocol client.
5. Save the platform. The reverse WebSocket endpoint is `ws://127.0.0.1:6199/ws`.
6. Configure a personal QQ protocol client that supports OneBot v11 reverse WebSocket to connect to that endpoint. Complete QR/login only inside that protocol client. Verify the adapter-connected log in AstrBot.

AstrBot's official adapter documentation: https://github.com/AstrBotDevs/AstrBot/blob/master/docs/zh/platform/aiocqhttp.md

## Scope and security boundary
- API Hub does not implement the QQ private protocol, reverse engineer QQ, inject code into the official QQ client, bypass CAPTCHA/MFA/rate limits, or extract/replay QQ credentials.
- API Hub does not currently bundle a personal QQ protocol client. OneBot v11 is the interoperability interface; the QQ protocol client must be a separately reviewed and lawfully obtained component.
- Personal-account protocol clients are unofficial and may cause account restrictions or loss of access. Do not use a primary or valuable QQ account; review the protocol client's source, release provenance, license and security posture before use.
- Keep both AstrBot WebUI (6185) and OneBot reverse WebSocket (6199) bound to loopback. Do not expose either port to LAN or the public internet.
- API Hub never stores QQ passwords or protocol-client login tokens. Login/session data remains with the protocol client.
- HTTP availability of the AstrBot WebUI does not prove that a QQ account is logged in. Confirm the OneBot adapter connection in AstrBot logs and test a private message.

## Platform status
- Windows: API Hub can provision and manage the AstrBot runtime. Personal QQ connection is configured through the OneBot v11 reverse-WebSocket endpoint above.
- Android: the embedded console shell is present, but the PRoot Ubuntu runtime bootstrap, AstrBot lifecycle service and persistent logs still need to be ported before Android can run this stack end-to-end.
