import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalSeasonOtioJson, computeSeasonOtioSnapshotChecksum } from "../../src/core/season-otio-snapshot-integrity.ts";

test("canonical OTIO JSON sorts object keys recursively but preserves array order", () => {
  assert.equal(
    canonicalSeasonOtioJson({ z: 1, a: { y: 2, x: 3 }, list: [2, 1] }),
    '{"a":{"x":3,"y":2},"list":[2,1],"z":1}'
  );
});

test("canonical OTIO JSON rejects non-JSON values and non-finite numbers", () => {
  for (const value of [undefined, () => 1, 1n, Symbol("x"), NaN, Infinity, -Infinity]) {
    assert.throws(() => canonicalSeasonOtioJson(value));
  }
});

test("canonical OTIO JSON rejects sparse, extended and accessor-backed arrays", () => {
  const sparse = new Array(2);
  const extended = [1];
  (extended as number[] & { extra?: number }).extra = 2;
  const accessor: unknown[] = [];
  Object.defineProperty(accessor, "0", { enumerable: true, get: () => 1 });
  accessor.length = 1;
  assert.throws(() => canonicalSeasonOtioJson(sparse), /sparse or extended array/);
  assert.throws(() => canonicalSeasonOtioJson(extended), /sparse or extended array/);
  assert.throws(() => canonicalSeasonOtioJson(accessor), /invalid array element/);
});

test("canonical OTIO JSON rejects symbols, accessors and non-plain objects", () => {
  const symbolKey = { value: 1, [Symbol("hidden")]: 2 };
  const accessor = Object.defineProperty({}, "value", { enumerable: true, get: () => 1 });
  assert.throws(() => canonicalSeasonOtioJson(symbolKey), /symbol key/);
  assert.throws(() => canonicalSeasonOtioJson(accessor), /invalid property/);
  assert.throws(() => canonicalSeasonOtioJson(new Date()), /non-plain object/);
});

test("snapshot checksum matches SHA-256 of canonical JSON", async () => {
  const snapshot = { OTIO_SCHEMA: "Timeline.1", metadata: { z: true, a: "stable" }, tracks: [] };
  const expected = createHash("sha256").update(canonicalSeasonOtioJson(snapshot)).digest("hex");
  assert.equal(await computeSeasonOtioSnapshotChecksum(snapshot), expected);
});

test("snapshot checksum changes when the persisted timeline content changes", async () => {
  const original = { OTIO_SCHEMA: "Timeline.1", tracks: [{ name: "main", children: [] }] };
  const changed = { OTIO_SCHEMA: "Timeline.1", tracks: [{ name: "main", children: [{ id: "shot-2" }] }] };
  assert.notEqual(await computeSeasonOtioSnapshotChecksum(original), await computeSeasonOtioSnapshotChecksum(changed));
});
