# Windows quick start

The model gateway uses LiteLLM in Docker. Token-Free Gateway runs natively on Windows because it needs your Chrome browser session.

## 1. Prepare secrets

Copy .env.example to .env. Replace LITELLM_MASTER_KEY, TFG_API_KEY, and MEMORY_API_KEY with three different random values. Generate each value in PowerShell with:

    python -c "import secrets; print(secrets.token_urlsafe(32))"

Never commit .env or send these keys to anyone.

## 2. Reuse or install Token-Free Gateway

If your existing Token-Free Gateway is already running on port 3456, do not reinstall it or repeat browser authorization. Confirm that its local API key matches TFG_API_KEY in this project's .env. The Windows-side sync uses http://127.0.0.1:3456/v1; Docker uses http://host.docker.internal:3456/v1. Keep the browser session running while using web-session models.

If you have not installed TFG yet, install Node.js LTS and Google Chrome. In the repository folder, open PowerShell and run:

    npm install -g token-free-gateway
    $env:TFG_API_KEY = ((Get-Content .env | Where-Object { $_ -match '^TFG_API_KEY=' })[0] -split '=', 2)[1]
    token-free-gateway webauth

Sign in only to the providers you intend to use. After authorization completes, start the background gateway:

    token-free-gateway start

Keep the gateway and its Chrome session running while using browser-session models. The local TFG endpoint defaults to http://127.0.0.1:3456/v1.

## 3. Start AI API Hub

In the same repository folder, run:

    .\scripts\start.ps1

The script reads the local TFG model list, generates a LiteLLM model configuration, and starts LiteLLM, the memory service, and the optional memory-aware chat gateway with Docker Compose.

Model API (direct LiteLLM): http://127.0.0.1:4000/v1
Memory-aware Model API: http://127.0.0.1:4010/v1
Memory API: http://127.0.0.1:8010

## 4. Test the unified API

List the models that were actually authorized in TFG:

    $headers = @{ Authorization = "Bearer YOUR_LITELLM_MASTER_KEY" }
    Invoke-RestMethod -Uri "http://127.0.0.1:4000/v1/models" -Headers $headers

For automatic memory retrieval and context injection, point your OpenAI SDK client to port 4010 instead of 4000. The direct 4000 endpoint remains available without memory injection.

Use any returned model ID in an OpenAI SDK client:

    from openai import OpenAI

    client = OpenAI(
        base_url="http://127.0.0.1:4010/v1",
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

## Keep the existing OCS and Doubao adapters

Your existing OCS chain can remain unchanged: OCS continues to call `http://127.0.0.1:8070/answer`, and that adapter can keep checking the local question bank on port 8060 before using TFG. Do not point OCS directly at the general Chat Completions endpoint; the request/response formats are different.

If you want to expose the existing 8081 OpenAI-compatible Doubao adapter as an additional model, configure `CUSTOM_API_BASE_URL=http://host.docker.internal:8081/v1`, `CUSTOM_API_MODEL` to the exact model ID returned by that adapter, and `CUSTOM_MODEL_ALIAS` to the name you want clients to see. Set `CUSTOM_API_KEY` only if 8081 requires one. Then rerun `.\\scripts\\start.ps1`. The 8081 adapter still depends on your local 3456 TFG session.

## 5. Optional local Ollama model

Set ENABLE_LOCAL_MODEL=true in .env and run .\scripts\start.ps1 again. The script will start the Ollama profile and add the local-qwen alias to the generated model list.

Pull the model:

    docker exec -it $(docker ps --filter "name=ollama" --format "{{.ID}}") ollama pull qwen2.5:7b

Then call local-qwen using the same API endpoint. Model download size and inference speed depend on your PC.

## Install local Kurolace memory models

Run this once in PowerShell from the repository folder:

    .\scripts\install_kurolace.ps1

It downloads the 98 MB-class base QAT-INT8 embedding archive and the 23 MB-class Tiny Reranker from the publisher's GitHub Releases, verifies each archive SHA-256, and places them under ./models. If GitHub downloads are unavailable on your network, use the equivalent publisher model files from ModelScope and place model_quantized.onnx plus vocab.txt into the two expected folders. Restart AI API Hub after installing the files. Check http://127.0.0.1:8010/health; semantic_search should be true.

The publisher reports the benchmarks in its README; those results are publisher-provided and have not been independently reproduced by this project. The upstream repository provides an Apache-2.0 license for its code/docs and notes separate limitations for its fine-tuned model weights and training datasets; this project is for personal use.

## Android on the same Wi-Fi

By default, the API binds to Windows localhost only. To use it from Android on a trusted private Wi-Fi, change the relevant port mappings in docker-compose.yml to 4000:4000 and 4010:4010. Add a Windows Firewall rule limited to your private network. Use the PC's LAN IP in the Android app. Do not port-forward this service to the public internet.

## Notes and limits

- A model appearing in /v1/models means TFG advertised it at sync time; it does not prove that the upstream session is currently valid.
- Web-session access is not an official API. Availability, limits, supported modalities and terms are decided by each upstream provider; unlimited or permanent access is not guaranteed.
- Tools/function calling, images, audio, JSON modes and context size depend on the selected upstream model.
- Port 4010 injects retrieved memories into Chat Completions requests. Those retrieved memory snippets are sent to the selected upstream model provider. Do not store passwords, cookies, recovery codes, or other sensitive secrets in memory. Use port 4000 when you do not want memory injected. Port 4000 remains the direct LiteLLM route. Other API endpoints are transparently proxied but do not receive memory injection yet. Automatic extraction of new memories from chats remains a later milestone.
- The SQLite memory database and vector index are not encrypted at rest. Enable Windows disk encryption and avoid storing passwords or API secrets in it.
