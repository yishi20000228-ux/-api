# Android standalone API Hub quick start

This APK runs its own API service on the phone. It does not connect to the Windows installation and does not require Docker, LiteLLM, TFG, an upstream API key, or a cloud relay.

## First use

1. Install the APK and open API Hub.
2. Select ChatGPT, Claude, DeepSeek, Doubao, Gemini, Kimi or Qwen.
3. Tap **网页登录** and complete the provider's normal official sign-in in the in-app browser.
4. Tap **完成登录并启动 API**. The app creates its own local API key and starts the foreground service.
5. Copy the Base URL and API key from the dashboard.

## API connection

- Base URL: `http://127.0.0.1:3456/v1`
- Endpoints: `GET /v1/models`, `GET /v1/capabilities` and `POST /v1/chat/completions`
- Text: JSON and SSE streaming.
- Tools: OpenAI `tools` / `tool_calls` request and response shape with supported JSON Schema validation and `tool_choice`. This is prompt-mediated emulation, not native provider tool calling. The API client executes tools and sends results back as `tool` messages.
- Images: DeepSeek implemented; ChatGPT, Claude, Gemini, Doubao and Kimi experimental. Qwen experimental. Send base64 `image_url` data URLs only; remote image URLs are not downloaded. Maximum four images, 10 MiB each and 20 MiB combined.
- Audio transcription: experimental Gemini-only `POST /v1/audio/transcriptions` using multipart form-data and `response_format=json|text`. This is prompt-mediated transcription, not native audio processing.
- Speech generation, audio translation and generated-audio streaming are not implemented and return HTTP 501.

Tool-call and image requests may be buffered until the website response finishes, even when the caller requests SSE.

Use the API Hub-generated key as the Bearer token. Same-phone clients use the loopback Base URL. For another device on the same trusted Wi-Fi, explicitly enable **LAN access** in the dashboard and use the phone's LAN IP with port 3456. LAN mode uses HTTP without TLS; do not expose it to the public internet.

## Session context

The selected provider website owns the active conversation context. API Hub reuses that conversation rather than creating a new one for every request. Use **清理上下文并删除旧会话** to pause the local API, delete the current website conversation, create a new one and verify that it is blank. If deletion or verification fails, the API service remains stopped to avoid sending later requests into the old context.

This operation is irreversible from API Hub and depends on the provider's current visible page structure. If the app cannot uniquely identify the current conversation, it fails safely rather than guessing which conversation to delete.

## Privacy and limitations

- Provider cookies remain in the app-owned WebView cookie store.
- The local API key is encrypted with Android Keystore.
- No cookies or provider tokens are sent to an API Hub cloud server.
- CAPTCHA, MFA, login challenges and provider usage limits are handled normally; the app does not bypass them.
- Unsupported parameters and capabilities are rejected instead of silently ignored.
- Android may stop the service under memory pressure or after a force-stop. Relaunch the app and start the local API again if it is unavailable.
- Experimental image and transcription paths require live authorized-account verification before being treated as stable.

See [API surface](API.md) and [provider capability matrix](WEB-PROVIDER-CAPABILITIES.md).
