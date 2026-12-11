# Windows standalone API Hub quick start

This portable Windows build runs its own local API service. It does not require Docker, LiteLLM, TFG, an upstream API key, a cloud relay, or the Android installation.

## First use

1. Extract the Windows ZIP package.
2. Double-click install.cmd for a per-user installation without administrator rights. For a portable run, double-click start.cmd instead.
3. API Hub opens its dashboard at http://127.0.0.1:3456 and launches a dedicated Chrome or Edge profile.
4. In the provider selector, choose ChatGPT, DeepSeek or Claude, then click **打开官方登录页**.
5. Complete the provider's normal official sign-in in the visible browser.
6. Return to the dashboard and click **检查登录状态**.

The local API starts with the runtime. API Hub creates its own API key automatically; no upstream API key or token is required.

## API connection

- Base URL: http://127.0.0.1:3456/v1
- Models: chatgpt-web, deepseek-web, claude-web (the selected provider is exposed)
- Endpoints: GET /v1/models and POST /v1/chat/completions
- Supports JSON responses and SSE streaming.

Use the API Hub-generated key as the Bearer token in your OpenAI-compatible client. The API server binds to loopback only.

## Local data and privacy

- Browser cookies are kept in the dedicated profile under %LOCALAPPDATA%\APIHub\ChromeProfile.
- The API key is stored under %LOCALAPPDATA%\APIHub\config.json.
- No cookies or provider tokens are sent to an API Hub cloud server.
- Browser control uses a private process pipe; no remote debugging port is exposed.
- CAPTCHA, MFA, login challenges and provider usage limits are handled normally; the app does not bypass them.

## Stop and support boundary

- Use the dashboard's stop control or double-click stop.cmd. Run uninstall.cmd to remove the app while preserving the local provider profile and API key.
- Chrome or Edge must already be installed.
- ChatGPT, DeepSeek and Claude are the website adapters wired in this build. Doubao, Gemini, Kimi and Qwen are not yet API-ready.
- Tool calling, image input and unsupported generation parameters are rejected.
