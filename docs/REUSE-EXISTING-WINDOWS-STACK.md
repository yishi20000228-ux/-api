# Reusing the existing Windows services

This repository is designed to reuse the user's already-running Windows stack. Do not reinstall, re-authorize, or patch Token-Free Gateway just to start AI API Hub.

## Existing local services

| Port | Existing service | Role in this project |
|---:|---|---|
| 3456 | Token-Free Gateway (TFG) | The upstream model endpoint consumed by LiteLLM |
| 8070 | OCS adapter | Remains the OCS-specific question-answer route; it is not a general chat model endpoint |
| 8081 | Doubao API compatibility layer | Optional compatibility endpoint; it may duplicate the same TFG-backed Doubao session |
| 8060 | Local question-bank adapter | Remains behind the OCS adapter and is not exposed as a chat model |

The documented OCS path remains OCS -> 8070 -> 8060 first, then 3456 as the AI fallback. AI API Hub consumes 3456 independently. It must not route OCS requests around 8070.

## Before starting AI API Hub

Run this from the repository root in PowerShell:

```powershell
.\scripts\diagnose-local-stack.ps1
```

The script checks TCP reachability for ports 3456, 8070, 8081 and 8060, then authenticates against TFG `/v1/models`. It never prints the API key and does not restart or modify any service.

## TFG configuration

The hub's `.env` should contain the same TFG API key already configured for the local TFG service:

```dotenv
TFG_LOCAL_BASE_URL=http://127.0.0.1:3456/v1
TFG_BASE_URL=http://host.docker.internal:3456/v1
TFG_API_KEY=<the existing local TFG API key>
```

Do not paste the key into GitHub, chat, logs, or screenshots. If the current TFG process uses a different key or no key, verify its actual configuration locally before changing anything.

The model synchronization script reads `TFG_LOCAL_BASE_URL` from the Windows host and generates LiteLLM routes. The Docker container uses `TFG_BASE_URL` to reach the same host service.

## Important boundaries

- The hub does not need to own or recreate the Chrome CDP session used by TFG.
- Do not expose port 3456, Chrome CDP 9222, 8070, 8060, or the memory service to the public internet.
- Port 8081 is not added as a second default model route because it may forward to the same Doubao session and create duplicate aliases or competing requests.
- The OCS adapter's `/answer` protocol is not OpenAI Chat Completions. Keep it as a separate OCS integration.
- A successful `/v1/models` check confirms only that TFG responds and advertises models; each provider still needs a real chat-completion test.
