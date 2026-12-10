import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson } from "../canonical-json.mjs";

test("canonical JSON sorts object keys recursively while preserving array order", () => {
  assert.equal(canonicalJson({ z: 1, nested: { y: true, a: "x" }, a: [3, 2] }),
    '{"a":[3,2],"nested":{"a":"x","y":true},"z":1}');
  assert.equal(canonicalJson({ a: [3, 2], nested: { a: "x", y: true }, z: 1 }),
    canonicalJson({ z: 1, nested: { y: true, a: "x" }, a: [3, 2] }));
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test("canonical JSON normalizes negative zero and accepts null-prototype records", () => {
  assert.equal(canonicalJson(-0), "0");
  const record = Object.assign(Object.create(null), { b: 2, a: 1 });
  assert.equal(canonicalJson(record), '{"a":1,"b":2}');
});

test("canonical JSON rejects values JSON.stringify would omit or coerce", () => {
  for (const value of [undefined, () => {}, Symbol("x"), 1n, NaN, Infinity, -Infinity, new Date()]) {
    assert.throws(() => canonicalJson(value), TypeError);
  }
  assert.throws(() => canonicalJson({ present: undefined }), TypeError);
  assert.throws(() => canonicalJson([, 1]), TypeError);
});

test("canonical JSON rejects cycles, accessors and symbol properties", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalJson(cyclic), /circular/);
  const accessor = {};
  Object.defineProperty(accessor, "secret", { enumerable: true, get() { return "value"; } });
  assert.throws(() => canonicalJson(accessor), /data properties/);
  const symbolKeyed = { value: 1 };
  symbolKeyed[Symbol("hidden")] = 2;
  assert.throws(() => canonicalJson(symbolKeyed), /symbol keys/);
  const custom = [1];
  custom.extra = 2;
  assert.throws(() => canonicalJson(custom), /extra properties/);
});

test("canonical JSON permits shared non-circular references", () => {
  const shared = { value: 1 };
  assert.equal(canonicalJson({ left: shared, right: shared }), '{"left":{"value":1},"right":{"value":1}}');
});
