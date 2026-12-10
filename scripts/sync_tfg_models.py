from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env"
OUTPUT = ROOT / "config" / "litellm.generated.yaml"


def load_env_file() -> None:
    if not ENV_FILE.exists():
        return
    for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def yaml_string(value: str) -> str:
    # JSON strings are valid YAML double-quoted scalars.
    return json.dumps(value, ensure_ascii=False)


def main() -> int:
    load_env_file()
    base_url = os.getenv("TFG_LOCAL_BASE_URL", "http://127.0.0.1:3456/v1").rstrip("/")
    api_key = os.getenv("TFG_API_KEY", "")
    if not api_key or api_key.startswith("change-this"):
        print("TFG_API_KEY is missing or still a placeholder in .env.", file=sys.stderr)
        return 2

    headers = {"Accept": "application/json", "Authorization": f"Bearer {api_key}"}
    request = urllib.request.Request(f"{base_url}/models", headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.URLError as exc:
        print(f"Cannot reach Token-Free Gateway at {base_url}: {exc}", file=sys.stderr)
        print("Start TFG and complete webauth before syncing models.", file=sys.stderr)
        return 3
    except (ValueError, OSError) as exc:
        print(f"Could not read TFG model list: {exc}", file=sys.stderr)
        return 4

    raw_models = payload.get("data", [])
    model_ids = sorted({
        item.get("id")
        for item in raw_models
        if isinstance(item, dict) and isinstance(item.get("id"), str) and item.get("id").strip()
    })
    if not model_ids:
        print("TFG returned no models. Run token-free-gateway webauth and authorize a provider.", file=sys.stderr)
        return 5

    lines = [
        "# Generated from the locally authorized TFG /v1/models list.",
        "# Do not edit by hand; run scripts/sync_tfg_models.py to refresh.",
        "model_list:",
    ]
    for model_id in model_ids:
        lines.extend([
            f"  - model_name: {yaml_string(model_id)}",
            "    litellm_params:",
            f"      model: {yaml_string('openai/' + model_id)}",
            "      api_base: os.environ/TFG_BASE_URL",
            "      api_key: os.environ/TFG_API_KEY",
            "      timeout: 300",
        ])

    official_key = os.getenv("OPENAI_API_KEY", "").strip()
    official_model = os.getenv("OPENAI_MODEL", "").strip()
    if official_key and official_model:
        official_alias = "official-" + official_model
        lines.extend([
            f"  - model_name: {yaml_string(official_alias)}",
            "    litellm_params:",
            f"      model: {yaml_string('openai/' + official_model)}",
            "      api_key: os.environ/OPENAI_API_KEY",
            "      timeout: 300",
        ])

    custom_base = os.getenv("CUSTOM_API_BASE_URL", "").strip()
    custom_model = os.getenv("CUSTOM_API_MODEL", "").strip()
    custom_key = os.getenv("CUSTOM_API_KEY", "").strip()
    if custom_base and custom_model:
        custom_alias = os.getenv("CUSTOM_MODEL_ALIAS", "custom-openai-compatible").strip()
        lines.extend([
            f"  - model_name: {yaml_string(custom_alias)}",
            "    litellm_params:",
            f"      model: {yaml_string('openai/' + custom_model)}",
            "      api_base: os.environ/CUSTOM_API_BASE_URL",
            "      api_key: os.environ/CUSTOM_API_KEY" if custom_key else "      api_key: none",
            "      timeout: 300",
        ])

    local_enabled = os.getenv("ENABLE_LOCAL_MODEL", "false").strip().lower() in {"1", "true", "yes"}
    if local_enabled:
        lines.extend([
            "  - model_name: local-qwen",
            "    litellm_params:",
            "      model: ollama_chat/qwen2.5:7b",
            "      api_base: http://ollama:11434",
            "      timeout: 300",
        ])

    lines.extend([
        "",
        "litellm_settings:",
        "  set_verbose: false",
        "  drop_params: false",
        "",
        "router_settings:",
        "  num_retries: 1",
        "  timeout: 300",
        "",
        "general_settings:",
        "  master_key: os.environ/LITELLM_MASTER_KEY",
        "",
    ])

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"Synced {len(model_ids)} authorized TFG models into {OUTPUT.relative_to(ROOT)}.")
    for model_id in model_ids:
        print(f"  - {model_id}")
    print("The local-qwen alias is also configured; start Ollama with the local-model profile to use it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
