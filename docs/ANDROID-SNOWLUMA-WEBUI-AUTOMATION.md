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

## Intended one-tap flow

1. API Hub prepares Ubuntu, the Linux desktop and the pinned official Linux QQ package.
2. API Hub starts AstrBot's local reverse-WebSocket listener.
3. API Hub starts SnowLuma and waits for its loopback WebUI to become ready.
4. API Hub obtains the bootstrap credential from the managed launch flow, logs into the local WebUI API, and rotates the bootstrap password to a random device-local password.
5. The first run pauses at SnowLuma's agreement screen until the user has reviewed and accepted the current agreement. No silent consent is recorded.
6. The user scans the QQ QR code.
7. API Hub polls `/api/qq-list`, discovers the logged-in UIN, reads its existing OneBot config, upserts only the API Hub reverse-WS client, and POSTs it back for hot reload.
8. API Hub polls `/api/connections` and AstrBot's adapter status. It reports success only after the actual adapter connection is confirmed; a real private-message round trip remains the final device acceptance check.

## Security and licensing gates

- The local WebUI session token must remain in process memory; do not log it or expose it to JavaScript.
- The generated WebUI password must remain in Android app-private storage and must never be exported in backups or cloud sync.
- Do not disable SnowLuma login throttling, TOTP, password-strength checks, or agreement checks.
- Do not record EULA/privacy consent without a separate explicit user action after the current agreement is displayed.
- SnowLuma EULA section 5.4 requires prior written copyright-holder authorization for third-party installer inclusion or automated deployment of proprietary native components. The user says this written authorization exists and will provide it later; until its scope is reviewed, keep the native-component/profile deployment path gated.
- Do not create `compat-profile.json`, run `guest-compat configure --library ...`, or load the proprietary native addon before the written authorization is verified.

## Version note

The current Android runtime implementation still pins SnowLuma v2.2.1. The user's reference video uses v2.4.2. The REST routes above exist in both source tags, but the release archive, native addon, package checksum, runtime dependencies and authorization scope must be validated together before changing the pinned binary. Do not infer binary compatibility from API compatibility.

## References

- https://github.com/Shou-Lu/astrbot_plugin_snowluma_go_to_bot
- https://github.com/Shou-Lu/astrbot_plugin_snowluma_go_to_bot/blob/main/snowluma_api.py
- https://github.com/Shou-Lu/astrbot_plugin_snowluma_go_to_bot/blob/main/config_syncer.py
- https://github.com/XingYunStar/snowluma/blob/v2.2.1/packages/core/src/webui/server.ts
- https://github.com/XingYunStar/snowluma/blob/v2.4.2/packages/core/src/webui/server.ts
- https://github.com/XingYunStar/snowluma/blob/v2.4.2/EULA.md
