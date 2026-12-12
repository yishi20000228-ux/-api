## 4. Android API console

A native Android debug APK is built by the **Android APK** GitHub Actions workflow. It is a client, not a Docker backend; the API Hub backend continues running on your Windows PC or another server.

1. Keep the PC and phone on the same trusted Wi-Fi.
2. In `.env`, change `UI_BIND_ADDRESS=127.0.0.1` to `UI_BIND_ADDRESS=0.0.0.0`.
3. In Windows Defender Firewall, allow TCP port 8080 only on the **Private** network profile.
4. Run `.\scripts\start.ps1` again.
5. Open the latest successful **Android APK** workflow run in GitHub Actions and download the `api-hub-android-debug-apk` artifact.
6. Install the APK. In **网关连接**, enter `http://PC-LAN-IP:8080` as the server address and paste the API Hub key printed by `start.ps1`.

The APK permits HTTP so it can reach a private-LAN server. The API key is not encrypted in transit in this mode: use only a trusted Wi-Fi network and never expose port 8080 to the public internet. If other Android client apps need to call the API directly, also set `API_BIND_ADDRESS=0.0.0.0` and allow TCP port 4010 only on the Windows **Private** firewall profile. Their base URL is `http://PC-LAN-IP:4010/v1` (the gateway, with optional memory recall). Use `API_HUB_KEY`; set `X-Memory-Recall: false` to disable recall. Port 4000 remains localhost-only and requires the private LiteLLM administrator key. These API ports also send the key over cleartext HTTP, so use only a trusted Wi-Fi network.

### Connect DSH / OCS / other OpenAI-compatible clients

- API base URL: `http://PC-LAN-IP:4010/v1` for all LAN clients. Use `X-Memory-Recall: false` to disable memory injection for a request.
- API key: the `API_HUB_KEY` printed by `start.ps1`.
- Model: use the configured alias from `PROVIDER_n_ALIAS` (or `local-qwen` when Ollama is enabled).
- Keep the ports closed to public networks; allow them only on the Windows Private firewall profile. The debug APK is not a signed production release.
