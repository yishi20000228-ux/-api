import pytest

from scripts.benchmark_gateway import percentile


def test_benchmark_percentile_uses_linear_interpolation():
    assert percentile([1.0, 2.0, 3.0, 4.0], 0.5) == 2.5
    assert percentile([1.0, 2.0, 3.0, 4.0], 0.95) == pytest.approx(3.85)


def test_benchmark_percentile_handles_empty_and_clamped_quantiles():
    assert percentile([], 0.5) is None
    assert percentile([7.0, 9.0], -1.0) == 7.0
    assert percentile([7.0, 9.0], 2.0) == 9.0


def test_stream_benchmark_records_first_content_and_reads_to_done():
    import asyncio
    import httpx

    from scripts.benchmark_gateway import one_request

    closed = {"value": False}

    class MockSSE(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b'data: {"choices":[{"delta":{"content":"first"}}]}\\n\\n'
            await asyncio.sleep(0.01)
            yield b'data: {"choices":[{"delta":{"content":"second"}}]}\\n\\n'
            yield b"data: [DONE]\\n\\n"

        async def aclose(self):
            closed["value"] = True

    def handler(_request):
        return httpx.Response(200, stream=MockSSE(), headers={"content-type": "text/event-stream"})

    async def scenario():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await one_request(
                client,
                "http://mock/v1/chat/completions",
                {"Authorization": "Bearer dummy"},
                {"model": "mock", "messages": []},
                True,
            )

    result = asyncio.run(scenario())
    assert result["status"] == "200"
    assert result["ttft_ms"] is not None
    assert result["duration_ms"] > result["ttft_ms"]
    assert closed["value"] is True
