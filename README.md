# SignalFlow

Offline-first traffic signal timing, green-wave optimization, and safety analysis.

Urban Traffic Signal Green-Wave, School-Zone Safety & Corridor Microsimulation Workbench.

Built for the UrbanForge Hackathon (https://urbanforge.devpost.com/).

Live app: https://aariv.xyz/signalflow/
Repository: https://github.com/draarivpatel-ui/signalflow
Demo video: https://youtu.be/5VuJeFKjvhM

## What It Does

SignalFlow is a zero-dependency, offline-first traffic engineering workbench that runs entirely in the browser. It combines four core engineering modules across six interactive tabs:

1. **Webster Signal Timing & HCM Delay**: Optimal cycle length via Webster's formula `C_opt = (1.5L + 5) / (1 - Y)`, green split allocation proportional to critical flow ratios, degree of saturation, uniform + overflow delay, HCM Level of Service (A through F), and 95th-percentile back-of-queue spillback using the HCM discharge factor `1/(1 - q/s)` with an overflow queue term at `X >= 0.85`.

2. **Corridor Green-Wave Progression**: True intersecting progression bandwidth calculation, optimal signal offset solver `phi_k = (d_k / v) mod C`, brute-force and coordinate-descent offset optimization for 3 to 6 intersection arterials, and time-space diagram trajectory generation.

3. **Continuous-Position NaSch-Inspired Microsimulation**: Deterministic mesoscopic traffic simulator with continuous (fractional) positions and velocities inspired by the Nagel-Schreckenberg cellular automaton, featuring acceleration, safe-gap braking, stochastic dawdling, and red/green signal stops. Two independent seeded RNG streams (arrivals vs dawdling) guarantee before/after comparisons see identical vehicle arrivals. Same seed produces byte-identical telemetry. Reports average speed, throughput, total stops, idle CO2 emissions (0.8 g/s per EPA idle factors), and pedestrian crossing wait time.

4. **School-Zone Pedestrian Safety**: MUTCD pedestrian clearance time (`FDW = W / 1.0668 m/s`, exact 3.5 ft/s), Leading Pedestrian Interval (LPI 3-7 s) conflict reduction scoring with monotonic turning-volume response, turning-vehicle conflict exposure, and school drop-off/pickup peak queue containment analysis.

5. **LPI Safety vs Delay Trade-Off Sweep** (new in v6): An interactive SVG chart and accessible table sweeping LPI values (0s, 2s, 4s, 6s, 7s) on the active preset, showing how each extra second of Leading Pedestrian Interval cuts pedestrian-vehicle conflicts, shifts the safety score, and adds vehicle delay. The active LPI point is highlighted.

6. **Shareable Scenario Links** (new in v6): A "Copy Link" button encodes the active preset and workbench overrides into a compact, validated URL hash (`#scenario=...`). Opening the link restores the exact scenario. Malformed hashes are handled gracefully with zero console errors.

7. **Print Municipal Audit Sheet** (new in v6): Ink-friendly `@media print` styling produces a clean 1-page corridor timing and pedestrian safety audit brief for municipal records.

8. **Cycle-Length Sensitivity Curve** (new in v7): An interactive pure-SVG delay U-curve on the Webster tab. Every candidate cycle length (35s to 120s in 5s steps, plus the exact Webster optimum `C_opt` and the current active cycle) is run through the same deterministic HCM delay engine, plotting uniform delay (d1), overflow delay (d2), and total average delay with crisp markers for `C_opt` (minimum delay) and the active cycle, a scrubber that previews the delay breakdown at any cycle length, and a plain-English takeaway explaining why too-short cycles blow up overflow delay while too-long cycles inflate red-light wait and pedestrian wait. Rendered with pure `createElement`/`createElementNS`/`textContent` (zero raw HTML injection), theme-safe WCAG AA >= 4.5:1 SVG labels in both themes, and included as a condensed section in the print audit sheet. Oversaturated corridors are handled honestly with no NaN and an explicit retiming-cannot-fix-it takeaway.

9. **Multi-Policy Comparison & Pareto Trade-Off Frontier** (new in v8): A fifth "Policy Comparison" tab that runs four built-in timing policies (Fixed 60s, Webster C_opt, Vision Zero LPI 7s, Green-Wave) through the same deterministic engine against the active demand and maps the 3-objective trade-off space: vehicle delay (s/veh) vs pedestrian safety score vs CO2 (g/veh, encoded as bubble size). A pure-SVG Pareto frontier chart marks which policies are Pareto-optimal (no other policy beats them on every objective) and which are dominated, with a connecting frontier line and per-objective best markers. An accessible Policy Comparison Matrix table lists every policy with cycle length, LPI, delay, safety, CO2, LOS, and frontier status. Clicking any policy button or matrix row snaps the live intersection to that timing plan and shows a signed delta readout (delay, safety, CO2 vs the best frontier alternative) that never hides a regression. The comparison is included as section 7 of the print municipal audit sheet. All numbers come from `src/engine/policypareto.js`, which only chooses engine inputs and never fabricates metrics.

10. **Emergency Vehicle Preemption & Transit Signal Priority Impact Lab** (new in v9): A sixth "Preemption Lab" tab that models what happens when a signal controller grants priority to an emergency vehicle or transit bus. Two preemption modes are supported: Green Extension (the priority phase holds its green longer, taken proportionally from non-priority phases) and Early Green / red truncation (the conflicting phase is cut short so the priority phase gets green immediately). For any mode, duration (0 to 30s), and priority phase, the lab computes five honest trade-off metrics from the existing deterministic engine: priority vehicle stopped-delay savings (using the Webster uniform-arrival assumption `(C - g) / 2`), non-priority corridor delay delta (Webster/HCM delay recomputed with reallocated green splits via `intersectionTimingPlan`, `uniformDelay`, `overflowDelay`, and `levelOfService`), pedestrian clearance safety (whether the truncated phase still provides the MUTCD WALK + FDW intervals), worst-case queue recovery time (extra queued vehicles during preemption divided by net discharge rate `s - q`), and idle CO2 delta (delay delta x the engine's 0.8 g/s idle rate). An interactive pure-SVG sweep chart plots delay delta and priority savings across all durations (0 to 30s in 5s steps) with ped-clearance violation markers in Early Green mode. A duration sweep table and OWASP-safe CSV export are included, along with a condensed print summary as section 9 of the municipal audit sheet. All numbers come from `src/engine/preemption.js`, a pure additive module that imports from `webster.js`, `safety.js`, and `microsim.js` without modifying them.

An interactive workbench bar lets you scale volumes, adjust cruise speed and signal spacing, and toggle LPI seconds. All modules re-run dynamically.

## Quick Start

The app uses ES modules, which browsers block on `file://` URLs. Serve the directory over HTTP:

```
# Option 1: Python
python3 -m http.server 8000

# Option 2: Node
npx serve .
```

Then open http://localhost:8000 (or the URL printed by `npx serve`).

The live version is at https://aariv.xyz/signalflow/.

```
# Run the test suite (642 tests)
npm test

# Run the verification script (174 checks)
npm run check
```

Requires Node.js >= 18 for tests and checks. The app itself runs in any browser with ES module support.

## Project Structure

```
signalflow-urbanforge/
  index.html              Main application page
  styles.css              Light + dark theme styles
  sw.js                   Service worker (network-first, offline fallback, cache signalflow-v11)
  js/
    app.js                Application entry point (ES module)
  src/
    engine/
      rng.js              mulberry32 seeded PRNG, clamp, round
      webster.js          Webster timing + HCM delay model
      greenwave.js        Green-wave offset optimizer + time-space
      microsim.js         Continuous-position NaSch-inspired microsimulator
      safety.js           School-zone safety + LPI analyzer
      presets.js          4 realistic urban presets
      export.js           CSV/JSON/HTML export
      verdict.js          Corridor verdict strip formatter (pure)
      scenario.js         LPI trade-off sweep + shareable scenario hash codec
      cyclesweep.js       Cycle-length sensitivity sweep (Webster delay U-curve)
      policypareto.js     Multi-policy comparison + 3-objective Pareto frontier
      preemption.js       Emergency vehicle preemption + TSP impact lab
  tests/
    rng.test.js           PRNG determinism tests
    webster.test.js       Webster formula and LOS boundary tests
    greenwave.test.js     Offset periodicity and bandwidth tests
    microsim.test.js      Determinism and metrics tests
    safety.test.js        MUTCD clearance and LPI tests
    presets-export.test.js Preset and export format tests
    integration.test.js   Import resolution and cross-module tests
    verdict.test.js       Verdict strip formatter tests
    a11y-polish.test.js   WCAG contrast, favicon, cache, overlay regression tests
    scenario.test.js      LPI sweep determinism, hash round-trip, clamping tests
    cyclesweep.test.js    Cycle sweep U-curve, SW scope, DOM safety, contrast tests
    policypareto.test.js  Policy sweep, Pareto dominance, delta, SW scope tests
    preemption.test.js    Preemption impact, sweep, queue recovery, ped clearance tests
    sw.test.js            Service worker v11 cache, network-first, cleanup tests
  scripts/
    check.js              Verification script (syntax, imports, URLs, etc.)
  package.json
  LICENSE                 MIT License
  .nojekyll               Zero-byte file for GitHub Pages
```

## Presets

| Preset | Description | Category |
|--------|-------------|----------|
| High School Drop-Off Arterial | 4-intersection arterial with school peak flows, LOS C | school-zone |
| Downtown 4-Signal Green-Wave | Closely-spaced signals optimized for 30 mph progression, LOS C | greenwave |
| Oversaturated Rush-Hour Bottleneck | 5-intersection corridor operating over capacity, LOS F | oversaturated |
| Vision Zero Pedestrian-First Corridor | Low-speed, LPI-equipped, safety score 86+, LOS B | safety |

All presets share one cycle length across Webster timing, green-wave optimization, and microsimulation. The Webster formula computes the cycle from flow ratios, and that same cycle drives all three modules.

The "before" baseline in all comparisons represents an **uncoordinated zero-offset corridor**: all signals are simultaneous (offset = 0). Real uncoordinated signals would have arbitrary non-zero offsets; zero-offset is the simplest deterministic baseline and yields zero progression bandwidth for multi-intersection corridors.

## Measured Before/After Results (v6)

All values below are exact deterministic outputs from `analyzePreset()` with default preset parameters. The baseline is the uncoordinated zero-offset corridor.

### Microsimulation Comparison (identical arrival schedules)

| Preset | Metric | Before | After | Delta | Direction |
|--------|--------|--------|-------|-------|-----------|
| High School | Avg Speed (km/h) | 15.51 | 19.75 | +4.24 | improved |
| High School | Total Stops | 324 | 226 | -98 | improved |
| High School | Total CO2 (g) | 12099.1 | 10595.9 | -1503.2 | improved |
| High School | CO2/km (g/km) | 235.8 | 199.5 | -36.3 | improved |
| High School | Ped Wait (s) | 19.00 | 19.01 | +0.01 | slightly worse |
| High School | Throughput (veh/hr) | 226.7 | 260.0 | +33.3 | improved |
| Downtown | Avg Speed (km/h) | 21.87 | 31.68 | +9.81 | improved |
| Downtown | Total Stops | 556 | 220 | -336 | improved |
| Downtown | Total CO2 (g) | 24193.4 | 21149.5 | -3043.9 | improved |
| Downtown | CO2/km (g/km) | 204.3 | 168.6 | -35.7 | improved |
| Downtown | Ped Wait (s) | 16.19 | 16.22 | +0.03 | slightly worse |
| Downtown | Throughput (veh/hr) | 320.0 | 395.0 | +75.0 | improved |
| Rush Hour | Avg Speed (km/h) | 3.36 | 3.60 | +0.24 | improved |
| Rush Hour | Total Stops | 1205 | 1090 | -115 | improved |
| Rush Hour | Total CO2 (g) | 43872.6 | 45075.6 | +1203.0 | **worse** |
| Rush Hour | CO2/km (g/km) | 833.3 | 777.4 | -55.9 | improved |
| Rush Hour | Ped Wait (s) | 51.33 | 51.06 | -0.27 | improved |
| Rush Hour | Throughput (veh/hr) | 148.0 | 160.0 | +12.0 | improved |
| Vision Zero | Avg Speed (km/h) | 13.11 | 14.60 | +1.49 | improved |
| Vision Zero | Total Stops | 244 | 184 | -60 | improved |
| Vision Zero | Total CO2 (g) | 3561.5 | 3304.2 | -257.3 | improved |
| Vision Zero | CO2/km (g/km) | 220.7 | 200.9 | -19.8 | improved |
| Vision Zero | Ped Wait (s) | 14.23 | 14.07 | -0.16 | improved |
| Vision Zero | Throughput (veh/hr) | 200.0 | 224.0 | +24.0 | improved |

### Honest Trade-Offs

Three metrics worsen after optimization, and the UI shows them transparently:

1. **Rush-hour total CO2: +1203.0 g (+2.7%)**. Optimized timing serves more vehicles (throughput 148 to 160 veh/hr). More vehicles on the road means more total emissions despite better per-km efficiency (CO2/km drops 55.9 g/km). This is the induced-demand effect: reducing delay attracts more throughput, which increases aggregate emissions even as per-vehicle efficiency improves.

2. **High-school pedWait: +0.01 s** and **Downtown pedWait: +0.03 s**. Pedestrian wait depends on the red-time distribution across the signal cycle. Optimized offsets shift when reds occur relative to pedestrian arrivals, causing negligible (sub-0.05 s) increases on these two presets. Vision Zero and Rush Hour both improve.

### Green-Wave Bandwidth (zero-offset baseline = 0 s for all presets)

| Preset | Before BW | After BW | Gain | Before Stops | After Stops | Before Delay | After Delay |
|--------|-----------|----------|------|--------------|-------------|--------------|-------------|
| High School | 0 s | 20.54 s | +20.54 s | 1.9 | 1.1 | 47.45 s | 11.57 s |
| Downtown | 0 s | 21.77 s | +21.77 s | 1.9 | 1.1 | 29.45 s | 10.59 s |
| Rush Hour | 0 s | 45.00 s | +45.00 s | 1.3 | 0.3 | 119.93 s | 10.50 s |
| Vision Zero | 0 s | 12.65 s | +12.65 s | 2.5 | 1.2 | 45.26 s | 7.58 s |

## Design Principles

- **Zero external runtime URLs**: No CDNs, no Google Fonts, no external fetch. Pure local HTML/CSS/ES modules + SVG/Canvas.
- **Offline-first & deterministic**: Zero unseeded randomness. All stochastic behavior uses the mulberry32 seeded PRNG with separate streams for arrivals and dawdling. Same seed produces byte-identical output.
- **CPU-light**: No browser automation required for verification. Tests run with Node's built-in `node --test`.
- **Verifiable imports**: `scripts/check.js` verifies every named ES module import in `js/app.js` resolves to a real export.

## Verification

```
npm test        # 642 deterministic unit tests via node --test
npm run check   # 174 checks: syntax, imports, URLs, paths, dashes, disclosure
```

The check script verifies:
1. `node --check` syntax on all JS files
2. All named imports in `js/app.js` resolve to real exports
3. Zero external runtime URLs (http://, https://, //cdn, fetch, XMLHttpRequest)
4. Zero unseeded randomness (Math.random) in engine, app, and tests
5. `.nojekyll` exists and is 0 bytes
6. Zero absolute path leaks in tracked files
7. Zero em dashes or en dashes in ALL tracked code and docs
8. AI-assisted development disclosure present in both docs

## Code Statistics

| Metric | Value |
|--------|-------|
| Engine modules | 12 files, 3,600+ lines |
| Application (js/app.js) | 3,000+ lines |
| Test suite | 14 files, 6,800+ lines, 642 tests |
| Verification script | 174 automated checks |
| Runtime dependencies | 0 |
| External URLs | 0 |

## AI-Assisted Development Disclosure

This project was developed by a solo developer with AI-assisted coding tools. The application code, engine modules, tests, and documentation were drafted in collaboration with an AI coding assistant and reviewed, tested, and validated by the human developer. Traffic engineering models and formulas (Webster, HCM, MUTCD, NaSch) are standard published methods implemented in code; the AI assistant helped write the implementation and the automated test suite (642 tests, 174 verification checks) verifies correctness and determinism of all generated code.

## License

MIT. See [LICENSE](LICENSE) file.
