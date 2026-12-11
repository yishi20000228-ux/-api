from __future__ import annotations

import hashlib
import os
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
MODEL_ROOT = Path(os.getenv("API_HUB_DATA_DIR", ROOT)) / "models"
ASSETS = {
    "kurolace-embed-base-zh-v1": {
        "url": "https://github.com/bxybfy-hash/kurolace-memory-models/releases/download/v1.0.0/kurolace-embed-base-zh-v1-onnx-int8.zip",
        "sha256": "ed6753619e8f007f936beeefceaf5e8d3ccd28a3cb02e2855bc3ff6571897cfa",
    },
    "kurolace-reranker-tiny-zh-v1": {
        "url": "https://github.com/bxybfy-hash/kurolace-memory-models/releases/download/v1.0.0/kurolace-reranker-tiny-zh-v1-onnx-int8.zip",
        "sha256": "d11be6d4b4f81a9aa090a4d576ad0adcef3e5754e20dadab3996bbd221b3a777",
    },
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_asset(url: str, expected_sha256: str, destination: Path) -> Path:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file() and sha256_file(destination) == expected_sha256:
        print(f"[OK] Cached and verified: {destination.name}")
        return destination

    temporary = destination.with_suffix(destination.suffix + ".part")
    digest = hashlib.sha256()
    request = urllib.request.Request(url, headers={"User-Agent": "AI-API-Hub-model-installer/1.0"})
    try:
        # nosec B310 - ASSETS contains fixed, SHA-256-pinned HTTPS GitHub release URLs.
        with urllib.request.urlopen(request, timeout=45) as response, temporary.open("wb") as output:  # nosec B310
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                output.write(chunk)
                digest.update(chunk)
        actual = digest.hexdigest()
        if actual != expected_sha256:
            raise ValueError(f"SHA256 mismatch for {destination.name}: expected {expected_sha256}, got {actual}")
        temporary.replace(destination)
        print(f"[OK] Downloaded and verified: {destination.name}")
        return destination
    finally:
        temporary.unlink(missing_ok=True)


def install_model(archive: Path, model_name: str) -> None:
    target = MODEL_ROOT / model_name
    onnx_target = target / "model_quantized.onnx"
    vocab_target = target / "vocab.txt"
    if onnx_target.is_file() and vocab_target.is_file():
        print(f"[OK] Model already installed: {model_name}")
        return

    with zipfile.ZipFile(archive) as bundle:
        files = [item for item in bundle.infolist() if not item.is_dir()]
        model_entry = next((item for item in files if PurePosixPath(item.filename).name == "model_quantized.onnx"), None)
        vocab_entry = next((item for item in files if PurePosixPath(item.filename).name == "vocab.txt"), None)
        if model_entry is None or vocab_entry is None:
            raise ValueError(f"{archive.name} does not contain model_quantized.onnx and vocab.txt")

        # Reject suspicious archive members before reading any content.
        for item in (model_entry, vocab_entry):
            member = PurePosixPath(item.filename)
            if member.is_absolute() or ".." in member.parts:
                raise ValueError(f"Unsafe path inside model archive: {item.filename}")

        target.mkdir(parents=True, exist_ok=True)
        for entry, output_path in ((model_entry, onnx_target), (vocab_entry, vocab_target)):
            with bundle.open(entry) as source, tempfile.NamedTemporaryFile(
                mode="wb", dir=target, prefix=output_path.name + ".", suffix=".part", delete=False
            ) as output:
                temporary = Path(output.name)
                try:
                    while True:
                        chunk = source.read(1024 * 1024)
                        if not chunk:
                            break
                        output.write(chunk)
                except Exception:
                    temporary.unlink(missing_ok=True)
                    raise
            temporary.replace(output_path)

    print(f"[OK] Installed: {model_name}")


def main() -> int:
    cache = Path(os.getenv("API_HUB_DATA_DIR", ROOT)) / ".cache" / "kurolace"
    try:
        for model_name, metadata in ASSETS.items():
            target = MODEL_ROOT / model_name
            if (target / "model_quantized.onnx").is_file() and (target / "vocab.txt").is_file():
                print(f"[OK] Model already installed: {model_name}")
                continue
            archive = download_asset(
                metadata["url"],
                metadata["sha256"],
                cache / f"{model_name}.zip",
            )
            install_model(archive, model_name)
            archive.unlink(missing_ok=True)
    except Exception as exc:
        print(f"[WARN] Kurolace model setup failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        print("[WARN] The memory service will still run with SQLite FTS/keyword fallback.", file=sys.stderr)
        return 1
    print("Kurolace embedding + reranker models are ready.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
