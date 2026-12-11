"""Registry of official free-chat products under evaluation.

Entries are discovery records only. No private website endpoint, browser session,
or developer API is treated as an approved free-chat transport.
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any

# Unknown is represented explicitly; never infer that a website offers a stable
# headless API merely because its consumer chat UI is publicly reachable.
_CANDIDATES: tuple[dict[str, Any], ...] = (
    {"id": "chatgpt", "name": "ChatGPT", "region": "global", "website": "https://chatgpt.com"},
    {"id": "claude", "name": "Claude", "region": "global", "website": "https://claude.ai"},
    {"id": "gemini", "name": "Gemini", "region": "global", "website": "https://gemini.google.com"},
    {"id": "grok", "name": "Grok", "region": "global", "website": "https://grok.com"},
    {"id": "perplexity", "name": "Perplexity", "region": "global", "website": "https://www.perplexity.ai"},
    {"id": "copilot", "name": "Microsoft Copilot", "region": "global", "website": "https://copilot.microsoft.com"},
    {"id": "mistral-le-chat", "name": "Mistral Le Chat", "region": "global", "website": "https://chat.mistral.ai"},
    {"id": "meta-ai", "name": "Meta AI", "region": "global", "website": "https://www.meta.ai"},
    {"id": "deepseek", "name": "DeepSeek", "region": "china", "website": "https://chat.deepseek.com"},
    {"id": "doubao", "name": "豆包", "region": "china", "website": "https://www.doubao.com"},
    {"id": "kimi", "name": "Kimi", "region": "china", "website": "https://www.kimi.com"},
    {"id": "qwen", "name": "通义千问", "region": "china", "website": "https://www.qianwen.com"},
    {"id": "zhipu", "name": "智谱清言", "region": "china", "website": "https://chatglm.cn"},
    {"id": "yuanbao", "name": "腾讯元宝", "region": "china", "website": "https://yuanbao.tencent.com"},
    {"id": "xinghuo", "name": "讯飞星火", "region": "china", "website": "https://xinghuo.xfyun.cn"},
    {"id": "wenxiaoyan", "name": "文小言", "region": "china", "website": "https://yiyan.baidu.com"},
)

_DEFAULT_EVIDENCE: dict[str, Any] = {
    "product_type": "consumer_web_chat",
    "status": "research_required",
    "access_method": "unknown",
    "auth_required": None,
    "session_dependent": None,
    "headless_supported": None,
    "free_tier_verified": False,
    "verification": "not_verified",
    "notes": "Candidate only. No authorized headless transport has been verified.",
}


def list_free_chat_candidates() -> list[dict[str, Any]]:
    """Return isolated records so callers cannot mutate the process registry."""
    return [dict(provider, **deepcopy(_DEFAULT_EVIDENCE)) for provider in _CANDIDATES]
