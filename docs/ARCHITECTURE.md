# Architecture

## Runtime topology

- **LiteLLM Proxy** routes configured official OpenAI-compatible model providers and optional local Ollama inference.
- **FastAPI Gateway** on port 4010 exposes the stable client-facing REST API. It validates a dedicated API Client Key, bounds request size, limits concurrent upstream calls, propagates request IDs, forwards JSON and SSE, and exposes authenticated Prometheus metrics.
- **Memory Service** on port 8010 provides optional local memory CRUD/search. Memory recall and capture are opt-in request headers; its internal key is never sent to clients.
- **Nginx WebUI** on port 8080 serves a same-origin administration console and proxies API requests to FastAPI.
- **Admin authentication** is separate from API authentication. A random initial password is stored once in a mode-0600 bootstrap file; scrypt hashes are stored in SQLite. Browser sessions use HttpOnly/SameSite cookies and CSRF checks. Passwords rotate every 90 days on the next successful login.

## Request flow

1. An API client sends an OpenAI-shaped request with `Authorization: Bearer API_HUB_KEY`.
2. FastAPI validates the client key, applies body-size and concurrency limits, and optionally retrieves memory only when explicitly requested.
3. FastAPI forwards the request to LiteLLM using the private `LITELLM_MASTER_KEY`.
4. LiteLLM routes to the exact configured provider/model. SSE is streamed through without response buffering.
5. The gateway returns the real upstream response or a structured error. It never substitutes mock model output.

## Trust boundaries

- `API_HUB_KEY` is the client credential.
- `LITELLM_MASTER_KEY` is internal to the Docker network and local administration.
- `MEMORY_API_KEY` is internal to the Docker network.
- WebUI administrator password authenticates only the control panel.
- Provider API keys are stored in the host-side environment/configuration and passed to LiteLLM, never returned by the API.

## Security and operations

- Bind to loopback by default; do not expose service ports directly to the public internet.
- WebUI writes require a valid session and CSRF token.
- API keys use constant-time comparison.
- Request IDs and low-cardinality metrics avoid prompt, completion, key, and user data labels.
- Model requests have bounded body size, connection pools, concurrency and stream idle timeout.
- No login, MFA, CAPTCHA, quota or provider access-control bypass is implemented.
- Optional memory is plaintext at rest; use OS disk encryption and avoid storing secrets in memory records.

## Components intentionally excluded

This REST-only branch contains no QQ, OneBot, AstrBot, SnowLuma, Linux QQ, Ubuntu/PRoot desktop runtime, or Android application lifecycle code.
