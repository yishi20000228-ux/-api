# Architecture

## Runtime topology

- **LiteLLM Proxy** is the direct OpenAI-compatible provider router on port 4000. It can route both official developer APIs and local web-session adapters.
- **Web-session adapter (optional)**: Token-Free Gateway runs on the Windows host, controls a user-authorized Chrome/Chromium profile through CDP, and exposes the website session as an OpenAI-compatible upstream. API Hub maps its verified model IDs to stable aliases; browser credentials remain in the local user profile. The startup script generates up to eight provider routes from local `.env` settings; an optional Ollama container provides local inference.
- **Memory-aware gateway** is a small FastAPI proxy on port 4010. It authenticates with the API Hub key, optionally retrieves local memories only when explicitly requested with `X-Memory-Recall: true`, supports opt-in capture of user turns, forwards request IDs, bounds request size, and relays SSE without buffering.
- **Memory service** is a separate FastAPI + SQLite service on port 8010. It owns CRUD, export/import, FTS5/CJK fallback, and optional per-sentence Kurolace embedding/reranking. Its secret is only available to containers on the internal Docker network; the browser reaches it through the gateway.
- **Nginx UI** is served on port 8080. It provides Chinese responsive chat, model selection, streaming, separate memory recall/capture switches, memory CRUD/search/export, health checks, and PWA assets.
- **Android client** is generated with Capacitor in GitHub Actions. Standalone mode stores chats and memories in that Android app’s local WebView storage; gateway mode connects to the Windows/server backend.
- **Windows user data** (provider secrets, generated model config, downloaded Kurolace assets and cache) lives under `%APPDATA%\APIHub`, while SQLite persists in a Docker named volume. The app can be updated or moved without storing these files inside the source folder.

## Request flow

1. The browser or client sends an OpenAI-shaped request with the API Hub bearer key.
2. LiteLLM direct requests go straight to the provider router. Memory-aware requests go through the FastAPI gateway.
3. The gateway validates the key, bounds the request body, assigns/validates `X-Request-ID`, and optionally queries the memory service.
4. Memory recall is off by default to preserve ordinary API semantics. Only `X-Memory-Recall: true` enables retrieval; retrieved memory is capped and marked as untrusted reference data. `X-Memory-Recall: false` explicitly disables retrieval without disabling opt-in capture.
5. The gateway forwards the request to LiteLLM. SSE is passed through as chunks; the upstream is closed in a `finally` block, and an idle timeout emits an in-band SSE error instead of leaving a client hanging.
6. If the UI explicitly enables “保存我的发言”, only a successful non-streaming user turn is queued as a post-response background task to the memory service. Assistant replies are not captured.

## Why this split

Provider translation, model routing and provider-level retry policy belong to LiteLLM. The gateway owns application-specific memory policy and transport guardrails. The memory service owns user-controlled persistent data and the optional local semantic engine. Nginx keeps the browser on one origin and prevents the memory-service credential from reaching the client.

Nginx serves the PWA same-origin and permits only the fixed `http://localhost` origin used by the Capacitor Android WebView. It does not reflect arbitrary Origin headers. Other browser origins must be explicitly listed in `CORS_ORIGINS` when calling port 4010 directly.

Web-session conversion is an explicit opt-in adapter: the user signs into their own accounts in the visible browser authorization flow. API Hub does not extract cookies from unrelated profiles, export session secrets, bypass CAPTCHA/access controls, or evade provider quotas. Session-based adapters are experimental and subject to provider terms and UI/protocol changes. See docs/WEB-TO-API-GATEWAY.md.

## Reliability and safety decisions

- **No custom retry after generation starts.** A timeout can occur after the provider accepted and billed a request. LiteLLM owns provider-aware retry/fallback behavior; the gateway does not replay a completion after it starts.
- **SSE cleanup.** Stream chunks are relayed without full-response buffering. The HTTPX response and client are closed when the stream finishes, times out, or the client disconnects.
- **Bounded inputs and waits.** Gateway request bodies default to 10 MiB. SSE idle timeout defaults to 90 seconds; upstream non-stream read timeout defaults to 300 seconds. Model calls use a bounded per-worker concurrency semaphore (default 48) with a short admission wait and return 429 + Retry-After when saturated.
- **Pool isolation.** Model-provider requests and internal memory/health requests use separate HTTPX clients and connection pools. A long-running SSE stream cannot consume the memory service's connection capacity.
- **Memory hot path.** Semantic vectors are read in bounded 4,096-row batches and scored with NumPy matrix operations. The query loads only span text and embeddings; complete memory records are fetched only for top-ranked results.
- **Observability without prompt logging.** The authenticated `/metrics` endpoint exports low-cardinality Prometheus metrics for request/response-start latency, upstream latency, stream duration, admission rejections, active slots, and memory recall/capture. Prompts, completions, API keys, user IDs, and raw paths are never metric labels.
- **Measure before tuning.** `scripts/benchmark_gateway.py` provides a low-volume fixed-concurrency probe with p50/p95/p99 latency and streaming TTFT. `loadtest/gateway-open-loop.js` uses k6's constant-arrival-rate executor to expose queue growth, admission rejections and dropped iterations. Neither script should be used to claim provider-independent capacity; real inference time and cost depend on the configured model and machine/provider.
- **Request tracing.** A valid client request ID is preserved; otherwise the gateway generates a UUID and forwards it. No prompt, completion, or API key is written to application logs by the gateway.
- **Memory trust boundary.** Retrieved notes are explicitly untrusted. Automatic capture is opt-in and filters common key/password patterns, but the filter is not a full DLP system.
- **Local-first storage.** SQLite memory and embedding vectors are plaintext at rest. Use OS disk encryption and do not store passwords, cookies, recovery codes, or provider keys in memory.
- **Network exposure.** Ports bind to localhost by default. Port 4000 (LiteLLM admin) remains localhost-only; LAN clients use port 4010 with the separate `API_HUB_KEY`. LAN mode is HTTP and transmits keys in cleartext; use only trusted private Wi-Fi and firewall rules. Never port-forward the services to the public internet.
- **Optional semantic search.** If Kurolace model files are missing, malformed, or fail to index a record, the service falls back to the complete FTS5/CJK search corpus instead of trusting stale vectors.

