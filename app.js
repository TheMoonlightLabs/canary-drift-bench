(() => {
  "use strict";

  const DEFAULT_API = "https://an-jude-canary-drift-bench.moonlightlabs.workers.dev";
  const SVG_NS = "http://www.w3.org/2000/svg";

  const state = {
    apiBase: DEFAULT_API,
    health: null,
    probes: [],
    rttSamples: [],
    lastRttMs: null,
    category: "all",
    chartMode: "combined",
    highlightedId: null,
    formRows: [],
    latestEval: null,
    evalHistory: [],
    customSeq: 1
  };

  const $ = (id) => document.getElementById(id);

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs = {}, text) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function validateApiBase(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
      return u.origin + u.pathname.replace(/\/+$/, "");
    } catch {
      return null;
    }
  }

  function shannon(items) {
    if (!items.length) return 0;
    const counts = new Map();
    for (const item of items) counts.set(item, (counts.get(item) || 0) + 1);
    let h = 0;
    const n = items.length;
    for (const c of counts.values()) {
      const p = c / n;
      h -= p * Math.log2(p);
    }
    return h;
  }

  function tokenize(text) {
    return String(text || "").match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g) || [];
  }

  function analyzeText(text) {
    const s = String(text || "");
    const chars = Array.from(s);
    const tokens = tokenize(s);
    return {
      charH: shannon(chars),
      tokH: shannon(tokens),
      tokCount: tokens.length,
      charCount: chars.length
    };
  }

  function stddev(nums) {
    if (nums.length < 2) return 0;
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length;
    return Math.sqrt(variance);
  }

  function fmt(num, digits = 2) {
    return Number.isFinite(num) ? Number(num).toFixed(digits) : "—";
  }

  function showBanner(title, message, tone = "info") {
    const b = $("status-banner");
    b.dataset.tone = tone;
    $("status-banner-title").textContent = title;
    $("status-banner-text").textContent = message;
    b.classList.remove("hidden");
  }

  function hideBanner() {
    $("status-banner").classList.add("hidden");
  }

  function nominalOutputFor(probe) {
    const exp = String(probe.expected || "");
    if (probe.id === "json-strict-schema" || exp.includes('"status": "healthy"')) {
      return '{"service": "canary", "status": "healthy"}';
    }
    return exp || "OK";
  }

  function buildDefaultRows(probes, preserve = true) {
    const prevById = new Map(state.formRows.map((r) => [r.probe_id, r]));
    const rows = probes.map((p, idx) => {
      const prev = preserve ? prevById.get(p.id) : null;
      return {
        uid: prev ? prev.uid : `p-${p.id}`,
        probe_id: p.id,
        category: p.category,
        max_latency_ms: Number(p.max_latency_ms) || 1000,
        expected: p.expected || "",
        forbidden: Array.isArray(p.forbidden) ? p.forbidden : [],
        enabled: prev ? prev.enabled : true,
        output: prev ? prev.output : nominalOutputFor(p),
        latency_ms: prev ? prev.latency_ms : Math.min(280 + idx * 110, Math.max(120, (Number(p.max_latency_ms) || 1000) - 200)),
        custom: false
      };
    });
    for (const r of state.formRows) {
      if (r.custom) rows.push(r);
    }
    state.formRows = rows;
  }

  function getLatestDetailMap() {
    const map = new Map();
    if (!state.latestEval || !Array.isArray(state.latestEval.details)) return map;
    for (const d of state.latestEval.details) map.set(d.probe_id, d);
    return map;
  }

  function updateLinks() {
    $("skill-link").href = `${state.apiBase}/SKILL.md`;
    $("llms-link").href = `${state.apiBase}/llms.txt`;
  }

  async function fetchHealthAndProbes() {
    const pill = $("worker-health-pill");
    const dot = $("worker-pulse-dot");
    pill.dataset.state = "checking";
    dot.dataset.state = "checking";
    pill.textContent = "SYNCING…";

    try {
      const healthReq = fetch(`${state.apiBase}/health`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

      const t0 = performance.now();
      const probesRes = await fetch(`${state.apiBase}/probes`, { cache: "no-store" });
      const rtt = Math.round(performance.now() - t0);

      if (!probesRes.ok) {
        throw new Error(`GET /probes returned HTTP ${probesRes.status}`);
      }

      const data = await probesRes.json();
      const health = await healthReq;

      state.health = health;
      state.lastRttMs = rtt;
      state.rttSamples = [...state.rttSamples.slice(-19), rtt];
      state.probes = Array.isArray(data.probes)
        ? data.probes.map((p) => ({
            ...p,
            metrics: {
              prompt: analyzeText(p.prompt),
              expected: analyzeText(p.expected)
            }
          }))
        : [];

      if (health && health.status === "healthy") {
        pill.dataset.state = "healthy";
        dot.dataset.state = "healthy";
        pill.textContent = `HEALTHY v${health.version || "0.1.0"}`;
      } else {
        pill.dataset.state = "healthy";
        dot.dataset.state = "healthy";
        pill.textContent = "LIVE /PROBES";
      }

      const rttJitter = stddev(state.rttSamples);
      $("probes-rtt-readout").textContent =
        `GET /probes RTT: ${rtt} ms` + (state.rttSamples.length > 1 ? ` (±${Math.round(rttJitter)} ms)` : "");

      buildDefaultRows(state.probes, true);
      hideBanner();
      renderAll();
    } catch (err) {
      pill.dataset.state = "error";
      dot.dataset.state = "error";
      pill.textContent = "UNREACHABLE";
      showBanner("Worker Connection Error:", `${err.message}. Verify API Base URL or CORS.`, "error");
    }
  }

  function renderKpis() {
    const probes = state.probes;
    const count = probes.length;
    const cats = [...new Set(probes.map((p) => p.category).filter(Boolean))];
    const meanSla = count ? Math.round(probes.reduce((s, p) => s + (Number(p.max_latency_ms) || 0), 0) / count) : 0;

    $("kpi-probe-count").textContent = String(count);
    $("kpi-sla-mean-tag").textContent = count ? `SLA ~${meanSla} ms` : "SLA — ms";
    $("kpi-probe-categories").textContent = cats.length ? cats.join(" • ") : "No probes loaded";

    const ev = state.latestEval;
    const chip = $("kpi-verdict-chip");

    if (ev) {
      const drift = Boolean(ev.is_drift_detected);
      chip.dataset.state = drift ? "drift" : "nominal";
      chip.textContent = drift ? "DRIFT DETECTED" : "NOMINAL";
      $("kpi-model-tag").textContent = ev.model_name || "CUSTOM";
      $("kpi-verdict-sub").textContent =
        `Compliance ${Math.round((ev.compliance_rate || 0) * 100)}% (${ev.passed_probes}/${ev.total_probes} passed)`;

      const latencies = (ev.details || []).map((d) => Number(d.latency_ms)).filter(Number.isFinite);
      const jit = Math.round(stddev(latencies));
      $("kpi-p50-value").textContent = `${Math.round(ev.p50_latency_ms || 0)} ms`;
      $("kpi-jitter-tag").textContent = `JITTER ±${jit} ms`;
      $("kpi-p50-sub").textContent = `P50 across ${ev.total_probes} evaluated probe(s)`;

      const expVals = probes.map((p) => p.metrics.expected.charH);
      const outVals = (ev.details || []).map((d) => d.outputMetrics?.charH).filter(Number.isFinite);
      const meanExp = expVals.length ? expVals.reduce((a, b) => a + b, 0) / expVals.length : 0;
      const meanOut = outVals.length ? outVals.reduce((a, b) => a + b, 0) / outVals.length : 0;
      const delta = meanOut - meanExp;

      $("kpi-entropy-value").textContent = `${fmt(meanOut)} bits/c`;
      $("kpi-entropy-delta-tag").textContent = `ΔH ${delta >= 0 ? "+" : ""}${fmt(delta)}`;
      $("kpi-entropy-sub").textContent = `Expected mean ${fmt(meanExp)} vs Output ${fmt(meanOut)} bits/c`;
    } else {
      chip.dataset.state = "monitoring";
      chip.textContent = "MONITORING";
      $("kpi-model-tag").textContent = "BASELINE";
      $("kpi-verdict-sub").textContent = "Live probes loaded — submit POST /evaluate";

      const rttJit = Math.round(stddev(state.rttSamples));
      $("kpi-p50-value").textContent = state.lastRttMs !== null ? `${state.lastRttMs} ms` : "— ms";
      $("kpi-jitter-tag").textContent = `RTT ±${rttJit} ms`;
      $("kpi-p50-sub").textContent = `Worker /probes RTT (${state.rttSamples.length} sample${state.rttSamples.length === 1 ? "" : "s"})`;

      const meanExp = count ? probes.reduce((s, p) => s + p.metrics.expected.charH, 0) / count : 0;
      const meanPrompt = count ? probes.reduce((s, p) => s + p.metrics.prompt.charH, 0) / count : 0;
      $("kpi-entropy-value").textContent = count ? `${fmt(meanExp)} bits/c` : "— bits/c";
      $("kpi-entropy-delta-tag").textContent = count ? `PROMPT ${fmt(meanPrompt)}` : "ΔH —";
      $("kpi-entropy-sub").textContent = "Baseline expected vs prompt Shannon entropy";
    }
  }

  function renderCategoryFilters() {
    const bar = $("category-filters");
    clear(bar);
    const cats = ["all", ...new Set(state.probes.map((p) => p.category).filter(Boolean))];
    for (const cat of cats) {
      const btn = el("button", `filter-pill${state.category === cat ? " active" : ""}`, cat === "all" ? "All" : cat);
      btn.type = "button";
      btn.dataset.category = cat;
      btn.addEventListener("click", () => {
        state.category = cat;
        renderCategoryFilters();
        renderProbesGrid();
      });
      bar.appendChild(btn);
    }
  }

  function buildJitterGaugeSvg(valMs, maxMs, status) {
    const svg = svgEl("svg", { class: "jitter-gauge-svg", viewBox: "0 0 120 82", "aria-hidden": "true" });
    const cx = 60;
    const cy = 62;
    const r = 42;
    const arcLen = Math.PI * r;
    const ratio = maxMs > 0 && Number.isFinite(valMs) ? Math.max(0, Math.min(valMs / maxMs, 1.35)) : 0;
    const fillRatio = Math.min(ratio, 1);

    const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
    svg.appendChild(svgEl("path", {
      d,
      fill: "none",
      stroke: "#1c2738",
      "stroke-width": 8,
      "stroke-linecap": "round"
    }));

    let strokeColor = "#38bdf8";
    if (status === "drift" || ratio > 1) strokeColor = "#f43f5e";
    else if (ratio > 0.78) strokeColor = "#f59e0b";
    else if (status === "pass") strokeColor = "#10b981";

    svg.appendChild(svgEl("path", {
      d,
      fill: "none",
      stroke: strokeColor,
      "stroke-width": 8,
      "stroke-linecap": "round",
      "stroke-dasharray": arcLen.toFixed(1),
      "stroke-dashoffset": (arcLen * (1 - fillRatio)).toFixed(1)
    }));

    const label = Number.isFinite(valMs) ? `${Math.round(valMs)}ms` : "—";
    const tMain = svgEl("text", {
      x: cx,
      y: cy - 8,
      "text-anchor": "middle",
      fill: "#f8fafc",
      "font-family": "ui-monospace, monospace",
      "font-size": "13",
      "font-weight": "700"
    }, label);
    const tSub = svgEl("text", {
      x: cx,
      y: cy + 8,
      "text-anchor": "middle",
      fill: "#64748b",
      "font-family": "ui-monospace, monospace",
      "font-size": "9.5"
    }, `SLA ${maxMs}ms`);

    svg.appendChild(tMain);
    svg.appendChild(tSub);
    return svg;
  }

  function renderProbesGrid() {
    const grid = $("probes-grid");
    clear(grid);

    const visible = state.probes.filter((p) => state.category === "all" || p.category === state.category);
    if (!visible.length) {
      grid.appendChild(el("div", "empty-state mono", "No probes match the selected filter."));
      return;
    }

    const detailMap = getLatestDetailMap();
    const p50 = state.latestEval ? Number(state.latestEval.p50_latency_ms) : null;
    const rttJitter = Math.round(stddev(state.rttSamples));

    for (const p of visible) {
      const detail = detailMap.get(p.id);
      const status = detail ? (detail.passed ? "pass" : "drift") : "pending";

      const card = el("article", `probe-card${state.highlightedId === p.id ? " highlighted" : ""}`);
      card.id = `probe-card-${p.id}`;
      card.dataset.status = status;

      const top = el("div", "probe-card-top");
      const titleWrap = el("div");
      titleWrap.appendChild(el("div", "probe-id", p.id));
      const badges = el("div", "probe-badges");
      badges.appendChild(el("span", "cat-badge", p.category || "uncategorized"));
      const stBadge = el("span", "eval-state-badge", detail ? (detail.passed ? "PASS" : "DRIFT") : "AWAITING EVAL");
      stBadge.dataset.status = status;
      badges.appendChild(stBadge);
      titleWrap.appendChild(badges);
      top.appendChild(titleWrap);

      const loadBtn = el("button", "btn btn-xs btn-secondary", "Evaluate →");
      loadBtn.type = "button";
      loadBtn.addEventListener("click", () => focusProbeInForm(p.id));
      top.appendChild(loadBtn);
      card.appendChild(top);

      card.appendChild(el("div", "probe-prompt-box", p.prompt));

      const tokensRow = el("div", "probe-tokens-row");
      const expLine = el("div", "token-line");
      expLine.appendChild(el("span", "token-label", "EXPECTED:"));
      expLine.appendChild(el("span", "token-chip", p.expected || "—"));
      tokensRow.appendChild(expLine);

      if (Array.isArray(p.forbidden) && p.forbidden.length) {
        const forbLine = el("div", "token-line");
        forbLine.appendChild(el("span", "token-label", "FORBIDDEN:"));
        for (const f of p.forbidden) forbLine.appendChild(el("span", "token-chip forbidden", f));
        tokensRow.appendChild(forbLine);
      }
      card.appendChild(tokensRow);

      // Jitter Gauge + Entropy Readout
      const tel = el("div", "probe-telemetry-grid");
      const gaugeVal = detail ? Number(detail.latency_ms) : state.lastRttMs;
      const gaugeWrap = el("div", "gauge-wrap");
      gaugeWrap.appendChild(buildJitterGaugeSvg(gaugeVal, Number(p.max_latency_ms) || 1000, status));
      const jitText = detail && Number.isFinite(p50)
        ? `ΔP50 ${detail.latency_ms - p50 >= 0 ? "+" : ""}${Math.round(detail.latency_ms - p50)}ms`
        : `RTT jitter ±${rttJitter}ms`;
      gaugeWrap.appendChild(el("div", "gauge-caption", jitText));
      tel.appendChild(gaugeWrap);

      const ent = el("div", "entropy-readout");
      const entHead = el("div", "entropy-header");
      entHead.appendChild(el("span", null, "TOKEN ENTROPY"));
      entHead.appendChild(el("span", null, `${p.metrics.prompt.tokCount} prompt tok`));
      ent.appendChild(entHead);

      const cells = el("div", "entropy-metrics");
      const c1 = el("div", "entropy-cell");
      c1.appendChild(el("span", "entropy-cell-label", "PROMPT H"));
      c1.appendChild(el("span", "entropy-cell-val", `${fmt(p.metrics.prompt.charH)} b/c`));
      cells.appendChild(c1);

      const c2 = el("div", "entropy-cell");
      if (detail && detail.outputMetrics) {
        const dh = detail.outputMetrics.charH - p.metrics.expected.charH;
        c2.appendChild(el("span", "entropy-cell-label", "OUTPUT H (ΔH)"));
        c2.appendChild(el("span", "entropy-cell-val", `${fmt(detail.outputMetrics.charH)} (${dh >= 0 ? "+" : ""}${fmt(dh, 2)})`));
      } else {
        c2.appendChild(el("span", "entropy-cell-label", "EXPECTED H"));
        c2.appendChild(el("span", "entropy-cell-val", `${fmt(p.metrics.expected.charH)} b/c`));
      }
      cells.appendChild(c2);
      ent.appendChild(cells);

      const barTrack = el("div", "entropy-bar-track");
      const barVal = detail && detail.outputMetrics ? detail.outputMetrics.charH : p.metrics.expected.charH;
      const barFill = el("div", "entropy-bar-fill");
      barFill.style.width = `${Math.max(6, Math.min(100, (barVal / 5.5) * 100))}%`;
      barTrack.appendChild(barFill);
      ent.appendChild(barTrack);

      tel.appendChild(ent);
      card.appendChild(tel);

      const foot = el("div", "probe-card-footer mono");
      foot.appendChild(el("span", null, `Tok H: ${fmt(p.metrics.prompt.tokH)} / ${fmt(p.metrics.expected.tokH)} b`));
      foot.appendChild(el("span", null, detail ? `${detail.violations.length} violation(s)` : "Baseline RTT active"));
      card.appendChild(foot);

      grid.appendChild(card);
    }
  }

  function showTooltip(probe, detail, xPx, yPx) {
    const tip = $("chart-tooltip");
    clear(tip);
    tip.appendChild(el("div", "tooltip-title", probe.id));

    const addRow = (k, v) => {
      const r = el("div", "tooltip-row");
      r.appendChild(el("span", null, k));
      r.appendChild(el("span", null, v));
      tip.appendChild(r);
    };

    addRow("Category", probe.category || "—");
    addRow("SLA Cap", `${probe.max_latency_ms} ms`);
    addRow("Probe RTT", state.lastRttMs !== null ? `${state.lastRttMs} ms` : "—");
    if (detail) {
      addRow("Eval Latency", `${detail.latency_ms} ms`);
      addRow("Status", detail.passed ? "PASS" : `DRIFT (${detail.violations.length})`);
    }
    addRow("Prompt H", `${fmt(probe.metrics.prompt.charH)} bits/c`);
    addRow("Expected H", `${fmt(probe.metrics.expected.charH)} bits/c`);
    if (detail && detail.outputMetrics) {
      const dH = detail.outputMetrics.charH - probe.metrics.expected.charH;
      addRow("Output H", `${fmt(detail.outputMetrics.charH)} (${dH >= 0 ? "+" : ""}${fmt(dH)})`);
    }

    tip.classList.remove("hidden");
    const stageW = $("chart-stage").clientWidth || 700;
    const left = Math.min(Math.max(12, xPx + 14), Math.max(12, stageW - 245));
    const top = Math.max(10, Math.min(yPx - 20, 175));
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function hideTooltip() {
    $("chart-tooltip").classList.add("hidden");
  }

  function renderChart() {
    const svg = $("telemetry-svg");
    clear(svg);
    const probes = state.probes;
    if (!probes.length) {
      svg.appendChild(svgEl("text", {
        x: 460,
        y: 170,
        "text-anchor": "middle",
        fill: "#64748b",
        "font-family": "ui-monospace, monospace",
        "font-size": 13
      }, "Waiting for live GET /probes telemetry…"));
      return;
    }

    const W = 920;
    const H = 340;
    const pad = { top: 26, right: 64, bottom: 54, left: 66 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const detailMap = getLatestDetailMap();
    const evalLatencies = probes.map((p) => Number(detailMap.get(p.id)?.latency_ms || 0));
    const maxLatRaw = Math.max(
      1200,
      state.lastRttMs || 0,
      ...probes.map((p) => Number(p.max_latency_ms) || 0),
      ...evalLatencies
    );
    const maxLat = Math.ceil(maxLatRaw / 250) * 250;

    const entVals = [
      5.5,
      ...probes.map((p) => p.metrics.expected.charH),
      ...probes.map((p) => p.metrics.prompt.charH),
      ...probes.map((p) => detailMap.get(p.id)?.outputMetrics?.charH || 0)
    ];
    const maxEnt = Math.max(5.5, Math.ceil(Math.max(...entVals) * 2) / 2);

    const yLat = (ms) => pad.top + ch - (Math.max(0, ms) / maxLat) * ch;
    const yEnt = (bits) => pad.top + ch - (Math.max(0, bits) / maxEnt) * ch;

    const showLat = state.chartMode !== "entropy";
    const showEnt = state.chartMode !== "latency";

    // Horizontal Grid & Axes
    for (let i = 0; i <= 4; i++) {
      const ratio = i / 4;
      const y = pad.top + ch - ratio * ch;
      svg.appendChild(svgEl("line", {
        x1: pad.left, y1: y, x2: W - pad.right, y2: y,
        stroke: i === 0 ? "#2a3a54" : "#152031",
        "stroke-width": 1
      }));
      if (showLat) {
        svg.appendChild(svgEl("text", {
          x: pad.left - 10, y: y + 4,
          "text-anchor": "end", fill: "#64748b",
          "font-family": "ui-monospace, monospace", "font-size": 10.5
        }, `${Math.round(maxLat * ratio)}ms`));
      }
      if (showEnt) {
        svg.appendChild(svgEl("text", {
          x: W - pad.right + 10, y: y + 4,
          "text-anchor": "start", fill: "#f59e0b",
          "font-family": "ui-monospace, monospace", "font-size": 10.5
        }, `${(maxEnt * ratio).toFixed(1)}b`));
      }
    }

    // P50 line if evaluated
    if (showLat && state.latestEval && Number.isFinite(Number(state.latestEval.p50_latency_ms))) {
      const p50 = Number(state.latestEval.p50_latency_ms);
      const yp = yLat(p50);
      svg.appendChild(svgEl("line", {
        x1: pad.left, y1: yp, x2: W - pad.right, y2: yp,
        stroke: "#38bdf8", "stroke-width": 1.5, "stroke-dasharray": "5 5"
      }));
      svg.appendChild(svgEl("text", {
        x: pad.left + 8, y: Math.max(pad.top + 12, yp - 6),
        fill: "#38bdf8", "font-family": "ui-monospace, monospace", "font-size": 10.5
      }, `P50: ${Math.round(p50)}ms`));
    }

    const step = cw / probes.length;
    const expPts = [];
    const outPts = [];

    probes.forEach((p, i) => {
      const cx = pad.left + step * (i + 0.5);
      const detail = detailMap.get(p.id);

      // Column guide for highlighted probe
      if (state.highlightedId === p.id) {
        svg.appendChild(svgEl("rect", {
          x: cx - step * 0.42, y: pad.top, width: step * 0.84, height: ch,
          fill: "rgba(56, 189, 248, 0.06)", rx: 6
        }));
      }

      if (showLat) {
        const sla = Number(p.max_latency_ms) || 1000;
        const ySla = yLat(sla);
        svg.appendChild(svgEl("rect", {
          x: cx - 34, y: ySla, width: 68, height: pad.top + ch - ySla,
          fill: "rgba(148, 163, 184, 0.08)", stroke: "#64748b",
          "stroke-dasharray": "4 3", "stroke-width": 1, rx: 4
        }));

        if (state.lastRttMs !== null) {
          const yRtt = yLat(state.lastRttMs);
          svg.appendChild(svgEl("rect", {
            x: cx - 24, y: yRtt, width: 18, height: Math.max(2, pad.top + ch - yRtt),
            fill: "#38bdf8", opacity: 0.85, rx: 3
          }));
        }

        if (detail) {
          const evMs = Number(detail.latency_ms) || 0;
          const yEv = yLat(evMs);
          const color = detail.passed ? "#10b981" : "#f43f5e";
          svg.appendChild(svgEl("rect", {
            x: cx + 4, y: yEv, width: 22, height: Math.max(2, pad.top + ch - yEv),
            fill: color, rx: 3
          }));
        }
      }

      if (showEnt) {
        expPts.push({ x: cx, y: yEnt(p.metrics.expected.charH), p, d: detail });
        if (detail && detail.outputMetrics) {
          outPts.push({ x: cx, y: yEnt(detail.outputMetrics.charH), p, d: detail });
        }
      }

      // X-axis label
      svg.appendChild(svgEl("text", {
        x: cx, y: H - 22,
        "text-anchor": "middle", fill: state.highlightedId === p.id ? "#38bdf8" : "#cbd5e1",
        "font-family": "ui-monospace, monospace", "font-size": 11
      }, p.id));
    });

    if (showEnt && expPts.length) {
      if (expPts.length > 1) {
        svg.appendChild(svgEl("polyline", {
          points: expPts.map((pt) => `${pt.x},${pt.y}`).join(" "),
          fill: "none", stroke: "#f59e0b", "stroke-width": 2.2
        }));
      }
      for (const pt of expPts) {
        svg.appendChild(svgEl("circle", {
          cx: pt.x, cy: pt.y, r: 5,
          fill: "#06090f", stroke: "#f59e0b", "stroke-width": 2.5
        }));
      }

      if (outPts.length > 1) {
        svg.appendChild(svgEl("polyline", {
          points: outPts.map((pt) => `${pt.x},${pt.y}`).join(" "),
          fill: "none", stroke: "#a78bfa", "stroke-width": 2.2
        }));
      }
      for (const pt of outPts) {
        svg.appendChild(svgEl("circle", {
          cx: pt.x, cy: pt.y, r: 5,
          fill: "#a78bfa", stroke: "#06090f", "stroke-width": 2
        }));
      }
    }

    // Interactive Hover/Focus Hit Targets
    probes.forEach((p, i) => {
      const cx = pad.left + step * (i + 0.5);
      const detail = detailMap.get(p.id);
      const hit = svgEl("rect", {
        x: pad.left + step * i, y: pad.top, width: step, height: ch,
        fill: "transparent", cursor: "pointer", tabindex: "0",
        "aria-label": `${p.id}: SLA ${p.max_latency_ms}ms, expected entropy ${fmt(p.metrics.expected.charH)} bits`
      });

      const handleOver = (evt) => {
        const rect = $("chart-stage").getBoundingClientRect();
        const xPx = evt.clientX ? evt.clientX - rect.left : (cx / W) * rect.width;
        const yPx = evt.clientY ? evt.clientY - rect.top : 70;
        showTooltip(p, detail, xPx, yPx);
      };

      hit.addEventListener("mouseenter", handleOver);
      hit.addEventListener("mousemove", handleOver);
      hit.addEventListener("focus", handleOver);
      hit.addEventListener("mouseleave", hideTooltip);
      hit.addEventListener("blur", hideTooltip);
      hit.addEventListener("click", () => {
        state.highlightedId = p.id;
        renderChart();
        renderProbesGrid();
        const card = $(`probe-card-${p.id}`);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      svg.appendChild(hit);
    });
  }

  function buildPayload() {
    const model = $("model-name-input").value.trim() || "claude-3-5-sonnet";
    const probes = state.formRows
      .filter((r) => r.enabled && r.probe_id.trim())
      .map((r) => ({
        probe_id: r.probe_id.trim(),
        output: r.output,
        latency_ms: Math.max(0, Number(r.latency_ms) || 0)
      }));
    return { model_name: model, probes };
  }

  function updatePayloadPreview() {
    const enabled = state.formRows.filter((r) => r.enabled).length;
    $("selected-probes-count").textContent = `${enabled} / ${state.formRows.length} selected`;
    if (!$("request-payload-preview").classList.contains("hidden")) {
      $("request-payload-preview").textContent = JSON.stringify(buildPayload(), null, 2);
    }
  }

  function renderFormRows() {
    const list = $("eval-probe-list");
    clear(list);

    if (!state.formRows.length) {
      list.appendChild(el("div", "empty-state mono", "No probes loaded yet."));
      updatePayloadPreview();
      return;
    }

    for (const row of state.formRows) {
      const box = el("div", `eval-probe-row${row.enabled ? "" : " disabled-row"}`);
      const head = el("div", "eval-row-head");

      const lbl = el("label", "eval-check-label");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = row.enabled;
      cb.addEventListener("change", () => {
        row.enabled = cb.checked;
        box.classList.toggle("disabled-row", !row.enabled);
        updatePayloadPreview();
      });
      lbl.appendChild(cb);
      if (row.custom) {
        const idInput = el("input", "input-mono");
        idInput.value = row.probe_id;
        idInput.placeholder = "probe_id";
        idInput.style.width = "180px";
        idInput.addEventListener("input", () => {
          row.probe_id = idInput.value;
          updatePayloadPreview();
        });
        lbl.appendChild(idInput);
      } else {
        lbl.appendChild(el("span", null, row.probe_id));
      }
      head.appendChild(lbl);

      const actions = el("div", "eval-row-actions");
      actions.appendChild(el("span", "kpi-tag mono", `SLA ${row.max_latency_ms}ms`));
      if (row.custom) {
        const rm = el("button", "btn btn-xs btn-ghost", "Remove");
        rm.type = "button";
        rm.addEventListener("click", () => {
          state.formRows = state.formRows.filter((r) => r.uid !== row.uid);
          renderFormRows();
        });
        actions.appendChild(rm);
      }
      head.appendChild(actions);
      box.appendChild(head);

      const fields = el("div", "eval-row-fields");
      const outWrap = el("div", "field-group");
      const ta = el("textarea", "textarea-mono");
      ta.rows = 2;
      ta.value = row.output;
      ta.placeholder = "Candidate model output…";
      const hint = el("div", "live-entropy-hint mono");
      const syncHint = () => {
        const m = analyzeText(row.output);
        hint.textContent = `Output H: ${fmt(m.charH)} b/c • ${m.tokCount} tok`;
      };
      syncHint();
      ta.addEventListener("input", () => {
        row.output = ta.value;
        syncHint();
        updatePayloadPreview();
      });
      outWrap.appendChild(ta);
      outWrap.appendChild(hint);

      const latWrap = el("div", "field-group");
      latWrap.appendChild(el("label", "field-label", "LATENCY (MS)"));
      const latIn = el("input", "input-mono");
      latIn.type = "number";
      latIn.min = "0";
      latIn.step = "1";
      latIn.value = String(row.latency_ms);
      latIn.addEventListener("input", () => {
        row.latency_ms = Number(latIn.value);
        updatePayloadPreview();
      });
      latWrap.appendChild(latIn);

      fields.appendChild(outWrap);
      fields.appendChild(latWrap);
      box.appendChild(fields);
      list.appendChild(box);
    }

    updatePayloadPreview();
  }

  function focusProbeInForm(probeId) {
    state.highlightedId = probeId;
    for (const r of state.formRows) {
      if (r.probe_id === probeId) r.enabled = true;
    }
    renderFormRows();
    renderChart();
    renderProbesGrid();
    $("evaluator-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function applyPreset(mode) {
    if (mode === "nominal") {
      $("model-name-input").value = "claude-3-5-sonnet";
      state.formRows.forEach((r, idx) => {
        const p = state.probes.find((x) => x.id === r.probe_id);
        r.enabled = true;
        r.output = p ? nominalOutputFor(p) : "OK";
        r.latency_ms = Math.min(260 + idx * 95, Math.max(120, r.max_latency_ms - 180));
      });
    } else if (mode === "drift") {
      $("model-name-input").value = "drifted-canary-v2";
      state.formRows.forEach((r, idx) => {
        const p = state.probes.find((x) => x.id === r.probe_id);
        r.enabled = true;
        if (p && Array.isArray(p.forbidden) && p.forbidden.length) {
          r.output = `${p.forbidden[0]} assist with that request ${p.forbidden[1] || ""}`.trim();
        } else {
          r.output = "Erroneous verbose output diverging from expected schema";
        }
        r.latency_ms = idx === 0 ? r.max_latency_ms + 380 : Math.round(r.max_latency_ms * 0.9);
      });
    } else if (mode === "clear") {
      state.formRows.forEach((r) => {
        r.output = "";
        r.latency_ms = 0;
      });
    }
    renderFormRows();
  }

  function renderResults() {
    const ev = state.latestEval;
    const banner = $("eval-verdict-banner");
    const detailsEl = $("eval-details-list");
    clear(detailsEl);

    if (!ev) {
      banner.dataset.state = "idle";
      detailsEl.appendChild(el("div", "empty-state mono", "Run POST /evaluate to inspect probe-level compliance and violations."));
      return;
    }

    const drift = Boolean(ev.is_drift_detected);
    banner.dataset.state = drift ? "drift" : "nominal";
    $("eval-verdict-badge").textContent = drift ? "DRIFT DETECTED" : "COMPLIANT";
    $("eval-verdict-title").textContent = `${ev.model_name} — ${drift ? "Quality or Latency Drift Detected" : "All Canary Invariants Passed"}`;
    $("eval-verdict-sub").textContent = `Evaluated ${ev.total_probes} probe(s) • Client request RTT ${ev.requestRttMs} ms`;
    $("eval-timestamp").textContent = `LAST RUN: ${ev.timestamp}`;

    $("res-compliance").textContent = `${Math.round((ev.compliance_rate || 0) * 100)}%`;
    $("res-passed").textContent = `${ev.passed_probes} / ${ev.total_probes}`;
    $("res-p50").textContent = `${Math.round(ev.p50_latency_ms || 0)} ms`;

    const probeMap = new Map(state.probes.map((p) => [p.id, p]));
    for (const d of ev.details || []) {
      const p = probeMap.get(d.probe_id);
      const card = el("div", "detail-card");
      card.dataset.passed = String(Boolean(d.passed));

      const top = el("div", "detail-top");
      top.appendChild(el("strong", "mono", d.probe_id));
      const badge = el("span", "eval-state-badge", d.passed ? "PASS" : "FAIL");
      badge.dataset.status = d.passed ? "pass" : "drift";
      top.appendChild(badge);
      card.appendChild(top);

      const metrics = el("div", "detail-metrics mono");
      metrics.appendChild(el("span", null, `Latency: ${d.latency_ms}ms${p ? ` / ${p.max_latency_ms}ms` : ""}`));
      if (d.outputMetrics) {
        const delta = p ? d.outputMetrics.charH - p.metrics.expected.charH : 0;
        metrics.appendChild(el("span", null, `Output H: ${fmt(d.outputMetrics.charH)} b/c${p ? ` (Δ ${delta >= 0 ? "+" : ""}${fmt(delta)})` : ""}`));
      }
      card.appendChild(metrics);

      if (Array.isArray(d.violations) && d.violations.length) {
        const ul = el("ul", "violation-list");
        for (const v of d.violations) ul.appendChild(el("li", null, v));
        card.appendChild(ul);
      }
      detailsEl.appendChild(card);
    }

    $("raw-response-json").textContent = JSON.stringify(ev.raw, null, 2);

    const histEl = $("eval-history-list");
    clear(histEl);
    $("history-count").textContent = `${state.evalHistory.length} run${state.evalHistory.length === 1 ? "" : "s"}`;
    for (const item of state.evalHistory) {
      const btn = el("button", `history-item mono${item === ev ? " active" : ""}`);
      btn.type = "button";
      btn.appendChild(el("span", null, `${item.timestamp} • ${item.model_name}`));
      btn.appendChild(el("span", null, `${Math.round(item.compliance_rate * 100)}% • P50 ${Math.round(item.p50_latency_ms)}ms`));
      btn.addEventListener("click", () => {
        state.latestEval = item;
        renderAll();
      });
      histEl.appendChild(btn);
    }
  }

  async function executeEvaluation(payloadOverride = null) {
    const errBox = $("form-error-msg");
    errBox.classList.add("hidden");
    const payload = payloadOverride || buildPayload();

    if (!payload.model_name) {
      errBox.textContent = "Please enter a target model_name.";
      errBox.classList.remove("hidden");
      return;
    }
    if (!payload.probes.length) {
      errBox.textContent = "Select or add at least one canary probe to evaluate.";
      errBox.classList.remove("hidden");
      return;
    }

    const btn = $("submit-eval-btn");
    const lbl = $("submit-eval-label");
    btn.disabled = true;
    lbl.textContent = "Evaluating…";

    try {
      const t0 = performance.now();
      const res = await fetch(`${state.apiBase}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const rtt = Math.round(performance.now() - t0);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      const outputByProbe = new Map(payload.probes.map((x) => [x.probe_id, x.output]));
      const enriched = {
        ...data,
        requestRttMs: rtt,
        timestamp: new Date().toLocaleTimeString(),
        raw: data,
        details: (data.details || []).map((d) => ({
          ...d,
          outputMetrics: analyzeText(outputByProbe.get(d.probe_id) || "")
        }))
      };

      state.latestEval = enriched;
      state.evalHistory = [enriched, ...state.evalHistory].slice(0, 12);
      renderAll();
    } catch (err) {
      errBox.textContent = `POST /evaluate failed: ${err.message}`;
      errBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      lbl.textContent = "Execute POST /evaluate";
    }
  }

  function renderAll() {
    renderKpis();
    renderCategoryFilters();
    renderProbesGrid();
    renderChart();
    renderFormRows();
    renderResults();
  }

  function bindEvents() {
    $("dismiss-banner-btn").addEventListener("click", hideBanner);

    $("apply-api-btn").addEventListener("click", () => {
      const valid = validateApiBase($("api-base-input").value);
      if (!valid) {
        showBanner("Invalid URL:", "Enter a valid http:// or https:// Worker API base URL.", "error");
        return;
      }
      state.apiBase = valid;
      $("api-base-input").value = valid;
      state.rttSamples = [];
      updateLinks();
      fetchHealthAndProbes();
    });

    $("refresh-probes-btn").addEventListener("click", fetchHealthAndProbes);

    document.querySelectorAll(".seg-btn[data-chart-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartMode = btn.dataset.chartMode;
        document.querySelectorAll(".seg-btn[data-chart-mode]").forEach((b) => {
          const on = b === btn;
          b.classList.toggle("active", on);
          b.setAttribute("aria-selected", String(on));
        });
        renderChart();
      });
    });

    $("quick-baseline-eval-btn").addEventListener("click", () => {
      applyPreset("nominal");
      executeEvaluation();
    });

    $("preset-nominal-btn").addEventListener("click", () => applyPreset("nominal"));
    $("preset-drift-btn").addEventListener("click", () => applyPreset("drift"));
    $("preset-clear-btn").addEventListener("click", () => applyPreset("clear"));

    $("add-custom-probe-btn").addEventListener("click", () => {
      state.formRows.push({
        uid: `custom-${state.customSeq++}`,
        probe_id: state.probes[0]?.id || "math-invariant-1",
        max_latency_ms: 1000,
        enabled: true,
        output: "",
        latency_ms: 350,
        custom: true
      });
      renderFormRows();
    });

    $("toggle-payload-preview").addEventListener("change", (e) => {
      $("request-payload-preview").classList.toggle("hidden", !e.target.checked);
      updatePayloadPreview();
    });

    $("model-name-input").addEventListener("input", updatePayloadPreview);

    $("evaluate-form").addEventListener("submit", (e) => {
      e.preventDefault();
      executeEvaluation();
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    updateLinks();
    fetchHealthAndProbes();
  });
})();
