# API Hub — Native Windows desktop client

This package is a real Electron desktop application, not an Edge app-mode shortcut. The desktop window, application menu and system tray are native Electron surfaces.

## Included experience

- Desktop dashboard uses the same shared UI, provider controls, API tester, diagnostics and conversation-reset flow as the Android app.
- Seven web providers remain supported by the existing Playwright-backed runtime.
- Provider login opens the dedicated local browser profile in Chrome/Edge. It is intentionally not described as an embedded Electron login; Playwright's persistent browser context is separate from Electron's session.
- The API server is started and supervised by the desktop main process. It binds to 127.0.0.1:3456 by default.
- Closing the window hides it to the tray. Use the tray menu's Exit command to stop the local service and quit.
- Windows data remains local under %LOCALAPPDATA%\\APIHub and is not synchronized with Android.

## Build

GitHub Actions workflow: `.github/workflows/windows-electron-desktop.yml`.

The workflow produces an NSIS per-user installer and a portable executable. It bundles Node.js and the existing Windows runtime dependencies. No project tests are run by this build workflow.

## Security

The renderer runs with context isolation, sandboxing and Node integration disabled. The preload exposes only status/show operations. The API server remains loopback-only unless the user explicitly enables LAN access in the existing dashboard. Do not expose port 3456 to the public internet.
