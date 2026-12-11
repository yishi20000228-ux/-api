# API surface

The standalone stack exposes three public application ports by default on loopback. The UI reverse-proxies the model and memory-aware endpoints so the browser only needs one API Hub key.

| Service | Default URL | Purpose |
|---|---|---|
| Web UI / PWA | http://127.0.0.1:8080 | API-only console, model discovery, Base URL / API Key copy, raw JSON/SSE request testing and gateway connection settings |
| Direct model API | http://127.0.0.1:4000/v1 | Localhost-only LiteLLM endpoint for administration/debugging |
| Memory-aware API | http://127.0.0.1:4010/v1 | Authenticated gateway with optional recall and opt-in capture |
| Raw memory API | http://127.0.0.1:8010 | Internal memory service; UI should use the gateway proxy |

The startup script generates three separate keys when placeholders remain: `API_HUB_KEY` for browser/mobile/client access to the gateway, `LITELLM_MASTER_KEY` for LiteLLM administration and internal upstream calls, and `MEMORY_API_KEY` for the private memory service. Keep the latter two inside Docker. The memory-service key is never exposed to the browser.

## Direct model API

LiteLLM exposes the provider routes generated from `PROVIDER_1_*` through `PROVIDER_8_*` in `.env`. An optional local Ollama route is added when `ENABLE_LOCAL_MODEL=true`. Port 4000 is intentionally bound to localhost; use the API Hub gateway on port 4010 for browser, mobile, LAN and third-party clients.

- `GET /v1/models`: list configured model aliases.
- `POST /v1/chat/completions`: OpenAI-compatible chat completion, including SSE when `stream: true`.
- Other LiteLLM-supported `/v1/*` endpoints are served directly by LiteLLM.

Example:

    POST /v1/chat/completions
    Content-Type: application/json
    Authorization: Bearer <LITELLM_MASTER_KEY>

    {
      "model": "deepseek-chat",
      "messages": [{"role": "user", "content": "Hello"}],
      "stream": true
    }

Protocol compatibility does not guarantee every provider supports tools, vision, audio, JSON schema, or identical context limits.

## Memory-aware gateway

Base URL: `http://localhost:4010/v1`

The gateway requires:

    Authorization: Bearer <API_HUB_KEY>

The gateway accepts the client bearer key and forwards supported OpenAI-compatible paths to LiteLLM. It also:

- Adds a request ID when the client does not supply a valid `X-Request-ID`, forwards it upstream, and returns it in the response.
- Limits request bodies to 10 MiB by default (`MAX_REQUEST_BYTES`).
- Passes SSE through without buffering, closes upstream resources on disconnect, and emits an in-band SSE error if no chunk arrives within `STREAM_IDLE_TIMEOUT_SECONDS`.
- Preserves normal model API semantics by keeping memory recall **off by default**. A client must explicitly send `X-Memory-Recall: true` to inject local memories as untrusted context.
- `X-Memory-Recall: false` (or omitting the header) guarantees no memory injection for that request.
- Saves only the latest user text when `X-Memory-Capture: true` is set and the request succeeds with a non-streaming response. The memory write runs after the model response is sent, so optional capture latency is not added to the response path. Capture is opt-in in the UI and filters common secret-like patterns; this is a safety filter, not a complete DLP system.
- Uses separate model and memory HTTP connection pools. Model calls are limited to `UPSTREAM_MAX_CONCURRENCY` in-flight requests per gateway worker (default 48); if the slot is not available within `UPSTREAM_QUEUE_TIMEOUT_SECONDS` (default 0.25s), the gateway returns an OpenAI-style `429` with `Retry-After: 1`. A streaming request holds its slot until the stream ends, times out, or is closed.

The UI does not inject memory or capture request content. Memory recall and capture are API-only opt-ins controlled by explicit request headers from the calling client.

## Memory proxy endpoints

The browser should call these same-origin paths through the gateway; it must not receive `MEMORY_API_KEY`:

- `GET /memory/v1/memories?query=...&limit=20`
- `POST /memory/v1/memories`
- `GET /memory/v1/memories/{id}`
- `PUT /memory/v1/memories/{id}`
- `GET /memory/v1/memories/export`
- `DELETE /memory/v1/memories/{id}`
- `DELETE /memory/v1/memories?confirm=true`

The raw memory service at port 8010 uses `Authorization: Bearer <MEMORY_API_KEY>` and is bound to localhost by default. It supports authenticated CRUD, export, FTS5/CJK fallback, and optional Kurolace semantic recall/reranking. Semantic recall scans vector rows in bounded batches, computes each batch with NumPy, and fetches full memory records only for the final top results.

## Health and metrics

- `GET /health` on port 8080: gateway/UI-facing dependency health summary (LiteLLM, memory, and semantic-memory status).
- `GET /health` on port 8010: memory database and semantic engine status.
- The memory-aware gateway also exposes `GET /health` on port 4010.
- Authenticated `GET /metrics` on port 4010 exports Prometheus counters and histograms for HTTP response-start latency, upstream response-start latency, stream duration, in-flight requests, admission rejections, memory recall latency, and background capture outcomes.
- Metrics require `Authorization: Bearer <API_HUB_KEY>`. Labels are bounded route names and status/method values; prompts, keys, IDs, and raw URLs are never labels.
- Responses from the memory-aware gateway include `X-Request-ID`.

Local closed-loop benchmark (actual model requests may incur provider charges):

    $env:API_HUB_KEY = "your-api-hub-key"
    python .\\scripts\\benchmark_gateway.py --model deepseek-chat --requests 10 --concurrency 2 --max-tokens 32 --output .\\benchmark-result.json

The script reports request latency percentiles, streaming TTFT, throughput and status counts. It deliberately uses a small default workload. It is a fixed-concurrency smoke/benchmark tool.

