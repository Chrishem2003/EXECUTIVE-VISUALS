import test from "node:test";
import assert from "node:assert/strict";
import { createProviderAwareCloudVideoWorkerComposition } from "../cloud-video-provider-worker-composition.mjs";

const env = {
  CLOUD_VIDEO_WORKER_ENABLED: "true",
  VIDEO_GATEWAY_ENABLED: "true",
  VIDEO_GATEWAY_ALLOW_REMOTE: "true",
  FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
  FAL_KEY: "queue-test-key",
  FAL_BILLING_KEY: "billing-test-key"
};
const base = {
  workerId: "provider-worker-test",
  url: "https://example.supabase.co",
  serviceRoleKey: "test-service-role-key",
  env,
  fetchImpl: async () => { throw new Error("network must not run during composition"); },
  allowedOutputHosts: ["fal.media", "*.fal.media"],
  validateMedia: async () => ({ valid: true, mediaType: "video/mp4" }),
  createAdapters: ({ ingestOutputs }) => [{
    provider: "fal",
    model: "fal-ai/wan/v2.7/text-to-video",
    async submit() { throw new Error("not called during composition"); },
    async getStatus() { throw new Error("not called during composition"); },
    async ingestOutputs(args) { return ingestOutputs(args); },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test:billing-event" }; }
  }]
};

test("provider-aware composition resolves modern Supabase secret from injected environment",()=>{
 const modernEnv={...env,SUPABASE_SECRET_KEY:"sb_secret_modern"};
 const worker=createProviderAwareCloudVideoWorkerComposition({...base,serviceRoleKey:undefined,env:modernEnv});
 assert.ok(worker);
});

test("provider-aware worker composition is disabled without explicit cloud-worker opt-in", () => {
  assert.throws(
    () => createProviderAwareCloudVideoWorkerComposition({ ...base, env: { ...env, CLOUD_VIDEO_WORKER_ENABLED: "false" } }),
    /explicit CLOUD_VIDEO_WORKER_ENABLED=true/
  );
});

test("provider-aware worker composition requires both remote execution gates", () => {
  assert.throws(
    () => createProviderAwareCloudVideoWorkerComposition({ ...base, env: { ...env, VIDEO_GATEWAY_ALLOW_REMOTE: "false" } }),
    /VIDEO_GATEWAY_ENABLED=true and VIDEO_GATEWAY_ALLOW_REMOTE=true/
  );
});

test("provider-aware worker composition requires explicit output hostname allowlisting", () => {
  assert.throws(
    () => createProviderAwareCloudVideoWorkerComposition({ ...base, allowedOutputHosts: [] }),
    /explicit bounded hostname allowlist/
  );
});

test("composes provider adapters with Supabase queue, ledger and private asset services without network I/O", () => {
  let adapterFactoryCalls = 0;
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: ({ ingestOutputs, assets, fetchImpl }) => {
      adapterFactoryCalls += 1;
      assert.equal(typeof ingestOutputs, "function");
      assert.ok(assets);
      assert.equal(typeof fetchImpl, "function");
      return base.createAdapters({ ingestOutputs });
    }
  });
  assert.equal(adapterFactoryCalls, 1);
  assert.deepEqual(worker.listSupported(), ["fal:fal-ai/wan/v2.7/text-to-video"]);
  assert.equal(typeof worker.runCycle, "function");
  assert.equal(typeof worker.recoverExpired, "function");
});

test("rejects providers without provider-owned ingestion and actual billing evidence", () => {
  assert.throws(
    () => createProviderAwareCloudVideoWorkerComposition({
      ...base,
      createAdapters: () => [{
        provider: "fal", model: "fal-ai/wan/v2.7/text-to-video",
        async submit() {}, async getStatus() {}
      }]
    }),
    /private output ingestion and authoritative cost reconciliation/
  );
});




test("registers Luma Ray 3.2 only behind global and provider-specific gates with settled-cost evidence", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      LUMA_VIDEO_ENABLED: "true",
      LUMA_VIDEO_ALLOW_REMOTE: "true",
      LUMA_AGENTS_API_KEY: "test-luma-key",
      LUMA_USD_PER_CREDIT: "0.003"
    }
  });
  assert.ok(worker.listSupported().includes("luma:ray-3.2"));
});

