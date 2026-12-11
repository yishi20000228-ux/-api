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
- 本机 JSON 备份与恢复：单个 versioned JSON 文件，包含记忆和普通设置；API Key、Token、密钥不进入备份；导入前校验，网关记忆恢复使用 SQLite 原子事务。Android 可使用系统分享面板导出。
- Android 当前 APK 仍是独立模型客户端：默认直连用户配置的 OpenAI-compatible 模型服务；聊天记录与记忆保存在手机本机。API 密钥通过 Android Keystore 的 AES-GCM 加密存储。**Android 本机运行网页会话转换服务并对外提供 /v1 API 尚未实现**，不能把 Windows 网关能力视为已移植到 Android。
- Windows 独立模式：保留 Docker Compose 本地服务（LiteLLM、聊天网关、SQLite 记忆、UI），电脑关闭后不影响手机端；手机关闭也不影响电脑端。跨设备同步默认关闭。
- Android 也可切换到 API Hub 网关模式，连接用户自行部署的 Windows/API Hub 服务器。独立直连模式需要服务商提供 OpenAI-compatible API，并允许 WebView/浏览器跨域访问；是否支持流式响应由上游服务商决定。
- Web 浏览器中的 API 密钥仅保存在当前会话；Android 使用系统 Keystore。控制台不保存 API 请求历史或聊天内容。记忆服务密钥仍留在 Docker 内部，不暴露给客户端。
- Docker Compose：独立启动 UI、API、记忆服务和聊天网关，默认仅监听本机。
- 网关资源隔离：模型请求与记忆/健康检查使用独立 HTTP 连接池；模型上游有每进程并发上限，超载时短暂等待后返回标准 429 + Retry-After，SSE 流在结束/断开/超时后释放并发槽。
- 可观测性：4010 网关提供需要 API Hub key 的 Prometheus `/metrics`，只暴露低基数聚合指标，不记录 prompt、completion、密钥或原始 URL。
- Windows 用户数据与程序文件分离：provider `.env`、生成的 LiteLLM 配置、Kurolace 模型与缓存放在 `%APPDATA%\\APIHub`；SQLite 记忆库使用 Docker 持久卷。
- 网页回答保护（桌面 Chromium 扩展）：本地 DOM 增量捕获和版本留存，支持 ChatGPT、Claude、Gemini、DeepSeek、Grok；无 Cookie/Token 读取、无网络上传。Android 提供用户主动的系统分享文本接收，不宣称后台自动抓取其他 App。

## 快速开始

Windows 按 `docs/QUICKSTART-WINDOWS.md` 配置。首次运行 `scripts/start.ps1` 会自动生成 API Hub client key、LiteLLM 管理密钥和记忆服务密钥；启动后打开 `http://127.0.0.1:8080` 管理 API 网关。需要 Docker Desktop，以及至少一个兼容 API 的服务商密钥；也可以只启用本地 Ollama 模型。

Android APK 用于远程管理和测试已运行的 API Hub 网关。手机连接 Windows 网关时，填写电脑局域网管理地址和 API Hub client key；Android 本机独立运行网页会话转 API 服务尚未实现。

- 直接 LiteLLM API（仅本机管理/调试，需要 `LITELLM_MASTER_KEY`）：`http://127.0.0.1:4000/v1`
- 带记忆 API：`http://127.0.0.1:4010/v1`
- 记忆管理原始 API：`http://127.0.0.1:8010`（使用 `.env` 中的 `MEMORY_API_KEY`；UI 通过网关使用 API Hub key）

## 重要边界

OpenAI 兼容只代表接口协议相近，不代表模型能力完全相同。工具调用、图片、音频、结构化输出、上下文长度、可用性和限额由具体上游决定。免费额度由服务商控制，本项目不绕过限制，也不承诺无限免费。

记忆增强会把检索到的记忆片段发送给当前选择的模型服务商；不要把密码、Cookie、恢复码或 API 密钥写入记忆。敏感对话可关闭 UI 的“记忆召回”开关。Android Keystore 仅保护 API 密钥；聊天记录和本机记忆当前未做内容级加密。Windows SQLite 记忆数据库也未做静态加密。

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
