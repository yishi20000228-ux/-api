# AI API Hub

一个独立运行的统一 AI API 网关，目标设备为 Windows + Android。产品只提供 API 服务、配置与诊断控制台，不内置聊天客户端。

它的核心是把不同 AI 上游转换并统一暴露为标准 API。支持官方/兼容 API，也通过可选的 Token-Free Gateway 将用户授权的 AI 网页会话转换为 OpenAI 兼容 API；不是一个要求用户在里面聊天的客户端。

## 当前实现

- LiteLLM Proxy：统一 OpenAI 兼容 API 路由。
- Web-to-API：可选集成 Token-Free Gateway，将 ChatGPT、Claude、DeepSeek、豆包、Gemini、Kimi、Qwen 等已授权网页会话映射为 API Hub 模型别名；浏览器会话和密钥保留在本机。
- 独立 Provider 配置：最多配置 8 个 OpenAI-compatible API 上游，凭证保存在本机 `.env`。
- Ollama：可选本地推理服务，独立 Docker 容器。
- Memory service：独立 SQLite + FTS5 记忆存储，支持鉴权、单条读取、写入、搜索、导出和删除。
- Kurolace：首次启动自动下载上游 INT8 ONNX 粗排与精排模型，逐个核验 GitHub Release 发布的 SHA-256；下载失败时自动退回 FTS5/关键词检索。
- 可选记忆中间件：外部 API 请求默认不注入记忆；调用方显式传入 `X-Memory-Recall: true` 才会检索并注入。记忆捕获也必须由调用方单独 opt-in。
- API 网关控制台 / PWA：只保留 API 概览、网关连接设置、真实模型列表、Base URL / API Key / cURL 一键复制、JSON/SSE 原始请求调试和连接诊断。没有聊天窗口、聊天记录或聊天导航。Windows 可通过 Edge 安装。
- 本机 JSON 备份与恢复：单个 versioned JSON 文件，包含记忆和普通设置；API Key、Token、密钥不进入备份；导入前校验，网关记忆恢复使用 SQLite 原子事务。
- Android 独立运行时：APK 在手机本机启动前台 API 服务和 NanoHTTPD，默认绑定 `127.0.0.1:3456`；可在设置中显式开启局域网监听；通过 app-owned WebView 登录 ChatGPT、Claude、DeepSeek、豆包、Gemini、Kimi 或 Qwen，提供 `/v1/models`、`/v1/chat/completions` JSON 与 SSE。API Key 使用 Android Keystore 加密。手机端不依赖 Windows、Docker、LiteLLM、TFG 或云中继。图片输入目前仅 DeepSeek 为已实现路径，ChatGPT、Claude、Gemini、豆包、Kimi 为实验性可见 UI 上传；音频仅 Gemini 实验性转写。
- Windows 独立运行时：另有便携 ZIP，内置 Node 运行时和 Playwright Core，调用本机 Chrome/Edge 的独立浏览器配置文件，提供 ChatGPT、Claude、DeepSeek、豆包、Gemini、Kimi、Qwen 七家网页会话 API。图片输入：DeepSeek 已实现，ChatGPT、Claude、Gemini、豆包、Kimi 为实验性上传；音频仅 Gemini 实验性转写。它与 Android APK 分别运行、分别保存登录态和 API Key，不互相依赖。原 Docker Compose/LiteLLM 方案仍可作为另一种本地部署方式。

