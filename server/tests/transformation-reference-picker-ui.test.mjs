import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../../src/platform/app.ts", import.meta.url), "utf8");
const styles = await readFile(new URL("../../src/platform/style.css", import.meta.url), "utf8");

test("transformation studio offers project image references as selectable private assets", () => {
  assert.ok(app.includes('const imageAssets=state.cloudAssets.filter(asset=>asset.mediaType.startsWith("image/"))'));
  assert.ok(app.includes('name="referenceAssetIds"'));
  assert.ok(app.includes('data-transformation-reference'));
  assert.ok(app.includes('data-cloud-asset-link='));
  assert.ok(app.includes('cloudAssetUrls.has(asset.id)'));
  assert.ok(app.includes('d.getAll("referenceAssetIds")'));
});

test("reference picker enforces four unique selections and clears on project switch", () => {
  assert.ok(app.includes('transformationReferenceSelection.size>=4'));
  assert.ok(app.includes('transformationReferenceSelection.add(i.value)'));
  assert.ok(app.includes('transformationReferenceSelection.delete(i.value)'));
  assert.ok(app.includes('transformationReferenceSelection.clear()'));
  assert.ok(app.includes('if(!imageAssets.some(asset=>asset.id===id))transformationReferenceSelection.delete(id)'));
  assert.ok(app.includes('new Set(referenceAssetIds).size!==referenceAssetIds.length'));
});

test("reference picker has responsive preview cards and visible selection state", () => {
  assert.ok(styles.includes(".transformation-reference-grid"));
  assert.ok(styles.includes(".transformation-reference-preview img"));
  assert.ok(styles.includes(".transformation-reference-card:has(input:checked)"));
  assert.ok(app.includes("data-transformation-reference-count"));
});
