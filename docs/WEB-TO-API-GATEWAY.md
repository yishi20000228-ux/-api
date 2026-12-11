# Web-to-API Gateway

API Hub is an API conversion gateway, not an AI chat client. Its primary job is to expose supported AI web services and upstream gateways through stable API protocols so external clients can call them.

## Request path

`OpenAI / Anthropic client -> API Hub :4010 -> LiteLLM router -> Web-session adapter (Token-Free Gateway) -> authorized provider web session`

The web-session adapter is a separate local process. API Hub owns the stable public API, client authentication, model aliases, routing, request IDs, streaming relay, health reporting and logs. Token-Free Gateway owns browser/CDP sessions and provider-specific web transport. Provider session data stays in the local OS user profile; it is not copied into API Hub backups or sent to a hosted service.

## Reference implementation

- [andeya/token-free-gateway](https://github.com/andeya/token-free-gateway) — MIT licensed; provides `/v1/chat/completions`, `/v1/models`, SSE streaming and model adapters for ChatGPT, Claude, Gemini, DeepSeek, Doubao, GLM, Grok, Kimi, Perplexity, Qwen and others. It requires a local Chrome/Chromium reachable over CDP.
- [abd84/freellm-gateway](https://github.com/abd84/freellm-gateway) — reference for routing several browser-session providers behind one OpenAI-compatible API.
- [Kirazul/LLMs2API](https://github.com/Kirazul/LLMs2API) — reference for session persistence, bounded browser page pools and streaming extraction.
- [BerriAI/litellm](https://github.com/BerriAI/litellm) — retained as the API protocol router and compatibility layer.

No upstream repository is copied blindly. Token-Free Gateway is run as a separately versioned dependency and pinned/updated deliberately.

## Local Windows integration (first target)

1. Install Token-Free Gateway on Windows using its official npm package or release.
2. Run `token-free-gateway webauth`; the user signs into only the provider accounts they own in the visible browser.
3. Start the local gateway on port 3456 with a non-empty `TFG_API_KEY`.
4. Set `TFG_BASE_URL=http://host.docker.internal:3456/v1` and `TFG_MODELS` to exact model IDs returned by `GET /v1/models`.
5. Run the API Hub config generator. It creates one LiteLLM alias per verified model ID. External clients use only API Hub's authenticated `/v1` endpoint.

Do not expose the browser CDP port (normally 9222) or the Token-Free Gateway port to the public internet. Keep the TFG API key and browser profile local. The API Hub public key must remain different from the internal LiteLLM and TFG keys.

## Supported API surface

- `GET /v1/models` — list configured aliases.
- `POST /v1/chat/completions` — OpenAI Chat Completions, streaming and non-streaming.
- LiteLLM-supported routes may be exposed only where the selected adapter supports equivalent semantics. Unsupported tools, vision, audio, JSON schema and reasoning options must return clear errors or be documented as unsupported; never silently pretend equivalence.
- Anthropic Messages compatibility is a later milestone, not claimed by the initial OpenAI-compatible surface.

## Provider and platform status

The first integration target is Windows + Chrome/Chromium because the upstream gateway requires a desktop CDP browser. Android cannot run the Windows process or inherit its browser session. Android API-client mode can call a gateway hosted on a trusted LAN, but that is not an independent on-device web-session adapter. A separate Android-native browser/session runtime must be designed and tested before claiming full standalone Android conversion.

## Security and reliability

- Use only accounts and sessions explicitly authorized by the user.
- Do not extract credentials from unrelated browser profiles, export cookies, bypass CAPTCHA/access controls, or evade provider quotas/rate limits.
- Do not log prompts, completions, cookies, tokens or authorization headers.
- Keep provider session files outside the source tree and exclude them from JSON backups.
- Preserve SSE chunk boundaries where possible, enforce request/stream timeouts, close upstream streams on client disconnect, and do not replay a request after partial output.
- Provider adapters are individually verified. A provider appearing in the upstream model list is not proof of unlimited availability or permission for high-volume automation.
