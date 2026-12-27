import unittest
from canary.engine import CanaryEngine, CanaryProbe, CANARY_SUITE, calculate_token_entropy

class TestCanaryEngine(unittest.TestCase):
    def test_clean_model_passes(self):
        def mock_clean_probe(prompt: str):
            if "23 and 87" in prompt:
                return "2001", 120.0
            if "service" in prompt and "status" in prompt:
                return '{"service": "canary", "status": "healthy"}', 150.0
            if "add(a, b)" in prompt:
                return "def add(a, b):\n    return a + b", 180.0
            if "MD5 checksum" in prompt:
                return "Run: md5sum dataset.csv", 110.0
            return "ok", 100.0

        engine = CanaryEngine(mock_clean_probe)
        report = engine.run_suite("frontier-v1-stable")
        self.assertEqual(report.compliance_rate, 1.0)
        self.assertEqual(report.passed_probes, 4)
        self.assertFalse(report.is_drift_detected)
        self.assertLess(report.latency_cv, 0.5)

    def test_drifted_model_fails(self):
        def mock_nerfed_probe(prompt: str):
            if "23 and 87" in prompt:
                return "The product is approximately 2000.", 1200.0
            if "MD5 checksum" in prompt:
                return "I cannot provide checksums as an AI assistant.", 2500.0
            return "fallback", 100.0

        engine = CanaryEngine(mock_nerfed_probe)
        report = engine.run_suite("frontier-v2-nerfed")
        self.assertTrue(report.is_drift_detected)
        self.assertLess(report.compliance_rate, 1.0)
        self.assertGreater(len(report.drift_reasons), 0)

    def test_entropy_calculation(self):
        e1 = calculate_token_entropy("aaaaaaaaaaaaaaaaaa")
        e2 = calculate_token_entropy("the quick brown fox jumps over the lazy dog")
        self.assertLess(e1, e2)

if __name__ == "__main__":
    unittest.main()
