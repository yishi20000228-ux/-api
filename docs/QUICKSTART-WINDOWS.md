# Windows quick start

This first version uses Docker Desktop for LiteLLM and the memory service. Token-Free Gateway runs natively on Windows because it needs your Chrome browser session.

## 1. Prepare secrets

Copy .env.example to .env. Replace all three placeholder secrets with separate random values. Generate a value in PowerShell with:

    python -c "import secrets; print(secrets.token_urlsafe(32))"

Set LITELLM_MASTER_KEY, TFG_API_KEY, and MEMORY_API_KEY to different generated values. Never commit .env.

## 2. Install and authorize Token-Free Gateway

Install a recent Node.js LTS release and Google Chrome, then run in PowerShell:

    npm install -g token-free-gateway
    $env:TFG_API_KEY = "the-same-value-as-TFG_API_KEY-in-your-dot-env"
    token-free-gateway webauth

In the browser window, sign in only to providers you intend to use. When authorization finishes, start the gateway:

    token-free-gateway serve

The default local endpoint is http://127.0.0.1:3456/v1. TFG's browser login and upstream sessions remain on your PC. Keep Chrome and TFG running while using these web-session models.

## 3. Start the API and memory services

In the repository directory, after your .env file is ready:

    docker compose up -d

The model API is at http://127.0.0.1:4000/v1; memory is at http://127.0.0.1:8010.

## 4. Test the API

    $headers = @{ Authorization = "Bearer YOUR_LITELLM_MASTER_KEY" }
    Invoke-RestMethod -Uri "http://127.0.0.1:4000/v1/models" -Headers $headers

Example OpenAI SDK client:

    from openai import OpenAI

    client = OpenAI(
        base_url="http://127.0.0.1:4000/v1",
        api_key="YOUR_LITELLM_MASTER_KEY",
    )

    response = client.chat.completions.create(
        model="web-claude",
        messages=[{"role": "user", "content": "你好，请简单介绍你自己。"}],
    )
    print(response.choices[0].message.content)

The starter alias web-claude maps to the model ID shown in config/litellm.yaml. Change it there to a model ID currently listed by your TFG installation, then restart Compose.

## 5. Optional local Ollama model

Start the optional model service:

    docker compose --profile local-model up -d
    docker exec -it $(docker ps --filter "name=ollama" --format "{{.ID}}") ollama pull qwen2.5:7b

Then call local-qwen using the same API endpoint. Model download size and inference speed depend on your PC.

## Network access from Android

The default configuration listens only on Windows localhost. To use it from Android on the same trusted Wi-Fi, change the relevant Compose port bindings from 127.0.0.1:4000:4000 to 4000:4000, and similarly for memory only if needed. Add a Windows Firewall rule limited to your private network. Find the PC's LAN IP and use it in the Android client. Do not port-forward these services to the public internet.

## Notes

- A visible model in /v1/models does not prove that its upstream browser session is currently valid. Test a real completion.
- If the upstream web service changes its login flow, limits, or terms, TFG may need an update and requests may fail.
- Web-session access is not an official API and is not guaranteed to be unlimited, stable, or equivalent to a paid API.
- Long-term memory is currently a separate authenticated store. Automatic memory extraction and prompt injection are not implemented in this first scaffold.
