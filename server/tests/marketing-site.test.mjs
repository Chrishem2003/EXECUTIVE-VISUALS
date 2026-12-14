import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, script, css, viteConfig] = await Promise.all([
  readFile(new URL("../../marketing.html", import.meta.url), "utf8"),
  readFile(new URL("../../src/marketing.ts", import.meta.url), "utf8"),
  readFile(new URL("../../src/platform/marketing.css", import.meta.url), "utf8"),
  readFile(new URL("../../vite.config.ts", import.meta.url), "utf8")
]);

test("public marketing page exposes the campaign workflow and studio entry point", () => {
  assert.match(html, /<title>Executive Visuals — Creative Production Studio<\/title>/);
  assert.match(html, /name="description"/);
  for (const section of ["workflow", "capabilities", "plans"]) {
    assert.match(html, new RegExp('id="' + section + '"'));
    assert.match(html, new RegExp('href="#' + section + '"'));
  }
  assert.ok((html.match(/href="\/"|href="\/"/g) || []).length >= 3);
  assert.match(html, /Pilot availability, final prices, credit allowances and payment options are being validated/);
});

test("public pricing copy does not promise unverified credit allowances or unlimited generation", () => {
  assert.match(html, /No misleading unlimited-generation promises/);
  assert.match(html, /Generation access depends on provider readiness and account authorization/);
  assert.doesNotMatch(html, /\b\d{2,5}\s+credits\s*\/\s*month/i);
  assert.doesNotMatch(html, /unlimited\s+(?:video|image|generation)/i);
});

test("marketing navigation is keyboard and mobile accessible", () => {
  assert.match(html, /aria-label="Main navigation"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-controls="site-nav"/);
  assert.match(script, /addEventListener\("click"/);
  assert.match(script, /aria-expanded/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});

test("Vite builds the public marketing page as a separate HTML entry", () => {
  assert.match(viteConfig, /marketing:\s*resolve\(root, "marketing\.html"\)/);
});

test("agency ROI calculator is interactive, bounded and clearly labeled as an estimate", () => {
  for (const id of ["roi-volume", "roi-cost", "roi-currency", "roi-reduction", "roi-monthly", "roi-annual"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /Your assumptions stay in this browser/);
  assert.match(html, /not a savings guarantee/i);
  assert.match(html, /UGX — Ugandan Shilling/);
  assert.match(script, /currency === "USD" \|\| currency === "UGX"/);
  assert.match(script, /currency === "UGX" \? 0 : 2/);
  assert.match(script, /currency === "UGX" \? 1000000000 : 100000/);
  assert.match(script, /Number\.isInteger\(volume\)/);
  assert.match(script, /reduction >= 0 && reduction <= 90/);
  assert.match(script, /monthlySavings \* 12/);
  assert.match(script, /addEventListener\("input", updateRoiScenario\)/);
  assert.doesNotMatch(script, /\b(?:fetch|XMLHttpRequest|sendBeacon)\b/);
  assert.match(css, /\.roi-panel/);
});
