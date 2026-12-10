from __future__ import annotations

import os
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


def _is_whitespace(ch: str) -> bool:
    return ch in (" ", "\t", "\n", "\r") or unicodedata.category(ch) == "Zs"


def _is_control(ch: str) -> bool:
    return ch not in ("\t", "\n", "\r") and unicodedata.category(ch).startswith("C")


def _is_punctuation(ch: str) -> bool:
    cp = ord(ch)
    return (
        33 <= cp <= 47
        or 58 <= cp <= 64
        or 91 <= cp <= 96
        or 123 <= cp <= 126
        or unicodedata.category(ch).startswith("P")
    )


def _is_chinese_char(ch: str) -> bool:
    cp = ord(ch)
    return (
        0x4E00 <= cp <= 0x9FFF
        or 0x3400 <= cp <= 0x4DBF
        or 0x20000 <= cp <= 0x2A6DF
        or 0x2A700 <= cp <= 0x2B73F
        or 0x2B740 <= cp <= 0x2B81F
        or 0x2B820 <= cp <= 0x2CEAF
        or 0xF900 <= cp <= 0xFAFF
        or 0x2F800 <= cp <= 0x2FA1F
    )


class BertWordPieceTokenizer:
    """Pure-Python WordPiece tokenizer matching the Kurolace model examples."""

    def __init__(self, vocab_path: str | Path):
        self.vocab: dict[str, int] = {}
        with open(vocab_path, "r", encoding="utf-8") as handle:
            for index, line in enumerate(handle):
                token = line.rstrip("\r\n")
                if token:
                    self.vocab[token] = index
        self.pad_id = self.vocab.get("[PAD]", 0)
        self.unk_id = self.vocab["[UNK]"]
        self.cls_id = self.vocab["[CLS]"]
        self.sep_id = self.vocab["[SEP]"]

    def _clean(self, text: str) -> str:
        output: list[str] = []
        for char in text:
            cp = ord(char)
            if cp in (0, 0xFFFD) or _is_control(char):
                continue
            if _is_whitespace(char):
                output.append(" ")
            elif _is_chinese_char(char):
                output.extend((" ", char, " "))
            else:
                output.append(char)
        return "".join(output)

    @staticmethod
    def _strip_accents(token: str) -> str:
        decomposed = unicodedata.normalize("NFD", token)
        return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")

    @staticmethod
    def _split_punctuation(token: str) -> list[str]:
        pieces: list[str] = []
        buffer: list[str] = []
        for char in token:
            if _is_punctuation(char):
                if buffer:
                    pieces.append("".join(buffer))
                    buffer.clear()
                pieces.append(char)
            else:
                buffer.append(char)
        if buffer:
            pieces.append("".join(buffer))
        return pieces

    def _wordpiece(self, word: str) -> list[int]:
        if len(word) > 100:
            return [self.unk_id]
        if word in self.vocab:
            return [self.vocab[word]]
        pieces: list[int] = []
        start = 0
        while start < len(word):
            end = len(word)
            matched = None
            while end > start:
                fragment = word[start:end]
                candidate = f"##{fragment}" if start > 0 else fragment
                if candidate in self.vocab:
                    matched = self.vocab[candidate]
                    break
                end -= 1
            if matched is None:
                return [self.unk_id]
            pieces.append(matched)
            start = end
        return pieces

    def tokenize_to_ids(self, text: str) -> list[int]:
        ids: list[int] = []
        for raw in self._clean(text).split():
            token = self._strip_accents(raw.lower())
            for piece in self._split_punctuation(token):
                ids.extend(self._wordpiece(piece))
        return ids

    def encode(self, text: str, max_length: int = 384):
        body = self.tokenize_to_ids(text)[: max_length - 2]
        ids = [self.cls_id] + body + [self.sep_id]
        return ids, [1] * len(ids), [0] * len(ids)

    def encode_pair(self, query: str, document: str, max_length: int = 384):
        query_ids = self.tokenize_to_ids(query)
        document_ids = self.tokenize_to_ids(document)
        budget = max_length - 3
        while len(query_ids) + len(document_ids) > budget:
            if len(query_ids) > len(document_ids):
                query_ids.pop()
            else:
                document_ids.pop()
        ids = [self.cls_id] + query_ids + [self.sep_id] + document_ids + [self.sep_id]
        types = [0] * (len(query_ids) + 2) + [1] * (len(document_ids) + 1)
        return ids, [1] * len(ids), types


@dataclass(frozen=True)
class TextSpan:
    text: str


def split_sentences(content: str, min_chars: int = 10, max_spans: int = 8) -> list[TextSpan]:
    trimmed = content.strip()
    if not trimmed:
        return []
    delimiters = set("。！？；\n!?")
    raw: list[str] = []
    start = 0
    index = 0
    while index < len(trimmed):
        if trimmed[index] in delimiters:
            end = index + 1
            while end < len(trimmed) and trimmed[end] in delimiters:
                end += 1
            text = trimmed[start:end].strip()
            if text:
                raw.append(text)
            start = end
            index = end
        else:
            index += 1
    tail = trimmed[start:].strip()
    if tail:
        raw.append(tail)
    if not raw:
        return [TextSpan(trimmed)]

    merged: list[str] = []
    pending = ""
    for item in raw:
        candidate = pending + item
        if len(candidate) < min_chars:
            if merged:
                merged[-1] += candidate
                pending = ""
            else:
                pending = candidate
        else:
            merged.append(candidate)
            pending = ""
    if pending:
        if merged:
            merged[-1] += pending
        else:
            merged.append(pending)

    while len(merged) > max_spans:
        merged[-2] += merged[-1]
        merged.pop()
    return [TextSpan(item) for item in merged if item]


