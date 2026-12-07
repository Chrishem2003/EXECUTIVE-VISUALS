import test from "node:test";
import assert from "node:assert/strict";
import { generateImage } from "../image-gateway.mjs";
import { generateFalImage } from "../fal-image-gateway.mjs";

const keys = ["IMAGE_GATEWAY_ENABLED", "IMAGE_GATEWAY_ALLOW_REMOTE", "IMAGE_GATEWAY_PROVIDER", "IMAGE_GATEWAY_TIMEOUT_MS", "FAL_KEY", "FAL_IMAGE_MODEL", "FAL_IMAGE_REFERENCE_FIELD"];
const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
function restore() { for (const key of keys) saved[key] === undefined ? delete process.env[key] : process.env[key] = saved[key]; }
function response(status, body, headers = {}) {
  return { status, ok: status >= 200 && status < 300, headers: new Headers(headers), text: async () => typeof body === "string" ? body : JSON.stringify(body), arrayBuffer: async () => Buffer.from(body) };
}

test("optional async image adapter submits, polls, and returns provider image bytes", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  process.env.IMAGE_GATEWAY_ENABLED = "true";
  process.env.IMAGE_GATEWAY_ALLOW_REMOTE = "true";
  process.env.IMAGE_GATEWAY_PROVIDER = "fal";
  process.env.IMAGE_GATEWAY_TIMEOUT_MS = "10000";
  process.env.FAL_KEY = "test-key";
  process.env.FAL_IMAGE_MODEL = "fal-ai/flux/schnell";
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed.toString(), method: options.method || "GET", body: options.body, headers: options.headers || {} });
    if (options.method === "POST") return response(200, { request_id: "request_123", status_url: "https://queue.fal.run/fal-ai/flux/schnell/requests/request_123/status", response_url: "https://queue.fal.run/fal-ai/flux/schnell/requests/request_123" });
    if (parsed.hostname === "queue.fal.run" && parsed.pathname.endsWith("/status")) return response(200, { status: "COMPLETED" });
    if (parsed.hostname === "queue.fal.run") return response(200, { images: [{ url: "https://v3.fal.media/files/test-output.png" }] });
    if (parsed.hostname === "v3.fal.media") return response(200, Buffer.from([137,80,78,71,13,10,26,10,1,2,3]), { "content-length": "11", "content-type": "image/png" });
    throw new Error("Unexpected outbound host");
  };
  try {
    const result = await generateImage({ prompt: "A cinematic original landscape", size: "1024x1024" });
    assert.equal(result.provider, "fal");
    assert.equal(result.requestId, "request_123");
    assert.equal(result.model, "fal-ai/flux/schnell");
    assert.deepEqual([...result.buffer], [137,80,78,71,13,10,26,10,1,2,3]);
    assert.equal(calls[0].url, "https://queue.fal.run/fal-ai/flux/schnell");
    assert.equal(calls[0].headers.authorization, "Key test-key");
    assert.equal(JSON.parse(calls[0].body).prompt, "A cinematic original landscape");
    assert.equal(calls.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});


test("reference image is sent only through the explicitly configured model input field", async () => {
  const originalFetch = globalThis.fetch;
  process.env.IMAGE_GATEWAY_ENABLED = "true";
  process.env.IMAGE_GATEWAY_ALLOW_REMOTE = "true";
  process.env.IMAGE_GATEWAY_PROVIDER = "fal";
  process.env.IMAGE_GATEWAY_TIMEOUT_MS = "10000";
  process.env.FAL_KEY = "test-key";
  process.env.FAL_IMAGE_MODEL = "fal-ai/flux/dev";
  process.env.FAL_IMAGE_REFERENCE_FIELD = "image_url";
  let submittedPayload;
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    if (options.method === "POST") {
      submittedPayload = JSON.parse(options.body);
      return response(200, { request_id: "reference_123", status_url: "https://queue.fal.run/fal-ai/flux/dev/requests/reference_123/status", response_url: "https://queue.fal.run/fal-ai/flux/dev/requests/reference_123" });
    }
    if (parsed.pathname.endsWith("/status")) return response(200, { status: "COMPLETED" });
    if (parsed.hostname === "queue.fal.run") return response(200, { images: [{ url: "https://v3.fal.media/files/reference-output.png" }] });
    if (parsed.hostname === "v3.fal.media") return response(200, Buffer.from([137,80,78,71,13,10,26,10,1,2,3]), { "content-length": "11" });
    throw new Error("Unexpected outbound host");
  };
  try {
    const referenceImageDataUrl = "data:image/png;base64," + Buffer.from([137,80,78,71,13,10,26,10,1,2,3]).toString("base64");
    await generateImage({ prompt: "Match the reference composition", referenceImageDataUrl });
    assert.equal(submittedPayload.image_url, referenceImageDataUrl);
    assert.equal(submittedPayload.prompt, "Match the reference composition");
    process.env.FAL_IMAGE_REFERENCE_FIELD = "";
    await assert.rejects(() => generateImage({ prompt: "Must not silently drop reference", referenceImageDataUrl }), error => error.code === "IMAGE_GATEWAY_UNSUPPORTED_INPUT");
    process.env.FAL_IMAGE_REFERENCE_FIELD = "arbitrary_field";
    await assert.rejects(() => generateImage({ prompt: "Invalid field", referenceImageDataUrl }), error => error.code === "IMAGE_GATEWAY_CONFIG_INVALID");
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});

