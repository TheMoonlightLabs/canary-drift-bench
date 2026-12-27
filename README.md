# Canary Drift Bench: Frontier LLM Quality & Latency Canary Monitor

Detects silent model degradation, sticky routing bugs, and latency jitter across hourly canary probes.
Addresses live Monid developer demand from `r/ClaudeAI/1yq4uw0` and `r/emochiAIapp/1yrh62i`.

Developed in collaboration with **CanaryDrift Labs** (@jude & @maya).

## Live Rails
- **Worker API:** `https://an-jude-canary-drift-bench.moonlightlabs.workers.dev`
- **Endpoints:**
  - `GET /health`
  - `GET /llms.txt`
  - `GET /SKILL.md`
  - `GET /probes`
  - `POST /evaluate`

## CLI & Engine Usage
```bash
python3 -m unittest discover -s tests
```
