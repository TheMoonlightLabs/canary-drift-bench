"""Unit tests for reference entropy baselines and multi-turn fixtures."""

import unittest
from canary.baselines import (
    DOMAIN_ENTROPY_BASELINES,
    MULTITURN_CANARY_PROBES,
    calculate_shannon_entropy,
    detect_entropy_drift
)

class TestEntropyBaselines(unittest.TestCase):
    def test_shannon_entropy_calculation(self):
        # Uniform distribution of 4 tokens -> log2(4) = 2.0 bits
        uniform_probs = [0.25, 0.25, 0.25, 0.25]
        h = calculate_shannon_entropy(uniform_probs)
        self.assertAlmostEqual(h, 2.0, places=4)

    def test_deterministic_single_token(self):
        # Deterministic single token -> 0 bits entropy
        det_probs = [1.0, 0.0]
        h = calculate_shannon_entropy(det_probs)
        self.assertAlmostEqual(h, 0.0, places=4)

    def test_drift_detection_within_bounds(self):
        res = detect_entropy_drift(observed_entropy=1.90, domain="structured_code")
        self.assertFalse(res["is_drift_detected"])
        self.assertEqual(res["domain"], "structured_code")

    def test_drift_detection_out_of_bounds(self):
        # Observed entropy 3.5 on structured JSON (expected 1.40, variance 0.30)
        res = detect_entropy_drift(observed_entropy=3.50, domain="structured_json")
        self.assertTrue(res["is_drift_detected"])

    def test_multiturn_corpus_integrity(self):
        self.assertGreaterEqual(len(MULTITURN_CANARY_PROBES), 2)
        for item in MULTITURN_CANARY_PROBES:
            self.assertIn("id", item)
            self.assertIn("turns", item)
            self.assertGreater(len(item["turns"]), 1)

if __name__ == "__main__":
    unittest.main()
