# Standalone Android Runtime — implementation contract

This document is the acceptance contract for the Android standalone runtime. It is not a claim that the runtime is already implemented.

## Product behavior

Windows and Android are two independent API Hub installations. Either device must continue to serve its own API when the other device is powered off, offline, or uninstalled. No remote-console dependency and no mandatory cloud sync.

The user-facing setup is intentionally minimal:

1. Open API Hub.
2. Tap a provider (for example ChatGPT, Claude, DeepSeek, Doubao, Gemini, Kimi or Qwen).
3. Sign in on that provider's official website in the app's isolated login surface.
4. Return to API Hub. The provider shows Connected and its supported models appear automatically.

No manual server URL, port, upstream API key, browser debugging port, Docker setting, or proxy field is part of the normal setup. Advanced diagnostics may be hidden behind an optional details screen.

## Android runtime requirements

- The APK owns an on-device HTTP server and starts/stops it locally.
- The server binds to loopback by default. LAN exposure is an explicit opt-in with a warning and generated API key; never bind an unauthenticated service to all interfaces.
- The Android process exposes its own `GET /v1/models` and `POST /v1/chat/completions` endpoints, including non-streaming JSON and SSE.
- A foreground service owns long-running server lifecycle and displays a persistent notification while serving.
- Provider login is performed in an app-owned WebView/profile. Cookies and session state stay in the app's private Android storage and are never exported to Windows or a hosted service.
- Provider adapters execute in the authenticated session context. They must not scrape unrelated browser profiles, bypass CAPTCHA/access controls, or evade provider quotas.
- API key is generated locally, stored using Android Keystore-backed encryption, and shown only on explicit reveal/copy.
- Server state, provider sessions, settings and logs are local to this Android installation. Backup/export excludes cookies and credentials.

## Windows runtime requirements

- Windows keeps its own local API server and browser session store.
- Windows login is a one-time provider sign-in in its own browser profile; API Hub discovers supported models after authorization.
- Windows and Android do not depend on one another and do not share cookies, keys, or mutable runtime state.

## Compatibility contract

The initial common client contract is OpenAI-compatible Chat Completions:

- `GET /v1/models`
- `POST /v1/chat/completions` with `stream: false`
- `POST /v1/chat/completions` with `stream: true` and valid SSE framing ending in `data: [DONE]`

Unsupported parameters and modalities must return a clear HTTP 400 response. Do not silently drop fields or claim parity with official provider APIs. Provider capability is reported per model.

## Acceptance tests

1. Install Android APK on a phone with no Windows host available; start the service and verify loopback `/health` and `/v1/models`.
2. Force-stop and relaunch the app; verify persisted provider login state and generated API key are recovered securely.
3. Sign in to one provider; verify model discovery uses only that provider's authorized session.
4. Call non-streaming and streaming completions from another app on the same phone.
5. Turn off Wi-Fi and keep mobile data disabled; local API still works for local health/model metadata, and upstream calls fail with a clear network error rather than attempting to contact Windows.
6. Power off/uninstall Windows API Hub; Android API continues independently.
7. Verify no cookie, provider token, prompt, or completion is written to diagnostic logs or backup files.
8. Verify LAN access is disabled by default and requires explicit opt-in plus API-key authentication.

## Architecture gate

Do not ship an Android APK as standalone until the native server, provider-session bridge, one real provider adapter, JSON completion, SSE completion, lifecycle handling, and the acceptance tests above are implemented. A Capacitor screen that calls a remote Windows URL does not satisfy this contract.

## GitHub implementation research

Reviewed [ranet1487-svg/AIBridge](https://github.com/ranet1487-svg/AIBridge) as an Android-native reference. Its Java implementation demonstrates an embedded NanoHTTPD listener, a foreground service for process lifetime, and WebView-to-JavaScript callbacks for manually authorized website sessions. Those are useful Android building blocks.

It is not a drop-in API Hub implementation: its exposed interface is a small `/ask` endpoint rather than OpenAI Chat Completions, it does not provide the required `/v1/models` contract or SSE streaming, and its login detection relies on cookie-name heuristics. API Hub must use provider-specific authenticated-state checks, explicit request/response adapters, API-key authentication, bounded execution, cancellation, and real JSON/SSE protocol tests rather than copying those shortcuts.
