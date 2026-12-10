"""Registry of candidate official free-chat services.

This is a discovery catalogue, not a claim that each provider exposes a public API.
Only providers with an authorized, supported transport should be enabled for requests.
"""

from __future__ import annotations

from typing import Any

_CANDIDATES: tuple[dict[str, Any], ...] = (
    {"id": "chatgpt", "name": "ChatGPT", "region": "global", "website": "https://chatgpt.com", "status": "candidate"},
    {"id": "claude", "name": "Claude", "region": "global", "website": "https://claude.ai", "status": "candidate"},
    {"id": "gemini", "name": "Gemini", "region": "global", "website": "https://gemini.google.com", "status": "candidate"},
    {"id": "grok", "name": "Grok", "region": "global", "website": "https://grok.com", "status": "candidate"},
    {"id": "perplexity", "name": "Perplexity", "region": "global", "website": "https://www.perplexity.ai", "status": "candidate"},
    {"id": "copilot", "name": "Microsoft Copilot", "region": "global", "website": "https://copilot.microsoft.com", "status": "candidate"},
    {"id": "mistral-le-chat", "name": "Mistral Le Chat", "region": "global", "website": "https://chat.mistral.ai", "status": "candidate"},
    {"id": "meta-ai", "name": "Meta AI", "region": "global", "website": "https://www.meta.ai", "status": "candidate"},
    {"id": "deepseek", "name": "DeepSeek", "region": "china", "website": "https://chat.deepseek.com", "status": "candidate"},
    {"id": "doubao", "name": "豆包", "region": "china", "website": "https://www.doubao.com", "status": "candidate"},
    {"id": "kimi", "name": "Kimi", "region": "china", "website": "https://www.kimi.com", "status": "candidate"},
    {"id": "qwen", "name": "通义千问", "region": "china", "website": "https://www.qianwen.com", "status": "candidate"},
    {"id": "zhipu", "name": "智谱清言", "region": "china", "website": "https://chatglm.cn", "status": "candidate"},
    {"id": "xiaomi-mimo", "name": "小米 MiMo", "region": "china", "website": "https://mimo.xiaomi.com", "status": "candidate"},
    {"id": "yuanbao", "name": "腾讯元宝", "region": "china", "website": "https://yuanbao.tencent.com", "status": "candidate"},
    {"id": "xinghuo", "name": "讯飞星火", "region": "china", "website": "https://xinghuo.xfyun.cn", "status": "candidate"},
    {"id": "wenxiaoyan", "name": "文小言", "region": "china", "website": "https://yiyan.baidu.com", "status": "candidate"},
)


def list_free_chat_candidates() -> list[dict[str, Any]]:
    """Return defensive copies so callers cannot mutate the process registry."""
    return [dict(provider) for provider in _CANDIDATES]
