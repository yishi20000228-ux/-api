# Official free-chat provider integration

## Scope

This feature targets **free conversational access offered by official provider websites/apps**. It is not a catalogue of paid developer APIs, third-party relay services, or unrelated free API keys.

The registry is intentionally a candidate list. A listed service is not automatically usable through an API. Each adapter must pass a separate compatibility and policy review before it can be marked supported.

## Initial discovery catalogue

Global candidates: ChatGPT, Claude, Gemini, Grok, Perplexity, Microsoft Copilot, Mistral Le Chat, Meta AI.

China candidates: DeepSeek, 豆包, Kimi, 通义千问, 智谱清言, 小米 MiMo, 腾讯元宝, 讯飞星火, 文小言.

This list is extensible. Availability, regional access, free-tier limits, and product names can change; verify them before enabling an adapter.

## Adapter acceptance rules

An adapter may be enabled only after documenting:

1. An official, user-authorized access method and its applicable terms.
2. Whether authentication is required and how the user explicitly authorizes it.
3. Whether requests can run without opening a visible provider website or browser window.
4. Streaming, multi-turn conversation, model selection, attachments/tools, and error semantics.
5. Free-tier limits and rate-limit behavior, without bypassing them.
6. Credential storage and deletion behavior. Secrets must remain local and must never enter logs, exports, telemetry, or chat backups.

Private web endpoints are not treated as stable public APIs. Do not extract credentials, bypass CAPTCHA/anti-bot checks, defeat access controls, or evade provider quotas. If a provider requires a live browser session, mark it as session-dependent and do not claim headless support.

## Runtime architecture

- The provider registry is metadata only; it does not call providers.
- Each approved provider gets an isolated adapter behind the existing OpenAI-compatible gateway.
- Adapters normalize message roles, streaming chunks, usage/limit errors, and model metadata.
- The UI should distinguish **候选**, **需授权**, **可用**, **暂不可用** and show the reason.
- Do not automatically retry a generation after response tokens have started; do not silently switch providers mid-answer.
- The current LiteLLM routing and existing user-configured API providers remain separate from this free-chat feature.

## Reference projects

- [andeya/token-free-gateway](https://github.com/andeya/token-free-gateway): study its provider-adapter boundaries and OpenAI-compatible façade. Its browser/session dependency must be evaluated; do not copy credential extraction or access-control workarounds.
- [jeffrey-nz/browser-ai-bridge](https://github.com/jeffrey-nz/browser-ai-bridge): study its provider abstraction and capability mapping.
- [BerriAI/litellm](https://github.com/BerriAI/litellm): retain as the existing protocol gateway for configured API upstreams.
- [maximhq/bifrost](https://github.com/maximhq/bifrost): study health, routing, observability, and failure isolation.

No third-party implementation code is copied into this repository.
