# API Hub — Windows standalone runtime

This package runs an independent local OpenAI-compatible API service. It does not require Docker, LiteLLM, an upstream API key, a cloud relay, or another device.

## Start

1. Extract the package folder.
2. Double-click `install.cmd` for a per-user installation (no administrator permission required), or run `start.cmd` for portable use.
3. The dashboard opens at `http://127.0.0.1:3456`; Chrome or Edge opens a dedicated provider profile.
4. Select ChatGPT, Claude, DeepSeek, Doubao, Gemini, Kimi or Qwen and complete the normal official sign-in.
5. Use the dashboard to check the provider page and copy the generated local API key.
6. Stop from the dashboard or double-click `stop.cmd`. Use `uninstall.cmd` to remove the app; local profile and key are preserved.

The browser profile is stored under `%LOCALAPPDATA%\APIHub\ChromeProfile`. The API key is stored under `%LOCALAPPDATA%\APIHub\config.json`, protected with Windows DPAPI for the current user.

## API

- `GET /v1/models`
- `GET /v1/capabilities`
- `POST /v1/chat/completions`
- Model ID: the selected provider plus `-web`, for example `deepseek-web`.
- Text responses support JSON and SSE.
- Tools use prompt-mediated emulation; the client executes the returned tool call and sends the tool result back.
- Image input: DeepSeek implemented; ChatGPT, Claude, Gemini, Doubao and Kimi experimental; Qwen unsupported.
- Experimental Gemini and Doubao audio transcription: `POST /v1/audio/transcriptions` (prompt-mediated; Doubao file acceptance remains unverified).
- Doubao speech output: experimental `POST /v1/audio/speech` using its visible read-aloud UI; WAV output only and live-account verification pending.
- Audio translation and generated-audio streaming are not implemented.

Image input accepts base64 data URLs only. Tool and image responses may be buffered before returning, including for SSE requests.

## Conversation context

The selected website conversation is reused between API requests. The dashboard attempts to delete and recreate the current conversation for ChatGPT, DeepSeek, Claude, Doubao, Gemini, Kimi and Qwen using each provider's visible UI. The action is irreversible and only reports success after the page confirms deletion and a blank new conversation. If a conversation ID, matching sidebar row, delete action or blank state cannot be verified, it fails closed.

## Security

The server binds to `127.0.0.1` by default. LAN access is opt-in and should only be used on a trusted private network. LAN mode is HTTP without TLS; never expose port 3456 to the public internet. The runtime does not bypass login, MFA, CAPTCHA, usage limits or provider access controls.

## Support boundary

Provider UI changes, account eligibility, regional availability and service limits can cause website adapters to fail. Experimental image and transcription paths require live authorized-account verification before being treated as stable.