- 会话隔离：网页会话本身保存上游上下文；控制台提供“清理上下文并删除旧会话”操作。只有服务商网页明确确认旧会话删除且新会话为空时才报告成功；无法确认时停止 API 服务，避免把旧上下文带入后续请求。Windows 当前仅对 ChatGPT、DeepSeek、Claude 提供已实现的安全删除流程；Android 通过 WebView 可见 UI 执行并验证，具体是否成功取决于服务商当前页面结构。
- Web 浏览器中的 API 密钥仅保存在当前会话；Android 使用系统 Keystore。控制台不保存 API 请求历史或聊天内容。记忆服务密钥仍留在 Docker 内部，不暴露给客户端。
- Docker Compose：独立启动 UI、API、记忆服务和聊天网关，默认仅监听本机。
- 网关资源隔离：模型请求与记忆/健康检查使用独立 HTTP 连接池；模型上游有每进程并发上限，超载时短暂等待后返回标准 429 + Retry-After，SSE 流在结束/断开/超时后释放并发槽。
- 可观测性：4010 网关提供需要 API Hub key 的 Prometheus `/metrics`，只暴露低基数聚合指标，不记录 prompt、completion、密钥或原始 URL。
- Windows 用户数据与程序文件分离：provider `.env`、生成的 LiteLLM 配置、Kurolace 模型与缓存放在 `%APPDATA%\\APIHub`；SQLite 记忆库使用 Docker 持久卷。
- 

## 快速开始

**Windows 独立包：** 下载 `api-hub-windows-standalone` ZIP，解压后运行 `install.cmd`（安装到当前用户）或 `start.cmd`（便携启动）。它会打开独立 Chrome/Edge 配置文件；选择服务商并完成官方网页登录即可。

**Android 独立 APK：** 安装后进入“网关连接”，选择服务商并网页登录，点“完成登录并启动 API”。Base URL 和本机 API Key 自动生成，无需填写上游 API Key。

两端默认只监听各自设备的 `127.0.0.1:3456`，不会自动暴露到局域网，也不会同步 Cookie、登录态或密钥。需要跨设备调用时，可在“网关连接”中手动开启“允许同一局域网内的其他设备调用 API”；服务会切换为局域网监听并显示本机 IP。远端客户端使用该 IP、端口 `3456` 和主机设备的 API Key。关闭开关后恢复仅本机访问。不要把端口转发到公网；Windows 登录控制和密钥读取接口仍限制在本机。

- 直接 LiteLLM API（仅本机管理/调试，需要 `LITELLM_MASTER_KEY`）：`http://127.0.0.1:4000/v1`
- 带记忆 API：`http://127.0.0.1:4010/v1`
- 记忆管理原始 API：`http://127.0.0.1:8010`（使用 `.env` 中的 `MEMORY_API_KEY`；UI 通过网关使用 API Hub key）

## 重要边界

OpenAI 兼容只代表接口协议相近，不代表模型能力完全相同。工具调用、图片、音频、结构化输出、上下文长度、可用性和限额由具体上游决定。免费额度由服务商控制，本项目不绕过限制，也不承诺无限免费。

只有调用方显式启用记忆召回时，检索到的记忆片段才会发送给模型服务商；不要把密码、Cookie、恢复码或 API 密钥写入记忆。Windows SQLite 记忆数据库当前未做静态加密。

## 参考项目

- LiteLLM：https://github.com/BerriAI/litellm
- Ollama：https://github.com/ollama/ollama
- Kurolace memory models：https://github.com/bxbyfy-hash/kurolace-memory-models
- PDiTO LLM Gateway（SSE / request tracing design reference）：https://github.com/PDiTO/llm-gateway
- tanxena llmgw（streaming reliability design reference）：https://github.com/tanxena/llmgw
- Bifrost（独立连接池、keep-alive 与上游负载控制参考）：https://github.com/maximhq/bifrost
- Rhed-Dev/llm-inference-gateway（有界并发、SSE 生命周期、故障隔离设计参考）：https://github.com/Rhed-Dev/llm-inference-gateway

网页捕获扩展的安装和限制见 `browser-extension/README.md`；项目调研记录见 `docs/WEB-CAPTURE-AND-SAFETY-RESEARCH.md`。

本地低负载压测：`python scripts/benchmark_gateway.py --model <模型别名> --requests 10 --concurrency 2`，测 p50/p95/p99、流式 TTFT、吞吐和状态码；实际模型请求可能产生费用。要做开环到达率测试，可安装 k6 后运行 `k6 run loadtest/gateway-open-loop.js`，先从 1–2 req/s 开始。

第三方组件保留各自许可证。本项目代码采用 MIT License。
