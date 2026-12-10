# Windows quick start

AI API Hub is a standalone application stack. It does **not** connect to or require an existing Token-Free Gateway, Edge browser session, OCS adapter, or local ports 3456/8070/8081.

## 1. Requirements

- Windows 10/11
- Docker Desktop
- Python 3.11+ (used only by the configuration generator)
- An API key from at least one model provider with an OpenAI-compatible API, or enable the optional local Ollama model

The app itself runs in its own Docker services. Your existing AI tools are not modified.

## 2. Configure the app

Copy `.env.example` to `.env`. Generate two different local secrets in PowerShell:

    python -c "import secrets; print(secrets.token_urlsafe(32))"

Set `LITELLM_MASTER_KEY` and `MEMORY_API_KEY` in `.env`; the UI asks only for `LITELLM_MASTER_KEY`. The memory key stays inside the Docker network and is never sent to the browser.

To connect a hosted model provider, fill all four `PROVIDER_1_*` values:

- `PROVIDER_1_ALIAS`: short model name shown to clients, for example `deepseek-chat`
- `PROVIDER_1_BASE_URL`: provider's official OpenAI-compatible API base URL
- `PROVIDER_1_API_KEY`: API key issued by that provider
- `PROVIDER_1_MODEL`: exact model ID accepted by that provider

You can add up to eight providers with `PROVIDER_2_*` through `PROVIDER_8_*`. Each provider's API key is stored locally in `.env`; never commit it or paste it into chat.

A free web-chat login is not an API key. This independent app uses provider APIs or a local model; it does not borrow browser login sessions or promise unlimited free access.

## 3. Start the application

From the repository folder, run:

    .\scripts\start.ps1

On first start, the script downloads the two Kurolace ONNX INT8 assets from the upstream v1.0.0 GitHub Release, verifies their published SHA-256 digests, and installs them locally. If GitHub is unreachable, startup continues with SQLite FTS/keyword memory search. It then generates the LiteLLM model configuration and starts the independent web UI, API, memory service, and memory-aware gateway.

- Web interface: `http://127.0.0.1:8080` (open this first; it includes chat and memory management)
- Direct OpenAI-compatible API: `http://127.0.0.1:4000/v1`
- Memory-aware OpenAI-compatible API: `http://127.0.0.1:4010/v1`
- Memory management API: `http://127.0.0.1:8010`

Use the value of `LITELLM_MASTER_KEY` as the API key for ports 4000 and 4010 and the UI. The gateway securely proxies UI memory requests using the internal `MEMORY_API_KEY`. Port 8010 is the raw memory-service API and uses `MEMORY_API_KEY` directly; most users should use the UI proxy instead.

## 4. Optional local model

Set `ENABLE_LOCAL_MODEL=true` in `.env`, then run `.\scripts\start.ps1` again. The app starts its own Ollama container and exposes the `local-qwen` route. The default is the lighter `qwen2.5:3b`; change `LOCAL_MODEL_NAME` to `qwen2.5:7b` only if your PC has enough RAM. Pull the selected model inside that container:

    docker exec -it $(docker ps --filter "name=ollama" --format "{{.ID}}") ollama pull qwen2.5:3b

Local model speed depends on your computer's hardware and available memory.

## 5. Android access

The services bind to Windows localhost by default. To open the UI from an Android device on the same trusted Wi-Fi, change only the UI port mapping in `docker-compose.yml` from `127.0.0.1:8080:8080` to `8080:8080`, then allow port 8080 only on the Windows private network firewall profile. Open `http://PC-LAN-IP:8080` on Android. You can use it in the browser; an Add to Home Screen shortcut may be offered. **Important:** browsers require HTTPS (or localhost) for full PWA installation and service-worker offline support, so plain LAN HTTP is not a fully installable/offline PWA. Keep the internal API ports bound to localhost; the UI proxies requests inside the Docker network. Do not expose these ports directly to the public internet.

## 6. Important limits and privacy

- The app is independent of your existing browser sessions and local adapters, but hosted model requests still go to the provider whose API key you configured.
- OpenAI-compatible protocol does not mean every provider supports tools, images, audio, JSON schema, or identical context limits. These capabilities depend on each provider.
- Port 4010 retrieves relevant stored memories and sends those snippets to the selected model provider. The UI has a separate, opt-in “自动保存对话” switch; when enabled, successful non-streaming turns save the user message locally as a conversation memory. Streaming API requests are not auto-captured. Do not store passwords, cookies, recovery codes, API keys, or other secrets in memory. Use port 4000 when you do not want memory injection.
- The Kurolace model files are downloaded from the upstream project's GitHub Releases and verified against the release asset SHA-256 digests before installation.
- The SQLite memory database is not encrypted at rest. Use device disk encryption and do not store credentials in it.
- A provider's free tier, quota, pricing, availability and terms are controlled by that provider. This software does not bypass those limits.
