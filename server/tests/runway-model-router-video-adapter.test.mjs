import test from "node:test";
import assert from "node:assert/strict";
import { createRunwayModelRouterVideoAdapter } from "../runway-model-router-video-adapter.mjs";

const id = "497f6eca-6276-4993-bfeb-53cbbbba6f08";
const routing = {
  configId: "production-video",
  model: "gen4.5",
  provider: "runway",
  resolvedSettings: { optimizeFor: "cost", priceCeiling: 50 },
  estimatedCost: { credits: 50 }
};
const base = {
  configId: "production-video",
  apiKey: "test-key",
  enabled: true,
  allowRemote: true,
  ingestOutputs: async () => ({ assetIds: ["asset-1"] })
};

test("preflights a quote without creating a task or charging credits", async () => {
  let body;
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async (_url, options) => {
      body = JSON.parse(options.body);
      return new Response(JSON.stringify({
        routing: {
          configId: "production-video", model: "gen4.5", provider: "runway",
          resolvedSettings: { optimizeFor: "cost", priceCeiling: 50 },
          estimatedCost: { credits: 50 }
        }
      }), { status: 200 });
    }
  });
  const quote = await adapter.preflight({ prompt: "A cinematic sunrise", durationSeconds: 5 });
  assert.deepEqual(body, {
    configId: "production-video", dryRun: true,
    input: { promptText: "A cinematic sunrise", duration: 5 }
  });
  assert.equal(quote.billable, false);
  assert.equal(quote.estimatedCredits, 50);
  assert.equal(quote.estimatedUsd, 0.5);
  assert.equal(quote.priceCeilingCredits,50);
  assert.equal(quote.priceCeilingUsd,0.5);
  assert.equal(quote.model, "gen4.5");
});

test("attributes dry-run and live workflow requests with the same bounded non-PII tags",async()=>{
 const requests=[];
 const runId="323e4567-e89b-42d3-a456-426614174000";
 const nodeId="video-main";
 const requestId="workflow-"+ "a".repeat(48);
 const context={job:{input:{workflowRunId:runId,workflowNodeId:nodeId}}};
 const adapter=createRunwayModelRouterVideoAdapter({
  ...base,
  fetchImpl:async(_url,options)=>{
   requests.push(options);
   return new Response(JSON.stringify(requests.length===1?{routing}:{id,routing}));
  }
 });
 await adapter.preflight({prompt:"A cinematic sunrise",requestId},context);
 const submitted=await adapter.submit({provider:"runway",model:"model-router",prompt:"A cinematic sunrise",requestId},context);
 const dryRunTags=requests[0].headers["X-Runway-Tags"];
 const submitTags=requests[1].headers["X-Runway-Tags"];
 assert.equal(dryRunTags,submitTags);
 const tags=dryRunTags.split(",");
 assert.equal(tags.length,4);
 assert.ok(tags.includes("product:executive-visuals"));
 assert.ok(tags.includes("workflow:"+runId));
 assert.ok(tags.every(tag=>tag.length<=64&&/^[a-zA-Z0-9_./:-]{3,64}$/.test(tag)));
 assert.deepEqual(submitted.metadata.usageTags,tags);
 assert.equal(tags.some(tag=>tag.includes(nodeId)),false,"arbitrary workflow node labels must not leak into provider usage tags");
 const cost=await adapter.resolveActualCost({job:context.job,input:{requestId},submissionMetadata:submitted.metadata,
  providerTaskId:id,task:{taskId:id,status:"succeeded",cost:{credits:48}}});
 assert.match(cost.evidenceReference,/usage-tags:[a-f0-9]{32}$/);
 const tampered={...submitted.metadata,usageTags:[...tags,"customer:private-name"]};
 await assert.rejects(()=>adapter.resolveActualCost({job:context.job,input:{requestId},submissionMetadata:tampered,
  providerTaskId:id,task:{taskId:id,status:"succeeded",cost:{credits:48}}}),
  error=>error.code==="VIDEO_BUDGET_COST_UNRESOLVED");

});

test("does not require workflow tag context for standalone video jobs with a request ID",async()=>{
 let headers;
 const adapter=createRunwayModelRouterVideoAdapter({
  ...base,fetchImpl:async(_url,options)=>{headers=options.headers;return new Response(JSON.stringify({routing}));}
 });
 await adapter.preflight({prompt:"A standalone generation",requestId:"standalone-request-123"});
 assert.equal(headers["X-Runway-Tags"],undefined);
});

