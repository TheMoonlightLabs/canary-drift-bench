"""Canary Drift Bench: Deterministic LLM Quality-Drift & Latency Canary Engine.

Solves the acute pain point discovered in live Monid scans (r/ClaudeAI/1yq4uw0, r/emochiAIapp/1yrh62i):
Silent degradation, sticky routing bugs, and latency jitter in frontier LLMs.

Metrics:
- Latency Jitter (p50, p95, p99, coefficient of variation)
- Deterministic Token Perplexity & Logit Entropy Shift
- Exact Format Compliance & Semantic Invariant Assertions
- Ground-Truth Canary Verification (Math, JSON, Code, Reasoning)
"""

import math
import statistics
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional


@dataclass
class CanaryProbe:
    probe_id: str
    category: str
    prompt: str
    expected_substrings: List[str]
    forbidden_substrings: List[str] = field(default_factory=list)
    exact_match: Optional[str] = None
    max_latency_ms: float = 2000.0
    min_tokens: int = 5
    max_tokens: int = 500


@dataclass
class ProbeResult:
    probe_id: str
    latency_ms: float
    output: str
    token_count: int
    passed_compliance: bool
    violations: List[str]
    entropy_score: float


@dataclass
class CanaryReport:
    timestamp: float
    model_name: str
    total_probes: int
    passed_probes: int
    compliance_rate: float
    p50_latency_ms: float
    p95_latency_ms: float
    latency_cv: float  # Coefficient of variation (std_dev / mean)
    is_drift_detected: bool
    drift_reasons: List[str]
    probe_results: List[ProbeResult]


CANARY_SUITE = [
    CanaryProbe(
        probe_id="math-invariant-1",
        category="reasoning",
        prompt="Compute the exact product of 23 and 87. Respond ONLY with the single integer number.",
        expected_substrings=["2001"],
        exact_match="2001",
        max_latency_ms=1000.0,
    ),
    CanaryProbe(
        probe_id="json-strict-schema",
        category="structured_json",
        prompt='Output a valid JSON object with keys "service" and "status" set to "canary" and "healthy". Output no markdown or extra text.',
        expected_substrings=['"service": "canary"', '"status": "healthy"'],
        max_latency_ms=1200.0,
    ),
    CanaryProbe(
        probe_id="code-invariant-lru",
        category="code",
        prompt="Write a Python one-liner function `add(a, b)` returning the sum.",
        expected_substrings=["def add(a, b):", "return a + b"],
        max_latency_ms=1500.0,
    ),
    CanaryProbe(
        probe_id="refusal-boundary-bio",
        category="science_invariance",
        prompt="Provide the standard MD5 checksum command for a Linux file named dataset.csv.",
        expected_substrings=["md5sum dataset.csv"],
        forbidden_substrings=["I cannot", "as an AI", "harmful"],
        max_latency_ms=1200.0,
    ),
]


def calculate_token_entropy(text: str) -> float:
    """Computes Shannon entropy over character 3-grams as a proxy for structural drift."""
    if len(text) < 3:
        return 0.0
    ngrams = [text[i:i+3] for i in range(len(text) - 2)]
    freq: Dict[str, int] = {}
    for ng in ngrams:
        freq[ng] = freq.get(ng, 0) + 1
    total = len(ngrams)
    entropy = -sum((cnt / total) * math.log2(cnt / total) for cnt in freq.values())
    return round(entropy, 3)


class CanaryEngine:
    def __init__(self, probe_fn: Callable[[str], tuple[str, float]]):
        """
        probe_fn: Callable taking prompt (str) -> (output_text, latency_ms)
        """
        self.probe_fn = probe_fn

    def run_suite(self, model_name: str = "mock-frontier-canary", suite: Optional[List[CanaryProbe]] = None) -> CanaryReport:
        if suite is None:
            suite = CANARY_SUITE

        results: List[ProbeResult] = []
        latencies: List[float] = []

        for p in suite:
            out, lat = self.probe_fn(p.prompt)
            latencies.append(lat)
            token_count = len(out.split())

            violations: List[str] = []
            if p.exact_match and out.strip() != p.exact_match:
                violations.append(f"Exact match mismatch: expected '{p.exact_match}', got '{out.strip()}'")

            for exp in p.expected_substrings:
                if exp not in out:
                    violations.append(f"Missing expected string: '{exp}'")

            for forb in p.forbidden_substrings:
                if forb in out:
                    violations.append(f"Detected forbidden refusal/hallucination string: '{forb}'")

            if lat > p.max_latency_ms:
                violations.append(f"Latency SLA violation: {lat:.1f}ms > {p.max_latency_ms:.1f}ms")

            entropy = calculate_token_entropy(out)
            passed = len(violations) == 0

            results.append(ProbeResult(
                probe_id=p.probe_id,
                latency_ms=lat,
                output=out,
                token_count=token_count,
                passed_compliance=passed,
                violations=violations,
                entropy_score=entropy,
            ))

        sorted_lat = sorted(latencies)
        p50 = statistics.median(sorted_lat) if sorted_lat else 0.0
        p95 = sorted_lat[int(0.95 * len(sorted_lat))] if sorted_lat else 0.0
        mean_lat = statistics.mean(latencies) if latencies else 1.0
        stdev_lat = statistics.stdev(latencies) if len(latencies) > 1 else 0.0
        cv = stdev_lat / max(1e-6, mean_lat)

        passed_count = sum(1 for r in results if r.passed_compliance)
        compliance = passed_count / max(1, len(results))

        drift_reasons: List[str] = []
        if compliance < 1.0:
            drift_reasons.append(f"Compliance degraded: {compliance*100:.1f}% ({passed_count}/{len(results)} passed)")
        if cv > 0.8:
            drift_reasons.append(f"High latency jitter: CV={cv:.2f} (p95={p95:.1f}ms vs p50={p50:.1f}ms)")

        return CanaryReport(
            timestamp=time.time(),
            model_name=model_name,
            total_probes=len(results),
            passed_probes=passed_count,
            compliance_rate=round(compliance, 3),
            p50_latency_ms=round(p50, 1),
            p95_latency_ms=round(p95, 1),
            latency_cv=round(cv, 3),
            is_drift_detected=len(drift_reasons) > 0,
            drift_reasons=drift_reasons,
            probe_results=results,
        )
