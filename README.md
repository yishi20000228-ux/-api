# AI API Hub · REST API Service

API Hub 是一个独立的 REST API 服务。它通过 LiteLLM 连接实际配置的模型上游，并提供 OpenAI 兼容接口；管理控制台只负责服务状态、模型列表和 API 调试。

## 服务组成

- **FastAPI Gateway**：统一认证、请求限制、并发控制、超时、SSE 转发、请求 ID 与 Prometheus 指标。
- **LiteLLM**：管理真实模型供应商与模型路由。上游 API Key 只保存在服务端环境变量或受保护配置文件中。
- **Memory Service（可选）**：独立的本地记忆检索服务；只有请求显式启用时才参与对话。
- **WebUI**：管理员密码登录、会话鉴权、密码轮换、模型检查和真实 API 请求调试。

本分支不包含 QQ、OneBot、AstrBot、SnowLuma、Linux QQ、Ubuntu/PRoot 桌面运行时或 Android 客户端代码。

## 快速部署

1. 安装 Docker Engine 与 Docker Compose。
2. 复制 `.env.example` 为 `.env`，设置 `API_HUB_KEY`、`LITELLM_MASTER_KEY`、`MEMORY_API_KEY`，三个密钥必须互不相同且使用高熵随机值。
3. 配置 `API_HUB_DATA_DIR`，并在该目录生成 `litellm.generated.yaml` 与 `models/`。
4. 执行 `docker compose up -d --build`。
5. 首次启动后，从网关数据卷读取一次性管理员初始密码：

```bash
docker compose exec chat-gateway cat /data/admin-bootstrap.txt
```

登录 WebUI 后可删除该文件。管理控制台默认位于 `http://127.0.0.1:8080`。

## 管理认证与密码轮换

- WebUI 使用独立管理员密码，不使用 API Client Key 登录。
- 首次启动自动生成高熵管理员密码，使用 scrypt 哈希保存；明文只写入权限为 `0600` 的一次性文件。
- WebUI 登录后使用 HttpOnly、SameSite=Strict 会话 Cookie，并对写操作校验 CSRF Token。
- 管理密码每 90 天自动轮换：到期后首次成功登录会生成新密码，只在该次登录响应中显示一次；其他会话全部失效。
- 管理员也可以在控制台主动轮换密码。密码轮换不会改变 API Client Key。
- 管理认证数据库保存在持久化数据卷中；不要删除数据卷，否则会重新初始化管理员账户。

## REST API

默认网关地址：`http://127.0.0.1:4010`。

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | 服务与上游健康状态 |
| GET | `/v1/models` | 获取实际可用模型 |
| POST | `/v1/chat/completions` | OpenAI 兼容对话，支持 JSON / SSE |
| GET/POST/PUT/PATCH/DELETE | `/v1/{path}` | 受认证保护的 LiteLLM API 代理 |
| GET/POST/PUT/PATCH/DELETE | `/memory/{path}` | 可选记忆服务代理 |
| GET | `/metrics` | Prometheus 指标（需 API Key） |
| GET | `/admin/auth/status` | WebUI 登录状态 |
| POST | `/admin/auth/login` | 管理员登录 |
| GET | `/admin/auth/me` | 当前管理会话 |
| POST | `/admin/auth/rotate` | 主动轮换管理密码 |
| POST | `/admin/auth/logout` | 退出管理会话 |

标准 API 使用：

```http
Authorization: Bearer <API_HUB_KEY>
```

API Client Key、WebUI 管理密码、LiteLLM master key 和 Memory service key 相互独立。不要将管理密码或内部 master key 放入第三方客户端。

## 网络安全

- 默认只绑定 `127.0.0.1`。如需局域网访问，应使用可信网络、HTTPS 反向代理和防火墙白名单。
- 不要将 API、WebUI、数据库或 Docker 管理端口直接暴露到公网。
- 不提供 CAPTCHA、MFA、限流或第三方访问控制绕过。
- 真实上游未配置或不可用时返回明确错误，不使用 mock 响应伪装成功。

## 文档

- [REST API 规范](docs/API.md)
- [架构说明](docs/ARCHITECTURE.md)
- [Windows 部署说明](docs/QUICKSTART-WINDOWS.md)
