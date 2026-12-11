# API Hub — Windows desktop package

API Hub is installed per Windows user. No administrator permission, Docker, external API key, or separate Node.js installation is required.

## Install and start
1. Download and run **API-Hub-Setup.exe**.
2. Keep the desktop shortcut selected and finish installation.
3. API Hub starts automatically and opens its dashboard in a dedicated Microsoft Edge app window.
4. The provider sign-in browser opens separately when needed. Sign in normally to the provider website.
5. In the dashboard, select a provider and copy the generated local API key.

After installation, launch **API Hub** from the desktop or Start menu. No command prompt or manual script is required.

The dashboard is served locally at `http://127.0.0.1:3456`. The Robot Center can install AstrBot through the official AstrBot PowerShell installer into an API Hub-owned per-user directory, initialize it, and start/stop the local WebUI at `127.0.0.1:6185`.

For personal QQ, the Robot Center provides an opt-in **one-click SnowLuma v2.4.2 installer** for Windows x64. After explicit confirmation, it downloads the original archived release into the current user's private app-data directory, verifies the published SHA-256 before extraction, and configures the discovered launcher. No third-party binary is committed to or redistributed from this repository. Users may also select an existing compatible folder. API Hub can launch/stop the selected runtime, capture launcher output, check the local WebUI (default `5099`), and embed its login console. SnowLuma is third-party, unofficial, and restricted to non-commercial use under its [license](https://github.com/XingYunStar/snowluma/blob/main/LICENSE); the native add-on is proprietary and remains unmodified inside the original package. The protocol client must support OneBot v11 reverse WebSocket. Configure AstrBot to listen on `127.0.0.1:6199`; the protocol client connects to `ws://127.0.0.1:6199/ws`.

The app uses a bundled Node runtime and its own provider browser profile. If Edge is unavailable, the dashboard falls back to the default browser.

## Local data and privacy
The provider browser profile is stored under `%LOCALAPPDATA%\\APIHub\\ChromeProfile`. The local API key is stored under `%LOCALAPPDATA%\\APIHub\\config.json`, protected with Windows DPAPI for the current Windows user. The personal QQ protocol-client directory and its login/session data remain under the current user's app data (for the one-click install) or the user-selected external folder. API Hub stores the selected directory and WebUI port in its per-user app data.

Reinstalling or uninstalling the app does not delete this data. Remove it manually only if you intend to erase the local login session and API configuration.

The server binds to `127.0.0.1` by default. LAN access is opt-in and uses HTTP without TLS; do not expose port 3456 to the public internet.

## API
- `GET /v1/models`
- `GET /v1/capabilities`
- `POST /v1/chat/completions`
- Model IDs use the selected provider plus `-web`, for example `deepseek-web`.
- Text responses support JSON and SSE.
- Tool calls use prompt-mediated emulation: the client executes the returned tool call and sends the result back.
- Image input: DeepSeek implemented; ChatGPT, Claude, Gemini, Doubao and Kimi experimental; Qwen unsupported.
- Gemini and Doubao audio transcription are experimental and prompt-mediated.
- Doubao speech output is experimental and uses its visible read-aloud UI; WAV output only.

Provider UI changes, account eligibility, regional availability and service limits can affect website adapters. The runtime does not bypass login, MFA, CAPTCHA, usage limits or provider access controls.
