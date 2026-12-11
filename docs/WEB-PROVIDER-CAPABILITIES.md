# Web provider capability matrix

This document describes what the current consumer-website adapters actually do. A provider appearing in the login selector does not imply that every multimodal feature is available.

## Provider text adapters

| Provider | Android | Windows | Adapter status |
|---|---:|---:|---|
| ChatGPT | Yes | Yes | Dedicated visible-UI adapter |
| DeepSeek | Yes | Yes | Dedicated visible-UI adapter |
| Claude | Yes | Yes | Dedicated visible-UI adapter |
| Doubao | Yes | Yes | Provider-specific visible-UI selectors; experimental |
| Gemini | Yes | Yes | Provider-specific visible-UI selectors; experimental |
| Kimi | Yes | Yes | Provider-specific visible-UI selectors; experimental |
| Qwen | Yes | Yes | Provider-specific visible-UI selectors; experimental |

All website adapters depend on a logged-in browser/WebView and the provider's current page structure. UI changes, account eligibility, regional availability, model selection, verification challenges and service limits can cause an adapter to fail. The adapter must fail visibly rather than silently switching providers.

## Tool calling

The current `tools` / `tool_calls` compatibility path is a **prompt-mediated function-call bridge**. The gateway asks the website model to return a constrained JSON representation, validates the declared function name and a supported subset of each function's JSON Schema (types, required fields, properties, enums, arrays, bounds and patterns), and returns OpenAI-style `tool_calls` to the API client. `tool_choice=auto|none|required` and named function selection are validated. The client executes the function and sends its result in a subsequent `tool` message.

This is not native provider-side tool calling, does not execute arbitrary client tools inside the gateway, and cannot guarantee that a website model will always follow the requested JSON format. It must not be advertised as native function calling.

## Image input

DeepSeek image upload is implemented. Windows and Android additionally have evidence-checked, experimental visible-UI image upload paths for ChatGPT, Claude, Gemini, Doubao, Kimi and Qwen, using the normal page file chooser/input and requiring a new attachment preview before sending. These experimental paths are not yet verified against live accounts. The OpenAI-compatible image request accepts base64 data URLs only; limits are four images, 10 MiB per image and 20 MiB combined. A provider supporting images in its consumer product is not sufficient evidence that this adapter works.

## Capability discovery

Both runtimes expose `GET /v1/capabilities` so clients can inspect the selected provider's current text, image, tool, streaming and audio support. The Gemini transcription endpoint is the experimental exception; unsupported audio endpoints return HTTP 501 with an explicit unsupported-capability error rather than a generic route-not-found response.

## Audio and voice

Windows and Android have experimental `POST /v1/audio/transcriptions` adapters for Gemini and Doubao. Both accept multipart form data and ask the selected website model for a plain-text transcript after a visible-UI file upload. This is prompt-mediated transcription, not native ASR; Doubao upload acceptance depends on the current web UI/account and remains unverified. Gemini and Doubao also have an experimental `POST /v1/audio/speech` path: it requires the model to echo the input exactly, clicks the visible read-aloud control, captures Web Audio nodes and also routes HTML audio-element playback into a temporary Web Audio capture path when needed, then converts the result to WAV. The path is not live-account verified and fails if the visible control or capturable audio is unavailable. Other providers, microphone capture, audio translation and generated-audio streaming remain unsupported. Do not substitute operating-system TTS for provider-generated audio. Do not treat browser text-to-speech as model-generated speech.

## Conversation reset

The dashboard exposes **Clear context and delete old conversation**. This is separate from OpenAI message-history replay: the provider website itself owns the active conversation context.

- Android invokes the app-owned WebView's visible-UI reset flow. It identifies the current conversation, uses the provider's visible conversation menu to delete it, opens a clean conversation and verifies that the old ID and messages are gone.
- Windows now attempts the same visible-UI delete-and-recreate flow for ChatGPT, DeepSeek, Claude, Doubao, Gemini, Kimi and Qwen. Provider-specific URL IDs and message/composer selectors are used; if the current URL does not expose a recognized conversation ID or the sidebar deletion cannot be verified, the operation fails closed.
- If the UI cannot identify the current conversation, find its menu, confirm deletion, or verify a blank new conversation, reset fails closed. Android keeps the API service stopped on failure; Windows blocks subsequent requests until reset succeeds.
- The provider's deletion operation is irreversible from API Hub. The confirmation dialog warns the user before the action.

## Validation status

CI can validate compilation, selector registry presence, API shape and local smoke tests. It cannot prove that a live provider account accepts a prompt, image, audio recording or voice response. Each provider requires a real authorized-account end-to-end test on Android and Windows before being marked stable.

No API keys are required for these consumer-web adapters. The gateway does not bypass login, MFA, CAPTCHA, provider limits or access controls.
