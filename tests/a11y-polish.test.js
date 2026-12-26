import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

// ---------------------------------------------------------------------------
// WCAG 2.1 relative luminance and contrast ratio helpers
// ---------------------------------------------------------------------------

function channelLuminance(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const c = hex.replace("#", "");
  const r = parseInt(c.substr(0, 2), 16);
  const g = parseInt(c.substr(2, 2), 16);
  const b = parseInt(c.substr(4, 2), 16);
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Extract a CSS custom property value from a :root or [data-theme] block. */
function extractToken(css, selector, tokenName) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blockRegex = new RegExp(escaped + "\\s*\\{([^}]+)\\}", "m");
  const blockMatch = css.match(blockRegex);
  if (!blockMatch) return null;
  const tokenRegex = new RegExp(
    "--" + tokenName + "\\s*:\\s*(#[0-9a-fA-F]{3,8})"
  );
  const tokenMatch = blockMatch[1].match(tokenRegex);
  return tokenMatch ? tokenMatch[1] : null;
}

const css = readFileSync(join(rootDir, "styles.css"), "utf-8");
const html = readFileSync(join(rootDir, "index.html"), "utf-8");
const sw = readFileSync(join(rootDir, "sw.js"), "utf-8");
const appJs = readFileSync(join(rootDir, "js", "app.js"), "utf-8");

// ---------------------------------------------------------------------------
// Fix 2: Light-mode danger red meets WCAG AA (>= 4.5:1) on all surfaces
// ---------------------------------------------------------------------------

test("a11y: light-mode --red token meets WCAG AA on surface-2 (#eef1f4)", () => {
  const red = extractToken(css, ":root", "red");
  const surface2 = extractToken(css, ":root", "surface-2");
  assert.ok(red, "--red token not found in :root");
  assert.ok(surface2, "--surface-2 token not found in :root");
  const ratio = contrastRatio(red, surface2);
  assert.ok(
    ratio >= 4.5,
    `light --red ${red} on --surface-2 ${surface2} gives ${ratio.toFixed(2)}:1, need >= 4.5:1`
  );
});

test("a11y: light-mode --red token meets WCAG AA on surface (#ffffff)", () => {
  const red = extractToken(css, ":root", "red");
  const surface = extractToken(css, ":root", "surface");
  assert.ok(red && surface, "tokens not found");
  const ratio = contrastRatio(red, surface);
  assert.ok(
    ratio >= 4.5,
    `light --red ${red} on --surface ${surface} gives ${ratio.toFixed(2)}:1, need >= 4.5:1`
  );
});

test("a11y: light-mode --red token meets WCAG AA on page background", () => {
  const red = extractToken(css, ":root", "red");
  const bg = extractToken(css, ":root", "bg");
  assert.ok(red && bg, "tokens not found");
  const ratio = contrastRatio(red, bg);
  assert.ok(
    ratio >= 4.5,
    `light --red ${red} on --bg ${bg} gives ${ratio.toFixed(2)}:1, need >= 4.5:1`
  );
});

test("a11y: light-mode --red is the deep AA token #b91c1c (regression)", () => {
  const red = extractToken(css, ":root", "red");
  assert.equal(
    red && red.toLowerCase(),
    "#b91c1c",
    `light --red is ${red}, expected #b91c1c (the old #e74c3c gave only 3.37:1 on #eef1f4)`
  );
});

test("a11y: dark-mode --red token stays >= 5.4:1 on dark surfaces", () => {
  const red = extractToken(css, '[data-theme="dark"]', "red");
  const surface = extractToken(css, '[data-theme="dark"]', "surface");
  const surface2 = extractToken(css, '[data-theme="dark"]', "surface-2");
  const bg = extractToken(css, '[data-theme="dark"]', "bg");
  assert.ok(red && surface && surface2 && bg, "dark tokens not found");
  for (const [name, bgHex] of [
    ["surface", surface],
    ["surface-2", surface2],
    ["bg", bg],
  ]) {
    const ratio = contrastRatio(red, bgHex);
    assert.ok(
      ratio >= 5.4,
      `dark --red ${red} on ${name} ${bgHex} gives ${ratio.toFixed(2)}:1, need >= 5.4:1`
    );
  }
});

test("a11y: old oversaturated red #e74c3c does not appear in any tracked file", () => {
  const files = [
    "index.html",
    "styles.css",
    "sw.js",
    "js/app.js",
    "README.md",
    "DEVPOST_SUBMISSION_PACK.md",
  ];
  for (const f of files) {
    const src = readFileSync(join(rootDir, f), "utf-8");
    assert.ok(
      !src.toLowerCase().includes("#e74c3c"),
      `${f} still references the old low-contrast red #e74c3c`
    );
  }
});

