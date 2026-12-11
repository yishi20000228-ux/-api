# Android standalone API Hub quick start

This Android build runs its own API server on the phone. It does not connect to the Windows installation and does not require an upstream API key, Docker, LiteLLM, TFG, or a cloud relay.

## First use

1. Install the APK and open API Hub.
2. Select ChatGPT, DeepSeek, Claude, Doubao, Kimi or Qwen.
3. Tap **网页登录** and complete the provider's normal official sign-in in the in-app browser.
4. Tap **完成登录并启动 API**. The app creates its own local API key and starts the foreground service.
5. Copy the Base URL and API key from the dashboard.

## API connection

- Base URL: `http://127.0.0.1:3456/v1`
- Model alias: the selected provider, such as `deepseek-web`
- Endpoints: `GET /v1/models` and `POST /v1/chat/completions`
- Normal text chat: JSON and SSE streaming.
- Function tools: OpenAI `tools` / `tool_calls` request and response shape, including tool-result round trips. This is prompt-based emulation, not native provider tool calling; complex schemas or provider responses may fail to produce a parseable call.
- Vision: DeepSeek only. Send OpenAI `image_url` content parts with base64 `data:image/png|jpeg|webp|gif` URLs. Up to 4 images, 10 MiB each and 20 MiB combined. Remote image URLs are not downloaded.

For tool calls, the client (for example DSH) must execute the returned function and send its result back as a `tool` message. The website adapter does not execute client tools itself. Tool-call and image requests are buffered until the website response finishes, even when the caller asks for SSE.

Use the API Hub-generated key as the Bearer token. Same-phone clients use the loopback Base URL. For another device on the same trusted Wi-Fi, explicitly enable **LAN access** in the dashboard and use the phone's LAN IP with port 3456. LAN mode uses HTTP without TLS; do not expose it to the public internet.

## Privacy and limitations

- Provider cookies remain in the app-owned WebView cookie store.
- The local API key is encrypted with Android Keystore.
- No cookies or provider tokens are sent to an API Hub cloud server.
- CAPTCHA, MFA, login challenges and provider usage limits are handled normally; the app does not bypass them.
- ChatGPT, DeepSeek, Claude, Doubao, Kimi and Qwen are wired to website UI adapters. Gemini is not yet API-ready.
- Vision upload is currently implemented only for DeepSeek; other providers remain text-only.
- Unsupported generation parameters are rejected instead of silently ignored.
- Android may stop the service under memory pressure or after a force-stop. Relaunch the app and sign in again if the local API is unavailable.
