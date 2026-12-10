#!/usr/bin/env python3
"""Small, closed-loop benchmark for an OpenAI-compatible API Hub endpoint.

This is a local smoke/concurrency probe, not an open-loop capacity test. Real
model calls may be billable; use a low request count and max_tokens first.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import statistics
import time
from collections import Counter
from pathlib import Path
from typing import Any

import httpx


def percentile(values: list[float], quantile: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * min(1.0, max(0.0, quantile))
    lower = int(position)
    upper = min(lower + 1, len(ordered) - 1)
    fraction = position - lower
    return ordered[lower] + (ordered[upper] - ordered[lower]) * fraction


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Measure API Hub chat latency and admission behavior.")
    parser.add_argument("--base-url", default="http://127.0.0.1:4010/v1", help="OpenAI-compatible API base URL")
    parser.add_argument("--api-key", default=os.getenv("API_HUB_KEY", ""), help="Gateway key (or set API_HUB_KEY)")
    parser.add_argument("--model", required=True, help="Configured model alias")
    parser.add_argument("--requests", type=int, default=10, help="Measured requests (default: 10)")
    parser.add_argument("--concurrency", type=int, default=2, help="Maximum concurrent requests (default: 2)")
    parser.add_argument("--warmup", type=int, default=0, help="Unreported warm-up requests")
    parser.add_argument("--max-tokens", type=int, default=32, help="Generation cap per request (default: 32)")
    parser.add_argument("--timeout", type=float, default=300.0, help="Per-request timeout in seconds")
    parser.add_argument("--prompt", default="Reply with one short sentence: why measure API latency?", help="Prompt sent to the model")
    parser.add_argument("--no-stream", action="store_true", help="Use non-streaming Chat Completions")
    parser.add_argument("--no-memory-recall", action="store_true", help="Disable memory recall to isolate provider/gateway latency")
    parser.add_argument("--output", type=Path, help="Optional JSON result path")
    args = parser.parse_args()
    if not args.api_key:
        parser.error("Provide --api-key or set API_HUB_KEY.")
    if args.requests < 1 or args.concurrency < 1 or args.warmup < 0 or args.max_tokens < 1:
        parser.error("requests, concurrency and max-tokens must be positive; warmup cannot be negative.")
    return args


async def one_request(
    client: httpx.AsyncClient,
    url: str,
    headers: dict[str, str],
    payload: dict[str, Any],
    streaming: bool,
) -> dict[str, Any]:
    started = time.perf_counter()
    first_content_at: float | None = None
    status = "error"
    error = None
    try:
        if streaming:
            async with client.stream("POST", url, headers=headers, json=payload) as response:
                status = str(response.status_code)
                if response.status_code >= 400:
                    await response.aread()
                    error = response.text[:240]
                else:
                    async for line in response.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            break
                        try:
                            event = json.loads(data)
                        except ValueError:
                            continue
                        choices = event.get("choices", [])
                        if not choices:
                            continue
                        delta = choices[0].get("delta") or choices[0].get("message") or {}
                        if delta.get("content") and first_content_at is None:
                            first_content_at = time.perf_counter() - started
        else:
            response = await client.post(url, headers=headers, json=payload)
            status = str(response.status_code)
            if response.status_code >= 400:
                error = response.text[:240]
            else:
                response.json()
    except (httpx.HTTPError, ValueError) as exc:
        error = type(exc).__name__

    duration = time.perf_counter() - started
    return {
        "status": status,
        "duration_ms": duration * 1000,
        "ttft_ms": first_content_at * 1000 if first_content_at is not None else None,
        "error": error,
    }


async def run(args: argparse.Namespace) -> dict[str, Any]:
    url = args.base_url.rstrip("/") + "/chat/completions"
    headers = {"Authorization": f"Bearer {args.api_key}", "Content-Type": "application/json"}
    if args.no_memory_recall:
        headers["X-Memory-Recall"] = "false"
    payload: dict[str, Any] = {
        "model": args.model,
        "messages": [{"role": "user", "content": args.prompt}],
        "max_tokens": args.max_tokens,
        "temperature": 0,
        "stream": not args.no_stream,
    }
    limits = httpx.Limits(max_connections=args.concurrency, max_keepalive_connections=args.concurrency)
    timeout = httpx.Timeout(args.timeout, connect=15.0, pool=15.0)

    async with httpx.AsyncClient(timeout=timeout, limits=limits) as client:
        for _ in range(args.warmup):
            await one_request(client, url, headers, payload, not args.no_stream)

        semaphore = asyncio.Semaphore(args.concurrency)

        async def measured_request() -> dict[str, Any]:
            async with semaphore:
                return await one_request(client, url, headers, payload, not args.no_stream)

        wall_started = time.perf_counter()
        results = await asyncio.gather(*(measured_request() for _ in range(args.requests)))
        wall_seconds = time.perf_counter() - wall_started

    latencies = [item["duration_ms"] for item in results]
    ttfts = [item["ttft_ms"] for item in results if item["ttft_ms"] is not None]
    statuses = Counter(item["status"] for item in results)
    summary = {
        "target": url,
        "model": args.model,
        "mode": "streaming" if not args.no_stream else "non-streaming",
        "requests": args.requests,
        "concurrency": args.concurrency,
        "max_tokens": args.max_tokens,
        "wall_seconds": round(wall_seconds, 3),
        "completed_requests_per_second": round(len(results) / wall_seconds, 3) if wall_seconds else None,
        "status_counts": dict(statuses),
        "latency_ms": {
            "p50": round(percentile(latencies, 0.50), 2) if latencies else None,
            "p95": round(percentile(latencies, 0.95), 2) if latencies else None,
            "p99": round(percentile(latencies, 0.99), 2) if latencies else None,
            "mean": round(statistics.fmean(latencies), 2) if latencies else None,
        },
        "ttft_ms": {
            "p50": round(percentile(ttfts, 0.50), 2) if ttfts else None,
            "p95": round(percentile(ttfts, 0.95), 2) if ttfts else None,
        },
        "errors": [item["error"] for item in results if item["error"]],
        "methodology": "closed-loop fixed-concurrency probe; not an open-loop capacity benchmark",
    }
    return summary


def main() -> None:
    args = parse_args()
    summary = asyncio.run(run(args))
    rendered = json.dumps(summary, ensure_ascii=False, indent=2)
    print(rendered)
    if args.output:
        args.output.write_text(rendered + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