// ---------------------------------------------------------------------------
// Fix 3: Inline SVG favicon (zero external requests, no favicon 404)
// ---------------------------------------------------------------------------

test("favicon: index.html has an inline data: URI icon link", () => {
  const match = html.match(
    /<link\s+rel="icon"[^>]*href="data:image\/svg\+xml[^"]*"/
  );
  assert.ok(match, "no inline data:image/svg+xml favicon link found in index.html");
});

test("favicon: icon href is a data: URI (zero external requests)", () => {
  const match = html.match(/<link\s+rel="icon"[^>]*href="([^"]+)"/);
  assert.ok(match, "no favicon link found");
  const href = match[1];
  assert.ok(
    href.startsWith("data:"),
    `favicon href must be a data: URI, got: ${href.slice(0, 60)}`
  );
  assert.ok(
    !href.includes("http://") && !href.includes("https://"),
    "favicon href contains an external URL"
  );
});

test("favicon: index.html contains no http:// or https:// anywhere", () => {
  assert.ok(!html.includes("http://"), "index.html contains http://");
  assert.ok(!html.includes("https://"), "index.html contains https://");
});

// ---------------------------------------------------------------------------
// Fix 4: Service worker cache bumped to signalflow-v4
// ---------------------------------------------------------------------------

test("sw.js: cache name is signalflow-v4", () => {
  const match = sw.match(/CACHE_NAME\s*=\s*"([^"]+)"/);
  assert.ok(match, "CACHE_NAME not found in sw.js");
  assert.equal(match[1], "signalflow-v4", `cache name is ${match[1]}, expected signalflow-v4`);
});

test("sw.js: old cache cleanup still scoped to signalflow- prefix", () => {
  assert.ok(
    sw.includes('startsWith("signalflow-")'),
    "sw.js cleanup no longer scopes to signalflow- prefix"
  );
});

// ---------------------------------------------------------------------------
// Fix 1: Demo overlay never covers #verdict-strip
// ---------------------------------------------------------------------------

test("overlay: mobile CSS renders .demo-overlay as position: static (in-flow)", () => {
  // Find the mobile media query block for .demo-overlay
  const mobileBlock = css.match(
    /@media\s*\(max-width:\s*768px\)\s*\{[^}]*\.demo-overlay\s*\{([^}]+)\}/s
  );
  assert.ok(mobileBlock, "no @media (max-width: 768px) block for .demo-overlay found");
  assert.ok(
    mobileBlock[1].includes("position: static"),
    "mobile .demo-overlay is not position: static"
  );
});

test("overlay: desktop .demo-overlay remains fixed-docked at viewport bottom", () => {
  const desktopBlock = css.match(/\.demo-overlay\s*\{([^}]+)\}/);
  assert.ok(desktopBlock, ".demo-overlay rule not found");
  assert.ok(
    desktopBlock[1].includes("position: fixed"),
    "desktop .demo-overlay lost position: fixed"
  );
  assert.ok(
    desktopBlock[1].includes("bottom: 0"),
    "desktop .demo-overlay lost bottom: 0 docking"
  );
});

test("overlay: showDemoStep inserts overlay after #verdict-strip, not body append", () => {
  // The JS must insert before verdictStrip.nextSibling so mobile static
  // positioning lands directly below the verdict strip in document flow.
  assert.ok(
    appJs.includes("verdictStrip.parentNode.insertBefore(overlay, verdictStrip.nextSibling)"),
    "showDemoStep does not insert overlay after #verdict-strip"
  );
  // Must NOT blindly append to body as the primary path
  const fnStart = appJs.indexOf("function showDemoStep()");
  const fnEnd = appJs.indexOf("// -----", fnStart);
  const fnBody = appJs.slice(fnStart, fnEnd > fnStart ? fnEnd : fnStart + 3000);
  const bodyAppendIdx = fnBody.indexOf("document.body.appendChild(overlay)");
  const insertBeforeIdx = fnBody.indexOf("insertBefore(overlay");
  assert.ok(
    insertBeforeIdx > -1 && (bodyAppendIdx === -1 || insertBeforeIdx < bodyAppendIdx),
    "showDemoStep must try insertBefore(verdict-strip) before any body.appendChild fallback"
  );
});

test("overlay: cancelDemo still removes .demo-overlay by class query", () => {
  assert.ok(
    appJs.includes('document.querySelector(".demo-overlay")'),
    "cancelDemo can no longer find .demo-overlay"
  );
});