## GitHub projects consulted

- [BerriAI/litellm](https://github.com/BerriAI/litellm): provider routing, model aliases, and OpenAI-compatible protocol translation.
- [ollama/ollama](https://github.com/ollama/ollama): optional local inference runtime.
- [bxbyfy-hash/kurolace-memory-models](https://github.com/bxbyfy-hash/kurolace-memory-models): local ONNX embedding and reranker model assets; their weights/datasets have separate usage and licensing terms.
- [PDiTO/llm-gateway](https://github.com/PDiTO/llm-gateway): request IDs, SSE-aware cleanup, explicit timeout behavior, and the rule against retrying a partially delivered completion.
- [tanxena/llmgw](https://github.com/tanxena/llmgw): unbuffered streaming and bounded stream-idle handling.
- [maximhq/bifrost](https://github.com/maximhq/bifrost): provider connection keep-alive tuning and independent transport limits.
- [Rhed-Dev/llm-inference-gateway](https://github.com/Rhed-Dev/llm-inference-gateway): concurrency controls, stream cleanup, and offline deterministic tests.
- [maximhq/bifrost Prometheus observability](https://github.com/maximhq/bifrost/blob/dev/docs/features/observability/prometheus.mdx): bounded metric labels, HTTP/upstream counters and histograms.
- [msradam/xk6-llm](https://github.com/msradam/xk6-llm): streaming TTFT/ITL benchmarking methodology; the bundled Python probe is intentionally a smaller closed-loop tool.

These are design references, not copied source code.

## Known limitations and next hardening steps

1. SQLite is appropriate for this single-host personal stack. A multi-instance deployment needs shared storage and a distributed rate limiter.
2. API Hub currently uses one local gateway key. If exposing it to multiple untrusted users, add per-client key issuance, revocation, per-key limits, and tenant-bound memory identities before doing so.
3. SQLite data is not encrypted at rest; JSON backup/restore is available for chats and memories, but the Docker named volume should still be included in any full-machine disaster recovery plan.
4. Token accounting, provider spend budgets, provider health dashboards, and cross-provider circuit breakers are not implemented by the custom gateway. LiteLLM handles provider routing/retries; do not infer exact spend from gateway latency metrics.
5. The Android workflow produces a debug-signed APK for testing. A release needs a separately managed signing key and a deliberate release process.
6. Live inference depends on the user's own provider credentials and terms. Automated CI uses mocked upstreams and does not prove a specific provider account works.


## Local backup and web answer capture

- The UI exports one versioned JSON file containing chats, memories and non-secret settings. Provider API keys, gateway keys, tokens and secrets are deliberately excluded.
- Import validates the complete JSON structure before writing. Memory replacement is performed in one SQLite transaction in gateway mode; standalone mode replaces the local memory list only after validation. The existing API key is never read from or written to the backup.
- Android uses the system share sheet when the WebView exposes file sharing; otherwise it falls back to a normal local file download. Windows downloads the JSON file for the user to upload to their own cloud drive if desired.
- The separate `browser-extension/` Chromium extension observes rendered AI chat DOM and stores revisions locally. It never reads cookies/tokens or sends data to a server. It is desktop-only at present; Android cross-app automatic capture is not claimed.

## Official API versus website-session conversion

The API gateway protocol and the upstream capability are separate layers. API Hub normalizes the client-facing HTTP contract; it cannot manufacture capabilities that the website adapter does not expose. Token-Free Gateway currently converts web chat to Chat Completions by building a text prompt from message history. Its tool calls are prompt-and-parse emulation, multimodal image payloads are not forwarded by the current converter, and token usage is estimated. This differs from a provider's documented API, where structured tools, vision, token accounting and other endpoints may be natively supported. The adapter is therefore suitable for text chat and best-effort streaming/tool use, not a drop-in replacement for every official API feature. See `docs/API.md` and `docs/WEB-TO-API-GATEWAY.md` for the capability boundary.