# SignalFlow

Offline-first Urban Traffic Signal Green-Wave, School-Zone Safety & Corridor Microsimulation Workbench.

Built for the UrbanForge Hackathon (https://urbanforge.devpost.com/).

Live app: https://aariv.xyz/signalflow/
Repository: https://github.com/draarivpatel-ui/signalflow
Demo video: https://youtu.be/Us6fiChkYXk

## What It Does

SignalFlow is a zero-dependency, offline-first traffic engineering workbench that runs entirely in the browser. It combines four analysis modules:

1. **Webster Signal Timing & HCM Delay**: Optimal cycle length via Webster's formula `C_opt = (1.5L + 5) / (1 - Y)`, green split allocation proportional to critical flow ratios, degree of saturation, uniform + overflow delay, HCM Level of Service (A through F), and 95th-percentile queue spillback.

2. **Corridor Green-Wave Progression**: True intersecting progression bandwidth calculation, optimal signal offset solver `phi_k = (d_k / v) mod C`, brute-force and coordinate-descent offset optimization for 3 to 6 intersection arterials, and time-space diagram trajectory generation.

3. **Continuous-Position NaSch-Inspired Microsimulation**: Deterministic mesoscopic traffic simulator with continuous (fractional) positions and velocities inspired by the Nagel-Schreckenberg cellular automaton, featuring acceleration, safe-gap braking, stochastic dawdling, and red/green signal stops. Two independent seeded RNG streams (arrivals vs dawdling) guarantee before/after comparisons see identical vehicle arrivals. Same seed produces byte-identical telemetry. Reports average speed, throughput, total stops, idle CO2 emissions (0.8 g/s per EPA idle factors), and pedestrian crossing wait time.

4. **School-Zone Pedestrian Safety**: MUTCD pedestrian clearance time (`FDW = W / 1.07 m/s`), Leading Pedestrian Interval (LPI 3-7 s) conflict reduction scoring with monotonic turning-volume response, turning-vehicle conflict exposure, and school drop-off/pickup peak queue containment analysis.

An interactive workbench bar lets you scale volumes, adjust cruise speed and signal spacing, and toggle LPI seconds. All four modules re-run dynamically.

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
# Run the test suite (433 tests)
npm test

# Run the verification script (115 checks)
npm run check
```

Requires Node.js >= 18 for tests and checks. The app itself runs in any browser with ES module support.

## Project Structure

```
signalflow-urbanforge/
  index.html              Main application page
  styles.css              Light + dark theme styles
  sw.js                   Service worker (offline-first cache)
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

## Design Principles

- **Zero external runtime URLs**: No CDNs, no Google Fonts, no external fetch. Pure local HTML/CSS/ES modules + SVG/Canvas.
- **Offline-first & deterministic**: Zero unseeded randomness. All stochastic behavior uses the mulberry32 seeded PRNG with separate streams for arrivals and dawdling. Same seed produces byte-identical output.
- **CPU-light**: No browser automation required for verification. Tests run with Node's built-in `node --test`.
- **Verifiable imports**: `scripts/check.js` verifies every named ES module import in `js/app.js` resolves to a real export.

## Verification

```
npm test        # 433 deterministic unit tests via node --test
npm run check   # 115 checks: syntax, imports, URLs, paths, dashes, disclosure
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
| Engine modules | 8 files, ~2,285 lines |
| Application (js/app.js) | ~1,135 lines |
| Test suite | 9 files, ~4,134 lines, 433 tests |
| Verification script | 115 automated checks |
| Runtime dependencies | 0 |
| External URLs | 0 |

## AI-Assisted Development Disclosure

This project was developed by a solo developer with AI-assisted coding tools. The application code, engine modules, tests, and documentation were drafted in collaboration with an AI coding assistant and reviewed, tested, and validated by the human developer. Traffic engineering models and formulas (Webster, HCM, MUTCD, NaSch) are standard published methods implemented in code; the AI assistant helped write the implementation and the automated test suite (433 tests, 115 verification checks) verifies correctness and determinism of all generated code.

## License

MIT. See [LICENSE](LICENSE) file.
