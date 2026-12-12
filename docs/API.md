# REST API

## Base URL 与认证

默认地址：`http://127.0.0.1:4010`

模型 API 使用 API Client Key：

```http
Authorization: Bearer <API_HUB_KEY>
```

WebUI 管理 API 使用独立的管理员会话 Cookie。管理密码不等于 API Client Key。

## 模型接口

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | 无 | Gateway、LiteLLM、Memory 健康状态 |
| GET | `/v1/models` | Bearer API Key | 获取实际模型列表 |
| POST | `/v1/chat/completions` | Bearer API Key | OpenAI 兼容聊天补全 |
| GET/POST/PUT/PATCH/DELETE | `/v1/{path}` | Bearer API Key | 代理 LiteLLM API |
| GET/POST/PUT/PATCH/DELETE | `/memory/{path}` | Bearer API Key | 代理可选 Memory API |
| GET | `/metrics` | Bearer API Key | Prometheus 指标 |

### Chat Completions

```http
POST /v1/chat/completions
Authorization: Bearer <API_HUB_KEY>
Content-Type: application/json
```

```json
{
  "model": "实际模型 ID",
  "messages": [
    { "role": "user", "content": "Hello" }
  ],
  "stream": true
}
```

上游响应由 LiteLLM 实际生成。上游没有配置对应模型或不可用时，网关返回明确错误，不返回模拟结果。

## WebUI 管理认证

管理接口前缀：`/admin/auth`。浏览器使用同源 Cookie 会话；管理会话与模型 API Key 完全分离。

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/auth/status` | 检查是否已登录及密码是否到期 |
| POST | `/admin/auth/login` | 密码登录，成功后建立 HttpOnly 会话 |
| GET | `/admin/auth/me` | 查询当前管理员与密码年龄 |
| POST | `/admin/auth/rotate` | 主动轮换密码 |
| POST | `/admin/auth/logout` | 注销当前会话 |

写操作必须同时携带 `api_hub_admin` 会话 Cookie、`api_hub_csrf` Cookie 和匹配的 `X-CSRF-Token` 请求头。Cookie 使用 HttpOnly（会话 Cookie）、SameSite=Strict；HTTPS 请求启用 Secure。

### 首次启动

网关第一次启动时生成随机管理员密码，scrypt 哈希写入 SQLite，明文只保存到数据卷中的 `/data/admin-bootstrap.txt`，文件权限为 `0600`。通过以下命令读取：

```bash
docker compose exec chat-gateway cat /data/admin-bootstrap.txt
```

首次成功登录后，服务会自动删除该明文文件。

### 自动密码轮换

密码有效期为 90 天。到期后，管理员下一次成功登录时服务自动生成高熵新密码，清除旧管理会话，并在该次登录响应中返回一次明文新密码。控制台会立即显示该密码，必须先妥善保存。也可以在控制台主动设置至少 14 位的新密码。

轮换的是 WebUI 管理密码，不是 API Client Key。API Client Key 继续由服务端配置管理。

## 其他约定

- 未知路由返回 OpenAI 风格 JSON 错误。
- 请求体大小、上游并发、队列等待、连接/读取超时均由环境变量控制。
- SSE 由网关透传，并添加 `X-Request-ID`。
- 记忆检索默认关闭；调用方显式设置 `X-Memory-Recall: true` 才会注入相关记忆。
- 记忆写入默认关闭；调用方显式设置 `X-Memory-Capture: true` 才会尝试保存用户轮次。