test("Luma registration fails closed for partial enablement, missing credentials or missing billing rate", () => {
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: { ...env, LUMA_VIDEO_ENABLED: "true", LUMA_AGENTS_API_KEY: "test-luma-key", LUMA_USD_PER_CREDIT: "0.003" }
  }), error => error.code === "LUMA_VIDEO_REMOTE_DISABLED");
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: { ...env, LUMA_VIDEO_ENABLED: "true", LUMA_VIDEO_ALLOW_REMOTE: "true", LUMA_USD_PER_CREDIT: "0.003" }
  }), error => error.code === "LUMA_VIDEO_CONFIGURATION_MISSING");
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: { ...env, LUMA_VIDEO_ENABLED: "true", LUMA_VIDEO_ALLOW_REMOTE: "true", LUMA_AGENTS_API_KEY: "test-luma-key" }
  }), error => error.code === "LUMA_BILLING_RATE_REQUIRED");
});

test("defaults to the exact FAL provider registration when no custom adapter factory is supplied", () => {
  let networkCalls = 0;
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
      FAL_KEY: "queue-test-key",
      FAL_BILLING_KEY: "billing-test-key"
    },
    fetchImpl: async () => { networkCalls += 1; throw new Error("network must not run during construction"); },
    createAdapters: undefined
  });
  assert.deepEqual(worker.listSupported(), ["fal:fal-ai/wan/v2.7/text-to-video"]);
  assert.equal(networkCalls, 0);
});


test("registers Runway text and video-edit adapters only with explicit task-cost and source-resolution dependencies", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
      FAL_KEY: "queue-test-key",
      FAL_BILLING_KEY: "billing-test-key",
      RUNWAY_VIDEO_MODELS: "gen4.5,aleph2,magnific_video_upscaler_creative,ruby",
      RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_VIDEO_ALLOW_REMOTE: "false"
    },
    resolveRunwayActualCost: Object.assign(async () => ({
      amount: 1, currency: "USD", evidenceReference: "test:runway-task-ledger"
    }), { assertAvailable: async () => true }),
    prepareRunwayInput: async () => ({}),
    resolveRunwaySourceMetadata: async () => ({})
  });
  assert.deepEqual(worker.listSupported(), [
    "fal:fal-ai/wan/v2.7/text-to-video",
    "runway:aleph2",
    "runway:gen4.5",
    "runway:magnific_video_upscaler_creative",
    "runway:ruby"
  ]);
});

test("registers Veo 3.1 standard and Fast through the shared Runway worker without enabling paid execution", () => {
  const resolveRunwayActualCost = async ({ providerTaskId, model }) => ({
    amount: 1, currency: "USD", evidenceReference: "test:runway-veo:" + model + ":" + providerTaskId
  });
  resolveRunwayActualCost.assertAvailable = async () => true;
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      RUNWAY_VIDEO_MODELS: "veo3.1,veo3.1_fast",
      RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_VIDEO_ALLOW_REMOTE: "false"
    },
    resolveRunwayActualCost
  });
  assert.deepEqual(worker.listSupported(), [
    "fal:fal-ai/wan/v2.7/text-to-video",
    "runway:veo3.1",
    "runway:veo3.1_fast"
  ]);
});

test("rejects Veo registration without authoritative task-level billing evidence", () => {
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: { ...env, RUNWAY_VIDEO_MODELS: "veo3.1", RUNWAY_API_KEY: "runway-test-key" }
  }), /Enterprise workspace usage gate/);
});

test("Veo worker composition creates the exact-task Enterprise billing resolver only behind its opt-in", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      RUNWAY_VIDEO_MODELS: "veo3.1,veo3.1_fast",
      RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_VIDEO_ALLOW_REMOTE: "false",
      RUNWAY_WORKSPACE_USAGE_ENABLED: "true"
    }
  });
  assert.deepEqual(worker.listSupported(), [
    "fal:fal-ai/wan/v2.7/text-to-video",
    "runway:veo3.1",
    "runway:veo3.1_fast"
  ]);
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env, RUNWAY_VIDEO_MODELS: "veo3.1", RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_WORKSPACE_USAGE_ENABLED: "false"
    }
  }), /Enterprise workspace usage gate/);
});

