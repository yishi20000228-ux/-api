# Android 独立模式快速开始

Android APK 是独立客户端，不需要先启动 Windows 端 API Hub，也不需要与电脑处于同一个 Wi-Fi。

## 1. 安装 APK

从 GitHub Actions 的 Android APK 工作流下载 `api-hub-android-debug-apk` 工件，解压后安装 `app-debug.apk`。这是 debug 构建，不是 Play 商店发布版。

## 2. 配置模型服务

首次打开进入「连接设置」：

1. 运行模式选择「独立设备模式（直连模型服务）」。
2. 模型服务地址填写服务商提供的 OpenAI-compatible API 根地址，例如 `https://api.openai.com/v1`。不要填写 Chat Completions 完整路径。
3. 模型名称填写服务商控制台给出的模型 ID。
4. 输入该服务商的 API 密钥。
5. 点「保存并测试连接」。

服务商必须允许 Android WebView 发起跨域请求，并提供兼容的 `GET /models` 和 `POST /chat/completions` 接口。不同服务商对模型列表、流式输出和参数的支持可能不同。

## 3. 本机数据与隐私

- Android API 密钥由系统 Android Keystore 生成 AES 密钥后进行 AES-GCM 加密；如果安全存储插件不可用，应用会拒绝保存密钥。
- 聊天记录和长期记忆保存在当前手机应用本地，不会自动上传到电脑端或本项目服务器。
- 本机记忆可手动添加、编辑、删除、搜索和导出；开启「记忆召回」后，相关记忆会随当前请求发送给模型服务商。
- 「保存我的发言」默认关闭。开启后只把成功请求中的用户发言保存到本机记忆。
- 聊天记录和记忆目前未做内容级加密；请启用手机锁屏密码，不要保存密码、恢复码或 API 密钥作为记忆。
- 跨设备同步默认关闭。卸载应用或清除应用数据可能删除本机聊天记录和记忆，请定期导出需要保留的记忆。

## 4. 连接自有 API Hub（可选）

如果希望使用电脑或服务器上的 LiteLLM、Kurolace 语义记忆服务，可把运行模式切换为「API Hub 网关模式」，再填写网关地址和 API Hub 客户端密钥。此模式依赖你自行部署的网关；它与默认独立模式是两种不同的运行方式。

## 5. 已知限制

- APK 目前是 debug 构建；尚未完成 Android 真机兼容性矩阵测试。
- 独立模式依赖你配置的远端模型 API，不代表手机本地运行大模型。
- 直连服务商时需要跨域访问许可；某些服务商可能不允许 WebView 跨域请求。
- 流式输出和取消请求取决于 Android WebView 与上游服务商的实际响应行为，必须在目标手机上验证。


## 从其他 App 分享网页回答

Android 客户端支持接收系统分享菜单中的纯文本/HTML 文本：

1. 在 ChatGPT、DeepSeek、浏览器等 App 中选中回答或网页文字。
2. 点系统「分享」，选择 API Hub。
3. 内容会作为一条用户消息追加到当前设备的聊天记录中；不会读取来源 App 的 Cookie 或登录 Token。

这属于用户主动分享，不是后台自动读取其他 App。Android Chrome 不支持本项目的桌面 Chromium 扩展，因此自动 DOM 监控目前仅适用于 Windows Chrome/Edge。
