# SignalFlow: Devpost Submission Pack

**Hackathon**: UrbanForge (https://urbanforge.devpost.com/)
**Project**: SignalFlow - Urban Traffic Signal Green-Wave, School-Zone Safety & Corridor Microsimulation Workbench
**Tagline**: Offline-first traffic engineering workbench: Webster timing, green-wave optimization, deterministic microsimulation, and school-zone safety audit. Zero dependencies, zero network, fully deterministic.
**Live app**: https://aariv.xyz/signalflow/
**Repository**: https://github.com/draarivpatel-ui/signalflow
**Demo Video**: https://youtu.be/Us6fiChkYXk

## The Problem

Urban traffic engineers rely on expensive, proprietary software (Synchro, VISSIM, HCS) that requires licenses, training, and constant connectivity. Small municipalities, school districts, and citizen advocates lack access to rigorous traffic analysis tools. SignalFlow democratizes traffic engineering by putting a complete analysis workbench in a single offline HTML page.

## The Solution

SignalFlow is a zero-dependency, offline-first web application that combines four traffic engineering modules:

### 1. Webster Signal Timing & HCM Delay (`src/engine/webster.js`)

- Optimal cycle length: `C_opt = (1.5L + 5) / (1 - Y)` clamped to [40, 150] s
- Green split allocation proportional to critical flow ratios `y_i = q_i / s_i`
- Degree of saturation: `X = q / (s * g/C)`
- Webster uniform delay (d1) + overflow delay (d2)
- HCM Level of Service (A through F) with standard delay thresholds
- 95th-percentile queue length and spillback distance in meters

### 2. Corridor Green-Wave Progression (`src/engine/greenwave.js`)

- 3 to 6 intersection arterials with configurable spacing and cruise speed
- True intersecting progression bandwidth: exact circular-interval overlap of all green windows in entry-time space
- Optimal offset solver: `phi_k = (d_k / v) mod C`
- Brute-force grid search (3-4 intersections) and coordinate descent (5-6 intersections)
- Time-space diagram trajectory generator with stop and delay tracking; vehicles never depart the first signal on red
- Before/after comparison: simultaneous vs optimized offsets

### 3. Continuous-Position NaSch-Inspired Microsimulation (`src/engine/microsim.js`)

- Deterministic mesoscopic traffic simulator using continuous (fractional) positions and velocities inspired by the Nagel-Schreckenberg cellular automaton, with mulberry32 PRNG
- NaSch-inspired rules: acceleration, safe-gap braking, stochastic dawdling, randomization
- Two independent seeded RNG streams: vehicle arrivals and random braking never share state, so before/after comparisons simulate the exact same vehicles at identical schedule times
- Multi-intersection corridor with red/green signal stops; vMax derived from green-wave cruise speed so the sim matches the planned progression speed
- Live metrics: average speed (km/h), throughput (veh/hr), total stops, idle CO2 (0.8 g/s per EPA idle factors), moving CO2 (g/km), pedestrian wait time (s)
- Same seed produces byte-identical telemetry across runs
- Before/after timing plan comparison with identical arrival schedules for fair comparison

### 4. School-Zone Pedestrian Safety (`src/engine/safety.js`)

- MUTCD minimum pedestrian clearance: `FDW = W / v_ped` where `v_ped = 1.07 m/s` (3.5 ft/s)
- Leading Pedestrian Interval (LPI 3-7 s) conflict reduction score (0-100), monotonically decreasing in turning volume
- Turning-vehicle conflict exposure index with LPI mitigation; safety score uses residual (post-LPI) exposure
- School drop-off/pickup peak queue containment analysis
- Composite safety score with actionable recommendations

### Interactive Workbench

A control bar above the analysis tabs lets users dynamically adjust volume scaling (50-150%), cruise speed (15-50 mph), signal spacing (50-200%), and LPI seconds (0-7s). All four modules re-run on every change.

## Innovation Highlights

- **Zero external dependencies**: No CDNs, no npm runtime packages, no external fonts. Pure HTML/CSS/ES modules + SVG/Canvas.
- **Deterministic simulation**: Seeded PRNG with separate arrival/dawdling streams ensures reproducible results and fair before/after comparison. Same inputs always produce same outputs, critical for engineering analysis.
- **Offline-first**: Works without network connectivity. Ideal for field work and areas with poor connectivity.
- **Import verification**: Automated check ensures every named ES module import resolves to a real export, preventing runtime errors.
- **433 deterministic tests**: Comprehensive test suite covering formula correctness, boundary conditions, determinism, monotonicity, cross-module consistency, WCAG AA contrast compliance, CSV injection prevention, and regression tests proving optimized timing always beats baseline across all 4 presets.
- **Unified cycle length**: One shared cycle per preset across Webster, green-wave, and microsim modules, eliminating contradictory timing assumptions.

## Technical Specifications

| Metric | Value |
|--------|-------|
| Runtime dependencies | 0 |
| External URLs | 0 |
| Test count | 433 (all passing) |
| Verification checks | 115 (all passing) |
| Engine modules | 8 files, ~2,285 lines |
| Application code | ~1,135 lines |
| Test code | ~4,134 lines |
| Preset scenarios | 4 |
| Unseeded randomness | 0 instances |
| Browser APIs required | ES modules, Canvas, SVG, localStorage, Service Worker |

## How to Run

The app uses ES modules, which browsers block on `file://` URLs. Serve the directory over HTTP:

1. Run `python3 -m http.server 8000` or `npx serve .` in the project directory.
2. Open http://localhost:8000 (or the URL printed by the server).
3. Select a preset scenario from the top bar.
4. Adjust workbench controls (volume, speed, spacing, LPI) to explore scenarios.
5. Navigate between the four analysis tabs.
6. Click "Show me" for a walkthrough (docked bar on desktop, inline card on mobile; never covers the verdict strip).
7. Export results as CSV, JSON, or printable HTML reports.

The live version is at https://aariv.xyz/signalflow/.

## Verification Commands

```
npm test        # Run 433 deterministic unit tests
npm run check   # Run 115 verification checks
```

## AI-Assisted Development Disclosure

This project was developed by a solo developer using AI-assisted coding tools. Application code, engine modules, tests, and documentation were drafted in collaboration with an AI coding assistant and reviewed, tested, and validated by the human developer. Traffic engineering models and formulas (Webster, HCM, MUTCD, NaSch) are standard published methods; the AI assistant helped implement them in code. The automated test suite (433 tests) and verification script (115 checks) verify correctness, determinism, and monotonicity of all generated code.

## Team

Solo developer submission.

## License

MIT. See the LICENSE file in the repository.
