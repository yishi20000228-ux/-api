# Web-to-API Gateway

API Hub is an API conversion gateway, not an AI chat client. Its primary job is to expose supported AI web services and upstream gateways through stable API protocols so external clients can call them.

## Request path

`OpenAI / Anthropic client -> API Hub :4010 -> LiteLLM router -> Web-session adapter (Token-Free Gateway) -> authorized provider web session`

The web-session adapter is a separate local process. API Hub owns the stable public API, client authentication, model aliases, routing, request IDs, streaming relay, health reporting and logs. Token-Free Gateway owns browser/CDP sessions and provider-specific web transport. Provider session data stays in the local OS user profile; it is not copied into API Hub backups or sent to a hosted service.

## Reference implementation

- [andeya/token-free-gateway](https://github.com/andeya/token-free-gateway) — MIT licensed; provides `/v1/chat/completions`, `/v1/models`, SSE streaming and model adapters for ChatGPT, Claude, Gemini, DeepSeek, Doubao, GLM, Grok, Kimi, Perplexity, Qwen and others. It requires a local Chrome/Chromium reachable over CDP.
- [abd84/freellm-gateway](https://github.com/abd84/freellm-gateway) — reference for routing several browser-session providers behind one OpenAI-compatible API.
- [Kirazul/LLMs2API](https://github.com/Kirazul/LLMs2API) — reference for session persistence, bounded browser page pools and streaming extraction.
- [BerriAI/litellm](https://github.com/BerriAI/litellm) — retained as the API protocol router and compatibility layer.

No upstream repository is copied blindly. Token-Free Gateway is run as a separately versioned dependency and pinned/updated deliberately.

## Local Windows integration (first target)

1. Run `.\\scripts\\setup-web-gateway.ps1` once to install the official npm package.
2. Run `token-free-gateway webauth` and authorize the providers in the visible browser.
3. Set `TFG_ENABLED=true` in `%APPDATA%\\APIHub\\.env`. API Hub generates a strong local gateway key if none is present.
4. Run `scripts/start.ps1`. It starts the gateway, checks readiness, fetches the actual authorized `GET /v1/models` list, and generates a LiteLLM route for each model. `TFG_MODELS` is an optional comma-separated allow-list; leave it empty to expose all models returned by the adapter.
5. External applications call API Hub at `http://127.0.0.1:4010/v1` with the API Hub client key, not the internal TFG key.

The upstream Token-Free Gateway currently calls `Bun.serve()` without an explicit hostname. Bun defaults this listener to `0.0.0.0`, so the adapter may listen on all host interfaces even though its log prints `localhost`. API Hub therefore generates and persists a non-empty random `TFG_API_KEY` before starting it; the adapter must never run with authentication disabled. The API Hub container reaches the host listener through Docker Desktop `host.docker.internal`. Keep Windows Firewall enabled, do not add a public inbound allow rule for port 3456, and never expose Chrome CDP (9222). The API Hub public client endpoint is port 4010; the internal TFG key is separate and must not be shared with clients.

## Supported API surface

- `GET /v1/models` — list configured aliases.
- `POST /v1/chat/completions` — OpenAI Chat Completions, streaming and non-streaming.
- LiteLLM-supported routes may be exposed only where the selected adapter supports equivalent semantics. Unsupported tools, vision, audio, JSON schema and reasoning options must return clear errors or be documented as unsupported; never silently pretend equivalence.
- Anthropic Messages compatibility is a later milestone, not claimed by the initial OpenAI-compatible surface.

## Provider and platform status

The first integration target is Windows + Chrome/Chromium because the upstream gateway requires a desktop CDP browser. Android cannot run the Windows process or inherit its browser session. Android API-client mode can call a gateway hosted on a trusted LAN, but that is not an independent on-device web-session adapter. A separate Android-native browser/session runtime must be designed and tested before claiming full standalone Android conversion.

## Security and reliability

- Use only accounts and sessions explicitly authorized by the user.
- Do not extract credentials from unrelated browser profiles, export cookies, bypass CAPTCHA/access controls, or evade provider quotas/rate limits.
- Do not log prompts, completions, cookies, tokens or authorization headers.
- Keep provider session files outside the source tree and exclude them from JSON backups.
- Preserve SSE chunk boundaries where possible, enforce request/stream timeouts, close upstream streams on client disconnect, and do not replay a request after partial output.
- Provider adapters are individually verified. A provider appearing in the upstream model list is not proof of unlimited availability or permission for high-volume automation.

## Compatibility boundary: website conversion is not an official model API

- **Official API route:** a provider-issued API key calls a documented provider endpoint. Features such as vision, tools, structured output, usage reporting and embeddings are available only where that provider documents them.
- **Web-session route:** the adapter operates the user's logged-in website and translates supported chat interactions into OpenAI Chat Completions. It is not the provider's private API and does not inherit every feature of the official API.

### Current Token-Free Gateway limitations

The current adapter's Chat Completions implementation builds a text prompt from messages. Its converter extracts text parts from multimodal content and does not forward image payloads. Function tools are converted into prompt instructions and parsed back from generated text, so this is best-effort tool calling rather than native structured tool execution. Prompt/completion token usage is estimated from text length, not returned by the provider's billing system. The adapter exposes Chat Completions and SSE; it does not implement a general replacement for embeddings, audio, video, fine-tuning, batch or every provider endpoint.

Consequently, API Hub will not advertise web-session models as fully feature-equivalent to official API models. The gateway rejects unsupported request parameters and image inputs with HTTP 400 rather than silently dropping them. Successful web-session responses include `X-API-Hub-Upstream-Mode: web-session` and `X-API-Hub-Compatibility-Warnings: estimated-usage,emulated-tools`. For image inputs, strict tool execution, authoritative usage/cost, or endpoints beyond Chat Completions, configure an official provider API route when available.

### Memory does not silently alter API requests

The public `/v1/chat/completions` route preserves the caller's messages by default. Memory recall only occurs when a caller explicitly sends `X-Memory-Recall: true`; omitting the header or sending `false` keeps the request protocol-faithful. Memory capture remains separately opt-in through `X-Memory-Capture: true`. The built-in UI sends these headers according to its toggles.

### Verification checklist

1. `GET /v1/models` returns the adapter's actually authorized models.
2. Non-streaming `POST /v1/chat/completions` returns a valid OpenAI Chat Completion object.
3. Streaming returns valid SSE chunks and a final `data: [DONE]`.
4. Invalid API keys receive HTTP 401; an expired website session returns a clear upstream authentication error.
5. The same request with no memory header does not receive injected memory; explicit `X-Memory-Recall: true` does.
6. Unsupported capabilities are reported as limitations, not silently claimed as supported.

CI can verify protocol handling with mocked upstreams. It cannot prove a user's provider account, browser session, or website access works.