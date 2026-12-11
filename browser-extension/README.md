# API Hub Web Answer Guard

Windows Chrome / Edge MV3 extension. It observes AI chat page DOM mutations and keeps locally captured message snapshots so later page deletion or replacement does not erase the copy already stored by the extension.

## Install

1. Open `edge://extensions` or `chrome://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked** and select this `browser-extension` folder.
4. Open or refresh a supported AI chat page.

Supported best-effort DOM adapters: ChatGPT, Claude, Gemini, DeepSeek and Grok. Platform DOM selectors are not stable APIs and can break after site updates.

## Use

- Captures visible message DOM after page changes and while streaming text is being updated.
- Keeps previous text revisions (up to 100 per message) and does not delete a stored message when the website removes it.
- Pause/resume from the extension popup.
- Export a local JSON capture file, then use **导入网页回答** in API Hub to append the latest captured transcript to the current chat.

## Privacy and limitations

- No network requests, no cookie/token reads, no platform API calls, no analytics.
- Data is stored in Chrome/Edge extension local storage. Capture pauses when the local storage safety threshold is reached; it does not auto-delete old captures.
- It can only preserve content that reaches the page DOM. It cannot recover text blocked before rendering.
- It may miss older virtualized messages that are not currently present in the DOM. Scroll through a conversation to expose older turns before exporting.
- The extension currently targets desktop Chromium browsers. Standard Chrome on Android does not support desktop MV3 extensions; Android automatic cross-app capture is not included in this build. Use provider/API chat in API Hub or copy/share text manually on Android.
- This is an independent implementation inspired by local-first capture patterns in WEIMER CAPTURE and AI Chat Saver. No source code or assets are copied.