For open-loop arrival-rate testing (standard k6, no extension required):

    $env:API_KEY = "your-api-hub-key"
    $env:MODEL = "deepseek-chat"
    $env:RATE = "2"
    $env:DURATION = "30s"
    k6 run .\\loadtest\\gateway-open-loop.js

The k6 profile sends a fixed arrival rate instead of waiting for previous requests to finish. It counts 429 as an expected admission-control result, and reports dropped iterations and HTTP latency. Start at 1–2 requests/second and low `MAX_TOKENS`; real model calls may be billable. Set `MEMORY_RECALL=true` to include memory lookup. The standard k6 profile uses non-streaming responses; use the Python probe for streaming TTFT or xk6-llm for detailed ITL/token-throughput analysis.

## Browser origins and LAN use

The gateway CORS allowlist is configured by `CORS_ORIGINS`. Add exact origins only when browser clients call port 4010 directly. Nginx serves the PWA same-origin and allows only `http://localhost` for the Capacitor Android WebView; it does not reflect arbitrary Origin headers.

Ports bind to 127.0.0.1 by default. For Android or other clients on a trusted private Wi-Fi, set `UI_BIND_ADDRESS=0.0.0.0` for the UI and/or `API_BIND_ADDRESS=0.0.0.0` for the gateway on port 4010. Port 4000 remains localhost-only. Restrict access with the Windows private-network firewall and use only a trusted LAN. HTTP sends the key unencrypted; never expose these ports to the public internet.


## Web-session adapters (websites to API)

API Hub can route model aliases through a local Token-Free Gateway instance. This is a protocol-conversion backend, not a chat UI. Configure the local adapter after authorizing the desired accounts:

- `TFG_BASE_URL=http://host.docker.internal:3456/v1`
- `TFG_API_KEY=<local gateway key>`
- `TFG_MODELS=<comma-separated exact IDs from TFG /v1/models>`

The config generator creates `web-<model-id>` aliases and routes them through LiteLLM. Clients continue to use the normal API Hub endpoint `http://127.0.0.1:4010/v1` with `API_HUB_KEY`. Never expose Chrome CDP (9222); keep TFG on loopback. Setup and platform limitations: [WEB-TO-API-GATEWAY.md](WEB-TO-API-GATEWAY.md).

## Web-session conversion versus official model APIs

The outer API contract is OpenAI-compatible, but the upstream execution method is different. An official provider API is a first-party machine interface; a web-session adapter drives the provider's signed-in website and translates the result. The adapter is therefore a compatibility layer, not a way to turn a website into the provider's full official API.

| Capability | Official provider API | Browser-session conversion |
|---|---|---|
| Chat Completions | Native, provider-documented | Normalized by the adapter; website changes can break it |
| Streaming | Native token/event stream where supported | Reconstructed from browser response; timing and chunk boundaries vary |
| Tool/function calling | Native structured tool protocol where supported | Converted into prompt instructions and parsed from generated text; less deterministic |
| Images / vision | Available on supported models | Not guaranteed; current adapter extracts text parts and does not forward image payloads |
| Token usage / billing | Provider-reported usage and official billing | Estimated from text; not authoritative billing data |
| Embeddings, audio, video, fine-tuning, batch, Responses API | Depends on provider's documented endpoints | Not provided by the current web-session Chat Completions implementation |
| Reliability / limits | Published API behavior, API credentials, documented quotas | Depends on browser session, website UI, account entitlements and website-side limits |

**What API Hub normalizes:** API key authentication at the gateway, model aliases, `GET /v1/models`, `POST /v1/chat/completions`, JSON responses and SSE transport. The model's actual capabilities still depend on its upstream adapter.

For broadest compatibility today, use `POST /v1/chat/completions`. API Hub now rejects unsupported web-session parameters (including temperature, token limits, top_p, stop sequences, penalties, JSON response format, logprobs and image inputs) with HTTP 400 instead of silently pretending to honor them. `web-*` responses carry `X-API-Hub-Upstream-Mode: web-session` and `X-API-Hub-Compatibility-Warnings: estimated-usage,emulated-tools`. Prefer an official provider API route when you need unsupported features. Protocol compatibility does not make upstream implementations identical.
## 网页会话与局域网访问

- 每台设备当前选定的服务商网页会话复用当前固定对话，不会在每次 API 请求时主动点击“新建对话”。
- API 请求在本机排队串行执行；客户端提交完整 OpenAI messages 历史时，适配器只把最新 user 消息和 system 指令发到网页，避免把已经存在于网页对话中的旧轮次重复追加。
- 固定网页对话会保留服务商网页侧的上下文；不同调用方共用该服务商当前对话，不提供调用方级隔离。需要互不相关的会话时，应使用不同设备/服务商实例或官方 API。
- 局域网访问默认关闭。用户必须在“网关连接”中显式开启；开启后其他同一局域网设备使用主机 IP、端口 3456 和主机 API Key。关闭后恢复 loopback-only。
- 局域网模式没有 TLS，不应通过路由器端口转发暴露到公网。API Key 必须保密；网页登录、浏览器会话和密钥配置接口仍留在主机本机。

## 本机网页会话重置

Windows 本机运行时提供受本机回环地址和 API Key 双重限制的 `POST /api/session/reset`。控制台会先要求用户确认。运行时将重置任务排入与聊天请求相同的串行队列，通过服务商网页 UI 删除当前会话，随后打开并验证空白新会话。成功返回 `reset: true`；失败返回 HTTP 409 和 `reset: false`，并将网页会话标记为阻塞，后续 `/v1/models` 与聊天请求返回 503，直到重置成功。该操作删除服务商账号中的当前网页会话，不可由 API Hub 恢复。