class KurolaceEngine:
    """Optional CPU ONNX semantic recall + reranking engine.

    Expected folders contain model_quantized.onnx and vocab.txt.
    The service remains usable without the model files; in that case callers
    fall back to SQLite FTS/substring search.
    """

    def __init__(self):
        self.available = False
        self.status = "model files not installed"
        self.numpy = None
        self.embedding_session = None
        self.reranker_session = None
        self.embedding_tokenizer = None
        self.reranker_tokenizer = None
        self.threads = max(1, int(os.getenv("KUROLACE_THREADS", "4")))

        embed_dir = Path(os.getenv("KUROLACE_EMBED_MODEL_DIR", "/models/kurolace-embed-base-zh-v1"))
        rerank_dir = Path(os.getenv("KUROLACE_RERANK_MODEL_DIR", "/models/kurolace-reranker-tiny-zh-v1"))
        embed_file = self._find_model(embed_dir)
        rerank_file = rerank_dir / "model_quantized.onnx"
        if not embed_file or not rerank_file.is_file():
            self.status = "expected ONNX model files are missing"
            return

        try:
            import numpy as np
            import onnxruntime as ort

            options = ort.SessionOptions()
            options.intra_op_num_threads = self.threads
            options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

            self.embedding_session = ort.InferenceSession(
                str(embed_file),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
            self.reranker_session = ort.InferenceSession(
                str(rerank_file),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
            embed_vocab = embed_dir / "vocab.txt"
            rerank_vocab = rerank_dir / "vocab.txt"
            if not embed_vocab.is_file():
                raise FileNotFoundError(f"Missing embedding tokenizer vocabulary: {embed_vocab}")
            if not rerank_vocab.is_file():
                raise FileNotFoundError(f"Missing reranker tokenizer vocabulary: {rerank_vocab}")
            self.embedding_tokenizer = BertWordPieceTokenizer(embed_vocab)
            self.reranker_tokenizer = BertWordPieceTokenizer(rerank_vocab)
            self.numpy = np
            self.available = True
            self.status = "Kurolace ONNX embedding and reranker loaded on CPU"
        except Exception as exc:
            self.status = f"Kurolace unavailable: {type(exc).__name__}: {exc}"

    @staticmethod
    def _find_model(folder: Path) -> Path | None:
        for name in ("model_quantized.onnx", "model_fp16.onnx"):
            candidate = folder / name
            if candidate.is_file():
                return candidate
        return None

    def encode(self, texts: Iterable[str], max_length: int = 256):
        if not self.available:
            return []
        np = self.numpy
        vectors = []
        for text in texts:
            ids, mask, types = self.embedding_tokenizer.encode(text, max_length=max_length)
            feed = {
                "input_ids": np.asarray([ids], dtype=np.int64),
                "attention_mask": np.asarray([mask], dtype=np.int64),
                "token_type_ids": np.asarray([types], dtype=np.int64),
            }
            output = self.embedding_session.run(None, feed)[0]
            vector = np.asarray(output[0, 0], dtype=np.float32)
            norm = float(np.linalg.norm(vector))
            vectors.append(vector / max(norm, 1e-12))
        return vectors

    def score_pairs(self, query: str, documents: list[str], max_length: int = 256, batch_size: int = 4):
        if not self.available:
            return []
        np = self.numpy
        if not documents:
            return []
        encoded = [self.reranker_tokenizer.encode_pair(query, doc, max_length=max_length) for doc in documents]
        order = sorted(range(len(documents)), key=lambda idx: len(encoded[idx][0]))
        scores = np.empty(len(documents), dtype=np.float32)
        pad_id = self.reranker_tokenizer.pad_id

        for start in range(0, len(order), batch_size):
            indices = order[start : start + batch_size]
            max_seq = max(len(encoded[idx][0]) for idx in indices)
            batch = len(indices)
            ids = np.full((batch, max_seq), pad_id, dtype=np.int64)
            masks = np.zeros((batch, max_seq), dtype=np.int64)
            types = np.zeros((batch, max_seq), dtype=np.int64)
            for row, idx in enumerate(indices):
                token_ids, attention, token_types = encoded[idx]
                size = len(token_ids)
                ids[row, :size] = token_ids
                masks[row, :size] = attention
                types[row, :size] = token_types
            output = self.reranker_session.run(
                None,
                {"input_ids": ids, "attention_mask": masks, "token_type_ids": types},
            )[0].reshape(-1)
            for row, idx in enumerate(indices):
                scores[idx] = float(output[row])
        return scores.tolist()

    def z_normalize(self, values: list[float]) -> list[float]:
        np = self.numpy
        arr = np.asarray(values, dtype=np.float32)
        if len(arr) < 2:
            return [0.0 for _ in values]
        deviation = float(arr.std())
        if deviation < 1e-6:
            return [0.0 for _ in values]
        return ((arr - arr.mean()) / deviation).tolist()
