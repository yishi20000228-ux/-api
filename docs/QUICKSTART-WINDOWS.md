# Windows quick start

API Hub is an API conversion gateway. It exposes configured AI upstreams through a unified OpenAI-compatible API. Optional web-session conversion uses Token-Free Gateway and your own visible Chrome/Chromium login session.

## 1. Requirements

- Windows 10/11
- Docker Desktop, running
- Python 3.11+ on PATH
- At least one official/compatible API provider, an authorized Token-Free Gateway web-session adapter, or the optional local Ollama model

## 2. Configure providers

The first run copies `.env.example` to `%APPDATA%\APIHub\.env`. Provider secrets, generated LiteLLM config, model files and download cache are stored under `%APPDATA%\APIHub`, separately from the program folder. If upgrading from the previous layout, `start.ps1` migrates the existing `.env` and copies existing model files before starting. Edit that AppData `.env` and fill in at least one complete provider group:

- `PROVIDER_1_ALIAS`: short name shown to API clients, such as `deepseek-chat`
- `PROVIDER_1_BASE_URL`: provider's official OpenAI-compatible API base URL
- `PROVIDER_1_API_KEY`: API key issued by that provider
- `PROVIDER_1_MODEL`: exact model ID accepted by that provider

You can configure up to eight providers with `PROVIDER_2_*` through `PROVIDER_8_*`. Keep provider keys in `%APPDATA%\APIHub\.env`; never commit them or paste them into chat.

The local service keys do not need manual setup. On first start, `start.ps1` generates strong random `API_HUB_KEY`, `LITELLM_MASTER_KEY`, and `MEMORY_API_KEY` values if the placeholders remain, saves them to `%APPDATA%\APIHub\.env`, and prints only the API Hub client key to paste into the UI. The memory-service key stays inside the Docker network.

### Convert AI websites into APIs (optional)

1. Run `.\scripts\setup-web-gateway.ps1` once. It installs the official Token-Free Gateway package.
2. Run `token-free-gateway webauth` and sign into the AI websites you own in the visible browser. No cookies need to be copied into API Hub.
3. In `%APPDATA%\APIHub\.env`, set `TFG_ENABLED=true`. Leave `TFG_MODELS` empty to expose all models returned by the adapter, or set a comma-separated allow-list.
4. Run `.\scripts\start.ps1`. It starts Token-Free Gateway, waits for its health endpoint, fetches the real `/v1/models` response, and generates a route for each available model. The local adapter key is generated and stored automatically.
5. External clients call API Hub's port 4010 endpoint; they do not call the browser UI or need to know the internal adapter address.

The adapter requires Chrome/Chromium and a logged-in session. The upstream Token-Free Gateway currently uses Bun's default `0.0.0.0` listener on port 3456, so do not assume it is loopback-only: API Hub generates a strong `TFG_API_KEY` before starting it, keep Windows Firewall enabled, and never add a public inbound allow rule. Chrome CDP 9222 must remain loopback-only and must never be exposed to the LAN or internet. Web-service automation may be affected by provider changes, account restrictions and service terms; no quota or access-control bypass is provided. Android can call the Windows API Hub over trusted LAN, but standalone Android-side browser-session conversion is not yet implemented.

Authenticated Prometheus metrics are available at `http://127.0.0.1:4010/metrics` using the API Hub bearer key. A small fixed-concurrency streaming benchmark is included; run `python .\scripts\benchmark_gateway.py --model <configured-alias> --requests 10 --concurrency 2`. For open-loop arrival-rate tests, install k6 and run `k6 run .\loadtest\gateway-open-loop.js` after setting `API_KEY`, `MODEL`, `RATE=2`, and `DURATION=30s`. Real model calls may be billable.

Optional gateway tuning in `.env`: `UPSTREAM_MAX_CONCURRENCY=48` controls simultaneous model calls per gateway worker, and `UPSTREAM_QUEUE_TIMEOUT_SECONDS=0.25` controls how long a new request waits for a free slot before receiving 429. Keep the defaults unless you have measured a reason to change them. Memory pool timeout and recall context size can be tuned with `MEMORY_TIMEOUT_SECONDS`, `MEMORY_INJECTION_LIMIT`, and `MAX_MEMORY_CONTEXT_CHARS`.

## 3. Start

Open PowerShell in the repository folder and run:

```powershell
.\scripts\start.ps1
```

On first start, the script downloads the two Kurolace ONNX INT8 model archives from the upstream v1.0.0 GitHub Release, verifies their SHA-256 digests, and installs them. If GitHub is unreachable, the memory service still starts with SQLite FTS/keyword fallback. It then generates the LiteLLM configuration and starts the UI, API, memory service, and gateway.

Open:

- UI: `http://127.0.0.1:8080` (in Microsoft Edge, use **⋯ → Apps → Install this site as an app** to pin it as a Windows app)
- Direct OpenAI-compatible API: `http://127.0.0.1:4000/v1`
- Memory-aware OpenAI-compatible API: `http://127.0.0.1:4010/v1`
- Raw memory API (advanced): `http://127.0.0.1:8010`