test("does not interpret ordinary request IDs as workflow usage attribution",async()=>{
 let headers;
 const adapter=createRunwayModelRouterVideoAdapter({...base,fetchImpl:async(_url,options)=>{
  headers=options.headers;
  return new Response(JSON.stringify({routing}),{status:200});
 }});
 await adapter.preflight({prompt:"Ordinary video request",requestId:"client-request-123"},{job:{input:{}}});
 assert.equal(headers["X-Runway-Tags"],undefined);
});

test("rejects an unbounded router or a hard provider ceiling above the workflow reservation",async()=>{
 const unbounded=createRunwayModelRouterVideoAdapter({
  ...base,fetchImpl:async()=>new Response(JSON.stringify({routing:{...routing,resolvedSettings:{optimizeFor:"cost"},estimatedCost:{credits:50}}}))
 });
 await assert.rejects(()=>unbounded.preflight({prompt:"A cinematic sunrise"}),
  error=>error.code==="RUNWAY_ROUTER_DRY_RUN_INVALID");
 const capped=createRunwayModelRouterVideoAdapter({
  ...base,fetchImpl:async()=>new Response(JSON.stringify({routing:{...routing,resolvedSettings:{...routing.resolvedSettings,priceCeiling:100}}}))
 });
 await assert.rejects(()=>capped.preflight({prompt:"A cinematic sunrise"},{job:{input:{estimated_cost:{amount:0.75}}}}),
  error=>error.code==="RUNWAY_ROUTER_DRY_RUN_INVALID");
 const estimateOverCap=createRunwayModelRouterVideoAdapter({
  ...base,fetchImpl:async()=>new Response(JSON.stringify({routing:{...routing,resolvedSettings:{...routing.resolvedSettings,priceCeiling:40}}}))
 });
 await assert.rejects(()=>estimateOverCap.preflight({prompt:"A cinematic sunrise"}),
  error=>error.code==="RUNWAY_ROUTER_DRY_RUN_INVALID");

});

test("matches the live Runway router ceiling to the admin-pinned expected value",async()=>{
 const adapter=createRunwayModelRouterVideoAdapter({
  ...base,expectedPriceCeilingCredits:40,
  fetchImpl:async()=>new Response(JSON.stringify({routing}))
 });
 await assert.rejects(()=>adapter.preflight({prompt:"A cinematic sunrise"}),
  error=>error.code==="RUNWAY_ROUTER_DRY_RUN_INVALID");
 assert.throws(()=>createRunwayModelRouterVideoAdapter({
  ...base,expectedPriceCeilingCredits:"0"
 }),error=>error.code==="RUNWAY_ROUTER_PRICE_CEILING_CONFIG_INVALID");
});

test("rejects a dry-run response that unexpectedly creates a task", async () => {
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async () => new Response(JSON.stringify({ id, routing }))
  });
  await assert.rejects(
    adapter.preflight({ prompt: "Test" }),
    error => error.code === "RUNWAY_ROUTER_DRY_RUN_INVALID"
  );
});

test("submits a live routed task and durably returns the complete routing decision", async () => {
  let request;
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return new Response(JSON.stringify({ id, routing }), { status: 200 });
    }
  });
  const result = await adapter.submit({
    provider: "runway", model: "model-router", prompt: "A cinematic sunrise",
    durationSeconds: 5, aspectRatio: "16:9"
  });
  assert.equal(request.url, "https://api.dev.runwayml.com/v1/generate/video");
  assert.equal(request.options.headers["X-Runway-Version"], "2024-11-06");
  assert.deepEqual(JSON.parse(request.options.body), {
    configId: "production-video",
    input: { promptText: "A cinematic sunrise", duration: 5, aspectRatio: "16:9" }
  });
  assert.equal(result.taskId, id);
  assert.deepEqual(result.metadata, {
    routeType: "runway-model-router", configId: "production-video", routing, usageTags: [],
    priceCeilingCredits:50,priceCeilingUsd:0.5,
    estimatedCredits: 50, estimatedAmount: 0.5, approvedMaxAmount: 0.5
  });
});

test("never treats dry-run estimates as actual customer/provider settlement", async () => {
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async () => new Response(JSON.stringify({ id, routing }))
  });
  const submitted = await adapter.submit({ provider: "runway", model: "model-router", prompt: "Test" });
  const cost = await adapter.resolveActualCost({
    submissionMetadata: submitted.metadata,
    providerTaskId: id,
    task: { taskId: id, status: "succeeded", estimatedCost: { credits: 50 }, cost: { credits: 48 } }
  });
  assert.equal(cost.amount, 0.48);
  assert.equal(cost.currency, "USD");
  assert.equal(cost.model, "model-router");
  assert.match(cost.evidenceReference, /actual-model:gen4\.5:task-cost-credits:48$/);
});

