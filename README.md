# AI API Hub

一个独立运行的 OpenAI 兼容 API 网关，分别提供 Windows 便携版和 Android 本机 APK。两端独立运行、独立保存网页登录态和 API Key，不需要另一台设备在线，也不依赖云中继。

## 当前功能

- **七家网页服务商文字适配：** ChatGPT、Claude、DeepSeek、豆包、Gemini、Kimi、Qwen。通过用户可见的官方网页和本机浏览器/WebView 会话工作。
- **OpenAI 兼容接口：** `GET /v1/models`、`POST /v1/chat/completions`，支持 JSON 与 SSE；提供 `GET /v1/capabilities` 查询当前服务商能力。
- **工具调用：** 支持 OpenAI `tools` / `tool_calls` 格式、常用 JSON Schema 校验和 `tool_choice`。这是 prompt-mediated emulation，不是服务商原生工具调用；由 API 客户端执行工具，再把结果回传。
- **图片输入：** DeepSeek 为已实现路径；ChatGPT、Claude、Gemini、豆包、Kimi、Qwen 为实验性网页上传路径，必须观察到新附件预览才会发送。只接受 base64 data URL，不会下载远程图片。
- **语音输入：** Gemini 提供实验性的 `POST /v1/audio/transcriptions`，通过网页文件上传并提示模型转写；不是原生音频 API。其他服务商明确返回 501。
- **语音输出：** 模型语音生成、音频翻译和生成音频流尚未实现；相关接口明确返回 501，不使用浏览器 TTS 冒充模型语音。
- **会话清理：** 控制台提供“清理上下文并删除旧会话”。只有能确认旧会话删除且新会话为空才报告成功；失败时阻止继续请求，避免旧上下文污染后续对话。
- **本机安全：** Windows API Key 使用 DPAPI 保护；Android 使用 Android Keystore。网页登录 Cookie 保留在各自独立的浏览器配置文件/WebView 中，不上传到 API Hub 云端。
- **局域网调用：** 默认仅监听本机回环地址。用户可显式开启可信局域网访问；不支持公网暴露，LAN 模式不提供 TLS。

## 快速开始

- Windows：下载 `api-hub-windows-standalone` ZIP，解压后运行 `install.cmd` 或 `start.cmd`。详见 [Windows 快速开始](docs/QUICKSTART-WINDOWS.md)。
- Android：安装 APK，进入“网关连接”，选择服务商并完成官方网页登录，再启动本机 API。详见 [Android 快速开始](docs/QUICKSTART-ANDROID.md)。

默认 Base URL：`http://127.0.0.1:3456/v1`。API Hub 自动生成本机 API Key；不需要填写上游 API Key。客户端使用标准 Bearer 鉴权。

## 能力边界

网页适配器依赖服务商当前网页结构、账号权限、地区可用性和服务商自身限额。页面更新或账号验证可能导致适配失败。实验性图片和 Gemini 转写尚未完成真实账号端到端验证，不能视为稳定能力。

工具调用是提示词模拟，不保证模型每次都返回可解析的函数调用。网页适配器不执行任意客户端工具代码。API Hub 不绕过登录、MFA、CAPTCHA、访问控制或服务商限额，也不承诺无限免费。

完整能力矩阵见 [网页服务商能力说明](docs/WEB-PROVIDER-CAPABILITIES.md)，API 规范见 [API 文档](docs/API.md)。

## 参考项目

- LiteLLM：https://github.com/BerriAI/litellm
- Ollama：https://github.com/ollama/ollama
- Bifrost：https://github.com/maximhq/bifrost
- PDiTO LLM Gateway：https://github.com/PDiTO/llm-gateway
- tanxena llmgw：https://github.com/tanxena/llmgw

本项目代码采用 MIT License；第三方组件保留各自许可证。


- [Android PRoot research](docs/ANDROID-PROOT-QQ-RESEARCH.md): verified upstream PRoot, Ubuntu bootstrap and SnowLuma ARM64 integration findings.