test("uses the task-receipt cost resolver by default for supported non-Veo Runway models", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      RUNWAY_VIDEO_MODELS: "gen4.5",
      RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_VIDEO_ALLOW_REMOTE: "false"
    }
  });
  assert.ok(worker.listSupported().includes("runway:gen4.5"));
});

test("Aleph2 worker registration composes the built-in owner-scoped private source resolver", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
      FAL_KEY: "queue-test-key",
      FAL_BILLING_KEY: "billing-test-key",
      RUNWAY_VIDEO_MODELS: "aleph2",
      RUNWAY_API_KEY: "runway-test-key"
    },
    resolveRunwayActualCost: Object.assign(async () => ({
      amount: 1, currency: "USD", evidenceReference: "test:runway-task-ledger"
    }), { assertAvailable: async () => true })
  });
  assert.ok(worker.listSupported().includes("runway:aleph2"));
});


test("rejects unknown or duplicate Runway model registrations before constructing a worker", () => {
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, runwayModels: ["gen4.5", "unknown-model"]
  }), /unique list of explicitly supported model profiles/);
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, runwayModels: ["gen4.5", "gen4.5"]
  }), /unique list of explicitly supported model profiles/);
});


test("source-edit model registration composes server-side source metadata probing by default", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
      FAL_KEY: "queue-test-key",
      FAL_BILLING_KEY: "billing-test-key",
      RUNWAY_VIDEO_MODELS: "aleph2",
      RUNWAY_API_KEY: "runway-test-key"
    },
    resolveRunwayActualCost: Object.assign(async () => ({
      amount: 1, currency: "USD", evidenceReference: "test:runway-task-ledger"
    }), { assertAvailable: async () => true })
  });
  assert.ok(worker.listSupported().includes("runway:aleph2"));
});


test("Google Omni worker registration requires all transport gates, a verified connection and approved-input callbacks", () => {
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: { ...env, GOOGLE_OMNI_VIDEO_ENABLED: "true", GOOGLE_OMNI_VIDEO_ALLOW_REMOTE: "true" }
  }), /both Gemini transport gates/);
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: {
      ...env, GOOGLE_OMNI_VIDEO_ENABLED: "true", GOOGLE_OMNI_VIDEO_ALLOW_REMOTE: "true",
      GEMINI_OMNI_ENABLED: "true", GEMINI_OMNI_ALLOW_REMOTE: "true",
      GOOGLE_OMNI_CONNECTION_STATUS: "connected"
    },
    providerDependencies: {
      googleOmniAssertConnection: async () => ({ connected: true, verified: true, connectionId: "google-connection-test" })
    }
  }), /durable approval, owner\/project authorization and private-input planning callbacks/);
});

test("Google Omni adapter can be injected only behind all explicit gates", () => {
  const googleOmniIntegration = {
    adapter: {
      provider: "google", model: "gemini-omni-1.1-flash",
      async prepareInput() { return {}; },
      async submit() { return { taskId: "v1_test123", status: "queued" }; },
      async getStatus() { return { taskId: "v1_test123", status: "succeeded" }; }
    },
    async ingestOutputs() { return { assetIds: ["asset-google"] }; },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test:google-cost" }; }
  };
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    providerDependencies: { googleOmniIntegration }
  }), /cannot be injected while its explicit provider gates are disabled/);
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: {
      ...env, GOOGLE_OMNI_VIDEO_ENABLED: "true", GOOGLE_OMNI_VIDEO_ALLOW_REMOTE: "true",
      GEMINI_OMNI_ENABLED: "true", GEMINI_OMNI_ALLOW_REMOTE: "true",
      GOOGLE_OMNI_CONNECTION_STATUS: "connected"
    },
    providerDependencies: {
      googleOmniIntegration,
      googleOmniAssertConnection: async () => ({ connected: true, verified: true, connectionId: "google-connection-test" })
    }
  });
  assert.ok(worker.listSupported().includes("google:gemini-omni-1.1-flash"));
});

test("registers Runway Model Router only from an explicit saved config and remote opt-in", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env,
      RUNWAY_MODEL_ROUTER_ENABLED: "true",
      RUNWAY_VIDEO_ROUTER_CONFIG: "production-video",
      RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_VIDEO_ALLOW_REMOTE: "true"
    }
  });
  assert.ok(worker.listSupported().includes("runway:model-router"));
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    env: {
      ...env, RUNWAY_MODEL_ROUTER_ENABLED: "true",
      RUNWAY_API_KEY: "runway-test-key", RUNWAY_VIDEO_ALLOW_REMOTE: "true"
    }
  }), /RUNWAY_VIDEO_ROUTER_CONFIG/);
});

