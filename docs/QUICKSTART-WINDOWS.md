# Windows quick start

API Hub runs a local REST API service backed by LiteLLM. Configure one or more real OpenAI-compatible provider endpoints, then use the standard OpenAI API contract from any compatible client.

## Requirements

- Windows 10/11
- Docker Desktop running
- Python 3.11+
- At least one provider API endpoint and its real API key, or enable the optional local Ollama model

## Configure

On first start, `scripts/start.ps1` copies `.env.example` to `%APPDATA%\APIHub\.env`. Fill one or more provider groups:

- `PROVIDER_1_ALIAS`: model alias shown to clients
- `PROVIDER_1_BASE_URL`: official OpenAI-compatible API base URL
- `PROVIDER_1_API_KEY`: provider-issued API key
- `PROVIDER_1_MODEL`: exact upstream model ID

Configure up to eight providers. Each group must contain all four values. Provider credentials remain in the local environment file and are passed only to LiteLLM.

The launcher generates independent random values for `API_HUB_KEY`, `LITELLM_MASTER_KEY` and `MEMORY_API_KEY` when placeholders remain. Do not share the LiteLLM master key or Memory key with API clients.

Optional local model:
- Set `ENABLE_LOCAL_MODEL=true`.
- Set `LOCAL_MODEL_NAME` (default `qwen2.5:3b`).
- Start with `scripts/start.ps1`; Compose starts the Ollama profile.

## Start

Run in PowerShell from the repository root:

```powershell
.\scripts\start.ps1
```

Open the WebUI at `http://127.0.0.1:8080`.

On first startup, read the one-time WebUI administrator password:

```powershell
docker compose exec chat-gateway cat /data/admin-bootstrap.txt
```

Log into the WebUI with that password. The administrator password is stored as a scrypt hash in a persistent SQLite database. WebUI sessions use HttpOnly/SameSite cookies and CSRF protection. Passwords rotate automatically every 90 days on the next successful login; the newly generated password is shown once. You can also rotate it manually in the dashboard.

## API usage

Default memory-aware API base URL:

`http://127.0.0.1:4010/v1`

Direct LiteLLM endpoint (advanced, local only):

`http://127.0.0.1:4000/v1`

List actual models:

```powershell
$headers = @{ Authorization = "Bearer YOUR_API_HUB_KEY" }
Invoke-RestMethod -Uri "http://127.0.0.1:4010/v1/models" -Headers $headers
```

Send a real completion (replace model ID with one returned by `/v1/models`):

```powershell
$headers = @{ Authorization = "Bearer YOUR_API_HUB_KEY"; "Content-Type" = "application/json" }
$body = @{ model = "your-model-alias"; messages = @(@{ role = "user"; content = "Reply with API OK" }); stream = $false } | ConvertTo-Json -Depth 10
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:4010/v1/chat/completions" -Headers $headers -Body $body
```

OpenAI SDK clients should use the same Base URL, the API Hub Client Key as Bearer key, and an exact model ID returned by `/v1/models`.

## Network security

All ports bind to loopback by default. Do not expose ports 4000, 4010, 8010 or 8080 to the public internet. For remote use, put the service behind an HTTPS reverse proxy with authentication and firewall allow-lists. Never send API keys over untrusted cleartext HTTP.

Stop services with:

```powershell
.\scripts\stop.ps1
```
