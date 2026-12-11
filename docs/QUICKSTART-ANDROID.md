# Android API 控制台快速开始

Android APK 是 API Hub 的移动 API 控制台，不是聊天客户端。当前分支已经加入手机本机前台 API 运行时：应用启动后会在 `127.0.0.1:4010` 启动独立服务，并自动生成、通过 Android Keystore 保护 API Key。注意：网页服务商登录态适配器尚未完成，因此当前本机 `/v1/models` 为空，`/v1/chat/completions` 会明确返回 503；这不是可用的模型网关版本。

## 1. 安装 APK

从 GitHub Actions 的 Android APK 工作流下载 `api-hub-android-debug-apk` 工件，解压后安装 `app-debug.apk`。这是 debug 构建，不是 Play 商店发布版。

## 2. Android 本机运行时（开发中）

- 本机地址：`http://127.0.0.1:4010/v1`
- API Key：应用通过原生桥接自动读取，不需要手动生成或填写。
- 服务只监听手机本机 loopback，不暴露到 Wi-Fi、局域网或公网。
- 当前只验证运行时骨架；没有服务商登录适配器时不会返回模型，也不会处理真实对话。

## 3. 连接 Windows API Hub

1. 在 Windows 电脑上按 `docs/QUICKSTART-WINDOWS.md` 启动 API Hub。
2. 确认手机和电脑连接同一个可信 Wi-Fi。
3. 打开 Android API Hub，在「网关连接」填写电脑的局域网管理地址，例如 `http://192.168.1.20:8080`。
4. 粘贴 Windows 启动脚本显示的 **API Hub client key**。不要填写上游模型密钥、`TFG_API_KEY` 或 `LITELLM_MASTER_KEY`。
5. 点击「保存并验证」。成功后会自动读取模型列表。

手机连接电脑网关时，需要在 Windows 防火墙中仅允许可信的专用网络访问 UI/API 端口；不要把网关端口映射到公网。HTTP 局域网传输会暴露密钥，请只在可信网络中使用。

## 4. 使用 API 控制台

- 在「概览与接口」查看网关健康状态和已发布模型。
- 点击「复制」获取第三方客户端需要的 Base URL 和 API Key。
- 点击「复制 cURL 示例」，可快速验证命令行调用。
- 「接口调试」允许编辑原始 JSON 请求并查看 JSON 或 SSE 原始响应；测试请求不会保存聊天历史。
- 在「网关连接」可重新验证连接或清除本机密钥。

## 5. 本机数据与安全

- Android API Hub client key 使用系统 Android Keystore 安全存储；如果安全存储插件不可用，应用会拒绝保存密钥。
- 手机与电脑的配置相互独立，不自动同步。
- 不要将 API Hub client key 分享给他人，也不要暴露 4010、3456 或 Chrome CDP 9222。
- 本 APK 是 API 控制台客户端；Android 本机独立运行网页会话转换服务并提供 `/v1` API 尚未实现。
