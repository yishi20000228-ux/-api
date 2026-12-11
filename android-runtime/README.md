# Android 本机 API Runtime

This source set is copied into the generated Capacitor Android project during CI. It owns a loopback-only HTTP listener on `127.0.0.1:4010` and runs in an Android foreground service.

## Current implementation boundary

- `GET /health`: runtime liveness.
- `GET /v1/models`: authenticated OpenAI-compatible model-list response (currently empty).
- `POST /v1/chat/completions`: authenticated explicit 503 until a real provider web-session adapter is connected.
- API key is generated locally and encrypted with a non-exportable AES-GCM key in Android Keystore.
- The listener binds only to IPv4 loopback; it is not exposed to LAN or the public internet.

This is the native runtime foundation, **not a completed web-session-to-API adapter**. It must not be presented as a usable model gateway until provider login/session capture, model discovery, non-streaming conversion, and SSE conversion are implemented and tested end-to-end.
