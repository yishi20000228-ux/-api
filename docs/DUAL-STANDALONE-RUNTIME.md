# Dual standalone runtime contract

Status: implementation target, not a claim that either runtime is complete.

## Product rule

API Hub ships two independently executable products:

- Windows: owns its process lifecycle, browser profile, provider authorizations, local API listener, model registry and local settings.
- Android: owns its Android process lifecycle, WebView login profiles, provider authorizations, local API listener, model registry and local settings.

Neither product may require the other device, a shared server, Docker on Android, or a LAN connection to start and serve its own API. Cross-device sync is optional and disabled by default.

## First-run experience

The user-facing setup is deliberately short:

1. Open API Hub.
2. Choose a provider and sign in through that provider's official login page in an embedded/system browser.
3. Return to API Hub; the app validates the authorized session and discovers available models.
4. The local API server starts automatically and displays its Base URL and generated local client key.

Do not ask the user to paste browser cookies, access tokens, API keys, CDP endpoints, ports, or JSON configuration. Generate the local API client key with a cryptographically secure random generator and store it in OS-protected storage. A user may rotate it from settings.

Provider sign-in must use the provider's normal authentication flow. Do not bypass MFA, CAPTCHA, access controls, account restrictions, or provider quotas. Do not upload cookies, tokens, browser profiles, or prompts to an API Hub-operated server.

## API contract on each device

Each runtime independently implements:

- `GET /v1/models`
- `POST /v1/chat/completions`
- non-streaming JSON responses
- streaming Server-Sent Events (SSE)
- bearer authentication using that device's generated API client key
- explicit errors for unsupported request features; never silently discard parameters

The API listener binds to loopback by default. LAN access is an explicit opt-in with a visible warning because HTTP on a private LAN does not encrypt bearer keys. Never bind to a public interface by default.

## Runtime boundaries

### Windows

- Native Windows launcher owns startup/shutdown and a per-user data directory.
- Browser automation runs against a dedicated user-authorized browser profile.
- API server and browser adapter are local processes; Docker may remain an implementation detail only if it is not required for the Android build.
- The API listener, adapter listener, and browser debugging port are separate. Browser debugging must remain loopback-only.

### Android

- A foreground service owns the local API server and notification/lifecycle state.
- A dedicated Android WebView owns provider login and its app-scoped cookies.
- The native runtime brokers API requests to provider-specific adapters; it must not depend on Chrome remote debugging or a Windows host.
- The API service must continue while the UI is backgrounded within Android foreground-service rules, and stop cleanly when the user stops the service.
- Android Keystore protects the generated API client key and local authorization material where applicable.

## Acceptance gates

A build is not called independent until all of these pass on physical devices:

1. Install and launch Windows and Android separately.
2. Sign in on each device without entering an API key or copying cookies.
3. Turn the other device completely off and verify the current device still works.
4. Confirm each device has a different generated API key and independent provider session.
5. Call `/v1/models` from an external OpenAI-compatible client.
6. Send a non-streaming `/v1/chat/completions` request and validate the OpenAI response shape.
7. Send a streaming request and verify incremental SSE chunks, final `[DONE]`, cancellation and cleanup.
8. Restart the app/device and verify local login state and API configuration persist safely.
9. Verify loopback-only default binding, auth rejection, LAN opt-in warning, and that no CDP/debug port is exposed.
10. Test provider failure, expired login, unsupported parameters and rate-limit responses without quota/access-control bypass.

Until both platform acceptance suites pass, describe the product as in development and do not distribute a remote-console APK as the standalone Android server.


## Implementation decisions and reference review

### Android runtime

The existing Capacitor APK is generated in CI and has no checked-in Android project. Native Android runtime code therefore has to be generated deterministically by a build script and compiled as part of the APK workflow; adding a browser-only JavaScript mock is not an acceptable substitute.

Reference projects reviewed:

- `zahidaz/android-http-server`: Ktor CIO embedded HTTP server, foreground service, status reporting and REST routing.
- `Splinterjke/ATV-Overlay`: NanoHTTPD route layer owned by a foreground service, with UI-thread handoff for WebView operations.
- `deekshith0509/DroidServe`: NanoHTTPD, bounded worker execution, local API auth and foreground service lifecycle.
- `andeya/token-free-gateway`: provider registry, OpenAI Chat Completions normalization, provider-specific stream parsing and browser-session lifecycle. Its current browser adapter is Playwright/CDP + desktop Chrome; that implementation cannot simply be copied into Android.

Android's provider session must stay inside an app-owned WebView. Provider adapters must execute same-origin requests through that WebView's authenticated context (or a provider-approved OAuth/API flow); the local HTTP server must never receive raw cookies or bearer tokens from the UI. WebView JavaScript/native messages are an internal bridge, not an externally exposed endpoint.

### Windows runtime

The current Windows implementation still has a first-run gap: the launcher expects environment-file/provider configuration and the optional TFG adapter requires a separate `webauth` wizard. The target setup flow is a single provider-login screen that invokes the normal authorization flow, validates the session, discovers models, and starts the API automatically. The local API client key is generated by API Hub; it is not an upstream provider credential.

### Implementation order

1. Generate the native Android foreground service and authenticated local HTTP server; add deterministic build-time generation and CI compile checks.
2. Add the Android WebView login host and a typed native bridge for session status, model discovery, request execution and cancellation.
3. Port one provider adapter end-to-end first, including auth-expiry detection and SSE parsing; add further providers only after fixtures and live-device validation exist.
4. Wire the minimal login-only screen to the native runtime and remove all remote-console assumptions from Android mode.
5. Simplify the Windows first-run launcher to the same login → model discovery → auto-start flow.
6. Add automated contract tests plus physical-device acceptance for both platforms.

A generic Android HTTP server is only transport infrastructure. It does not by itself convert a logged-in AI website into an API; provider adapters and WebView session integration are the critical product work.