test("async image adapter fails closed without remote opt-in and rejects untrusted output hosts", async () => {
  const originalFetch = globalThis.fetch;
  process.env.IMAGE_GATEWAY_ENABLED = "true";
  process.env.IMAGE_GATEWAY_PROVIDER = "fal";
  process.env.IMAGE_GATEWAY_ALLOW_REMOTE = "false";
  process.env.FAL_KEY = "test-key";
  process.env.FAL_IMAGE_MODEL = "fal-ai/flux/schnell";
  try {
    await assert.rejects(() => generateImage({ prompt: "test" }), error => error.code === "IMAGE_GATEWAY_REMOTE_DISABLED");
    process.env.IMAGE_GATEWAY_ALLOW_REMOTE = "true";
    globalThis.fetch = async (url, options = {}) => {
      const parsed = new URL(url);
      if (options.method === "POST") return response(200, { request_id: "request_123", status_url: "https://queue.fal.run/status", response_url: "https://queue.fal.run/result" });
      if (parsed.pathname === "/status") return response(200, { status: "COMPLETED" });
      if (parsed.pathname === "/result") return response(200, { images: [{ url: "https://attacker.example/steal-or-ssrf" }] });
      throw new Error("Unexpected fetch");
    };
    await assert.rejects(() => generateImage({ prompt: "test" }), error => error.code === "IMAGE_GATEWAY_INVALID_RESPONSE");
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});

test("image gateway rejects unknown provider names instead of silently falling back", async () => {
  const originalFetch = globalThis.fetch;
  process.env.IMAGE_GATEWAY_PROVIDER = "unknown-provider";
  let requested = false;
  globalThis.fetch = async () => { requested = true; throw new Error("network should not be used"); };
  try {
    await assert.rejects(() => generateImage({ prompt: "test" }), error => error.code === "IMAGE_GATEWAY_CONFIG_INVALID");
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});

test("fal queue submission receipt is persisted before polling and can resume without resubmitting",async()=>{
 const originalFetch=globalThis.fetch,events=[];
 process.env.IMAGE_GATEWAY_ENABLED="true";process.env.IMAGE_GATEWAY_ALLOW_REMOTE="true";
 process.env.FAL_KEY="test-key";process.env.FAL_IMAGE_MODEL="fal-ai/nano-banana-2";
 process.env.IMAGE_GATEWAY_TIMEOUT_MS="10000";
 globalThis.fetch=async(url,options={})=>{
  const parsed=new URL(url);events.push("fetch:"+String(options.method||"GET")+":"+parsed.pathname);
  if(options.method==="POST")return response(200,{request_id:"durable_req_1"});
  if(parsed.pathname.endsWith("/status"))return response(200,{status:"COMPLETED"});
  if(parsed.pathname.endsWith("/requests/durable_req_1"))return response(200,{images:[{url:"https://v3.fal.media/files/durable.png"}]});
  if(parsed.hostname==="v3.fal.media")return response(200,Buffer.from([137,80,78,71,13,10,26,10,1]),{"content-length":"9"});
  throw new Error("Unexpected request "+parsed.toString());
 };
 try{
  const first=await generateFalImage({prompt:"Durable request",onSubmitted:async receipt=>{events.push("persist:"+receipt.providerTaskId);}});
  assert.equal(first.requestId,"durable_req_1");
  assert.ok(events.indexOf("persist:durable_req_1")>events.findIndex(event=>event.startsWith("fetch:POST:")));
  assert.ok(events.indexOf("persist:durable_req_1")<events.findIndex(event=>event.includes("/status")));
  events.length=0;
  const resumed=await generateFalImage({prompt:"Durable request",resumeRequestId:"durable_req_1"});
  assert.equal(resumed.requestId,"durable_req_1");
  assert.equal(events.some(event=>event.startsWith("fetch:POST:")),false,"recovery must never submit a duplicate generation request");
  assert.ok(events.some(event=>event.includes("/status")));
 }finally{globalThis.fetch=originalFetch;restore();}
});
