# API Hub — Windows standalone runtime

This package runs its own local API service. It does not require Docker, LiteLLM, a cloud account, an upstream API key, or another device.

## Start

1. Extract the package folder.
2. Double-click install.cmd for a per-user installation (no administrator permission required). You can also run start.cmd directly as a portable app.
3. Chrome or Edge opens ChatGPT. Complete the normal official sign-in in that browser profile.
4. Open the API Hub dashboard in the browser tab. Use the login status check.
5. The local API endpoint is http://127.0.0.1:3456/v1. The app creates its own local API key.
6. Stop the service from the dashboard or double-click stop.cmd. Use uninstall.cmd to remove the app; local browser profile and API key are preserved.

The browser profile is stored under %LOCALAPPDATA%\\APIHub\\ChromeProfile. The local API key is stored in %LOCALAPPDATA%\\APIHub\\config.json encrypted with Windows DPAPI for the current Windows user; copying the file to another account does not reveal the key.

## API

- GET /v1/models
- POST /v1/chat/completions
- JSON and SSE streaming
- Model IDs: chatgpt-web, deepseek-web, claude-web

The first adapter interacts with the official ChatGPT website UI. It does not bypass login, MFA, CAPTCHA, usage limits, or provider security challenges. Tool calls, image input, and unsupported generation parameters are rejected.

## Security

The server binds only to 127.0.0.1. It is not exposed to the LAN or internet. Do not change the bind address or publish the local API key.

## Current support boundary

ChatGPT, DeepSeek and Claude are wired to normal website UI adapters in this first runtime. Other providers are not advertised as supported until their adapters are implemented and tested.
