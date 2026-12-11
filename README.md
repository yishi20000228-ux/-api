> **迁移说明（独立网页会话运行时重构中）**：当前 main 分支仍是 LiteLLM + Docker + API Key 上游架构，Android APK 仍是远程客户端，**不符合最终产品目标**。目标版本必须让 Windows 与 Android 各自独立登录 AI 官方网页、各自运行本机 API 服务；不要求用户填写上游 API Key，也不依赖另一台设备。当前重构验收标准见 [独立运行时设计](docs/INDEPENDENT-RUNTIMES.md)。在 Windows 与 Android 的真实网页登录、JSON、SSE 端到端验收通过前，不发布为完成版。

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
- 简洁中文 Web UI / PWA：对话、模型切换、记忆召回/用户发言自动保存、记忆搜索/编辑/导出/删除、连接检测；Windows 可通过 Edge 安装，Android 提供 Capacitor APK 客户端。UI 默认将 API Hub 密钥保存在当前浏览器会话；用户可主动勾选长期记住后写入本机 localStorage。记忆服务密钥留在 Docker 内部，不暴露给浏览器。
- Android APK：GitHub Actions 自动构建 debug APK；APK 是连接 Windows/服务器后端的客户端，不在手机本机运行 Docker 服务。手机与后端主机需在可信局域网内，Android 设置页填写服务地址。若其他 Android 客户端需直接调用 API，可单独启用 `API_BIND_ADDRESS=0.0.0.0`，默认仍只监听本机。
- Docker Compose：独立启动 UI、API、记忆服务和聊天网关，默认仅监听本机。
- 网关资源隔离：模型请求与记忆/健康检查使用独立 HTTP 连接池；模型上游有每进程并发上限，超载时短暂等待后返回标准 429 + Retry-After，SSE 流在结束/断开/超时后释放并发槽。
- 可观测性：4010 网关提供需要 API Hub key 的 Prometheus `/metrics`，只暴露低基数聚合指标，不记录 prompt、completion、密钥或原始 URL。

## 快速开始

按 `docs/QUICKSTART-WINDOWS.md` 配置。首次运行 `scripts/start.ps1` 会自动生成 API Hub 客户端密钥、LiteLLM 管理密钥和记忆服务密钥；只把打印出的 API Hub key 填入 UI、Android 和 4010 端口客户端。启动后打开 `http://127.0.0.1:8080` 使用图形界面。需要 Docker Desktop，以及至少一个兼容 API 的服务商密钥；也可以只启用本地 Ollama 模型（默认 qwen2.5:3b，需要下载模型权重）。

- 直接 LiteLLM API（仅本机管理/调试，需要 `LITELLM_MASTER_KEY`）：`http://127.0.0.1:4000/v1`
- 带记忆 API：`http://127.0.0.1:4010/v1`
- 记忆管理原始 API：`http://127.0.0.1:8010`（使用 `.env` 中的 `MEMORY_API_KEY`；UI 通过网关使用 API Hub key）

## 重要边界

OpenAI 兼容只代表接口协议相近，不代表模型能力完全相同。工具调用、图片、音频、结构化输出、上下文长度、可用性和限额由具体上游决定。免费额度由服务商控制，本项目不绕过限制，也不承诺无限免费。

4010 会把检索到的记忆片段发送给当前选择的模型服务商；不要把密码、Cookie、恢复码或 API 密钥写入记忆。敏感对话可关闭 UI 的“记忆召回”开关，或在 4010 请求中发送 `X-Memory-Recall: false`；不需要把 LiteLLM 管理密钥交给客户端。SQLite 记忆数据库目前未做静态加密。

## 参考项目

- LiteLLM：https://github.com/BerriAI/litellm
- Ollama：https://github.com/ollama/ollama
- Kurolace memory models：https://github.com/bxbyfy-hash/kurolace-memory-models
- PDiTO LLM Gateway（SSE / request tracing design reference）：https://github.com/PDiTO/llm-gateway
- tanxena llmgw（streaming reliability design reference）：https://github.com/tanxena/llmgw
- Bifrost（独立连接池、keep-alive 与上游负载控制参考）：https://github.com/maximhq/bifrost
- Rhed-Dev/llm-inference-gateway（有界并发、SSE 生命周期、故障隔离设计参考）：https://github.com/Rhed-Dev/llm-inference-gateway

本地低负载压测：`python scripts/benchmark_gateway.py --model <模型别名> --requests 10 --concurrency 2`，测 p50/p95/p99、流式 TTFT、吞吐和状态码；实际模型请求可能产生费用。要做开环到达率测试，可安装 k6 后运行 `k6 run loadtest/gateway-open-loop.js`，先从 1–2 req/s 开始。

第三方组件保留各自许可证。本项目代码采用 MIT License。