Use the printed `API_HUB_KEY` in the UI, Android app, and clients connecting to port 4010. `LITELLM_MASTER_KEY` stays inside Docker; port 4000 is bound to localhost for local administration/testing only. The UI's memory operations are proxied through the gateway; port 8010 directly requires `MEMORY_API_KEY` and remains localhost-only.

### Test the real API from another application

After startup, verify the live model catalogue:

```powershell
$headers = @{ Authorization = "Bearer YOUR_API_HUB_KEY" }
Invoke-RestMethod -Uri "http://127.0.0.1:4010/v1/models" -Headers $headers
```

Then send an actual model request (replace the model with an ID returned above):

```powershell
$headers = @{ Authorization = "Bearer YOUR_API_HUB_KEY"; "Content-Type" = "application/json" }
$body = @{ model = "web-deepseek-chat"; messages = @(@{ role = "user"; content = "Reply with: API OK" }); stream = $false } | ConvertTo-Json -Depth 10
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:4010/v1/chat/completions" -Headers $headers -Body $body
```

For any OpenAI SDK client, set the base URL to `http://127.0.0.1:4010/v1`, the API key to the printed API Hub key, and the model to an ID returned by `/v1/models`. API Hub forwards the request to the selected upstream; it does not generate the model response itself.
## 4. Android client

A native Android debug APK is built by the **Android APK** GitHub Actions workflow. It is a client, not a Docker backend; the API Hub backend continues running on your Windows PC or another server.

1. Keep the PC and phone on the same trusted Wi-Fi.
2. In `.env`, change `UI_BIND_ADDRESS=127.0.0.1` to `UI_BIND_ADDRESS=0.0.0.0`.
3. In Windows Defender Firewall, allow TCP port 8080 only on the **Private** network profile.
4. Run `.\scripts\start.ps1` again.
5. Open the latest successful **Android APK** workflow run in GitHub Actions and download the `api-hub-android-debug-apk` artifact.
6. Install the APK. In **连接设置**, enter `http://PC-LAN-IP:8080` as the server address and paste the API Hub key printed by `start.ps1`.

The APK permits HTTP so it can reach a private-LAN server. The API key is not encrypted in transit in this mode: use only a trusted Wi-Fi network and never expose port 8080 to the public internet. If other Android apps (such as DSH/QQ companion clients) need to call the API directly, also set `API_BIND_ADDRESS=0.0.0.0` and allow TCP port 4010 only on the Windows **Private** firewall profile. Their base URL is `http://PC-LAN-IP:4010/v1` (the gateway, with optional memory recall). Use `API_HUB_KEY`; set `X-Memory-Recall: false` to disable recall. Port 4000 remains localhost-only and requires the private LiteLLM administrator key. These API ports also send the key over cleartext HTTP, so use only a trusted Wi-Fi network.

### Connect DSH / OCS / other OpenAI-compatible clients

- API base URL: `http://PC-LAN-IP:4010/v1` for all LAN clients. Use `X-Memory-Recall: false` to disable memory injection for a request.
- API key: the `API_HUB_KEY` printed by `start.ps1`.
- Model: use the configured alias from `PROVIDER_n_ALIAS` (or `local-qwen` when Ollama is enabled).
- Keep the ports closed to public networks; allow them only on the Windows Private firewall profile. The debug APK is not a signed production release.

You can also open `http://PC-LAN-IP:8080` in the Android browser. Full browser PWA installation and offline service-worker support require HTTPS (or localhost); the native APK avoids that browser limitation.

## 5. Optional local model

Set `ENABLE_LOCAL_MODEL=true` in `.env` and run the startup script again. The app starts its own Ollama container and exposes the `local-qwen` route. The default is the lighter `qwen2.5:3b`; set `LOCAL_MODEL_NAME=qwen2.5:7b` only if your PC has enough RAM. Pull the selected model:

```powershell
docker exec -it $(docker ps --filter "name=ollama" --format "{{.ID}}") ollama pull qwen2.5:3b
```

## 6. Privacy and capability boundaries

- The API key is stored in the current browser session by default. Only enable “在此设备长期记住密钥” if you want it written to local storage; chat history is stored locally in the browser. The SQLite memory database is stored on the backend and is not encrypted at rest; use device disk encryption.
- Memory recall and automatic conversation capture are separate switches. The “保存我的发言” switch defaults off and only saves successful non-streaming user messages when explicitly enabled; assistant replies are not stored.
- Memory-enhanced requests send retrieved memory snippets to the selected model provider. Turn off the UI's memory-recall switch or send `X-Memory-Recall: false` to use the gateway without memory injection. Port 4000 is localhost-only and requires the LiteLLM administrator key.
- Secret-like patterns are filtered from automatic capture, but this is not a complete DLP system. Never intentionally store passwords, cookies, recovery codes, or API keys in memory.
- OpenAI-compatible protocol does not guarantee every provider supports tools, vision, audio, JSON schema, or identical context limits. Capabilities depend on each provider.
- Provider free tiers, quotas, pricing, availability and terms are controlled by the provider. This software does not bypass them.
