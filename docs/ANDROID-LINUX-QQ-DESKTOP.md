# Android Linux QQ desktop and in-app QR login



### Android 15+ PRoot 执行位置

PRoot 与 loader 不再从 `filesDir/proot-runtime` 执行。Android 15+ 可能对应用可写数据目录中的普通文件实施执行限制，即使文件具有 `0755` 权限也会返回 `EACCES`。构建时将二者以 `libapi_hub_proot.so` / `libapi_hub_proot_loader.so` 名称打包到 `jniLibs/arm64-v8a`，由 Android 安装到 `ApplicationInfo.nativeLibraryDir`；运行前按 APK 内清单校验 SHA-256，并从该原生库目录执行，动态依赖也从同一目录加载。Gradle 使用 `packagingOptions.jniLibs.useLegacyPackaging = true`，由 Android 安装器提取原生文件。

## What the Android button does

On an ARM64 Android device with the API Hub Ubuntu/PRoot environment initialized, **一键准备 QQ 扫码登录**:

1. Downloads the original Tencent Linux ARM64 QQ 3.2.34-53644 package on user action.
2. Verifies the pinned package byte size and SHA-256 before installation.
3. Installs the Ubuntu desktop packages from the signed Ubuntu repositories.
4. Builds and installs the generic MIT-licensed PRoot/glibc compatibility helper from the source assets in this repository.
5. Starts Xvfb + Fluxbox + x11vnc + noVNC/websockify on loopback only.
6. Starts the original Linux QQ client and opens noVNC inside an API Hub WebView.

The VNC server and WebSocket proxy bind to 127.0.0.1 only; no desktop or QQ port is exposed to the LAN or public internet. The noVNC view is an in-app window at port 6081. QQ account data stays in the app-private Ubuntu rootfs.

## Pinned Linux QQ input

- Version: 3.2.34-53644 ARM64
- Official Tencent download: `https://qqdl.gtimg.cn/qqfile/QQNT/9.9.36/beta/9ee04bef/linuxqq_3.2.34-53644_arm64.deb`
- Size: 207,538,924 bytes
- SHA-256: `181b895cb573548e396e54bb0548cca92ffdc1b1a4b018fa4551bb062385fdca`

The package is proprietary and is fetched only after the user starts installation. It is not bundled in the APK.

## Local endpoints

| Port | Purpose |
| --- | --- |
| 6081 | noVNC desktop, loopback only |
| 5920 | VNC backend, loopback only |
| 6185 | AstrBot dashboard |
| 6199 | AstrBot OneBot v11 reverse WebSocket |
| 5099 | SnowLuma WebUI |

## Current boundary

This change makes the **Linux QQ desktop and QR login surface** available inside API Hub. It does not configure SnowLuma's optional native-library startup profile or inject a SnowLuma hook into QQ. SnowLuma's native component has separate EULA requirements for third-party automated deployment. Do not treat a running QQ process or a visible QR as proof that OneBot is connected.

To complete the personal-QQ bridge, use a SnowLuma distribution and setup path that the device owner is authorized to use, then configure its reverse WebSocket client to `ws://127.0.0.1:6199/ws` with the same token as AstrBot. The OneBot handshake and an actual message round-trip must be verified separately.

## Storage and runtime

The first install downloads a ~208 MB QQ package and installs the desktop stack into Ubuntu. The installer refuses to start with less than 1.2 GB free in the app-private files area. Android may reclaim background processes; keep API Hub's foreground notification and battery/background permissions enabled while the desktop is running.

The desktop can be stopped from the Robot Center. The supervisor first sends PRoot `SIGQUIT` when it can resolve the owned PRoot PID; this is important because PRoot may ignore ordinary `SIGTERM`, while an unconditional `SIGKILL` can leave traced guest processes behind. It then waits for shutdown and uses TERM/KILL only as fallback. This is best-effort process-tree cleanup, not a guarantee against every escaped or reparented process. QQ account data remains in the Ubuntu rootfs. AstrBot uses the same PRoot-aware shutdown sequence.
