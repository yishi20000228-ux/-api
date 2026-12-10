import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
import download_kurolace_models as installer


def test_install_model_extracts_only_required_files(tmp_path, monkeypatch):
    archive = tmp_path / "fixture.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr("release/model_quantized.onnx", b"fake-onnx")
        bundle.writestr("release/vocab.txt", "[PAD]\n[UNK]\n[CLS]\n[SEP]\n")

    monkeypatch.setattr(installer, "MODEL_ROOT", tmp_path / "models")
    installer.install_model(archive, "fixture-model")

    target = tmp_path / "models" / "fixture-model"
    assert (target / "model_quantized.onnx").read_bytes() == b"fake-onnx"
    assert "[CLS]" in (target / "vocab.txt").read_text(encoding="utf-8")


def test_install_model_rejects_path_traversal(tmp_path, monkeypatch):
    archive = tmp_path / "unsafe.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr("../model_quantized.onnx", b"bad")
        bundle.writestr("vocab.txt", "[PAD]\n[UNK]\n[CLS]\n[SEP]\n")

    monkeypatch.setattr(installer, "MODEL_ROOT", tmp_path / "models")
    try:
        installer.install_model(archive, "unsafe-model")
    except ValueError as exc:
        assert "Unsafe path" in str(exc)
    else:
        raise AssertionError("unsafe archive member must be rejected")
