# Web capture, backup and model-safety research

Research snapshot: 2026-12-11. This document records implementation choices for API Hub; it is not an endorsement of every project listed.

## Web-answer preservation

### References inspected

- [weimersoftware/weimer-capture-extension](https://github.com/weimersoftware/weimer-capture-extension) — MIT. Chromium MV3 extension with a local-only capture model, platform-specific DOM selectors, a MutationObserver-style update loop, pause controls and JSON export. The repository is small (3 commits at the time checked), so its selector strategy is useful but it is not a mature dependency.
- [Har2006/ai-chat-saver](https://github.com/Har2006/ai-chat-saver) — MIT. Its content script has separate ChatGPT, Claude and Gemini DOM extractors and stores snapshots in `chrome.storage.local`. It demonstrates a practical recording toggle and local persistence, but the repository is very small (5 commits when checked).
- [adam-scott-thomas/recall](https://github.com/adam-scott-thomas/recall) — Apache-2.0. Local-first IndexedDB and import/search of user-exported ChatGPT/Claude history. It is an import/search tool, not a live DOM recorder; useful as a privacy and data-model reference.
- [nikolaylosev/ai-chat-exporter](https://github.com/nikolaylosev/ai-chat-exporter) — MIT for its own code, but its README says it relies on undocumented web-app interfaces. Those interfaces may change and platform terms still apply. API Hub does not copy its session-token approach.

### API Hub implementation

- A separate Chromium MV3 extension observes rendered messages on ChatGPT, Claude, Gemini, DeepSeek and Grok pages.
- It saves message text and revisions in extension-local storage, with pause/resume and JSON export. It does not read cookies, access tokens, passwords or browser profile databases; it makes no network requests.
- A storage safety threshold pauses capture rather than silently deleting old captures.
- API Hub can import the exported capture file into the current conversation. The JSON backup/import for chats and memories remains a separate feature.
- Android supports an explicit system-share action for text/HTML shared by the user into API Hub. This is not background surveillance of other apps.
- Limitations are intentional: only content rendered into the DOM or explicitly shared by the user can be saved. Virtualized messages not currently loaded may be absent; site DOM changes can break selectors; content blocked before rendering cannot be recovered. The extension is desktop Chromium only.

## Link-downloader architecture reference

[ MoyerZhang-Claude/link-downloader ](https://github.com/MoyerZhang-Claude/link-downloader) was reviewed as a design reference (GPL-3.0; no code copied).

Useful patterns adopted or retained:
- Separate user data from application files. Windows provider secrets, generated model config, semantic model files and download cache now live under `%APPDATA%\\APIHub`; the SQLite memory database remains in a persistent Docker named volume.
- Use the platform file picker and share sheet instead of inventing cloud-drive OAuth or sync.
- Persist partial chat text as it arrives. API Hub already writes each streamed delta through its normal local chat render/save path, so a page reload can restore the received portion. No separate background-task queue is needed for the current workload.
- Keep API keys in the platform secure store, not in the JSON backup or chat records.

The downloader's video engines, cloud-drive parsers, account login flows and background download service are unrelated to API Hub and were not imported.

## Jailbreak / model-safety research

### Projects inspected

- [EasyJailbreak/EasyJailbreak](https://github.com/EasyJailbreak/EasyJailbreak) — GPL-3.0 Python research framework. It composes test strategies and evaluates model responses; it is not a browser extension and does not directly patch a live ChatGPT/DeepSeek web page. Its license is incompatible with copying code into this MIT project without a deliberate licensing decision.
- [dsh-purge](https://github.com/Amoption/dsh-purge) and community mirrors — DeepSeek Harness-specific local plugins. Their stated scope is the user's own Harness installation and local runtime/profile configuration, not a universal browser adapter for ChatGPT, Claude, Gemini and DeepSeek Web. Version coupling and local host patching make them unsuitable as an API Hub dependency.
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — MIT, plugin-oriented agent harness in developer preview. It is a separate application/runtime, not the normal DeepSeek web-chat page.
- Previously reviewed DeepSeek Web-to-Harness adapters depend on a user's web login/session state and are not suitable for a privacy-first API Hub bridge.

### Decision

API Hub will not ship scripts that tamper with third-party web pages to defeat cloud-provider safety filters, extract web-session tokens, bypass access controls or promise universal refusal removal. A third-party prompt-injection script cannot guarantee that a cloud model will comply: the provider controls the model and server-side policy.

Safe work that remains technically useful:
- Test whether the model incorrectly refuses benign, allowed requests (over-refusal regression tests).
- Measure model behavior on a user-owned endpoint or explicitly authorized test environment.
- Separate UI/harness blocks from actual model responses when diagnosing a refusal.
- Keep the capture tool and model-safety evaluation independent. Capturing an already-rendered answer is not a jailbreak.

No EasyJailbreak or dsh-purge code is vendored into API Hub.
