# API surface

## Model API (LiteLLM)

Base URL: http://localhost:4000/v1

All model requests require:

    Authorization: Bearer <LITELLM_MASTER_KEY>

The proxy exposes LiteLLM's OpenAI-compatible endpoints according to the configured model deployments. The initial config provides:

- web-claude: Token-Free Gateway browser-session provider.
- local-qwen: optional Ollama model; available after starting the Compose profile and pulling the model.

Example request:

    POST /v1/chat/completions
    Content-Type: application/json
    Authorization: Bearer <LITELLM_MASTER_KEY>

    {
      "model": "web-claude",
      "messages": [{"role": "user", "content": "Hello"}],
      "stream": true
    }

## Memory API

Base URL: http://localhost:8010

All /v1/memories endpoints require:

    Authorization: Bearer <MEMORY_API_KEY>

- GET /health: public process health check.
- POST /v1/memories: add a memory. Body: {"content":"...","tags":["..."],"source":"manual"}.
- GET /v1/memories?query=...&limit=20: list recent memories or full-text search.
- PUT /v1/memories/{id}: update content, tags, or source.
- GET /v1/memories/export: export all records as JSON.
- DELETE /v1/memories/{id}: delete one record.
- DELETE /v1/memories?confirm=true: delete every record.

The memory API is deliberately separate from model chat in this milestone. Applications must explicitly save/search memories until the later memory middleware is implemented.
