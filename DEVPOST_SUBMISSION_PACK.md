# SignalFlow: Devpost Submission Pack

**Hackathon**: UrbanForge (https://urbanforge.devpost.com/)
**Project**: SignalFlow - Urban Traffic Signal Green-Wave, School-Zone Safety & Corridor Microsimulation Workbench
**Tagline**: Offline-first traffic engineering workbench: Webster timing, green-wave optimization, deterministic microsimulation, and school-zone safety audit. Zero dependencies, zero network, fully deterministic.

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
- MAXBAND-style progression bandwidth calculation
- Optimal offset solver: `phi_k = (d_k / v) mod C`
- Brute-force grid search (3-4 intersections) and coordinate descent (5-6 intersections)
- Time-space diagram trajectory generator with stop and delay tracking
- Before/after comparison: simultaneous vs optimized offsets

### 3. Seeded Nagel-Schreckenberg Microsimulation (`src/engine/microsim.js`)

- Deterministic cellular-automaton traffic simulator using mulberry32 PRNG
- Four NaSch rules: acceleration, safe-gap braking, stochastic dawdling, randomization
- Multi-intersection corridor with red/green signal stops
- Live metrics: average speed (km/h), throughput (veh/hr), total stops, idle CO2 (g), moving CO2 (g/km), pedestrian wait time (s)
- Same seed produces byte-identical telemetry across runs
- Before/after timing plan comparison with identical seed for fair comparison

### 4. School-Zone Pedestrian Safety (`src/engine/safety.js`)

- MUTCD minimum pedestrian clearance: `FDW = W / v_ped` where `v_ped = 1.07 m/s` (3.5 ft/s)
- Leading Pedestrian Interval (LPI 3-7 s) conflict reduction score (0-100)
- Turning-vehicle conflict exposure index with LPI mitigation
- School drop-off/pickup peak queue containment analysis
- Composite safety score with actionable recommendations

## Innovation Highlights

- **Zero external dependencies**: No CDNs, no npm runtime packages, no external fonts. Pure HTML/CSS/ES modules + SVG/Canvas.
- **Deterministic simulation**: Seeded PRNG ensures reproducible results. Same inputs always produce same outputs, critical for engineering analysis.
- **Offline-first**: Works without network connectivity. Ideal for field work and areas with poor connectivity.
- **Import verification**: Automated check ensures every named ES module import resolves to a real export, preventing runtime errors.
- **333 deterministic tests**: Comprehensive test suite covering formula correctness, boundary conditions, determinism, and cross-module integration.

## Technical Specifications

| Metric | Value |
|--------|-------|
| Runtime dependencies | 0 |
| External URLs | 0 |
| Test count | 333 (all passing) |
| Verification checks | 77 (all passing) |
| Engine modules | 7 |
| Preset scenarios | 4 |
| Lines of code (engine) | ~2,500 |
| Lines of code (tests) | ~2,000 |
| Unseeded randomness | 0 instances |
| Browser APIs required | ES modules, Canvas, SVG, localStorage |

## How to Run

1. Open `index.html` in any modern browser (Chrome, Firefox, Safari, Edge).
2. Select a preset scenario from the top bar.
3. Navigate between the four analysis tabs.
4. Click "Guided Demo" for a walkthrough.
5. Export results as CSV, JSON, or printable HTML reports.

No installation, no build step, no network required.

## Verification Commands

```
npm test        # Run 333 deterministic unit tests
npm run check   # Run 77 verification checks
```

## AI-Assisted Development Disclosure

This project was developed with AI-assisted tooling. The application code, engine modules, tests, and documentation were generated in collaboration with an AI coding assistant (Mistral Vibe) under direct human supervision. All architecture decisions, traffic engineering models, formulas, and acceptance criteria were specified by the human developer. The AI assistant was used for code generation, test writing, and documentation drafting. All output was reviewed, tested, and validated by the human developer before inclusion. The deterministic test suite (333 tests) and verification script (77 checks) ensure correctness and reproducibility of all AI-generated code.

## Team

Solo developer submission.

## License

MIT
