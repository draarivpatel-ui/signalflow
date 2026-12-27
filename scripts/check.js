#!/usr/bin/env node
/**
 * SignalFlow verification script.
 *
 * Checks:
 *  1. node --check syntax on all JS files
 *  2. All named imports in js/app.js resolve to real exports in target modules
 *  3. Zero external runtime URLs (http://, https://, //cdn, fetch, XMLHttpRequest)
 *  4. Zero Math.random() in engine, app, and tests
 *  5. .nojekyll exists and is 0 bytes
 *  6. Zero /Users/ paths in tracked files
 *  7. Zero em dashes (\u2014) or en dashes (\u2013) in ALL tracked code and docs
 *  8. AI disclosure present in docs
 *
 * Exit code 0 = all checks pass, 1 = at least one failure.
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

let passCount = 0;
let failCount = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passCount++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failCount++;
    failures.push({ name, error: err.message });
    console.log(`  FAIL  ${name}: ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Recursively collect files under a directory. */
function walk(dir, exts) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "node_modules" || entry === ".git") continue;
      out.push(...walk(full, exts));
    } else if (exts.some((e) => entry.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Syntax check all JS files
// ---------------------------------------------------------------------------

console.log("\n[1] Syntax check (node --check)");

const jsFiles = [
  ...walk(join(rootDir, "src"), [".js"]),
  ...walk(join(rootDir, "js"), [".js"]),
  ...walk(join(rootDir, "scripts"), [".js"]),
  ...walk(join(rootDir, "tests"), [".js"]),
  join(rootDir, "sw.js"),
];

for (const f of jsFiles) {
  const rel = relative(rootDir, f);
  check(`syntax: ${rel}`, () => {
    execSync(`node --check "${f}"`, { stdio: "pipe" });
  });
}

// ---------------------------------------------------------------------------
// 2. Verify named imports in js/app.js resolve to real exports
// ---------------------------------------------------------------------------

console.log("\n[2] Import/export resolution for js/app.js");

function extractNamedImports(source, moduleSpecifier) {
  const escaped = moduleSpecifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `import\\s*\\{([^}]+)\\}\\s*from\\s*["']([^"']*${escaped})["']`,
    "g"
  );
  const results = [];
  let match;
  while ((match = regex.exec(source)) !== null) {
    const names = match[1]
      .split(",")
      .map((s) => s.trim().split(/\s+/)[0])
      .filter(Boolean);
    results.push({ names, specifier: match[2] });
  }
  return results;
}

function extractExports(source) {
  const exports = new Set();
  for (const m of source.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) exports.add(m[1]);
  for (const m of source.matchAll(/export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) exports.add(m[1]);
  for (const m of source.matchAll(/export\s+let\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) exports.add(m[1]);
  for (const m of source.matchAll(/export\s+class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) exports.add(m[1]);
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) exports.add(name);
    }
  }
  return exports;
}

function resolveSpecifier(specifier, fromFile) {
  // Convert relative specifier to absolute path
  const fromDir = dirname(fromFile);
  return join(fromDir, specifier);
}

const appPath = join(rootDir, "js", "app.js");
const appSource = readFileSync(appPath, "utf-8");

// Find all import statements in app.js
const importRegex = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
let importMatch;
const allImports = [];
while ((importMatch = importRegex.exec(appSource)) !== null) {
  const names = importMatch[1]
    .split(",")
    .map((s) => s.trim().split(/\s+/)[0])
    .filter(Boolean);
  allImports.push({ names, specifier: importMatch[2] });
}

check("app.js has at least one named import", () => {
  assert(allImports.length > 0, "no named imports found in app.js");
});

for (const imp of allImports) {
  const targetPath = resolveSpecifier(imp.specifier, appPath);
  const relTarget = relative(rootDir, targetPath);
  check(`imports from ${relTarget} resolve`, () => {
    assert(existsSync(targetPath), `target module not found: ${imp.specifier}`);
    const targetSource = readFileSync(targetPath, "utf-8");
    const exports = extractExports(targetSource);
    for (const name of imp.names) {
      assert(
        exports.has(name),
        `'${name}' is imported from ${imp.specifier} but not exported by ${relTarget}`
      );
    }
  });
}

// Also check engine-internal imports
console.log("\n[2b] Import/export resolution for engine modules");

const engineDir = join(rootDir, "src", "engine");
const engineFiles = readdirSync(engineDir).filter((f) => f.endsWith(".js"));
for (const f of engineFiles) {
  const fPath = join(engineDir, f);
  const src = readFileSync(fPath, "utf-8");
  const re = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const names = m[1].split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
    const spec = m[2];
    if (!spec.startsWith(".")) continue; // skip node: imports
    const targetPath = resolveSpecifier(spec, fPath);
    const relTarget = relative(rootDir, targetPath);
    check(`${f} imports from ${relTarget} resolve`, () => {
      assert(existsSync(targetPath), `target not found: ${spec}`);
      const targetSource = readFileSync(targetPath, "utf-8");
      const exports = extractExports(targetSource);
      for (const name of names) {
        assert(exports.has(name), `'${name}' imported from ${spec} but not exported by ${relTarget}`);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// 3. Zero external runtime URLs
// ---------------------------------------------------------------------------

console.log("\n[3] External URL scan");

const runtimeFiles = [
  join(rootDir, "index.html"),
  join(rootDir, "styles.css"),
  ...walk(join(rootDir, "js"), [".js"]),
  ...walk(join(rootDir, "src"), [".js"]),
];

const urlPatterns = [
  { pattern: /http:\/\//g, name: "http://" },
  { pattern: /https:\/\//g, name: "https://" },
  { pattern: /\/\/cdn/gi, name: "//cdn" },
  { pattern: /fetch\s*\(/g, name: "fetch(" },
  { pattern: /XMLHttpRequest/g, name: "XMLHttpRequest" },
  { pattern: /@import/gi, name: "CSS @import" },
  { pattern: /<script[^>]+src=["']http/gi, name: "external script src" },
  { pattern: /<link[^>]+href=["']http/gi, name: "external link href" },
];

for (const f of runtimeFiles) {
  const rel = relative(rootDir, f);
  check(`no external URLs in ${rel}`, () => {
    let src = readFileSync(f, "utf-8");
    // Allow xmlns namespace declarations (not fetched resources)
    src = src.replace(/xmlns(:\w+)?="[^"]*"/g, "");
    // Allow SVG namespace in generated HTML strings
    src = src.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "");
    // Allow the SVG namespace identifier passed to createElementNS in JS
    // (a namespace string is an identifier, not a fetched resource)
    src = src.replace(/["']http:\/\/www\.w3\.org\/2000\/svg["']/g, "");
    for (const { pattern, name } of urlPatterns) {
      const matches = src.match(pattern);
      assert(!matches, `found ${matches ? matches.length : 0}x '${name}' in ${rel}`);
    }
  });
}

// ---------------------------------------------------------------------------
// 4. Zero Math.random()
// ---------------------------------------------------------------------------

console.log("\n[4] Math.random() scan");

// Files that legitimately reference "Math.random" as a string for detection
// purposes are excluded from this scan (the checker itself and the
// integration test that verifies its absence).
const META_FILES = new Set([
  join(rootDir, "scripts", "check.js"),
  join(rootDir, "tests", "integration.test.js"),
]);

const allJsFiles = [
  ...walk(join(rootDir, "src"), [".js"]),
  ...walk(join(rootDir, "js"), [".js"]),
  ...walk(join(rootDir, "tests"), [".js"]),
  ...walk(join(rootDir, "scripts"), [".js"]),
].filter((f) => !META_FILES.has(f));

for (const f of allJsFiles) {
  const rel = relative(rootDir, f);
  check(`no Math.random() in ${rel}`, () => {
    const src = readFileSync(f, "utf-8");
    assert(!src.includes("Math.random"), "contains Math.random()");
  });
}

// ---------------------------------------------------------------------------
// 5. .nojekyll exists and is 0 bytes
// ---------------------------------------------------------------------------

console.log("\n[5] .nojekyll check");

check(".nojekyll exists", () => {
  assert(existsSync(join(rootDir, ".nojekyll")), ".nojekyll not found");
});

check(".nojekyll is 0 bytes", () => {
  const stat = statSync(join(rootDir, ".nojekyll"));
  assert(stat.size === 0, `.nojekyll is ${stat.size} bytes, expected 0`);
});

// ---------------------------------------------------------------------------
// 6. Zero /Users/ paths in tracked files
// ---------------------------------------------------------------------------

console.log("\n[6] Absolute path scan (/Users/)");

// The checker itself references "/Users/" as a detection string; exclude it.
const PATH_SCAN_EXCLUDE = new Set([join(rootDir, "scripts", "check.js")]);

const scanFiles = [
  ...walk(join(rootDir, "src"), [".js"]),
  ...walk(join(rootDir, "js"), [".js"]),
  ...walk(join(rootDir, "scripts"), [".js"]),
  ...walk(join(rootDir, "tests"), [".js"]),
  join(rootDir, "index.html"),
  join(rootDir, "styles.css"),
  join(rootDir, "sw.js"),
  join(rootDir, "package.json"),
  join(rootDir, "README.md"),
  join(rootDir, "DEVPOST_SUBMISSION_PACK.md"),
].filter((f) => existsSync(f) && !PATH_SCAN_EXCLUDE.has(f));

for (const f of scanFiles) {
  const rel = relative(rootDir, f);
  check(`no /Users/ paths in ${rel}`, () => {
    const src = readFileSync(f, "utf-8");
    assert(!src.includes("/Users/"), "contains /Users/ absolute path");
  });
}

// ---------------------------------------------------------------------------
// 7. Zero em/en dashes in ALL tracked code and docs
// ---------------------------------------------------------------------------

console.log("\n[7] Em/en dash scan (all tracked files)");

const dashScanFiles = [
  ...walk(join(rootDir, "src"), [".js"]),
  ...walk(join(rootDir, "js"), [".js"]),
  ...walk(join(rootDir, "scripts"), [".js"]),
  ...walk(join(rootDir, "tests"), [".js"]),
  join(rootDir, "index.html"),
  join(rootDir, "styles.css"),
  join(rootDir, "sw.js"),
  join(rootDir, "package.json"),
  join(rootDir, "README.md"),
  join(rootDir, "DEVPOST_SUBMISSION_PACK.md"),
].filter((f) => existsSync(f));

for (const f of dashScanFiles) {
  const rel = relative(rootDir, f);
  check(`no em/en dashes in ${rel}`, () => {
    const src = readFileSync(f, "utf-8");
    const hasEmDash = src.includes("\u2014");
    const hasEnDash = src.includes("\u2013");
    assert(!hasEmDash, "contains em dash (\\u2014)");
    assert(!hasEnDash, "contains en dash (\\u2013)");
  });
}

// ---------------------------------------------------------------------------
// 8. AI disclosure present in docs
// ---------------------------------------------------------------------------

console.log("\n[8] AI disclosure check");

const docFiles = ["README.md", "DEVPOST_SUBMISSION_PACK.md"];
for (const doc of docFiles) {
  const fPath = join(rootDir, doc);
  check(`AI disclosure present in ${doc}`, () => {
    assert(existsSync(fPath), `${doc} not found`);
    const src = readFileSync(fPath, "utf-8").toLowerCase();
    const hasDisclosure =
      src.includes("ai-assisted") ||
      src.includes("ai assisted") ||
      src.includes("artificial intelligence") ||
      src.includes("generated with") ||
      src.includes("ai disclosure");
    assert(hasDisclosure, "no AI-assisted development disclosure found");
  });
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log(`\n${"=".repeat(60)}`);
console.log(`Checks passed: ${passCount}`);
console.log(`Checks failed: ${failCount}`);
console.log(`Total: ${passCount + failCount}`);

if (failCount > 0) {
  console.log("\nFailures:");
  for (const f of failures) {
    console.log(`  - ${f.name}: ${f.error}`);
  }
  process.exit(1);
} else {
  console.log("\nAll checks passed.");
  process.exit(0);
}
