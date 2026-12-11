# Independent Web-Session API Runtimes

## Product contract

API Hub is two standalone applications, not a phone remote for a PC server.

- Windows ships and starts its own browser-session runtime and OpenAI-compatible HTTP API.
- Android ships and starts its own embedded WebView session runtime and on-device HTTP API.
- Either device must keep working when the other device is powered off or disconnected.
- No API provider key is required for a web-session provider. The user signs in to the provider's official website in an embedded/managed browser view.
- Provider session material stays in that device's OS-protected local storage. It is never uploaded to an API Hub server or synchronized between devices.
- The API surface is local by default: `GET /v1/models`, `POST /v1/chat/completions`, JSON and SSE.
- The setup UI is deliberately minimal: provider tile -> official login -> connected state. Runtime starts automatically after a successful login. Advanced diagnostics are hidden behind a separate details screen.

## Explicit non-goals

- Do not require Docker, Ollama, LiteLLM master keys, provider API keys, a Windows host, a LAN server, or a cloud account to use a web-session provider.
- Do not describe the Android app as a remote control panel.
- Do not expose browser debugging ports, cookies, access tokens, or the API listener to the public internet by default.
- Do not bypass CAPTCHA, MFA, provider access controls, rate limits, subscription checks, or usage quotas. If a provider blocks automation or does not expose a supported web flow, show a clear unsupported/blocked status.
- Do not silently claim API parity where the web interface does not support a parameter, image, tool call, or response mode.

## Windows runtime

- Own the browser process/profile and CDP endpoint; bind CDP to loopback only.
- Use a separate profile directory per provider/account. Do not attach to the user's everyday browser profile.
- Launch the official provider login page and detect authenticated state without exporting cookies to the UI.
- Keep the provider adapter isolated behind a common interface: discover models, submit prompt, stream deltas, cancel, classify auth/rate-limit/challenge errors.
- Expose the local OpenAI-compatible API on loopback with an automatically generated local API key.
- Provide start/stop/status and clean shutdown. Browser and API processes must be supervised and restart safely.

## Android runtime

- Native Kotlin application; do not rely on Capacitor WebView JavaScript to host the server.
- A dedicated WebView per provider owns its login session using Android WebView CookieManager. No cookie export to another device.
- Embedded Ktor CIO (or an equivalent maintained embedded HTTP server) runs inside the app process, supervised by a foreground service while serving requests.
- Bind to 127.0.0.1 by default. LAN exposure is an explicit opt-in with a visible warning and generated API key.
- The login screen and API status screen are native, minimal, and independent from the HTTP server lifecycle.
- Persist only provider WebView state using app-private storage; API keys and settings use Android Keystore-backed encryption where feasible.
- Respect Android foreground-service restrictions, battery optimization, process death, and reboot behavior. Never claim background persistence without device-level tests.

## Shared API contract

- `GET /health`: runtime and provider-session health, without secrets.
- `GET /v1/models`: only currently authenticated and supported providers/models.
- `POST /v1/chat/completions`: OpenAI-compatible request; JSON response when `stream=false`; SSE chunks and `[DONE]` when `stream=true`.
- Validate request fields. Return explicit 400 for unsupported parameters and explicit 401/429/403 for auth, quota, and provider restrictions.
- Never log prompts, completions, cookies, authorization headers, or raw provider URLs.

## Simple first-run UX

1. Choose a provider.
2. Sign in on that provider's official website.
3. Return to API Hub; it shows Connected and starts the local API automatically.
4. Copy the local Base URL and generated API key from an optional API details panel.

No manual port, host, proxy, Docker, provider API key, or browser-debugging configuration in the normal flow.

## GitHub implementation references

- Windows browser-session gateway: https://github.com/andeya/token-free-gateway
- Multi-provider web-session gateway: https://github.com/delmacy/webtoapi-gateway
- Android embedded HTTP server + foreground service: https://github.com/zahidaz/android-http-server
- Android embedded Ktor server: https://github.com/nphausg/android.embeddedserver
- Android WebView cookie handling: https://github.com/gotev/android-cookie-store

These are implementation references, not proof that their provider adapters or licenses can be copied wholesale. Review each license and upstream terms before reusing code.

## Acceptance gates (all required before calling this delivered)

### Windows
- Clean install on Windows without Docker.
- Login to a supported provider using the app-managed browser.
- Close and reopen API Hub; session remains valid without manual cookie copying.
- Call `/v1/models`, non-streaming completions, and SSE from a separate client.
- Verify loopback-only CDP and API defaults, auth errors, rate limits, cancellation, and process cleanup.

### Android
- Install APK on a physical Android device.
- Login to a supported provider in the app's own WebView.
- Verify `/health`, `/v1/models`, JSON completion, and SSE from another app on the same device.
- Force-stop/restart and test session persistence; test foreground service and battery behavior on physical hardware.
- Verify API server still works with Windows powered off and no LAN connection.
- Verify no cookie/token leaves the device and listener is loopback-only by default.

### Release
- Both apps have separate build artifacts and separate local data directories.
- Both apps pass automated tests and physical-device/manual end-to-end checks.
- Do not publish a release APK until the Android acceptance gates pass.
