from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = Path(os.getenv("API_HUB_ENV_FILE", ROOT / ".env"))
DATA_DIR = Path(os.getenv("API_HUB_DATA_DIR", ROOT))
OUTPUT = DATA_DIR / "litellm.generated.yaml" if os.getenv("API_HUB_DATA_DIR") else ROOT / "config" / "litellm.generated.yaml"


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
    return json.dumps(value, ensure_ascii=False)


def main() -> int:
    load_env_file()
    master_key = os.getenv("LITELLM_MASTER_KEY", "").strip()
    if not master_key or master_key.startswith("sk-change"):
        print("LITELLM_MASTER_KEY is missing or still a placeholder in .env.", file=sys.stderr)
        return 2

    lines = [
        "# Generated from standalone provider settings in .env.",
        "# Do not edit by hand; run scripts/start.ps1 to refresh.",
        "model_list:",
    ]
    count = 0
    for index in range(1, 9):
        prefix = f"PROVIDER_{index}_"
        base_url = os.getenv(prefix + "BASE_URL", "").strip().rstrip("/")
        api_key = os.getenv(prefix + "API_KEY", "").strip()
        model = os.getenv(prefix + "MODEL", "").strip()
        alias = os.getenv(prefix + "ALIAS", "").strip() or f"provider-{index}"
        if not any((base_url, api_key, model)):
            continue
        if not (base_url and api_key and model):
            print(f"{prefix}BASE_URL, {prefix}API_KEY and {prefix}MODEL must all be set together.", file=sys.stderr)
            return 3
        lines.extend([
            f"  - model_name: {yaml_string(alias)}",
            "    litellm_params:",
            f"      model: {yaml_string('openai/' + model)}",
            f"      api_base: {yaml_string(base_url)}",
            f"      api_key: os.environ/{prefix}API_KEY",
            "      timeout: 180",
        ])
        count += 1

    # Discover the real, currently authorized model IDs from Token-Free Gateway.
    # An explicit TFG_MODELS list may restrict exposure; empty means auto-discover.
    tfg_base_url = os.getenv("TFG_BASE_URL", "http://host.docker.internal:3456/v1").strip().rstrip("/")
    tfg_api_key = os.getenv("TFG_API_KEY", "").strip()
    tfg_enabled = os.getenv("TFG_ENABLED", "false").strip().lower() in {"1", "true", "yes"}
    configured_models = [item.strip() for item in os.getenv("TFG_MODELS", "").split(",") if item.strip()]
    tfg_models: list[str] = []
    if tfg_enabled:
        headers = {"Accept": "application/json"}
        if tfg_api_key:
            headers["Authorization"] = f"Bearer {tfg_api_key}"
        parsed_tfg_url = urllib.parse.urlparse(tfg_base_url)
        if parsed_tfg_url.scheme not in {"http", "https"} or not parsed_tfg_url.netloc:
            print("TFG_BASE_URL must be an absolute http:// or https:// URL.", file=sys.stderr)
            return 5
        request = urllib.request.Request(f"{tfg_base_url}/models", headers=headers)
        try:
            # nosec B310: TFG_BASE_URL is explicitly restricted to HTTP(S) above.
            with urllib.request.urlopen(request, timeout=8) as response:  # nosec B310
                model_payload = json.loads(response.read().decode("utf-8"))
            discovered = model_payload.get("data", []) if isinstance(model_payload, dict) else []
            available = {
                item.get("id") for item in discovered
                if isinstance(item, dict) and isinstance(item.get("id"), str) and item.get("id")
            }
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            print(f"Token-Free Gateway model discovery failed: {type(exc).__name__}: {exc}", file=sys.stderr)
            return 5
        tfg_models = configured_models or sorted(available)
        missing = [model_id for model_id in tfg_models if model_id not in available]
        if missing:
            print("These TFG_MODELS are not currently authorized/available: " + ", ".join(missing), file=sys.stderr)
            return 5
    elif configured_models or tfg_api_key:
        print("Set TFG_ENABLED=true to enable Token-Free Gateway model discovery.", file=sys.stderr)
        return 5

    aliases: set[str] = set()
    for model_id in tfg_models:
        alias = "web-" + "".join(ch if ch.isalnum() or ch in "-_." else "-" for ch in model_id)
        if alias in aliases:
            print(f"Duplicate API model alias generated for upstream model: {model_id}", file=sys.stderr)
            return 5
        aliases.add(alias)
        lines.extend([
            f"  - model_name: {yaml_string(alias)}",
            "    litellm_params:",
            f"      model: {yaml_string('openai/' + model_id)}",
            f"      api_base: {yaml_string(tfg_base_url)}",
            "      api_key: os.environ/TFG_API_KEY",
            "      timeout: 300",
        ])
        count += 1

    local_enabled = os.getenv("ENABLE_LOCAL_MODEL", "false").strip().lower() in {"1", "true", "yes"}
    if local_enabled:
        local_model = os.getenv("LOCAL_MODEL_NAME", "qwen2.5:3b").strip() or "qwen2.5:3b"
        lines.extend([
            "  - model_name: local-qwen",
            "    litellm_params:",
            f"      model: {yaml_string('ollama_chat/' + local_model)}",
            "      api_base: http://ollama:11434",
            "      timeout: 300",
        ])
        count += 1

    if count == 0:
        print("No provider configured. Add PROVIDER_n_* settings, set TFG_ENABLED=true and authorize providers in Token-Free Gateway, or enable ENABLE_LOCAL_MODEL.", file=sys.stderr)
        return 4

    lines.extend([
        "",
        "litellm_settings:",
        "  set_verbose: false",
        "  drop_params: false",
        "",
        "router_settings:",
        "  num_retries: 1",
        "  timeout: 180",
        "",
        "general_settings:",
        "  master_key: os.environ/LITELLM_MASTER_KEY",
        "",
    ])
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"Generated {count} independent model route(s) in {OUTPUT}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