test("holds settlement when durable route metadata or completed task cost is missing", async () => {
  const adapter = createRunwayModelRouterVideoAdapter({ ...base });
  await assert.rejects(
    adapter.resolveActualCost({ submissionMetadata: {}, providerTaskId: id, task: {} }),
    error => error.code === "VIDEO_BUDGET_COST_UNRESOLVED"
  );
  await assert.rejects(
    adapter.resolveActualCost({
      submissionMetadata: { routeType: "runway-model-router", configId: "production-video", routing },
      providerTaskId: id, task: { taskId: id, status: "succeeded", estimatedCost: { credits: 50 } }
    }),
    error => error.code === "VIDEO_BUDGET_COST_UNRESOLVED"
  );
  await assert.rejects(
    adapter.resolveActualCost({
      submissionMetadata: { routeType: "runway-model-router", configId: "production-video", routing },
      providerTaskId: id, task: { taskId: id, status: "succeeded", estimatedCost: { credits: 50 }, cost: { credits: 51 } }
    }),
    error => error.code === "VIDEO_BUDGET_COST_UNRESOLVED"
  );
});

test("rejects mismatched router config and missing task identity", async () => {
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async () => new Response(JSON.stringify({ id, routing: { ...routing, configId: "other-router" } }))
  });
  await assert.rejects(
    adapter.submit({ provider: "runway", model: "model-router", prompt: "Test" }),
    error => error.code === "RUNWAY_ROUTER_RESPONSE_INVALID"
  );
});

test("refuses a live router whose hard cap changed after the non-billable preflight",async()=>{
 const changedRouting={...routing,resolvedSettings:{...routing.resolvedSettings,priceCeiling:75}};
 const adapter=createRunwayModelRouterVideoAdapter({
  ...base,fetchImpl:async()=>new Response(JSON.stringify({id,routing:changedRouting}))
 });
 await assert.rejects(()=>adapter.submit({provider:"runway",model:"model-router",prompt:"Test"},
  {job:{input:{estimated_cost:{amount:0.75}}},preflightQuote:{priceCeilingCredits:50,priceCeilingUsd:0.5}}),
  error=>error.code==="RUNWAY_ROUTER_RESPONSE_INVALID");
});

test("is disabled by default and requires private output ingestion", async () => {
  const disabled = createRunwayModelRouterVideoAdapter({ ...base, enabled: false });
  await assert.rejects(
    disabled.submit({ provider: "runway", model: "model-router", prompt: "Test" }),
    error => error.code === "RUNWAY_ROUTER_DISABLED"
  );
  assert.throws(
    () => createRunwayModelRouterVideoAdapter({ configId: "production-video", apiKey: "key" }),
    error => error.code === "RUNWAY_ROUTER_EXECUTION_GATES_MISSING"
  );
});

test("cancels rejected Runway response bodies before returning status errors", async () => {
  for (const [status, code] of [
    [401, "RUNWAY_ACCESS_DENIED"],
    [403, "RUNWAY_ACCESS_DENIED"],
    [422, "RUNWAY_REQUEST_REJECTED"],
    [429, "RUNWAY_RATE_LIMITED"],
    [500, "RUNWAY_SERVER_ERROR"],
    [503, "RUNWAY_SERVER_ERROR"]
  ]) {
    let cancelled = false;
    const adapter = createRunwayModelRouterVideoAdapter({
      ...base,
      fetchImpl: async () => new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); },
        cancel() { cancelled = true; }
      }), { status })
    });
    await assert.rejects(
      adapter.getStatus(id),
      error => error.code === code
    );
    assert.equal(cancelled, true, "response body for HTTP " + status + " should be cancelled");
  }
});

test("polls a routed task and returns only validated HTTPS output URLs", async () => {
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async () => new Response(JSON.stringify({ id, status: "SUCCEEDED", output: ["https://cdn.example.test/video.mp4"] }))
  });
  assert.deepEqual(await adapter.getStatus(id), {
    status: "succeeded", taskId: id, outputUrls: ["https://cdn.example.test/video.mp4"], provider: "runway", model: "model-router"
  });
});

