# QQ Console Integration

## User experience
- API Hub exposes a dedicated QQ entry alongside “概览与接口” and “网关连接”.
- Windows opens the local QQ management WebUI in a separate sandboxed Electron BrowserWindow.
- The window is opened only after a loopback health probe to `127.0.0.1:5099` succeeds.
- API Hub does not collect QQ passwords, cookies, QR payloads, or session tokens.

## Integration boundary
The current Windows UI is a launcher/host for a separately installed local QQ connector. It does not bundle SnowLuma, download its proprietary native addon, patch QQ, or automate its installation. SnowLuma's published license and EULA restrict binary bundling, automated deployment, and redistribution of native components. Obtain written permission before any bundling or derivative distribution.

## Security requirements
- Keep the connector UI bound to loopback; do not expose its management port to LAN or the public internet.
- Use an isolated BrowserWindow with `contextIsolation`, `sandbox`, and `nodeIntegration: false`.
- Open external HTTPS links in the system browser; deny arbitrary popup windows.
- Do not persist QQ credentials in API Hub settings.
- Prefer the official QQ bot platform when account safety is the priority. Third-party user-account protocol adapters may violate platform terms and can cause account restrictions.

## Current implementation boundary
This change adds the Windows UI entry, isolated window, and local availability check. It does not install or start the third-party connector, complete QR login, or prove message delivery. Android native QQ window integration remains separate implementation work. The overview API tester and advanced gateway diagnostics/configuration are now collapsed by default; their functionality is preserved.
