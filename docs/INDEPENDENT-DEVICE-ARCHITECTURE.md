# Independent Windows and Android application architecture

## Decision

Windows and Android are two independent installations, not a phone UI that depends on a Windows PC. Each installation owns its configuration, chat history, memory database, and lifecycle. Cross-device sync is optional and disabled by default.

The current Android APK is **not independent yet**: it bundles the web UI in a Capacitor WebView but calls the API Hub gateway and memory service on a PC/server. This document defines the work required to remove that dependency; it does not claim the target has already shipped.

## Required end state

- The Windows package starts its own LiteLLM-compatible gateway and memory service locally.
- The Android package starts an Android-compatible local service/runtime, or uses a clearly documented on-device provider adapter. It must not require Docker or a Windows host.
- Each installation has its own provider list, API credentials, selected model, chat history, memory store, and local encryption key.
- Chat history and memory are stored locally on the device. No account or cloud sync is required.
- The user can optionally connect a remote OpenAI-compatible provider. Provider credentials are stored in the platform's secure storage, not in source code or a shared server.
- Memory recall and capture are local to the device by default. Only the selected prompt and explicitly recalled memory snippets are sent to the configured model endpoint.
- If the configured provider is unreachable, the app reports the error and keeps local history/memories usable.
- Optional sync, if added later, is opt-in, end-to-end encrypted, and never a prerequisite for either app.

## Platform architecture

### Windows

Keep the existing Docker Compose distribution for the first Windows release. Its LiteLLM, gateway, and SQLite memory services are local to that Windows installation. Keep management ports bound to loopback. Store provider secrets in the local .env file with restrictive filesystem permissions; never sync it by default.

### Android

The current Capacitor shell can remain the UI layer, but it cannot depend on the PC's Docker network. Replace the server-address requirement with:
- Android secure credential storage for provider credentials.
- A provider adapter using native Android networking where WebView CORS restrictions would otherwise block direct requests.
- Local persistent chat and memory storage (SQLite/Room or an equivalent maintained Android storage layer).
- A local memory recall path that injects selected memory into the request before it leaves the device.
- A tested streaming implementation with cancellation and lifecycle cleanup. Do not silently downgrade streaming.
- Optional on-device inference only if a supported runtime and model size are practical; it is not required for the first independent release.

### Shared UI contract

Keep the OpenAI-compatible provider model abstraction where possible. Platform-specific storage and networking are adapters behind a shared interface. Never expose LiteLLM master keys or memory-service internal keys to the UI.

## Delivery sequence

1. **Inventory and contract tests** — map every UI call to /api, /memory, /health; define provider, chat, and memory adapter interfaces and test fixtures.
2. **Local data layer** — move chat history and memory CRUD behind a storage interface; implement independent local persistence on Android and local persistence for the Windows package. Add export/import and migration tests.
3. **Provider adapter** — add per-device provider configuration, secure secret storage, model listing, chat completion, streaming, cancellation, timeout, and error normalization. Test against a local mock OpenAI-compatible server.
4. **Local memory pipeline** — add local CRUD, keyword/FTS search first, explicit recall injection, and opt-in capture. Semantic ONNX retrieval is a later optimization and must not block basic offline memory management.
5. **Android packaging** — build a standalone APK that launches without a PC/server, verify no requests are made to a hard-coded LAN host, and test airplane-mode startup/history/memory.
6. **Windows packaging** — retain independent local startup and add a one-click install/launch path; verify stopping Android has no effect on Windows and vice versa.
7. **Security and release gates** — secure storage checks, log redaction, dependency audit, Android manifest/network policy, migration/backup tests, and physical-device tests.

## Acceptance tests

- Install Android APK on a clean phone with no PC/server running: app opens, settings persist, local history and memory CRUD work.
- Configure a test OpenAI-compatible endpoint on Android: model list and non-streaming + streaming chat work; cancel a stream; restart app and confirm local history persists.
- Turn off Wi-Fi after saving local data: app still opens and local history/memory remain available.
- Run Windows app independently while Android is powered off; run Android independently while Windows is powered off.
- Confirm the two devices do not share chat or memory unless a future sync feature is explicitly enabled.
- Search logs and package contents for leaked provider keys, internal gateway keys, or a hard-coded PC LAN address.
- Run the same provider contract tests against Windows and Android adapters.

## Explicit non-goals for the first independent Android release

- No forced login/account.
- No required PC LAN connection.
- No mandatory cloud database or sync.
- No promise of full local LLM inference on every phone.
- No claim of production readiness based only on a successful APK build; physical-device tests are mandatory.