test("maps one reference audio asset and rejects invalid reference media roles or counts", async () => {
  let body;
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async (_url, options) => {
      body = JSON.parse(options.body);
      return new Response(JSON.stringify({ routing }));
    }
  });
  await adapter.preflight({
    prompt: "A presenter explaining a product",
    audioMode: "reference",
    referenceAudio: [{ uri: "https://storage.example.test/audio.mp3" }]
  });
  assert.deepEqual(body.input.referenceAudio, [{ uri: "https://storage.example.test/audio.mp3" }]);
  await assert.rejects(
    adapter.preflight({ prompt: "Test", audioMode: "reference" }),
    error => error.code === "RUNWAY_ROUTER_INPUT_INVALID"
  );
  await assert.rejects(
    adapter.preflight({ prompt: "Test", referenceAudio: [{ uri: "https://storage.example.test/audio.mp3" }, { uri: "https://storage.example.test/audio2.mp3" }] }),
    error => error.code === "RUNWAY_ROUTER_INPUT_INVALID"
  );
});

test("Model Router submits a source video with the documented source role", async () => {
  let body;
  const adapter = createRunwayModelRouterVideoAdapter({
    ...base,
    fetchImpl: async (_url, options) => {
      body = JSON.parse(options.body);
      return new Response(JSON.stringify({ id, routing }));
    }
  });
  const result = await adapter.submit({
    provider: "runway", model: "model-router", operation: "video-to-video",
    prompt: "Replace the background with a modern studio while preserving the presenter and camera motion",
    durationSeconds: 12,
    referenceVideos: [{ uri: "https://storage.example.test/source.mp4", role: "source" }]
  });
  assert.equal(body.input.referenceVideos[0].role, "source");
  assert.equal(body.input.duration, 12);
  assert.equal(result.taskId, id);
  await assert.rejects(
    adapter.submit({ provider: "runway", model: "model-router", operation: "video-to-video", prompt: "Edit this", durationSeconds: 12 }),
    error => error.code === "RUNWAY_ROUTER_INPUT_INVALID"
  );
});


test("keeps model-router budget identity while preserving routed Seedance and Kling model evidence", async () => {
  for (const actualModel of ["seedance2_5", "kling_4", "kling_4_flash"]) {
    const selectedRouting = { ...routing, model: actualModel };
    const adapter = createRunwayModelRouterVideoAdapter({
      ...base,
      fetchImpl: async () => new Response(JSON.stringify({ id, routing: selectedRouting }))
    });
    const submitted = await adapter.submit({
      provider: "runway", model: "model-router", prompt: "A cinematic sequence"
    });
    const cost = await adapter.resolveActualCost({
      submissionMetadata: submitted.metadata,
      providerTaskId: id,
      task: { taskId: id, status: "succeeded", estimatedCost: { credits: 60 }, cost: { credits: 48 } }
    });
    assert.equal(cost.model, "model-router", "the settled model must match the approved budget policy key");
    assert.equal(cost.amount, 0.48);
    assert.ok(cost.evidenceReference.includes("actual-model:" + actualModel + ":"));
  }
});


test("settles realized router cost above estimate when it remains within the user's approved USD ceiling",async()=>{
 const cappedRouting={...routing,resolvedSettings:{...routing.resolvedSettings,priceCeiling:75}};
 const adapter=createRunwayModelRouterVideoAdapter({
  ...base,
  fetchImpl:async()=>new Response(JSON.stringify({id,routing:cappedRouting}))
 });
 const submitted=await adapter.submit({
  provider:"runway",model:"model-router",prompt:"A cinematic sunrise",
  estimatedProviderCredits:50,estimatedCostMicros:500000
 },{job:{input:{estimated_cost:{amount:1.00,currency:"USD"}}},
   preflightQuote:{priceCeilingCredits:75,priceCeilingUsd:0.75}});
 assert.equal(submitted.metadata.estimatedAmount,0.5);
 assert.equal(submitted.metadata.approvedMaxAmount,1.00);
 assert.equal(submitted.metadata.priceCeilingCredits,75);
 assert.equal(submitted.metadata.priceCeilingUsd,0.75);
 const cost=await adapter.resolveActualCost({
  submissionMetadata:submitted.metadata,providerTaskId:id,
  task:{taskId:id,status:"succeeded",estimatedCost:{credits:50},cost:{credits:60}}
 });
 assert.equal(cost.amount,0.6);
 assert.equal(cost.currency,"USD");
 await assert.rejects(()=>adapter.resolveActualCost({
  submissionMetadata:submitted.metadata,providerTaskId:id,
  task:{taskId:id,status:"succeeded",estimatedCost:{credits:50},cost:{credits:80}}
 }),error=>error.code==="VIDEO_BUDGET_COST_UNRESOLVED");
});
