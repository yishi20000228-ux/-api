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

def test_free_chat_catalog_endpoint_requires_api_hub_auth(monkeypatch):
    from fastapi.testclient import TestClient
    import gateway.app as gateway

    monkeypatch.setattr(gateway, "API_HUB_KEY", "test-client-key")
    monkeypatch.setattr(gateway, "LITELLM_MASTER_KEY", "test-admin-key")
    client = TestClient(gateway.app)

    denied = client.get("/free-chat/providers")
    assert denied.status_code == 401

    response = client.get(
        "/free-chat/providers",
        headers={"Authorization": "Bearer test-client-key"},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["scope"] == "official_free-chat-only"
    assert any(item["id"] == "doubao" for item in payload["providers"])