test("Runway Model Router worker can be composed without FAL credentials", () => {
 const worker=createProviderAwareCloudVideoWorkerComposition({
  ...base,createAdapters:undefined,
  env:{
   CLOUD_VIDEO_WORKER_ENABLED:"true",VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true",
   RUNWAY_MODEL_ROUTER_ENABLED:"true",RUNWAY_VIDEO_ROUTER_CONFIG:"production-video",
   RUNWAY_API_KEY:"runway-test-key",RUNWAY_VIDEO_ALLOW_REMOTE:"true"
  }
 });
 assert.deepEqual(worker.listSupported(),["runway:model-router"]);
});


test("Google Omni remains fail-closed until the connection status and live verifier are both present", () => {
  const allGates = {
    ...env, GOOGLE_OMNI_VIDEO_ENABLED: "true", GOOGLE_OMNI_VIDEO_ALLOW_REMOTE: "true",
    GEMINI_OMNI_ENABLED: "true", GEMINI_OMNI_ALLOW_REMOTE: "true"
  };
  const verifier = async () => ({ connected: true, verified: true, connectionId: "google-connection-test" });
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined, env: allGates,
    providerDependencies: { googleOmniAssertConnection: verifier }
  }), /account connection is complete and verified/);
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: { ...allGates, GOOGLE_OMNI_CONNECTION_STATUS: "connected" }
  }), /live connection verifier/);
});


test("registers verified Seedance 2.5 and Kling 4 models in the durable Runway worker", () => {
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base,
    createAdapters: undefined,
    runwayModels: ["seedance2_5", "kling_4", "kling_4_flash"],
    env: {
      ...env,
      FAL_VIDEO_MODEL: "fal-ai/wan/v2.7/text-to-video",
      FAL_KEY: "queue-test-key",
      FAL_BILLING_KEY: "billing-test-key",
      RUNWAY_API_KEY: "runway-test-key",
      RUNWAY_VIDEO_ALLOW_REMOTE: "true"
    },
    resolveRunwayActualCost: async () => ({
      amount: 0.2, currency: "USD", evidenceReference: "test:runway-task-cost"
    })
  });
  assert.ok(worker.listSupported().includes("runway:seedance2_5"));
  assert.ok(worker.listSupported().includes("runway:kling_4"));
  assert.ok(worker.listSupported().includes("runway:kling_4_flash"));
});

test("registers Kling 3.0 4K in the durable Runway worker allowlist",()=>{
 const worker=createProviderAwareCloudVideoWorkerComposition({
  ...base,createAdapters:undefined,runwayModels:["kling3.0_4k"],
  env:{...env,FAL_VIDEO_MODEL:"fal-ai/wan/v2.7/text-to-video",FAL_KEY:"queue-test-key",FAL_BILLING_KEY:"billing-test-key",RUNWAY_API_KEY:"runway-test-key",RUNWAY_VIDEO_ALLOW_REMOTE:"true"},
  resolveRunwayActualCost:async()=>({amount:0.2,currency:"USD",evidenceReference:"test:runway-task-cost"})
 });
 assert.ok(worker.listSupported().includes("runway:kling3.0_4k"));
});


test("provider-aware worker can construct the opt-in server-side subscription reader without network activity",()=>{
 let networkCalls=0;
 const worker=createProviderAwareCloudVideoWorkerComposition({
  ...base,
  env:{...env,CLOUD_VIDEO_SUBSCRIPTION_ENTITLEMENTS_REQUIRED:"true"},
  fetchImpl:async()=>{networkCalls++;throw new Error("network must not run during composition");}
 });
 assert.deepEqual(worker.listSupported(),["fal:fal-ai/wan/v2.7/text-to-video"]);
 assert.equal(networkCalls,0);
});


