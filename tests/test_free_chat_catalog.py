from gateway.free_chat_catalog import list_free_chat_candidates


def test_catalog_has_unique_ids_and_expected_regions():
    providers = list_free_chat_candidates()
    ids = [item["id"] for item in providers]
    assert len(providers) >= 15
    assert len(ids) == len(set(ids))
    assert {"chatgpt", "claude", "gemini", "grok", "deepseek", "doubao"} <= set(ids)
    assert all(item["region"] in {"global", "china"} for item in providers)


def test_catalog_marks_unverified_transport_explicitly():
    providers = list_free_chat_candidates()
    required = {
        "product_type", "status", "access_method", "auth_required",
        "session_dependent", "headless_supported", "free_tier_verified",
        "verification", "notes",
    }
    assert all(required <= item.keys() for item in providers)
    assert all(item["status"] == "research_required" for item in providers)
    assert all(item["access_method"] == "unknown" for item in providers)
    assert all(item["headless_supported"] is None for item in providers)
    assert all(item["free_tier_verified"] is False for item in providers)


def test_catalog_returns_defensive_copies():
    first = list_free_chat_candidates()
    first[0]["name"] = "mutated"
    first[0]["notes"] = "mutated"
    second = list_free_chat_candidates()
    assert second[0]["name"] == "ChatGPT"
    assert "Candidate only" in second[0]["notes"]


def test_free_chat_catalog_endpoint_requires_api_hub_auth(monkeypatch):
    from fastapi.testclient import TestClient
    import gateway.app as gateway

    monkeypatch.setattr(gateway, "API_HUB_KEY", "test-client-key")
    monkeypatch.setattr(gateway, "LITELLM_MASTER_KEY", "test-admin-key")
    client = TestClient(gateway.app)

    assert client.get("/free-chat/providers").status_code == 401
    response = client.get(
        "/free-chat/providers",
        headers={"Authorization": "Bearer test-client-key"},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["scope"] == "official_free-chat-only"
    assert any(item["id"] == "doubao" for item in payload["providers"])
