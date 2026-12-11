# Windows standalone API Hub quick start

This portable Windows build runs its own local API service. It does not require Docker, LiteLLM, TFG, an upstream API key, a cloud relay, or the Android installation.

## First use

1. Extract the Windows ZIP package.
2. Double-click `install.cmd` for a per-user installation without administrator rights. For a portable run, double-click `start.cmd` instead.
3. API Hub opens its dashboard at http://127.0.0.1:3456 and launches a dedicated Chrome or Edge profile.
4. Choose ChatGPT, DeepSeek or Claude, then click **打开官方登录页**.
5. Complete the provider's normal official sign-in in the visible browser.
6. Return to the dashboard and click **检查登录状态**.

The local API starts with the runtime. API Hub creates its own API key automatically; no upstream API key or token is required.

## API connection

- Base URL: `http://127.0.0.1:3456/v1`
- Model alias: the selected provider, such as `deepseek-web`
- Endpoints: `GET /v1/models` and `POST /v1/chat/completions`
- Normal text chat: JSON and SSE streaming.
- Function tools: OpenAI `tools` / `tool_calls` request and response shape, including tool-result round trips. This is prompt-based emulation, not native provider tool calling; complex schemas or provider responses may fail to produce a parseable call.
- Vision: DeepSeek only. Send OpenAI `image_url` content parts with base64 `data:image/png|jpeg|webp|gif` URLs. Up to 4 images, 10 MiB each and 20 MiB combined. Remote image URLs are not downloaded.

For tool calls, the client (for example DSH) must execute the returned function and send its result back as a `tool` message. The website adapter does not execute client tools itself. Tool-call and image requests are buffered until the website response finishes, even when the caller asks for SSE.

Use the API Hub-generated key as the Bearer token in your OpenAI-compatible client.

## Local data and privacy

- Browser cookies are kept in the dedicated profile under `%LOCALAPPDATA%\APIHub\ChromeProfile`.
- The API key is protected for the current Windows user with DPAPI.
- No cookies or provider tokens are sent to an API Hub cloud server.
- CAPTCHA, MFA, login challenges and provider usage limits are handled normally; the app does not bypass them.
- LAN access is off by default. Enable it explicitly in the dashboard only on a trusted private network. Do not expose port 3456 to the public internet; LAN mode uses HTTP without TLS.

## Stop and support boundary

- Use the dashboard's stop control or double-click `stop.cmd`. Run `uninstall.cmd` to remove the app while preserving the local provider profile and API key.
- Chrome or Edge must already be installed.
- ChatGPT, DeepSeek and Claude are the website adapters wired in this build. Vision upload is currently implemented only for DeepSeek; other providers remain text-only.
- Unsupported generation parameters are rejected instead of silently ignored.
- Real provider DOM behavior still depends on the provider's current website and requires a live signed-in test on the target Windows machine.
