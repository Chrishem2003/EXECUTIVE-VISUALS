import test from "node:test";
import assert from "node:assert/strict";
import { extendNeonProviderWithAleph2 } from "../neon-aleph2-provider-extension.mjs";

function provider() {
  return Object.freeze({
    adapters: Object.freeze([]),
    assets: Object.freeze({}),
    storage: Object.freeze({}),
    authorizeJob: async () => true
  });
}

test("Aleph 2.0 provider extension is inert by default", () => {
  const base = provider();
  const result = extendNeonProviderWithAleph2({ env: {}, provider: base, fetchImpl: async () => { throw new Error("unexpected network"); } });
  assert.equal(result, base);
});

test("Aleph 2.0 provider extension fails closed without all explicit remote and billing gates", () => {
  assert.throws(() => extendNeonProviderWithAleph2({
    env: { RUNWAY_ALEPH2_ENABLED: "true" },
    provider: provider(),
    fetchImpl: async () => { throw new Error("unexpected network"); }
  }), /explicit remote gate/);
});
