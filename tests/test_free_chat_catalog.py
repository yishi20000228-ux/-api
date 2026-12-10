from gateway.free_chat_catalog import list_free_chat_candidates


def test_free_chat_catalog_is_broad_and_includes_doubao():
    providers = list_free_chat_candidates()
    ids = {item["id"] for item in providers}
    assert len(providers) >= 15
    assert {"chatgpt", "claude", "gemini", "grok", "deepseek", "doubao"} <= ids


def test_free_chat_catalog_is_metadata_only_and_defensively_copied():
    first = list_free_chat_candidates()
    first[0]["name"] = "mutated"
    second = list_free_chat_candidates()
    assert second[0]["name"] == "ChatGPT"
    assert all(item["status"] == "candidate" for item in second)
