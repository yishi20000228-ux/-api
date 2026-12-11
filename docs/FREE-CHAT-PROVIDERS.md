# Official free-chat integration

## What this feature means

The target is the free consumer chat experience offered by official provider websites/apps—not paid developer APIs, third-party relay keys, or arbitrary free API-key lists.

**Current implementation status: discovery only.** `GET /free-chat/providers` returns candidates and evidence fields. It does not send prompts, sign in, launch a browser, inspect private endpoints, or provide a working chat adapter. Do not present any candidate as callable.

## Candidate evidence model

Each entry includes:
- `status`: currently `research_required`; later values may be `blocked`, `authorized`, or `available`.
- `access_method`: `unknown` until an official, user-authorized transport is documented.
- `auth_required`, `session_dependent`, `headless_supported`: nullable evidence, not guesses.
- `free_tier_verified` and `verification`: explicit evidence state.

A consumer website being free to use does not establish a supported API, unlimited quota, or permission to automate its private web endpoints. The candidate list excludes Xiaomi MiMo for now because a standalone consumer-chat product/entry point has not been established in this project.

## Adapter admission checklist

A provider can move beyond research only when all of the following are documented and tested:

1. Officially supported access method and applicable terms.
2. Explicit user authorization; no credential extraction or borrowing another session.
3. Whether a visible browser or live browser session is required.
4. Streaming, multi-turn, model selection, capability gaps, and error semantics.
5. Free-tier limits and rate-limit handling; no CAPTCHA, access-control, or quota bypass.
6. Local credential storage/deletion; secrets excluded from logs, telemetry, and backups.
7. Deterministic tests plus a real end-to-end test against an authorized account.

If the only available route is browser automation against a private consumer-web endpoint, label it session-dependent and experimental. It does not satisfy the requested no-popup/headless requirement and must not be enabled as a normal API provider.

## Architecture decision

- Keep existing LiteLLM and user-configured developer API providers unchanged and separate.
- Keep the free-chat registry metadata-only until an approved transport exists.
- When a provider qualifies, implement it as an isolated adapter behind the existing gateway; normalize messages, SSE, model metadata, usage/limit errors, and cancellation.
- Never silently switch providers after response generation starts.
- The UI must not show a candidate as selectable until its adapter is genuinely available.

## GitHub references

- [andeya/token-free-gateway](https://github.com/andeya/token-free-gateway): useful reference for adapter separation and an OpenAI-compatible façade. Its Chrome/CDP and logged-in session approach is not headless and does not meet the no-browser requirement.
- [jeffrey-nz/browser-ai-bridge](https://github.com/jeffrey-nz/browser-ai-bridge): useful for provider abstraction/capability mapping; browser automation must remain explicitly session-dependent.
- [BerriAI/litellm](https://github.com/BerriAI/litellm): retain for configured developer API routes; it is not a converter for consumer web-chat free tiers.
- [maximhq/bifrost](https://github.com/maximhq/bifrost): reference for health checks, routing, observability, and failure isolation.

No third-party source code or private provider protocol is copied into this repository.
