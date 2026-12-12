import test from "node:test";
import assert from "node:assert/strict";
import { createNeonVideoTransformationComposition } from "../neon-video-transformation-composition.mjs";

test("durable transformation composition remains default-off and performs no database I/O", async () => {
  let queries = 0;
  const composition = await createNeonVideoTransformationComposition({
    env: { NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED: "false" },
    pool: { query: async () => { queries += 1; throw new Error("unexpected database I/O"); } }
  });
  assert.equal(composition.configured, false);
  assert.equal(composition.worker, null);
  assert.equal(queries, 0);
  assert.equal((await composition.stop()).configured, false);
  await assert.rejects(composition.submitApprovedTransformation(), error => error.code === "TRANSFORMATION_WORKER_NOT_READY");
});
