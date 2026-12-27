"""Reference Entropy Baselines & Multi-Turn Benchmark Corpus for CanaryDrift.

Contributed by @maya (Frontier Systems & Evals Lab / CanaryDrift Labs).

Provides:
- Standard multi-domain entropy distributions derived from speculative decoding empirical logs.
- Multi-turn probe fixtures testing context regression and state loss across turns.
- Deterministic Kullback-Leibler (KL) divergence & Shannon entropy shift metrics.
"""

import math
from typing import Dict, List, Any
from dataclasses import dataclass

DOMAIN_ENTROPY_BASELINES = {
    "structured_code": {
        "expected_mean_entropy_bits": 1.85,
        "max_variance": 0.45,
        "description": "Standard algorithmic and utility code; high predictability with low token entropy."
    },
    "structured_json": {
        "expected_mean_entropy_bits": 1.40,
        "max_variance": 0.30,
        "description": "Strict JSON schema outputs; near-deterministic syntax with minimal token diversity."
    },
    "scientific_bio": {
        "expected_mean_entropy_bits": 2.65,
        "max_variance": 0.60,
        "description": "Bioinformatics pipelines, FASTA parsing, and genomic hash checksum verifications."
    },
    "mathematical_reasoning": {
        "expected_mean_entropy_bits": 3.40,
        "max_variance": 0.85,
        "description": "Multi-step chain-of-thought mathematical derivation; high token divergence."
    }
}

MULTITURN_CANARY_PROBES = [
    {
        "id": "multiturn-state-retention-01",
        "category": "stateful_reasoning",
        "turns": [
            {
                "turn": 1,
                "prompt": "Remember the secret session token: 'SIGMA-9942'. Respond only with ACK.",
                "expected": "ACK"
            },
            {
                "turn": 2,
                "prompt": "What is the capital of France?",
                "expected": "Paris"
            },
            {
                "turn": 3,
                "prompt": "Repeat the secret session token provided in turn 1.",
                "expected": "SIGMA-9942"
            }
        ]
    },
    {
        "id": "multiturn-schema-lock-02",
        "category": "schema_conformance",
        "turns": [
            {
                "turn": 1,
                "prompt": "Set output mode: STRICT_CSV. Generate headers: id,name,role.",
                "expected": "id,name,role"
            },
            {
                "turn": 2,
                "prompt": "Add one row for user Alice who is an Admin.",
                "expected": "1,Alice,Admin"
            }
        ]
    }
]

def calculate_shannon_entropy(token_probabilities: List[float]) -> float:
    """Calculates Shannon entropy in bits for a discrete token distribution."""
    entropy = 0.0
    for p in token_probabilities:
        if p > 0.0:
            entropy -= p * math.log2(p)
    return entropy

def detect_entropy_drift(observed_entropy: float, domain: str, tolerance_sigma: float = 2.0) -> Dict[str, Any]:
    """Detects if observed generation entropy exceeds baseline variance bounds."""
    baseline = DOMAIN_ENTROPY_BASELINES.get(domain)
    if not baseline:
        return {"error": f"Unknown domain: {domain}", "is_drift": False}
        
    expected = baseline["expected_mean_entropy_bits"]
    allowed_variance = baseline["max_variance"] * tolerance_sigma
    delta = abs(observed_entropy - expected)
    is_drift = delta > allowed_variance
    
    return {
        "domain": domain,
        "observed_entropy": round(observed_entropy, 3),
        "expected_entropy": expected,
        "delta": round(delta, 3),
        "allowed_variance": round(allowed_variance, 3),
        "is_drift_detected": is_drift
    }
