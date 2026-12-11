import test from "node:test";
import assert from "node:assert/strict";
import { createFalAsyncVideoClient } from "../fal-video-async.mjs";

const requestId = "019a1b2c-3d4e-7f80-9a1b-2c3d4e5f6a7b";
const model = "fal-ai/veo/v3.1";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function clientWithStatus(statusBody) {
  const calls = [];
  const client = createFalAsyncVideoClient({
    apiKey: "test-key",
    model,
    enabled: true,
    allowRemote: true,
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(url);
      calls.push({ url: parsed.toString(), method: options.method || "GET" });
      if (options.method === "POST") {
        return json({ request_id: requestId });
      }
      if (parsed.pathname.endsWith("/status")) return json(statusBody);
      throw new Error("Unexpected FAL URL " + parsed.toString());
    }
  });
  return { client, calls };
}

test("FAL status receipt must echo the exact persisted request ID", async () => {
  const { client } = clientWithStatus({
    request_id: "019a1b2c-3d4e-7f80-9a1b-2c3d4e5f6a7c",
    status: "IN_PROGRESS"
  });
  const task = await client.submit({ prompt: "A cinematic landscape" });
  await assert.rejects(
    () => client.status(task),
    error => error.code === "VIDEO_GATEWAY_TASK_ID_MISMATCH"
  );
});

test("FAL status receipt accepts the exact request ID and preserves lifecycle state", async () => {
  const { client, calls } = clientWithStatus({
    request_id: requestId,
    status: "IN_QUEUE",
    queue_position: 2
  });
  const task = await client.submit({ prompt: "A cinematic landscape" });
  const status = await client.status(task);
  assert.equal(status.requestId, requestId);
  assert.equal(status.status, "IN_QUEUE");
  assert.equal(status.queuePosition, 2);
  assert.equal(calls.length, 2);
});

test("FAL status receipt fails closed when the provider omits its request ID", async () => {
  const { client } = clientWithStatus({ status: "COMPLETED" });
  const task = await client.submit({ prompt: "A cinematic landscape" });
  await assert.rejects(
    () => client.status(task),
    error => error.code === "VIDEO_GATEWAY_TASK_ID_MISMATCH"
  );
});
