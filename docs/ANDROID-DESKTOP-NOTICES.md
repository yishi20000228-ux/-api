# Android Linux desktop source notices

The Android Linux desktop compatibility helper files under `android-runtime/src/main/assets/desktop/` are adapted verbatim from the MIT-licensed project [HZP-BT/astrbot-for-android-snowluma](https://github.com/HZP-BT/astrbot-for-android-snowluma), commit `391252987532f90b6ca81b1e253f1703f4fda913`.

Copyright (c) 2026 JunWan666.

The complete original MIT license is retained in `android-runtime/src/main/assets/desktop/LICENSE` and copied alongside these helper assets into the Android APK.

These files provide generic PRoot/glibc compatibility for launching Linux desktop programs. API Hub does not configure the optional external-library startup profile or bundle any QQ/SnowLuma native library through these files.

The Linux QQ package is downloaded on explicit user action from Tencent's official download host. It is proprietary software and is not covered by the MIT license of API Hub or the referenced manager. Its URL, version, byte size and SHA-256 are pinned in `LinuxDesktopRuntimeService.java`. The user must review Tencent's applicable terms before installation.

Xvfb, Fluxbox, x11vnc, noVNC, websockify, D-Bus and other Ubuntu packages are installed from the signed Ubuntu package repositories at user request. Each package retains its own upstream license and copyright notices.
