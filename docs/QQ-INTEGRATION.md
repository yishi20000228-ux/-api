# QQ Robot Integration

## User experience
- API Hub provides a dedicated Robot Center alongside “概览与接口” and “网关连接”.
- The supported message-platform path is AstrBot's QQ Official Bot (WebSocket) adapter and its QR authorization flow.
- The AstrBot WebUI uses the loopback address `http://127.0.0.1:6185/`.
- Windows embeds the local AstrBot WebUI in the API Hub desktop window through Electron WebContentsView.
- Android embeds the local AstrBot WebUI in an app-owned native WebView when a local AstrBot runtime is available.

## Windows runtime
- The Windows Robot Center can install AstrBot through the official AstrBot PowerShell installer.
- uv, Python, AstrBot tools, cache and bot data are directed to the current user's `%LOCALAPPDATA%\\APIHub\\AstrBot` directory.
- First deployment initializes the AstrBot working directory. The UI provides start, stop, status and local log viewing.
- Runtime management endpoints require the API Hub local API key and accept loopback requests only.
- The API Hub installer does not bundle AstrBot binaries; the user explicitly starts the first-time deployment.

## Android runtime status
- The Android WebView console shell is present, but PRoot Ubuntu bootstrap, AstrBot provisioning, foreground lifecycle management and persistent logs have not yet been ported into API Hub.
- The Android UI explicitly reports this limitation and does not claim the service is installed or running.
- The intended implementation is a single API Hub APK with an app-owned runtime and data directory, not a second manager app. This requires a separate native runtime port before Android can be considered complete.

## Integration boundary
- Do not bundle SnowLuma, NapCat, QQ client hooks, proprietary native addons, or unofficial protocol injection.
- A QQ WebView login is not equivalent to a bot API. Official QQ bot authorization and message delivery must be completed through the supported QQ Official Bot platform.
- AstrBot's QR flow may request the user to authorize a bot and then store the resulting platform credentials in AstrBot's local configuration. API Hub does not read QQ passwords or extract browser cookies.
- Non-official QQ protocol adapters may violate platform terms and can cause account restrictions.

## Security requirements
- AstrBot WebUI and API Hub management endpoints remain loopback-only by default.
- Windows embeds the console in a dedicated Electron partition with context isolation, sandboxing and disabled Node integration.
- Android disables file/content access and mixed content in the embedded WebView.
- Allow navigation only to the local AstrBot origin; external navigation is denied or opened outside the embedded view.
- Do not expose port 6185 or the API Hub gateway port to the public internet.
- Do not persist QQ passwords, QR payloads or browser cookies in API Hub settings.

## Status interpretation
- HTTP availability of port 6185 means only that the AstrBot WebUI responds. It does not prove a QQ bot is authorized, connected, or delivering messages.
- Confirm the actual QQ platform connection in AstrBot's robot page and verify message delivery with a test conversation.
- The API overview tester/routes and advanced gateway settings/diagnostics/security panels remain available in collapsed sections.
