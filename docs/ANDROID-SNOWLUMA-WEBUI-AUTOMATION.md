# Android SnowLuma WebUI automation research

## Decision

Use SnowLuma's own loopback WebUI REST API for account discovery and OneBot configuration. Do not edit `onebot.json` or `onebot_<uin>.json` directly once the API is available.

The API contract was checked against both the archived v2.2.1 and v2.4.2 source trees:

- `POST /api/login` with `{ "password": "..." }`; returns a short-lived WebUI session token.
- Authenticated requests use `X-SnowLuma-Token`.
- `GET /api/auth/state` reports whether the bootstrap password must be changed.
- `POST /api/auth/change-password` rotates the initial password.
- `GET /api/agreements` returns the current agreement version and consent state.
- `POST /api/agreements/record-consent` records the current agreement version. This must only be called after the device owner has actually reviewed and accepted the displayed terms.
- `GET /api/qq-list` discovers accounts after the QQ session is online.
- `GET /api/config/{uin}` reads the per-account OneBot configuration.
- `POST /api/config/{uin}` validates, saves and hot-reloads the account's OneBot configuration.
- `GET /api/connections` reports live adapter connection state.

## Implemented Android flow

1. API Hub prepares Ubuntu, the Linux desktop and the pinned official Linux QQ package.
2. API Hub starts AstrBot's local reverse-WebSocket listener.
3. API Hub installs the pinned SnowLuma ARM64 release, verifies its archive size and SHA-256, installs the pinned Node.js runtime, and runs the documented `guest-compat configure` command to create the QQ startup profile. This path is intended only for a deployment covered by the required prior written authorization.
4. API Hub starts the SnowLuma WebUI backend first with native hook autoload disabled, then starts Linux QQ through the prepared compatibility profile. The user scans the QQ QR code in the embedded Linux desktop; API Hub reads the bootstrap password from the current SnowLuma launch log.
5. API Hub logs into the loopback WebUI REST API, presents the current EULA and privacy documents in the app, and waits for the user to explicitly press **我已阅读并同意**. It never silently records consent.
6. After consent, API Hub checks `/api/auth/state`, rotates the initial password to a random value, encrypts it with an Android Keystore AES-GCM key, and stores the ciphertext under `getNoBackupFilesDir()`.
7. API Hub polls `/api/qq-list`, discovers every online UIN, reads each per-account OneBot config, upserts only the explicitly enabled API Hub reverse-WS client, and POSTs it to `/api/config/{uin}` for validation, persistence and hot reload.
8. API Hub polls `/api/connections` and AstrBot's adapter status. AstrBot connection markers are scoped to the current process start, so an old log line cannot make a new disconnected run appear connected. A real private-message round trip remains the final device acceptance check.

## Security and licensing gates

- The local WebUI session token must remain in process memory; do not log it or expose it to JavaScript.
- The generated WebUI password is encrypted with an Android Keystore AES-GCM key and stored under `getNoBackupFilesDir()`; it is not included in Android Auto Backup or API Hub JSON exports. During rotation, the last known-good password is retained and the next password is staged as a separately encrypted pending credential before the server-side change. On restart, the client can authenticate with the staged value if the server committed before Android killed the process, or fall back to the last known-good value if the change never committed. SnowLuma bootstrap logs are also kept under `getNoBackupFilesDir()`, and the UI redacts the initial password when showing logs.
- Session tokens are held in process memory only and are never exposed to JavaScript or logs.
- A fresh bootstrap credential is detected only from log bytes appended since the previous credential rotation, so a stale initial password in an old log cannot overwrite the rotated password.
- Do not disable SnowLuma login throttling, TOTP, password-strength checks, or agreement checks.
- Do not record EULA/privacy consent without a separate explicit user action after the current agreement is displayed.
- SnowLuma EULA section 5.4 requires prior written copyright-holder authorization for third-party installer inclusion or automated deployment of proprietary native components. The user has stated that such written authorization exists; the automated path is for use only within that authorization's actual scope. The authorization document is not committed to the repository.
- The user must still explicitly accept the current SnowLuma EULA and privacy documents in the app; the code does not bypass the consent gate.

## Version note

The current Android runtime implementation still pins SnowLuma v2.2.1. The user's reference video uses v2.4.2. The REST routes above exist in both source tags, but the release archive, native addon, package checksum, runtime dependencies and authorization scope must be validated together before changing the pinned binary. Do not infer binary compatibility from API compatibility.

## References

- https://github.com/Shou-Lu/astrbot_plugin_snowluma_go_to_bot
- https://github.com/Shou-Lu/astrbot_plugin_snowluma_go_to_bot/blob/main/snowluma_api.py
- https://github.com/Shou-Lu/astrbot_plugin_snowluma_go_to_bot/blob/main/config_syncer.py
- https://github.com/XingYunStar/snowluma/blob/v2.2.1/packages/core/src/webui/server.ts
- https://github.com/XingYunStar/snowluma/blob/v2.4.2/packages/core/src/webui/server.ts
- https://github.com/XingYunStar/snowluma/blob/v2.4.2/EULA.md
