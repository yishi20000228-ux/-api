# Windows quick start

The model gateway uses LiteLLM in Docker. Token-Free Gateway runs natively on Windows because it needs your Chrome browser session.

## 1. Prepare secrets

Copy .env.example to .env. Replace LITELLM_MASTER_KEY, TFG_API_KEY, and MEMORY_API_KEY with three different random values. Generate each value in PowerShell with:

    python -c "import secrets; print(secrets.token_urlsafe(32))"

Never commit .env or send these keys to anyone.

## 2. Install and authorize Token-Free Gateway

Install Node.js LTS and Google Chrome. In the repository folder, open PowerShell and run:

    npm install -g token-free-gateway
    $env:TFG_API_KEY = ((Get-Content .env | Where-Object { $_ -match '^TFG_API_KEY=' })[0] -split '=', 2)[1]
    token-free-gateway webauth

Sign in only to the providers you intend to use. After authorization completes, start the background gateway:

    token-free-gateway start

Keep the gateway and its Chrome session running while using browser-session models. The local TFG endpoint defaults to http://127.0.0.1:3456/v1.

## 3. Start AI API Hub

In the same repository folder, run:

    .\scripts\start.ps1

The script reads the local TFG model list, generates a LiteLLM model configuration, and starts the API and memory services with Docker Compose.

Model API: http://127.0.0.1:4000/v1
Memory API: http://127.0.0.1:8010

## 4. Test the unified API

List the models that were actually authorized in TFG:

    $headers = @{ Authorization = "Bearer YOUR_LITELLM_MASTER_KEY" }
    Invoke-RestMethod -Uri "http://127.0.0.1:4000/v1/models" -Headers $headers

Use any returned model ID in an OpenAI SDK client:

    from openai import OpenAI

    client = OpenAI(
        base_url="http://127.0.0.1:4000/v1",
        api_key="YOUR_LITELLM_MASTER_KEY",
    )

    response = client.chat.completions.create(
        model="PASTE_A_MODEL_ID_FROM_V1_MODELS",
        messages=[{"role": "user", "content": "你好，请简单介绍你自己。"}],
        stream=False,
    )
    print(response.choices[0].message.content)

The model list is refreshed when you run scripts/start.ps1. If you authorize another provider later, run that script again.

Optional: set OPENAI_API_KEY and OPENAI_MODEL in .env to add a real official OpenAI API deployment. Or set CUSTOM_API_BASE_URL, CUSTOM_API_MODEL, and CUSTOM_API_KEY to add another OpenAI-compatible provider. These are optional and may incur provider charges.

## 5. Optional local Ollama model

Set ENABLE_LOCAL_MODEL=true in .env and run .\scripts\start.ps1 again. The script will start the Ollama profile and add the local-qwen alias to the generated model list.

Pull the model:

    docker exec -it $(docker ps --filter "name=ollama" --format "{{.ID}}") ollama pull qwen2.5:7b

Then call local-qwen using the same API endpoint. Model download size and inference speed depend on your PC.

## Android on the same Wi-Fi

By default, the API binds to Windows localhost only. To use it from Android on a trusted private Wi-Fi, change the LiteLLM port mapping in docker-compose.yml from 127.0.0.1:4000:4000 to 4000:4000. Add a Windows Firewall rule limited to your private network. Use the PC's LAN IP in the Android app. Do not port-forward this service to the public internet.

## Notes and limits

- A model appearing in /v1/models means TFG advertised it at sync time; it does not prove that the upstream session is currently valid.
- Web-session access is not an official API. Availability, limits, supported modalities and terms are decided by each upstream provider; unlimited or permanent access is not guaranteed.
- Tools/function calling, images, audio, JSON modes and context size depend on the selected upstream model.
- Memory is currently a separate authenticated store with create/read/update/delete, full-text search and export. Automatic extraction and injection into chat prompts are a later milestone.
- The SQLite memory database is not yet encrypted at rest. Enable Windows disk encryption and avoid storing passwords or API secrets in it.
