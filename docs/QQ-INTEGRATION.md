# QQ Console Integration

## User experience
- API Hub exposes a dedicated QQ page alongside “概览与接口” and “网关连接”.
- Windows embeds the local QQ management WebUI in the QQ page using Electron WebContentsView.
- Android opens the same local console in an in-app native WebView dialog.
- The console is available only through loopback: `http://127.0.0.1:5099/`.
- QQ console session data stays in the platform's local WebView/Electron session; API Hub does not read QQ passwords, QR payloads, cookies, or connector tokens.

## Integration boundary
The user installs and starts a compatible local QQ connector separately. API Hub does not bundle SnowLuma, download its proprietary native addon, patch QQ, or automate its installation. SnowLuma's published license and EULA restrict binary bundling, automated deployment, and redistribution of native components. Obtain written permission before any bundling or derivative distribution.

## Security requirements
- Keep the connector UI bound to loopback; do not expose its management port to LAN or the public internet.
- Windows uses a dedicated persistent Electron partition, context isolation, sandboxing, and disabled Node integration.
- Android disables file/content access and mixed content in the QQ WebView.
- Allow navigation only to the local connector origin; open external HTTPS links in the system browser on Windows and deny external navigation in the Android dialog.
- Do not persist QQ credentials in API Hub settings.
- Prefer the official QQ bot platform when account safety is the priority. Third-party unofficial QQ protocol adapters may violate platform terms and can cause account restrictions.

## Current implementation boundary
The QQ page checks whether the local console responds before opening it. HTTP availability is not proof of QQ account login, OneBot connection, or message delivery; those states must be confirmed by the connector. The API overview tester/routes and advanced gateway settings/diagnostics/security panels are collapsed by default; their functionality is preserved. No connector is bundled or installed by API Hub.
