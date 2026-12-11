# API surface

API Hub's standalone Windows and Android runtimes expose the same local OpenAI-compatible base URL:

`http://127.0.0.1:3456/v1`

Each device generates and stores its own API key. Authenticate with:

`Authorization: Bearer <API_HUB_KEY>`

The Windows and Android installations are independent. They do not synchronize provider cookies, conversations, API keys or settings.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/models` | List the currently selected provider model |
| GET | `/v1/capabilities` | Report the selected provider's supported and experimental features |
| POST | `/v1/chat/completions` | OpenAI-compatible text completion, JSON or SSE |
| POST | `/v1/audio/transcriptions` | Experimental Gemini/Doubao prompt-mediated transcription |
| POST | `/v1/audio/speech` | Experimental Gemini/Doubao visible-UI read-aloud capture; WAV only |
| POST | `/v1/audio/translations` | Explicitly unsupported; returns HTTP 501 |

Unknown routes return an OpenAI-style JSON error. Unsupported parameters are rejected instead of silently ignored.

## Chat Completions

Example:

```http
POST /v1/chat/completions
Authorization: Bearer <API_HUB_KEY>
Content-Type: application/json
```

```json
{
  "model": "deepseek-web",
  "messages": [
    { "role": "user", "content": "Hello" }
  ],
  "stream": true
}
```

`GET /v1/capabilities` also reports `conversation_context`: the provider website owns the active conversation, and each runtime reuses one active website conversation between requests. The dashboard exposes a fail-closed delete-and-verify reset. Windows reports the local `/api/session/reset` endpoint; Android reports its native dashboard control. These are local administration controls, not OpenAI-standard endpoints.

The model ID is the selected provider name plus `-web`, for example `chatgpt-web`, `claude-web`, `deepseek-web`, `doubao-web`, `gemini-web`, `kimi-web` or `qwen-web`. Only the currently selected provider is exposed by a runtime instance.

Text responses support JSON and Server-Sent Events. Browser adapters observe the provider page and reconstruct response chunks; chunk timing and boundaries are not equivalent to official token streaming. Image and tool-call paths may be buffered until the provider finishes.

## Tool calling

The gateway supports OpenAI `tools`, `tool_choice` and `tool_calls` shapes with validation of a supported JSON Schema subset. This is prompt-mediated emulation, not native provider-side function calling.

The API client must execute the returned function and send the result back in a subsequent message with `role: "tool"`. API Hub does not execute arbitrary client code. Models may fail to follow the requested JSON format, so clients must handle malformed or missing tool calls.

## Images

Image inputs are OpenAI-style `image_url` content parts containing base64 data URLs. Remote image URLs are not downloaded. Limits: four images per request, 10 MiB per image and 20 MiB combined.

- DeepSeek: implemented upload path.
- ChatGPT, Claude, Gemini, Doubao and Kimi: experimental visible-UI upload paths. The adapter requires evidence of a newly attached preview before sending.
- Qwen: experimental visible-UI upload with attachment-preview evidence; not live-account verified.

Experimental paths are not considered stable until verified with live authorized accounts on the target platform.

## Audio

Windows and Android expose experimental Gemini and Doubao `POST /v1/audio/transcriptions`. The client sends multipart form data with `model` and `file`; optional fields are `prompt`, `language` and `response_format=json|text`. The adapter uploads the file through the selected provider's visible website UI and asks the model to transcribe it. This is prompt-mediated transcription, not native ASR; Doubao's support for audio attachments is unverified against live accounts.

Supported audio formats: WAV, MP3, OGG, FLAC, M4A/MP4, AAC and WEBM. Maximum file size is 20 MiB.

Gemini and Doubao additionally expose experimental `POST /v1/audio/speech` with JSON `model`, `input`, optional `voice=default` and `response_format=wav`. The adapter asks Doubao to reproduce the input exactly, clicks its visible read-aloud control, captures the rendered Web Audio output and converts it to WAV. It refuses to synthesize if Doubao changes the text. These paths are not live-account verified. Other providers, microphone capture, audio translation and generated-audio streaming remain unsupported and return HTTP 501. Browser/OS TTS is not presented as provider-generated audio.

## Conversation context and reset

The provider website owns the active conversation context. The runtime reuses the selected website conversation between API requests; it does not create a new provider conversation for every API call. Separate API clients using the same provider instance therefore share that active conversation.

The dashboard's **清理上下文并删除旧会话** action attempts to delete the active website conversation and create a verified blank one. The operation is irreversible. It only reports success after deletion and blank-state verification. If the page cannot uniquely identify or verify the conversation, the reset fails closed and blocks subsequent requests rather than reusing uncertain context.

Windows attempts reset for ChatGPT, DeepSeek, Claude, Doubao, Gemini, Kimi and Qwen. Android uses its visible WebView reset flow. Both fail closed if the provider UI cannot uniquely identify the conversation or verify deletion and a blank new conversation.

## Local access and security

- Both runtimes bind to `127.0.0.1:3456` by default.
- LAN access is an explicit opt-in. LAN mode uses HTTP without TLS and is intended only for a trusted private network.
- Do not expose port 3456 through public port forwarding.
- Windows protects its API key with DPAPI; Android protects its key with Android Keystore.
- Provider cookies remain in the local browser profile or app-owned WebView cookie store.
- The runtime does not bypass login, MFA, CAPTCHA, usage limits or provider access controls.

## Compatibility boundary

OpenAI compatibility describes the request/response envelope, not feature parity with official provider APIs. Model capabilities, account entitlements, website DOM, regional availability and service limits remain controlled by each provider. Query `GET /v1/capabilities` before using optional features.
