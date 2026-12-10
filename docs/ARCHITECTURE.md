# Architecture

## Runtime topology

- **LiteLLM Proxy** is the single OpenAI-compatible model API exposed to clients.
- **Token-Free Gateway (TFG)** runs on the Windows host. It owns browser-based sign-in and exposes an OpenAI-compatible local endpoint. LiteLLM routes to it over Docker's host.docker.internal.
- **Ollama** is an optional local inference backend, started with the local-model Compose profile.
- Optional official OpenAI and custom OpenAI-compatible endpoints can be added through environment settings and are emitted by the model-sync script.
- **Memory service** is a separate local SQLite + FTS5 service with authenticated CRUD, search, export, and deletion. It is not yet automatically injected into chat prompts; that integration is a later milestone.
- **Clients** can be any OpenAI SDK-compatible app, a desktop wrapper, Android client, or a QQ bot.

## Why this split

TFG adapts browser sessions; it should not be responsible for API keys, model routing, retries, or application-level memory. LiteLLM owns model routing and the public API shape. The memory service owns user-controlled persistent memory.

## Security model

- Both API services require separate bearer keys.
- Compose binds ports to localhost by default.
- Browser session files remain with TFG on the Windows host; they are not copied into this repository or the containers.
- The current SQLite memory file is plaintext on local disk. Use OS-level disk encryption and do not save passwords, recovery codes, or API secrets as memories.
- Do not expose TFG, Chrome CDP, or the memory service to the public internet.
- For Android access, bind the required API port to the private LAN only and restrict it with the OS firewall. Use a strong key and a trusted Wi-Fi network.

## Compatibility boundary

OpenAI-compatible means a compatible request/response interface, not identical model behavior. Tools, vision, audio, JSON modes, context length, and model-specific parameters depend on the upstream. LiteLLM can route and normalize supported providers, but it cannot manufacture unsupported capabilities or bypass upstream quotas and terms.

## Milestones

1. Gateway + memory service skeleton (current).
2. Windows one-command setup and smoke tests.
3. Chat memory retrieval/injection middleware with user-visible memory controls.
4. Android client and encrypted sync.
5. Provider health checks, model discovery refresh, and richer API surface.
