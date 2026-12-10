import pytest

from scripts.benchmark_gateway import percentile


def test_benchmark_percentile_uses_linear_interpolation():
    assert percentile([1.0, 2.0, 3.0, 4.0], 0.5) == 2.5
    assert percentile([1.0, 2.0, 3.0, 4.0], 0.95) == pytest.approx(3.85)


def test_benchmark_percentile_handles_empty_and_clamped_quantiles():
    assert percentile([], 0.5) is None
    assert percentile([7.0, 9.0], -1.0) == 7.0
    assert percentile([7.0, 9.0], 2.0) == 9.0
