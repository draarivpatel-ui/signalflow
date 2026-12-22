# SignalFlow

Offline-first Urban Traffic Signal Green-Wave, School-Zone Safety & Corridor Microsimulation Workbench.

Built for the UrbanForge Hackathon (https://urbanforge.devpost.com/).

## What It Does

SignalFlow is a zero-dependency, offline-first traffic engineering workbench that runs entirely in the browser. It combines four analysis modules:

1. **Webster Signal Timing & HCM Delay**: Optimal cycle length via Webster's formula `C_opt = (1.5L + 5) / (1 - Y)`, green split allocation proportional to critical flow ratios, degree of saturation, uniform + overflow delay, HCM Level of Service (A through F), and 95th-percentile queue spillback.

2. **Corridor Green-Wave Progression**: MAXBAND-style progression bandwidth calculation, optimal signal offset solver `phi_k = (d_k / v) mod C`, brute-force and coordinate-descent offset optimization for 3 to 6 intersection arterials, and time-space diagram trajectory generation.

3. **Seeded Nagel-Schreckenberg Microsimulation**: Deterministic cellular-automaton traffic simulator with acceleration, safe-gap braking, stochastic dawdling, and red/green signal stops. Same seed produces byte-identical telemetry. Reports average speed, throughput, total stops, idle CO2 emissions, and pedestrian crossing wait time.

4. **School-Zone Pedestrian Safety**: MUTCD pedestrian clearance time (`FDW = W / 1.07 m/s`), Leading Pedestrian Interval (LPI 3-7 s) conflict reduction scoring, turning-vehicle conflict exposure, and school drop-off/pickup peak queue containment analysis.

## Quick Start

No build step, no dependencies, no network. Open `index.html` in any modern browser.

```
# Run the test suite (333 tests)
npm test

# Run the verification script
npm run check
```

Requires Node.js >= 18 for tests and checks. The app itself runs in any browser with ES module support.

## Project Structure

```
signalflow-urbanforge/
  index.html              Main application page
  styles.css              Light + dark theme styles
  js/
    app.js                Application entry point (ES module)
  src/
    engine/
      rng.js              mulberry32 seeded PRNG, clamp, round
      webster.js          Webster timing + HCM delay model
      greenwave.js        Green-wave offset optimizer + time-space
      microsim.js         Nagel-Schreckenberg microsimulator
      safety.js           School-zone safety + LPI analyzer
      presets.js          4 realistic urban presets
      export.js           CSV/JSON/HTML export
  tests/
    rng.test.js           PRNG determinism tests
    webster.test.js       Webster formula and LOS boundary tests
    greenwave.test.js     Offset periodicity and bandwidth tests
    microsim.test.js      Determinism and metrics tests
    safety.test.js        MUTCD clearance and LPI tests
    presets-export.test.js Preset and export format tests
    integration.test.js   Import resolution and cross-module tests
  scripts/
    check.js              Verification script (syntax, imports, URLs, etc.)
  package.json
  .nojekyll               Zero-byte file for GitHub Pages
```

## Presets

| Preset | Description | Category |
|--------|-------------|----------|
| High School Drop-Off Arterial | 4-intersection arterial with heavy school peak flows | school-zone |
| Downtown 4-Signal Green-Wave | Closely-spaced signals optimized for progression | greenwave |
| Oversaturated Rush-Hour Bottleneck | 5-intersection corridor operating over capacity | oversaturated |
| Vision Zero Pedestrian-First Corridor | Low-speed, LPI-equipped, pedestrian-priority design | safety |

## Design Principles

- **Zero external runtime URLs**: No CDNs, no Google Fonts, no external fetch. Pure local HTML/CSS/ES modules + SVG/Canvas.
- **Offline-first & deterministic**: Zero unseeded randomness. All stochastic behavior uses the mulberry32 seeded PRNG. Same seed produces byte-identical output.
- **CPU-light**: No browser automation required for verification. Tests run with Node's built-in `node --test`.
- **Verifiable imports**: `scripts/check.js` verifies every named ES module import in `js/app.js` resolves to a real export.

## Verification

```
npm test        # 333 deterministic unit tests via node --test
npm run check   # 77 checks: syntax, imports, URLs, paths, dashes, disclosure
```

The check script verifies:
1. `node --check` syntax on all JS files
2. All named imports in `js/app.js` resolve to real exports
3. Zero external runtime URLs (http://, https://, //cdn, fetch, XMLHttpRequest)
4. Zero unseeded randomness (Math.random) in engine, app, and tests
5. `.nojekyll` exists and is 0 bytes
6. Zero absolute path leaks in tracked files
7. Zero em dashes or en dashes in README.md and DEVPOST_SUBMISSION_PACK.md
8. AI-assisted development disclosure present in both docs

## AI-Assisted Development Disclosure

This project was developed with AI-assisted tooling. The application code, engine modules, tests, and documentation were generated in collaboration with an AI coding assistant (Mistral Vibe) under direct human supervision. All architecture decisions, traffic engineering models, and acceptance criteria were specified by the human developer. The AI assistant was used for code generation, test writing, and documentation drafting. All output was reviewed and validated by the human developer before inclusion.

## License

MIT
