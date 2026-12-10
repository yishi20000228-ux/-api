# AI API Hub

一个以本地优先为原则、面向 Windows + Android 的统一 AI API 与长期记忆项目。

目标不是伪装成某家官方 API，而是把多个真实上游统一成一个 OpenAI 兼容入口，同时明确区分网页会话、本地推理和官方 API 的能力边界。

## 当前实现

- LiteLLM Proxy：统一模型入口，提供 OpenAI 兼容路由、重试和后续扩展能力。
- 动态模型发现：启动时读取 TFG 的 /v1/models，只把当前授权的模型注册到统一 API。
- Token-Free Gateway：可选网页会话上游，在 Windows 本机通过 Chrome 授权；LiteLLM 代理到它。
- Ollama：可选本地推理备用模型。
- 可选真实官方 API 或任意 OpenAI 兼容服务：配置自己的密钥和模型名后，启动脚本会生成对应路由。
- Memory service：独立 SQLite + FTS5 记忆存储，支持鉴权、单条读取、写入、搜索、导出和删除。
- Memory-aware chat gateway：可选的 OpenAI 兼容代理，检索相关记忆并注入聊天上下文；原始 LiteLLM 入口保持不变。
- Docker Compose：启动 LiteLLM 与记忆服务；默认只监听本机地址。

## 快速开始

请按 docs/QUICKSTART-WINDOWS.md 操作。先复制 .env.example 为 .env，为三个服务密钥分别生成强随机值，再启动 TFG 和 Docker Compose。

API 地址：http://127.0.0.1:4000/v1
带记忆检索的 API：http://127.0.0.1:4010/v1
记忆服务：http://127.0.0.1:8010

## 项目参考

- LiteLLM：https://github.com/BerriAI/litellm
- Token-Free Gateway：https://github.com/andeya/token-free-gateway
- Ollama：https://github.com/ollama/ollama
- Mem0：https://github.com/mem0ai/mem0

Kurolace 已作为可选本地语义记忆引擎接入：使用其 ONNX Bi-Encoder 召回候选记忆，再用 Tiny Cross-Encoder 重排。模型权重需单独下载，不会提交到本仓库；未安装权重时，记忆服务自动退回 SQLite FTS/中文子串检索。

## 重要边界

OpenAI 兼容只代表接口协议相近，不代表模型能力完全相同。工具调用、图片、音频、结构化输出、上下文长度、可用性和限额由具体上游决定。网页端会话不是官方 API，也不保证无限额度或长期稳定。项目不会尝试绕过服务商限制。

当前 4010 记忆网关会在每次聊天前检索相关记忆，并将其作为受限的参考上下文注入；4000 仍是未注入记忆的原始 LiteLLM 入口。自动从聊天中提取新记忆、Android 独立客户端和加密同步仍是后续里程碑。当前记忆检索优先使用 Kurolace 本地语义召回与重排；模型文件缺失或推理失败时退回 FTS5/中文子串检索。

## 安全原则

- 不提交 .env、浏览器 Cookie 或会话令牌。
- 当前 SQLite 记忆文件尚未做字段级加密；建议启用 Windows BitLocker/设备磁盘加密，不要存储密码、恢复码或 API 密钥。
- API 密钥必须分开设置。
- 4010 会把检索到的记忆内容发送给当前选择的上游模型；不要存储密码、Cookie、恢复码或其他不愿交给该模型提供方的数据。敏感对话可改用不注入记忆的 4000 入口。
- 默认仅本机访问，不把 Chrome CDP、TFG 或记忆服务暴露到公网。
- 允许用户导出和删除自己的长期记忆。

本项目代码采用 MIT License。第三方依赖保留其各自许可证。
