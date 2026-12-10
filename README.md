# AI API Hub

一个独立运行的统一 AI API 与长期记忆软件，目标设备为 Windows + Android。

它不依赖用户电脑上已有的 Token-Free Gateway、Edge 登录态、OCS、3456/8070/8081 等本地服务。模型通过用户单独配置的官方/兼容 API 接入，也可以选择运行独立的本地 Ollama 模型。

## 当前实现

- LiteLLM Proxy：统一 OpenAI 兼容 API 路由。
- 独立 Provider 配置：最多配置 8 个 OpenAI-compatible API 上游，凭证保存在本机 `.env`。
- Ollama：可选本地推理服务，独立 Docker 容器。
- Memory service：独立 SQLite + FTS5 记忆存储，支持鉴权、单条读取、写入、搜索、导出和删除。
- Kurolace：首次启动自动下载上游 INT8 ONNX 粗排与精排模型，逐个核验 GitHub Release 发布的 SHA-256；下载失败时自动退回 FTS5/关键词检索。
- Memory-aware chat gateway：检索相关记忆并注入 Chat Completions 上下文；直接 API 仍保留。UI 可单独选择是否自动保存用户发言（默认关闭），只对成功的非流式对话启用。
- 简洁中文 Web UI / PWA：对话、模型切换、记忆召回/用户发言自动保存、记忆搜索/编辑/导出/删除、连接检测；Windows 可通过 Edge 安装，Android 提供 Capacitor APK。
- 本机 JSON 备份与恢复：单个 versioned JSON 文件，包含聊天、记忆和普通设置；API Key、Token、密钥不进入备份；导入前校验，网关记忆恢复使用 SQLite 原子事务。Android 可使用系统分享面板导出。
- Android 独立模式：默认直连用户配置的 OpenAI-compatible 模型服务；聊天记录与记忆保存在手机本机，不依赖 Windows、服务器或同一 Wi-Fi。API 密钥通过 Android Keystore 的 AES-GCM 加密存储；安全存储插件不可用时拒绝降级到明文存储。
- Windows 独立模式：保留 Docker Compose 本地服务（LiteLLM、聊天网关、SQLite 记忆、UI），电脑关闭后不影响手机端；手机关闭也不影响电脑端。跨设备同步默认关闭。
- Android 也可切换到 API Hub 网关模式，连接用户自行部署的服务器。独立直连模式需要服务商提供 OpenAI-compatible API，并允许 WebView/浏览器跨域访问；是否支持流式响应由上游服务商决定。
- Web 浏览器中的 API 密钥仅保存在当前会话；Android 使用系统 Keystore。聊天记录和本机记忆保存在应用本地存储，当前未做内容级加密。记忆服务密钥仍留在 Docker 内部，不暴露给客户端。
- Docker Compose：独立启动 UI、API、记忆服务和聊天网关，默认仅监听本机。
- 网关资源隔离：模型请求与记忆/健康检查使用独立 HTTP 连接池；模型上游有每进程并发上限，超载时短暂等待后返回标准 429 + Retry-After，SSE 流在结束/断开/超时后释放并发槽。
- 可观测性：4010 网关提供需要 API Hub key 的 Prometheus `/metrics`，只暴露低基数聚合指标，不记录 prompt、completion、密钥或原始 URL。
- Windows 用户数据与程序文件分离：provider `.env`、生成的 LiteLLM 配置、Kurolace 模型与缓存放在 `%APPDATA%\\APIHub`；SQLite 记忆库使用 Docker 持久卷。
- 网页回答保护（桌面 Chromium 扩展）：本地 DOM 增量捕获和版本留存，支持 ChatGPT、Claude、Gemini、DeepSeek、Grok；无 Cookie/Token 读取、无网络上传。Android 提供用户主动的系统分享文本接收，不宣称后台自动抓取其他 App。

- 官方免费对话平台候选目录：独立于付费/开发者 API 配置，首批登记 ChatGPT、Claude、Gemini、Grok、Perplexity、Copilot、Mistral Le Chat、Meta AI、DeepSeek、豆包、Kimi、通义千问、智谱清言、小米 MiMo、腾讯元宝、讯飞星火和文小言；目录状态为候选，不代表已完成连通或免费额度验证。\n\n## 快速开始

Windows 按 `docs/QUICKSTART-WINDOWS.md` 配置。首次运行 `scripts/start.ps1` 会自动生成 API Hub 客户端密钥、LiteLLM 管理密钥和记忆服务密钥；启动后打开 `http://127.0.0.1:8080` 使用图形界面。需要 Docker Desktop，以及至少一个兼容 API 的服务商密钥；也可以只启用本地 Ollama 模型（默认 qwen2.5:3b，需要下载模型权重）。

Android 独立模式安装和配置见 `docs/QUICKSTART-ANDROID.md`。手机只需安装 APK、填写模型服务商地址/模型名/API 密钥即可，不需要先启动电脑端 API Hub。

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

免费对话接入边界与候选平台清单见 `docs/FREE-CHAT-PROVIDERS.md`。\n\n本地低负载压测：`python scripts/benchmark_gateway.py --model <模型别名> --requests 10 --concurrency 2`，测 p50/p95/p99、流式 TTFT、吞吐和状态码；实际模型请求可能产生费用。要做开环到达率测试，可安装 k6 后运行 `k6 run loadtest/gateway-open-loop.js`，先从 1–2 req/s 开始。

第三方组件保留各自许可证。本项目代码采用 MIT License。
