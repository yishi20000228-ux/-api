# Windows standalone API Hub quick start

This portable Windows build runs an independent local API service. It does not require Docker, LiteLLM, TFG, an upstream API key, a cloud relay, or the Android installation.

## First use

1. Extract the Windows ZIP package.
2. Double-click `install.cmd` for a per-user installation without administrator rights, or run `start.cmd` for portable use.
3. API Hub opens its dashboard at `http://127.0.0.1:3456` and launches a dedicated Chrome/Edge profile.
4. Choose one of ChatGPT, Claude, DeepSeek, Doubao, Gemini, Kimi or Qwen, then click the official login button.
5. Complete the provider's normal sign-in in the visible browser. CAPTCHA and MFA remain under the provider's normal flow.
6. Return to the dashboard and check the provider page status.

The local API key is generated automatically and protected with Windows DPAPI for the current Windows user. No upstream API key is required.

## API connection

- Base URL: `http://127.0.0.1:3456/v1`
- Endpoints: `GET /v1/models`, `GET /v1/capabilities`, `POST /v1/chat/completions`
- Text: JSON and SSE streaming.
- Tools: OpenAI `tools` / `tool_calls` request and response shape with supported JSON Schema validation and `tool_choice`. This is prompt-mediated emulation, not native provider tool calling. The API client executes tools and sends results back as `tool` messages.
- Images: DeepSeek implemented; ChatGPT, Claude, Gemini, Doubao and Kimi experimental. Qwen experimental. Send base64 `image_url` data URLs only; remote image URLs are not downloaded. Maximum four images, 10 MiB each and 20 MiB combined.
- Audio transcription: experimental Gemini-only `POST /v1/audio/transcriptions`, multipart form-data, `response_format=json|text`. This is prompt-mediated transcription, not a native audio endpoint.
- Audio speech generation, translation and generated-audio streaming: unsupported; endpoints return HTTP 501.

Tool-call and image requests are buffered until the website response finishes, even when the caller requests SSE. Do not assume website streaming has the same token timing as an official API.

## Session context

The selected provider's website owns the active conversation context. API Hub reuses that conversation rather than creating a new one for every request. Use **清理上下文并删除旧会话** to delete the current website conversation and create a verified blank one. Windows now attempts this flow for ChatGPT, DeepSeek, Claude, Doubao, Gemini, Kimi and Qwen. It only reports success after the old conversation disappears and the new page is empty; if the provider URL or UI cannot be identified safely, the operation fails closed.

A reset is irreversible from API Hub. If the page structure prevents unique identification or verification, reset fails closed and the gateway blocks subsequent model requests until a successful reset.

## Local data and privacy

- Browser cookies stay in the dedicated profile under `%LOCALAPPDATA%\APIHub\ChromeProfile`.
- The local API key is protected for the current Windows user with DPAPI.
- Provider cookies and tokens are not sent to an API Hub cloud server.
- LAN access is off by default. Enable it explicitly only on a trusted private network. LAN mode uses HTTP without TLS; never expose port 3456 to the public internet.

## Stop and support boundary

- Use the dashboard stop control or double-click `stop.cmd`.
- Run `uninstall.cmd` to remove the app; the local provider profile and API key are preserved.
- Chrome or Edge must already be installed.
- All seven text adapters depend on current provider website DOM and account eligibility. Image upload and Gemini transcription remain experimental until verified with live authorized accounts.
- Unsupported parameters and capabilities are rejected explicitly instead of silently ignored.

See [API surface](API.md) and [provider capability matrix](WEB-PROVIDER-CAPABILITIES.md).
