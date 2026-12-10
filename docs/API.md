# API surface

## Model API (LiteLLM)

Base URL: http://localhost:4000/v1

All model requests require:

    Authorization: Bearer <LITELLM_MASTER_KEY>

The initial configuration is generated from the models returned by the locally running Token-Free Gateway. Model IDs are kept as their TFG IDs. Use GET /v1/models to discover the exact current list.

Example request:

    POST /v1/chat/completions
    Content-Type: application/json
    Authorization: Bearer <LITELLM_MASTER_KEY>

    {
      "model": "MODEL_ID_FROM_V1_MODELS",
      "messages": [{"role": "user", "content": "Hello"}],
      "stream": true
    }

LiteLLM is the unified API layer. The request/response capabilities still depend on the actual upstream. The local-qwen alias is available only after starting the Ollama Compose profile and pulling the configured model.

## Memory API

Base URL: http://localhost:8010

All /v1/memories endpoints require:

    Authorization: Bearer <MEMORY_API_KEY>

- GET /health: public process health check.
- POST /v1/memories: create a memory. Body: {"content":"...","tags":["..."],"source":"manual"}.
- GET /v1/memories?query=...&limit=20: list recent memories or full-text search.
- PUT /v1/memories/{id}: update content, tags, or source.
- GET /v1/memories/export: export all records as JSON.
- DELETE /v1/memories/{id}: delete one record.
- DELETE /v1/memories?confirm=true: delete every record.

The memory API is deliberately separate from model chat in this milestone. Applications must explicitly save/search memories until the later memory middleware is implemented.
