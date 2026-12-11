# Android standalone API Hub quick start

This Android build runs its own API server on the phone. It does not connect to the Windows installation and does not require an upstream API key, Docker, LiteLLM, TFG, or a cloud relay.

## First use

1. Install the APK and open API Hub.
2. Select ChatGPT, DeepSeek, Claude, Doubao, Kimi or Qwen.
3. Tap **网页登录** and complete the provider's normal official sign-in in the in-app browser.
4. Tap **完成登录并启动 API**. The app creates its own local API key and starts the foreground service.
5. Copy the Base URL and API key from the dashboard.

## API connection

- Base URL: http://127.0.0.1:3456/v1
- Models: chatgpt-web, deepseek-web, claude-web, doubao-web, kimi-web, qwen-web (the selected provider is exposed)
- Endpoints: GET /v1/models and POST /v1/chat/completions
- Supports JSON responses and SSE streaming.

Use the same phone's client app and point it at the Base URL above. Use the API Hub-generated key as the Bearer token. The API server binds to loopback only; another device cannot connect unless a future explicit LAN option is added.

## Privacy and limitations

- Provider cookies remain in the app-owned WebView cookie store.
- The local API key is encrypted with Android Keystore.
- No cookies or provider tokens are sent to an API Hub cloud server.
- CAPTCHA, MFA, login challenges and provider usage limits are handled normally; the app does not bypass them.
- ChatGPT, DeepSeek, Claude, Doubao, Kimi and Qwen are wired to website UI adapters. Gemini is not yet API-ready.
- Tool calling, image input and unsupported generation parameters are rejected.
- Android may stop the service under memory pressure or after a force-stop. Relaunch the app and sign in again if the local API is unavailable.