test("registers Kling 4.5 in the durable worker while preserving the remote execution gates",()=>{
 const worker=createProviderAwareCloudVideoWorkerComposition({
  ...base,createAdapters:undefined,runwayModels:["kling_4_5"],
  env:{...env,FAL_VIDEO_MODEL:"fal-ai/wan/v2.7/text-to-video",FAL_KEY:"queue-test-key",FAL_BILLING_KEY:"billing-test-key",RUNWAY_API_KEY:"runway-test-key",RUNWAY_VIDEO_ALLOW_REMOTE:"true"},
  resolveRunwayActualCost:async()=>({amount:0.2,currency:"USD",evidenceReference:"test:runway-task-cost"})
 });
 assert.ok(worker.listSupported().includes("runway:kling_4_5"));
});


test("Vertex Omni 1.2 registration remains disabled unless all provider gates are explicit", () => {
  const integration = {
    adapter: {
      provider: "google", model: "gemini-omni-1.2-flash",
      async prepareInput() {}, async preflight() {}, async submit() {}, async getStatus() {}
    },
    async ingestOutputs() { return { assetIds: ["asset-vertex"] }; },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test:vertex-usage" }; }
  };
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    providerDependencies: { googleOmniVertexIntegration: integration }
  }), /cannot be injected while its explicit provider gates are disabled/);
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: { ...env, GOOGLE_OMNI_VERTEX_VIDEO_ENABLED: "true" },
    providerDependencies: { googleOmniVertexIntegration: integration }
  }), /both shared Google and Vertex-specific remote execution gates/);
});

test("Vertex Omni 1.2 requires verified Google Cloud connection status and live verifier", () => {
  const integration = {
    adapter: {
      provider: "google", model: "gemini-omni-1.2-flash",
      async prepareInput() {}, async preflight() {}, async submit() {}, async getStatus() {}
    },
    async ingestOutputs() { return { assetIds: ["asset-vertex"] }; },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test:vertex-usage" }; }
  };
  const gates = {
    ...env,
    GOOGLE_OMNI_VIDEO_ENABLED: "true", GOOGLE_OMNI_VIDEO_ALLOW_REMOTE: "true",
    GOOGLE_OMNI_VERTEX_VIDEO_ENABLED: "true", GOOGLE_OMNI_VERTEX_VIDEO_ALLOW_REMOTE: "true"
  };
  const verifier = async () => ({ connected: true, verified: true, connectionId: "vertex-connection-test" });
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined, env: gates,
    providerDependencies: { googleOmniVertexIntegration: integration, googleOmniVertexAssertConnection: verifier }
  }), /external Google Cloud connection is complete and verified/);
  assert.throws(() => createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: { ...gates, GOOGLE_OMNI_VERTEX_CONNECTION_STATUS: "connected" },
    providerDependencies: { googleOmniVertexIntegration: integration }
  }), /live Google Cloud connection verifier/);
});

test("registers Vertex Omni 1.2 as a separate model only behind all verified execution gates", () => {
  const integration = {
    adapter: {
      provider: "google", model: "gemini-omni-1.2-flash",
      async prepareInput() {}, async preflight() {}, async submit() {}, async getStatus() {}
    },
    async ingestOutputs() { return { assetIds: ["asset-vertex"] }; },
    async resolveActualCost() { return { amount: 0.1, currency: "USD", evidenceReference: "test:vertex-usage" }; }
  };
  const worker = createProviderAwareCloudVideoWorkerComposition({
    ...base, createAdapters: undefined,
    env: {
      ...env,
      GOOGLE_OMNI_VIDEO_ENABLED: "true", GOOGLE_OMNI_VIDEO_ALLOW_REMOTE: "true",
      GOOGLE_OMNI_VERTEX_VIDEO_ENABLED: "true", GOOGLE_OMNI_VERTEX_VIDEO_ALLOW_REMOTE: "true",
      GOOGLE_OMNI_VERTEX_CONNECTION_STATUS: "connected"
    },
    providerDependencies: {
      googleOmniVertexIntegration: integration,
      googleOmniVertexAssertConnection: async ({ provider, model, operation }) => {
        assert.equal(provider, "google");
        assert.equal(model, "gemini-omni-1.2-flash");
        assert.ok(operation);
        return { connected: true, verified: true, connectionId: "vertex-connection-test" };
      }
    }
  });
  assert.ok(worker.listSupported().includes("google:gemini-omni-1.2-flash"));
});
