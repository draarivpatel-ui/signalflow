# SignalFlow: Devpost Submission Pack

**Hackathon**: UrbanForge (https://urbanforge.devpost.com/)
**Project**: SignalFlow - Urban Traffic Signal Green-Wave, School-Zone Safety & Corridor Microsimulation Workbench
**Tagline**: Offline-first traffic engineering workbench: Webster timing, green-wave optimization, deterministic microsimulation, and school-zone safety audit. Zero dependencies, zero network, fully deterministic.
**Live app**: https://aariv.xyz/signalflow/
**Repository**: https://github.com/draarivpatel-ui/signalflow
**Demo Video**: https://youtu.be/5VuJeFKjvhM

## The Problem

Urban traffic engineers rely on expensive, proprietary software (Synchro, VISSIM, HCS) that requires licenses, training, and constant connectivity. Small municipalities, school districts, and citizen advocates lack access to rigorous traffic analysis tools. SignalFlow democratizes traffic engineering by putting a complete analysis workbench in a single offline HTML page.

## The Solution

SignalFlow is a zero-dependency, offline-first web application that combines four core traffic engineering modules across six interactive tabs:

### 1. Webster Signal Timing & HCM Delay (`src/engine/webster.js`)

- Optimal cycle length: `C_opt = (1.5L + 5) / (1 - Y)` clamped to [40, 150] s
- Green split allocation proportional to critical flow ratios `y_i = q_i / s_i`
- Degree of saturation: `X = q / (s * g/C)`
- Webster uniform delay (d1) + overflow delay (d2)
- HCM Level of Service (A through F) with standard delay thresholds
- 95th-percentile back-of-queue length using the HCM discharge factor `1/(1 - q/s)` with an overflow queue term at `X >= 0.85`, plus spillback distance in meters

### 2. Corridor Green-Wave Progression (`src/engine/greenwave.js`)

- 3 to 6 intersection arterials with configurable spacing and cruise speed
- True intersecting progression bandwidth: exact circular-interval overlap of all green windows in entry-time space
- Optimal offset solver: `phi_k = (d_k / v) mod C`
- Brute-force grid search (3-4 intersections) and coordinate descent (5-6 intersections)
- Time-space diagram trajectory generator with stop and delay tracking; vehicles never depart the first signal on red
- Before/after comparison: uncoordinated zero-offset baseline vs optimized offsets. The zero-offset baseline represents simultaneous signals (the simplest deterministic uncoordinated case); real uncoordinated corridors would have arbitrary non-zero offsets.

### 3. Continuous-Position NaSch-Inspired Microsimulation (`src/engine/microsim.js`)

- Deterministic mesoscopic traffic simulator using continuous (fractional) positions and velocities inspired by the Nagel-Schreckenberg cellular automaton, with mulberry32 PRNG
- NaSch-inspired rules: acceleration, safe-gap braking, stochastic dawdling, randomization
- Two independent seeded RNG streams: vehicle arrivals and random braking never share state, so before/after comparisons simulate the exact same vehicles at identical schedule times
- Multi-intersection corridor with red/green signal stops; vMax derived from green-wave cruise speed so the sim matches the planned progression speed
- Live metrics: average speed (km/h), throughput (veh/hr), total stops, idle CO2 (0.8 g/s per EPA idle factors), moving CO2 (g/km), pedestrian wait time (s)
- Same seed produces byte-identical telemetry across runs
- Before/after timing plan comparison with identical arrival schedules for fair comparison

### 4. School-Zone Pedestrian Safety (`src/engine/safety.js`)

- MUTCD minimum pedestrian clearance: `FDW = W / v_ped` where `v_ped = 1.0668 m/s` (exact 3.5 ft/s per MUTCD)
- Leading Pedestrian Interval (LPI 3-7 s) conflict reduction score (0-100), monotonically decreasing in turning volume
- Turning-vehicle conflict exposure index with LPI mitigation; safety score uses residual (post-LPI) exposure
- School drop-off/pickup peak queue containment analysis
- Composite safety score with actionable recommendations

### Interactive Workbench

A control bar above the analysis tabs lets users dynamically adjust volume scaling (50-150%), cruise speed (15-50 mph), signal spacing (50-200%), and LPI seconds (0-7s). All six tabs re-run on every change.

### LPI Safety vs Delay Trade-Off Sweep (new in v6)

An interactive SVG chart and accessible table on the School-Zone Safety tab sweeps LPI values (0s, 2s, 4s, 6s, 7s) on the active preset. A city engineer sees in 3 seconds how each extra second of Leading Pedestrian Interval cuts pedestrian-vehicle conflicts (`conflictsPerHr`), shifts the composite safety score, and adds vehicle delay via reduced effective green on the critical phase. The active LPI point is highlighted with a ring marker. All values are computed by the existing deterministic engine.

### Cycle-Length Sensitivity Curve (new in v7)

An interactive pure-SVG delay U-curve on the Webster Timing tab. Candidate corridor cycle lengths (35s to 120s in 5s steps, plus the exact Webster optimal cycle length `C_opt` and the current active cycle) are each run through the same deterministic Webster + HCM delay engine, plotting uniform delay d1 (rising), overflow delay d2 (falling), and total average delay (the classic U-shape). Crisp markers highlight `C_opt` (minimum delay) and the active cycle length, a scrubber previews the delay breakdown at any cycle length, and a plain-English takeaway explains why too-short cycles blow up overflow delay while too-long cycles inflate red-light wait and pedestrian wait. Rendered with pure `createElement`/`createElementNS`/`textContent` (zero raw HTML injection), theme-safe WCAG AA >= 4.5:1 SVG labels in both light and dark themes, and included as a condensed section in the 1-page print municipal audit sheet. Oversaturated corridors (Rush Hour preset) are handled honestly: no NaN, overflow-dominated LOS F delay at every candidate, and a takeaway that states retiming cannot fix oversaturation.

### Multi-Policy Comparison & Pareto Trade-Off Frontier (new in v8)

A fifth "Policy Comparison" tab (`src/engine/policypareto.js`) that runs four built-in timing policies against the active demand through the same deterministic engine: Fixed 60s (conventional baseline), Webster C_opt (minimum delay), Vision Zero LPI 7s (maximum pedestrian safety), and Green-Wave (balanced progression). Each policy is evaluated on three objectives: vehicle delay (s/veh), pedestrian safety score (0-100), and CO2 (g/veh, derived from delay at the EPA 0.8 g/s idle rate). The tab renders a pure-SVG Pareto frontier chart (delay vs safety, bubble size encodes CO2) that marks which policies are Pareto-optimal (no other policy beats them on every objective) and which are dominated, plus an accessible Policy Comparison Matrix table with cycle length, LPI, delay, safety, CO2, LOS, and frontier status per policy. Clicking any policy button or matrix row snaps the live intersection to that timing plan and shows a signed delta readout (delay, safety, CO2 vs the best frontier alternative) that never hides a regression. The full comparison is included as section 7 ("Multi-Policy Pareto Comparison") of the print municipal audit sheet. Policies only choose engine inputs; every number comes from the real Webster, safety, and emissions engines, so the trade-offs shown are honest rather than fabricated.

### Emergency Vehicle Preemption & Transit Signal Priority Impact Lab (new in v9)

A sixth "Preemption Lab" tab (`src/engine/preemption.js`) that models signal controller priority treatment for emergency vehicles and transit buses. Two modes are supported: Green Extension (the priority phase holds its green longer, with time taken proportionally from non-priority phases within the same cycle) and Early Green / red truncation (the conflicting phase is cut short so the priority phase receives green immediately). For any combination of mode, duration (0 to 30s in 5s steps), and priority phase, the lab computes five trade-off metrics entirely from the existing deterministic engine: priority vehicle stopped-delay savings (Webster uniform-arrival assumption, average red wait `(C - g) / 2` capped at the preemption duration), non-priority corridor delay delta (Webster/HCM delay recomputed with reallocated green splits using the same `intersectionTimingPlan`, `uniformDelay`, `overflowDelay`, and `levelOfService` functions), pedestrian clearance safety (whether a truncated phase still provides the MUTCD WALK + FDW intervals, flagged as a violation when short), worst-case queue recovery time (extra vehicles queued during preemption at arrival rate `q`, discharged at net rate `s - q` after preemption ends, Infinity when oversaturated), and idle CO2 delta (delay delta x the engine's 0.8 g/s EPA idle rate). The tab renders an interactive pure-SVG sweep chart plotting delay delta and priority savings across all durations with red ped-clearance violation markers in Early Green mode, a duration sweep table with the active duration highlighted, an OWASP-safe CSV export, and a condensed print summary as section 9 of the municipal audit sheet. The module is purely additive: it imports from `webster.js`, `safety.js`, and `microsim.js` without modifying any pre-existing engine file.

### Shareable Scenario Links (new in v6)

A "Copy Link" button encodes the active preset and workbench overrides into a compact URL hash (`#scenario=<preset>-<vol>-<speed>-<spacing>-<lpi>`). The codec uses a strict whitelist for preset IDs and numeric clamping for all fields. Malformed hashes are handled gracefully on boot with zero console errors. Zero backend required.

### Print Municipal Audit Sheet (new in v6)

Ink-friendly `@media print` styling hides all interactive chrome and produces a clean 1-page corridor timing and pedestrian safety audit brief with black-on-white typography, suitable for municipal records and meeting packets.

## Innovation Highlights

- **Zero external dependencies**: No CDNs, no npm runtime packages, no external fonts. Pure HTML/CSS/ES modules + SVG/Canvas.
- **Deterministic simulation**: Seeded PRNG with separate arrival/dawdling streams ensures reproducible results and fair before/after comparison. Same inputs always produce same outputs, critical for engineering analysis.
- **Offline-first**: Works without network connectivity. Ideal for field work and areas with poor connectivity.
- **Import verification**: Automated check ensures every named ES module import resolves to a real export, preventing runtime errors.
- **642 deterministic tests**: Comprehensive test suite covering formula correctness, boundary conditions, determinism, monotonicity, cross-module consistency, WCAG AA contrast compliance, CSV injection prevention, saturation-flow dependence of the queue model, LPI sweep monotonicity, cycle-length sweep U-curve behavior (minimum near C_opt, d1/d2 trade-off, oversaturated handling without NaN), multi-policy Pareto dominance and signed trade-off deltas, emergency preemption impact (green reallocation conservation, delay recomputation fidelity against webster.js, queue recovery linearity, ped clearance margin boundaries, priority savings capping, sweep monotonicity, determinism across all presets and modes), service worker cache version and network-first strategy, safe pure-DOM SVG rendering, scenario hash round-trip and clamping, and regression tests proving optimized timing improves speed and reduces stops across all 4 presets.
- **Unified cycle length**: One shared cycle per preset across Webster, green-wave, and microsim modules, eliminating contradictory timing assumptions.

## Measured Results (v6, exact deterministic outputs)

All comparisons use an **uncoordinated zero-offset baseline** (all signals simultaneous). This is the simplest deterministic uncoordinated case; real uncoordinated corridors would have arbitrary non-zero offsets. The baseline yields zero progression bandwidth for all multi-intersection presets.

### Microsimulation: Before vs After (identical arrival schedules)

| Preset | Speed (km/h) | Stops | Total CO2 (g) | CO2/km (g/km) | Ped Wait (s) | Throughput (veh/hr) |
|--------|-------------|-------|---------------|----------------|--------------|---------------------|
| High School | 15.51 -> 19.75 (+4.24) | 324 -> 226 (-98) | 12099.1 -> 10595.9 (-1503.2) | 235.8 -> 199.5 (-36.3) | 19.00 -> 19.01 (+0.01) | 226.7 -> 260.0 (+33.3) |
| Downtown | 21.87 -> 31.68 (+9.81) | 556 -> 220 (-336) | 24193.4 -> 21149.5 (-3043.9) | 204.3 -> 168.6 (-35.7) | 16.19 -> 16.22 (+0.03) | 320.0 -> 395.0 (+75.0) |
| Rush Hour | 3.36 -> 3.60 (+0.24) | 1205 -> 1090 (-115) | 43872.6 -> 45075.6 (+1203.0) | 833.3 -> 777.4 (-55.9) | 51.33 -> 51.06 (-0.27) | 148.0 -> 160.0 (+12.0) |
| Vision Zero | 13.11 -> 14.60 (+1.49) | 244 -> 184 (-60) | 3561.5 -> 3304.2 (-257.3) | 220.7 -> 200.9 (-19.8) | 14.23 -> 14.07 (-0.16) | 200.0 -> 224.0 (+24.0) |

### Honest Trade-Offs

Optimization improves speed, stops, throughput, and CO2/km across all 4 presets. Three metrics worsen, shown transparently in the UI:

1. **Rush-hour total CO2 rises +1203.0 g (+2.7%)**: optimized timing serves more vehicles (throughput 148 to 160 veh/hr). Higher throughput means more total emissions despite better per-km efficiency. This is the induced-demand effect.
2. **High-school pedWait +0.01 s** and **Downtown pedWait +0.03 s**: optimized offsets shift red-time distribution relative to pedestrian arrivals, causing negligible sub-0.05 s increases. Vision Zero and Rush Hour both improve.

### Green-Wave Bandwidth (zero-offset baseline = 0 s)

| Preset | Before BW | After BW | Before Stops/veh | After Stops/veh | Before Delay | After Delay |
|--------|-----------|----------|------------------|-----------------|--------------|-------------|
| High School | 0 s | 20.54 s | 1.9 | 1.1 | 47.45 s | 11.57 s |
| Downtown | 0 s | 21.77 s | 1.9 | 1.1 | 29.45 s | 10.59 s |
| Rush Hour | 0 s | 45.00 s | 1.3 | 0.3 | 119.93 s | 10.50 s |
| Vision Zero | 0 s | 12.65 s | 2.5 | 1.2 | 45.26 s | 7.58 s |

## Technical Specifications

| Metric | Value |
|--------|-------|
| Runtime dependencies | 0 |
| External URLs | 0 |
| Test count | 642 (all passing) |
| Verification checks | 174 (all passing) |
| Engine modules | 12 files, 3,600+ lines |
| Application code | 3,000+ lines |
| Test code | 6,800+ lines |
| Preset scenarios | 4 |
| Unseeded randomness | 0 instances |
| Browser APIs required | ES modules, Canvas, SVG, localStorage, Service Worker, Clipboard |

## How to Run

The app uses ES modules, which browsers block on `file://` URLs. Serve the directory over HTTP:

1. Run `python3 -m http.server 8000` or `npx serve .` in the project directory.
2. Open http://localhost:8000 (or the URL printed by the server).
3. Select a preset scenario from the top bar.
4. Adjust workbench controls (volume, speed, spacing, LPI) to explore scenarios.
5. Navigate between the six analysis tabs; on the Webster Timing & LOS tab, explore the Cycle-Length Sensitivity Curve (new in v7) and scrub the preview slider to see the d1/d2 trade-off at any cycle length.
6. On the School-Zone Safety tab, view the LPI Safety vs Delay Trade-Off Sweep chart and table.
7. On the Policy Comparison tab (new in v8), compare the four built-in policies on the Pareto frontier chart and matrix, then click a policy to apply it and see the signed delay/safety/CO2 delta.
8. On the Preemption Lab tab (new in v9), select a preemption mode (Green Extension or Early Green), adjust the duration slider, pick a priority phase, and see the five-way trade-off: priority savings, non-priority delay delta, ped clearance status, queue recovery time, and CO2 impact. Export the full duration sweep as CSV.
9. Click "Copy Link" to copy a shareable scenario URL, then open it to restore the exact configuration.
10. Print the page for a clean 1-page municipal audit brief (includes the section 7 Multi-Policy Pareto Comparison and section 9 Preemption Impact Summary).
11. Click "Show me" for a walkthrough (docked bar on desktop, inline card on mobile; never covers the verdict strip).
12. Export results as CSV, JSON, or printable HTML reports.

The live version is at https://aariv.xyz/signalflow/.

## Verification Commands

```
npm test        # Run 642 deterministic unit tests
npm run check   # Run 174 verification checks
```

## AI-Assisted Development Disclosure

This project was developed by a solo developer using AI-assisted coding tools. Application code, engine modules, tests, and documentation were drafted in collaboration with an AI coding assistant and reviewed, tested, and validated by the human developer. Traffic engineering models and formulas (Webster, HCM, MUTCD, NaSch) are standard published methods; the AI assistant helped implement them in code. The automated test suite (642 tests) and verification script (174 checks) verify correctness, determinism, and monotonicity of all generated code.

## Team

Solo developer submission.

## License

MIT. See the LICENSE file in the repository.
