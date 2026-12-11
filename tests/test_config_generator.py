import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
import generate_config


def test_generate_provider_and_local_routes(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "LITELLM_MASTER_KEY=local-test-master-key\n"
        "PROVIDER_1_ALIAS=deepseek-chat\n"
        "PROVIDER_1_BASE_URL=https://api.example.invalid/v1\n"
        "PROVIDER_1_API_KEY=provider-secret\n"
        "PROVIDER_1_MODEL=deepseek-chat\n"
        "ENABLE_LOCAL_MODEL=true\n"
        "LOCAL_MODEL_NAME=qwen2.5:3b\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(generate_config, "ROOT", tmp_path)
    monkeypatch.setattr(generate_config, "ENV_FILE", env_file)
    monkeypatch.setattr(generate_config, "OUTPUT", tmp_path / "config" / "generated.yaml")
    for name in (
        "LITELLM_MASTER_KEY", "PROVIDER_1_ALIAS", "PROVIDER_1_BASE_URL",
        "PROVIDER_1_API_KEY", "PROVIDER_1_MODEL", "ENABLE_LOCAL_MODEL", "LOCAL_MODEL_NAME",
    ):
        monkeypatch.delenv(name, raising=False)

    assert generate_config.main() == 0
    output = (tmp_path / "config" / "generated.yaml").read_text(encoding="utf-8")
    assert "deepseek-chat" in output
    assert "openai/deepseek-chat" in output
    assert "ollama_chat/qwen2.5:3b" in output
    assert "os.environ/PROVIDER_1_API_KEY" in output


def test_generator_rejects_partial_provider_config(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "LITELLM_MASTER_KEY=local-test-master-key\n"
        "PROVIDER_1_BASE_URL=https://api.example.invalid/v1\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(generate_config, "ROOT", tmp_path)
    monkeypatch.setattr(generate_config, "ENV_FILE", env_file)
    monkeypatch.setattr(generate_config, "OUTPUT", tmp_path / "config" / "generated.yaml")
    for name in ("LITELLM_MASTER_KEY", "PROVIDER_1_BASE_URL", "PROVIDER_1_API_KEY", "PROVIDER_1_MODEL"):
        monkeypatch.delenv(name, raising=False)

    assert generate_config.main() == 3


def test_ui_proxy_maps_public_prefixes_to_service_api_paths():
    root = Path(__file__).parents[1]
    config = (root / "ui" / "nginx.conf").read_text(encoding="utf-8")
    assert "location /api/" in config
    assert "proxy_pass http://chat-gateway:4010/;" in config
    assert "location /direct/" not in config
    assert "proxy_pass http://litellm:4000/;" not in config
    assert "client_max_body_size 10m;" in config
    assert "proxy_read_timeout 360s;" in config
    assert "connect-src 'self'" in config
    assert "Access-Control-Allow-Origin $http_origin" not in config
    assert 'map $http_origin $cors_origin' in config
    assert '"http://localhost" $http_origin;' in config
    assert "X-Memory-Recall" in config
    assert "location /memory/" in config
    assert "proxy_pass http://chat-gateway:4010/memory/;" in config

    app_js = (root / "ui" / "app.js").read_text(encoding="utf-8")
    index_html = (root / "ui" / "index.html").read_text(encoding="utf-8")
    assert "const secureStore = () => window.Capacitor?.Plugins?.SecureStorage" in app_js
    assert "await secureStore().set({ key: KEY_NAME, value })" in app_js
    assert "localStorage.setItem(KEY_NAME" not in app_js
    assert "const apiKey = () => runtimeKey || sessionStorage.getItem(KEY_NAME) || \"\"" in app_js
    assert 'apiEndpoint("/api/v1/chat/completions")' in app_js
    assert 'apiEndpoint("/api/v1/models")' in app_js
    assert 'id="request-json"' in index_html
    assert 'id="send-test"' in index_html
    assert 'id="copy-curl"' in index_html
    assert 'id="page-chat"' not in index_html
    assert 'id="chat-form"' not in index_html
    assert 'data-page="chat"' not in index_html
    assert "api-hub-messages" not in app_js
    assert "messages" in app_js  # OpenAI Chat Completions request payload only

def test_generator_discovers_live_tfg_models_and_builds_api_routes(tmp_path, monkeypatch):
    import json

    env_file = tmp_path / ".env"
    env_file.write_text(
        "LITELLM_MASTER_KEY=local-test-master-key\n"
        "TFG_ENABLED=true\n"
        "TFG_API_KEY=local-tfg-key\n"
        "TFG_BASE_URL=http://127.0.0.1:3456/v1\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(generate_config, "ROOT", tmp_path)
    monkeypatch.setattr(generate_config, "ENV_FILE", env_file)
    monkeypatch.setattr(generate_config, "OUTPUT", tmp_path / "config" / "generated.yaml")
    for name in ("LITELLM_MASTER_KEY", "TFG_ENABLED", "TFG_API_KEY", "TFG_BASE_URL", "TFG_MODELS"):
        monkeypatch.delenv(name, raising=False)

    class FakeResponse:
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def read(self):
            return json.dumps({"object": "list", "data": [
                {"id": "deepseek-chat"}, {"id": "claude-sonnet-4-20250514"}
            ]}).encode()

    def fake_urlopen(request, timeout):
        assert request.full_url == "http://127.0.0.1:3456/v1/models"
        assert request.get_header("Authorization") == "Bearer local-tfg-key"
        return FakeResponse()

    monkeypatch.setattr(generate_config.urllib.request, "urlopen", fake_urlopen)
    assert generate_config.main() == 0
    output = (tmp_path / "config" / "generated.yaml").read_text(encoding="utf-8")
    assert 'model_name: "web-claude-sonnet-4-20250514"' in output
    assert 'model_name: "web-deepseek-chat"' in output
    assert 'model: "openai/deepseek-chat"' in output
    assert "os.environ/TFG_API_KEY" in output


def test_generator_rejects_tfg_when_not_ready(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "LITELLM_MASTER_KEY=local-test-master-key\n"
        "TFG_ENABLED=true\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(generate_config, "ROOT", tmp_path)
    monkeypatch.setattr(generate_config, "ENV_FILE", env_file)
    monkeypatch.setattr(generate_config, "OUTPUT", tmp_path / "config" / "generated.yaml")
    for name in ("LITELLM_MASTER_KEY", "TFG_ENABLED", "TFG_API_KEY", "TFG_MODELS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(generate_config.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(TimeoutError()))
    assert generate_config.main() == 5


def test_generator_rejects_non_http_tfg_url(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "LITELLM_MASTER_KEY=local-test-master-key\n"
        "TFG_ENABLED=true\n"
        "TFG_API_KEY=local-tfg-key\n"
        "TFG_BASE_URL=file:///tmp/unsafe\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(generate_config, "ROOT", tmp_path)
    monkeypatch.setattr(generate_config, "ENV_FILE", env_file)
    monkeypatch.setattr(generate_config, "OUTPUT", tmp_path / "config" / "generated.yaml")
    for name in ("LITELLM_MASTER_KEY", "TFG_ENABLED", "TFG_API_KEY", "TFG_BASE_URL", "TFG_MODELS"):
        monkeypatch.delenv(name, raising=False)

    def unexpected_urlopen(*args, **kwargs):
        raise AssertionError("URL open must not be called for a non-HTTP scheme")

    monkeypatch.setattr(generate_config.urllib.request, "urlopen", unexpected_urlopen)
    assert generate_config.main() == 5
