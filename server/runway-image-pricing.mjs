const SOURCE="https://docs.dev.runwayml.com/guides/pricing/";
const fail=(message,code)=>Object.assign(new Error(message),{code});
const TIERS=Object.freeze({
  "1K":Object.freeze({
    "1920:1920":"1:1","1536:1920":"4:5","1920:1536":"4:5",
    "1440:1920":"3:4","1920:1440":"3:4","1280:1920":"2:3","1920:1280":"2:3",
    "1088:1920":"9:16","1920:1088":"9:16","2048:880":"21:9"
  }),
  "2K":Object.freeze({
    "2560:2560":"1:1","2048:2560":"4:5","2560:2048":"4:5",
    "1920:2560":"3:4","2560:1920":"3:4","1712:2560":"2:3","2560:1712":"2:3",
    "1440:2560":"9:16","2560:1440":"9:16","2912:1248":"21:9"
  }),
  "4K":Object.freeze({
    "2880:2880":"1:1","2560:3200":"4:5","3200:2560":"4:5",
    "2448:3264":"3:4","3264:2448":"3:4","2336:3504":"2:3","3504:2336":"2:3",
    "2160:3840":"9:16","3840:2160":"9:16","3840:1648":"21:9"
  })
});
const TABLE=Object.freeze({
  "1K":{
    "1:1":{low:2,medium:3,high:11},"4:5":{low:1,medium:2,high:8},
    "3:4":{low:1,medium:2,high:7},"2:3":{low:1,medium:2,high:6},
    "9:16":{low:1,medium:2,high:5},"21:9":{low:1,medium:1,high:4}
  },
  "2K":{
    "1:1":{low:2,medium:4,high:16},"4:5":{low:2,medium:3,high:11},
    "3:4":{low:2,medium:3,high:10},"2:3":{low:1,medium:2,high:8},
    "9:16":{low:1,medium:2,high:6},"21:9":{low:1,medium:2,high:5}
  },
  "4K":{
    "1:1":{low:3,medium:5,high:19},"4:5":{low:2,medium:4,high:15},
    "3:4":{low:2,medium:4,high:14},"2:3":{low:2,medium:4,high:13},
    "9:16":{low:2,medium:3,high:11},"21:9":{low:1,medium:2,high:7}
  }
});
function resolveSize(ratio){
  if(ratio==="auto")return {resolution:"4K",ratioCategory:"1:1",auto:true};
  if(typeof ratio!=="string"||!/^[0-9]{2,5}:[0-9]{2,5}$/.test(ratio))throw fail("ratio must be auto or one of the exact documented pixel width:height sizes.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  for(const [resolution,sizes] of Object.entries(TIERS)){
    if(Object.hasOwn(sizes,ratio))return {resolution,ratioCategory:sizes[ratio],auto:false};
  }
  throw fail("ratio is not one of the 30 documented GPT Image 2.6 pixel sizes.","RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");
}
export function estimateRunwayImageCredits(options={}){
  if(!options||typeof options!=="object"||Array.isArray(options))throw fail("Pricing options must be an object.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  const allowed=new Set(["model","resolution","ratio","quality","reasoningEffort","background","outputCount","referenceImageCount","pricingDate"]);
  const unknown=Object.keys(options).filter(key=>!allowed.has(key));
  if(unknown.length)throw fail("Unsupported pricing options: "+unknown.join(", "),"RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");
  const {model,resolution,ratio="auto",quality="high",reasoningEffort="high",background="auto",outputCount=1,referenceImageCount=0,pricingDate}=options;
  if(!["gpt_image_2_6_flare","gpt_image_2_6_sunburst"].includes(model))throw fail("No verified image pricing formula exists for this model.","RUNWAY_IMAGE_PRICE_UNSUPPORTED_MODEL");
  if(!["low","medium","high"].includes(quality))throw fail("quality must be low, medium or high.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  if(!["low","medium","high"].includes(reasoningEffort))throw fail("reasoningEffort must be low, medium or high.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  if(!["auto","opaque","transparent"].includes(background))throw fail("background must be auto, opaque or transparent.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  if(!Number.isSafeInteger(outputCount)||outputCount<1||outputCount>10)throw fail("outputCount must be an integer from 1 to 10.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  if(!Number.isSafeInteger(referenceImageCount)||referenceImageCount<0||referenceImageCount>16)throw fail("referenceImageCount must be an integer from 0 to 16.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  if(typeof pricingDate!=="string"||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(pricingDate)||Number.isNaN(Date.parse(pricingDate+"T00:00:00Z"))||new Date(pricingDate+"T00:00:00Z").toISOString().slice(0,10)!==pricingDate)throw fail("pricingDate must be a valid explicit YYYY-MM-DD value.","RUNWAY_IMAGE_PRICE_INPUT_REQUIRED");
  const size=resolveSize(ratio);
  if(resolution!==undefined&&!size.auto&&resolution!==size.resolution)throw fail("resolution does not match the selected exact pixel ratio size.","RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  const perImage=TABLE[size.resolution][size.ratioCategory][quality];
  const credits=(perImage+referenceImageCount)*outputCount;
  return Object.freeze({
    provider:"runway",model,pricingDate,source:SOURCE,
    estimatedCredits:credits,estimatedUsd:Math.round(credits*0.01*10000)/10000,
    currency:"USD",resolution:size.resolution,ratio,ratioCategory:size.ratioCategory,quality,reasoningEffort,background,outputCount,referenceImageCount,
    formula:"("+perImage+" credits/image + "+referenceImageCount+" reference-image credits/output) × "+outputCount+" outputs",
    autoResolutionReserve:size.auto,
    evidenceType:"published_price_estimate",billable:false,settlementEligible:false
  });
}
export function listRunwayImageModels(){
  return ["gpt_image_2_6_flare","gpt_image_2_6_sunburst"].map(id=>Object.freeze({
    id,provider:"runway",availability:"pricing_verified_adapter_pending",executionAdapter:null,executable:false,
    promptMaxCharacters:32000,maxReferenceImages:16,resolutions:Object.freeze(["1K","2K","4K"]),outputCounts:Object.freeze({min:1,max:1}),
    sizeTiers:Object.freeze(Object.keys(TIERS)),supportedPixelSizes:Object.freeze(Object.fromEntries(Object.entries(TIERS).map(([tier,sizes])=>[tier,Object.freeze(Object.keys(sizes))]))),
    qualities:Object.freeze(["low","medium","high"]),reasoningEfforts:Object.freeze(["low","medium","high"]),
    backgrounds:Object.freeze(["auto","opaque","transparent"]),outputFormat:"png",
    pricingSource:SOURCE
  }));
}

const NANO_BANANA_3_SOURCE = "https://docs.dev.runwayml.com/changelog/";
const NANO_BANANA_3_PRICING_DATE = "2026-12-11";
const NANO_BANANA_3_RESOLUTION_CREDITS = Object.freeze({ "1K": 4, "2K": 6, "4K": 12, "8K": 35 });
const NANO_BANANA_3_UPSCALE_CREDITS = Object.freeze({ "2K": 6, "4K": 12, "8K": 35 });
const NANO_BANANA_3_RESOLUTION_ORDER = Object.freeze(["1K", "2K", "4K", "8K"]);

function validatePricingDate(value) {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ||
      Number.isNaN(Date.parse(value + "T00:00:00Z")) ||
      new Date(value + "T00:00:00Z").toISOString().slice(0, 10) !== value) {
    throw fail("pricingDate must be a valid explicit YYYY-MM-DD value.", "RUNWAY_IMAGE_PRICE_INPUT_REQUIRED");
  }
  return value;
}

/**
 * Published Runway Dev credit estimates for Nano Banana 3 operations.
 * This is deliberately separate from listRunwayImageModels(): no Nano Banana 3
 * generation adapter is advertised as executable until its task lifecycle,
 * private output ingestion and billing settlement are independently tested.
 */
export function estimateRunwayNanoBanana3Credits(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw fail("Pricing options must be an object.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  }
  const allowed = new Set([
    "model", "operation", "resolution", "inputResolution", "outputCount",
    "referenceImageCount", "hasMask", "outputFormat", "background",
    "thinkingLevel", "ratio", "pricingDate"
  ]);
  const unknown = Object.keys(options).filter(key => !allowed.has(key));
  if (unknown.length) throw fail("Unsupported pricing options: " + unknown.join(", "), "RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");

  const {
    model = "nano_banana_3",
    operation = "generate",
    resolution = "1K",
    inputResolution,
    outputCount = 1,
    referenceImageCount = 0,
    hasMask = false,
    outputFormat = "png",
    background = "opaque",
    thinkingLevel = "medium",
    ratio,
    pricingDate = NANO_BANANA_3_PRICING_DATE
  } = options;
  const date = validatePricingDate(pricingDate);
  if (!["nano_banana_3", "nano_banana_3_layers", "nano_banana_3_upscale"].includes(model)) {
    throw fail("No verified Nano Banana 3 pricing contract exists for this model.", "RUNWAY_IMAGE_PRICE_UNSUPPORTED_MODEL");
  }
  if (!["1K", "2K", "4K", "8K"].includes(resolution)) {
    throw fail("resolution must be 1K, 2K, 4K or 8K.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  }
  if (!Number.isSafeInteger(referenceImageCount) || referenceImageCount < 0 || referenceImageCount > 14) {
    throw fail("referenceImageCount must be an integer from 0 to 14.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  }
  if (typeof hasMask !== "boolean") throw fail("hasMask must be a boolean.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  if (ratio !== undefined && (typeof ratio !== "string" || !/^([0-9]{2,5}):([0-9]{2,5})$/.test(ratio) ||
      Number(ratio.split(":")[0]) < 64 || Number(ratio.split(":")[1]) < 64 ||
      Number(ratio.split(":")[0]) > 8192 || Number(ratio.split(":")[1]) > 8192)) {
    throw fail("ratio must be a documented pixel width:height value between 64 and 8192 pixels per dimension.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  }

  let credits;
  let formula;
  let effectiveOperation = operation;
  if (model === "nano_banana_3_layers") {
    if (operation !== "layers" || referenceImageCount !== 1 || hasMask || outputFormat !== "png" || outputCount !== 1) {
      throw fail("Nano Banana 3 Layers requires operation=layers, exactly one source image, PNG output and one decomposition.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
    }
    credits = 24;
    formula = "24 credits per image decomposition";
  } else if (model === "nano_banana_3_upscale") {
    if (operation !== "upscale" || !["1K", "2K", "4K"].includes(inputResolution) ||
        NANO_BANANA_3_RESOLUTION_ORDER.indexOf(resolution) <= NANO_BANANA_3_RESOLUTION_ORDER.indexOf(inputResolution) ||
        referenceImageCount !== 1 || hasMask || outputCount !== 1 || outputFormat !== "png") {
      throw fail("Nano Banana 3 Upscale requires one source image and a strictly larger 2K, 4K or 8K target.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
    }
    credits = NANO_BANANA_3_UPSCALE_CREDITS[resolution];
    formula = credits + " credits per " + resolution + " upscale";
  } else {
    if (!["generate", "mask-edit", "svg-design"].includes(operation)) {
      throw fail("Nano Banana 3 operation must be generate, mask-edit or svg-design.", "RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");
    }
    if (!["minimal", "medium", "high"].includes(thinkingLevel)) {
      throw fail("thinkingLevel must be minimal, medium or high.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
    }
    if (!["opaque", "transparent"].includes(background)) {
      throw fail("background must be opaque or transparent.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
    }
    if (!Number.isSafeInteger(outputCount) || outputCount < 1 || outputCount > 4) {
      throw fail("outputCount must be an integer from 1 to 4.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
    }
    if (operation === "mask-edit") {
      if (resolution !== "1K" || referenceImageCount !== 1 || !hasMask || outputCount !== 1 || outputFormat !== "png") {
        throw fail("Mask edits require one reference image, a mask, PNG output and one 1K result.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
      }
      credits = NANO_BANANA_3_RESOLUTION_CREDITS["1K"];
      formula = "4 credits per 1K masked edit";
    } else if (operation === "svg-design") {
      if (!["1K", "2K"].includes(resolution) || outputFormat !== "svg" || outputCount !== 1 || hasMask) {
        throw fail("SVG designs require SVG output at 1K or 2K and one result.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
      }
      credits = 24;
      formula = "24 credits per editable SVG design";
    } else {
      if (hasMask || outputFormat !== "png") {
        throw fail("Standard Nano Banana 3 generation requires PNG output; use mask-edit or svg-design for specialized output.", "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
      }
      credits = NANO_BANANA_3_RESOLUTION_CREDITS[resolution] * outputCount;
      formula = NANO_BANANA_3_RESOLUTION_CREDITS[resolution] + " credits per " + resolution + " image × " + outputCount + " outputs";
    }
  }

  return Object.freeze({
    provider: "runway",
    model,
    operation: effectiveOperation,
    pricingDate: date,
    source: NANO_BANANA_3_SOURCE,
    estimatedCredits: credits,
    estimatedUsd: Math.round(credits * 0.01 * 10000) / 10000,
    currency: "USD",
    resolution,
    inputResolution: inputResolution || null,
    outputCount,
    referenceImageCount,
    hasMask,
    outputFormat,
    background,
    thinkingLevel,
    ratio: ratio || null,
    formula,
    evidenceType: "published_price_estimate",
    availability: "pricing_verified_adapter_pending",
    billable: false,
    settlementEligible: false
  });
}

export function listRunwayNanoBanana3PricingModels() {
  return [
    { id: "nano_banana_3", operations: ["generate", "mask-edit", "svg-design"], resolutions: ["1K", "2K", "4K", "8K"], maxReferenceImages: 14, maxOutputCount: 4, availability: "pricing_verified_adapter_pending" },
    { id: "nano_banana_3_layers", operations: ["layers"], resolutions: ["source-resolution"], maxReferenceImages: 1, maxOutputCount: 1, availability: "pricing_verified_adapter_pending" },
    { id: "nano_banana_3_upscale", operations: ["upscale"], resolutions: ["2K", "4K", "8K"], maxReferenceImages: 1, maxOutputCount: 1, availability: "pricing_verified_adapter_pending" }
  ].map(model => Object.freeze({
    ...model,
    provider: "runway",
    pricingSource: NANO_BANANA_3_SOURCE,
    pricingDate: NANO_BANANA_3_PRICING_DATE,
    executable: false
  }));
}

const RUNWAY_IMAGE_CATALOG_ENDPOINTS = new Set([
  "/v1/text_to_image",
  "/v1/image_upscale",
  "/v1/image_to_vector"
]);

/**
 * Read-only discovery of models admitted for the connected Runway API project.
 * Provider admission is not the same as product execution readiness: only
 * models with an independently implemented adapter are returned executable.
 */
export async function discoverRunwayImageModelCatalog({
  endpoint = "/v1/text_to_image",
  apiKey = process.env.RUNWAY_API_KEY || process.env.RUNWAYML_API_SECRET,
  enabled = process.env.RUNWAY_IMAGE_CATALOG_ENABLED === "true",
  allowRemote = process.env.RUNWAY_IMAGE_ALLOW_REMOTE === "true",
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000
} = {}) {
  if (!RUNWAY_IMAGE_CATALOG_ENDPOINTS.has(endpoint)) {
    throw fail("Runway image catalog endpoint is not in the supported read-only allowlist.", "RUNWAY_IMAGE_CATALOG_INVALID_INPUT");
  }
  if (enabled !== true || allowRemote !== true) {
    throw fail("Runway model discovery is disabled until both server-side catalog and remote-access opt-ins are enabled.", "RUNWAY_IMAGE_CATALOG_DISABLED");
  }
  const key = String(apiKey || "").trim();
  if (!key) throw fail("Configure a server-side Runway API key before discovering workspace model access.", "RUNWAY_IMAGE_CATALOG_NOT_CONFIGURED");
  if (typeof fetchImpl !== "function" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw fail("Runway image catalog transport configuration is invalid.", "RUNWAY_IMAGE_CATALOG_INVALID_INPUT");
  }

  const url = new URL("https://api.dev.runwayml.com/v1/model_catalog");
  url.searchParams.set("endpoint", endpoint);
  url.searchParams.set("includeSchema", "true");
  url.searchParams.set("includePrice", "true");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          authorization: "Bearer " + key,
          "X-Runway-Version": "2024-11-06",
          accept: "application/json"
        },
        signal: controller.signal,
        redirect: "error"
      });
    } catch (error) {
      throw fail(error?.name === "AbortError" ? "Runway model catalog request timed out." : "Runway model catalog is temporarily unavailable.",
        error?.name === "AbortError" ? "RUNWAY_IMAGE_CATALOG_TIMEOUT" : "RUNWAY_IMAGE_CATALOG_UNAVAILABLE");
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {});
      throw fail("Runway API key is not authorized to read this model catalog.", "RUNWAY_IMAGE_CATALOG_ACCESS_DENIED");
    }
    if (response.status === 429) {
      await response.body?.cancel().catch(() => {});
      throw fail("Runway model catalog rate limit reached.", "RUNWAY_IMAGE_CATALOG_RATE_LIMITED");
    }
    if (response.status >= 500) {
      await response.body?.cancel().catch(() => {});
      throw fail("Runway model catalog returned a temporary server error.", "RUNWAY_IMAGE_CATALOG_SERVER_ERROR");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw fail("Runway rejected the model catalog request (HTTP " + response.status + ").", "RUNWAY_IMAGE_CATALOG_REQUEST_REJECTED");
    }
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength > 3 * 1024 * 1024) {
      await response.body?.cancel().catch(() => {});
      throw fail("Runway model catalog exceeded the 3 MiB response limit.", "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
    }
    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > 3 * 1024 * 1024) {
      throw fail("Runway model catalog exceeded the 3 MiB response limit.", "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
    }
    let payload;
    try { payload = JSON.parse(raw); } catch {
      throw fail("Runway returned invalid model catalog JSON.", "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
    }
    if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.models) ||
        (payload.ungroupedEntries !== undefined && !Array.isArray(payload.ungroupedEntries))) {
      throw fail("Runway returned an unsupported model catalog schema.", "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
    }

    // No Runway image execution adapter is implemented in this repository yet.\n    const supported = new Map();
    const normalize = (entry, group = null) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
          entry.path !== endpoint || typeof entry.requestName !== "string" ||
          !["available", "gated"].includes(entry.state)) {
        throw fail("Runway model catalog contains an invalid endpoint entry.", "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
      }
      const adapter = supported.get(entry.requestName) || null;
      return Object.freeze({
        modelId: group?.id || null,
        modelName: group?.name || null,
        medium: group?.medium || "image",
        endpoint: entry.path,
        requestName: entry.requestName,
        state: entry.state,
        reason: typeof entry.reason === "string" ? entry.reason : null,
        reasonCode: typeof entry.reasonCode === "string" ? entry.reasonCode : null,
        price: entry.price && typeof entry.price === "object" ? entry.price : null,
        inputSchema: entry.inputSchema && typeof entry.inputSchema === "object" ? entry.inputSchema : null,
        executionAdapter: adapter,
        executable: entry.state === "available" && adapter !== null,
        readiness: entry.state !== "available" ? "provider_gated" : adapter ? "adapter_supported" : "catalog_available_adapter_pending"
      });
    };

    const entries = [];
    for (const group of payload.models) {
      if (!group || typeof group !== "object" || !Array.isArray(group.entries)) {
        throw fail("Runway model catalog contains an invalid model group.", "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
      }
      for (const entry of group.entries) if (entry?.path === endpoint) entries.push(normalize(entry, group));
    }
    for (const entry of payload.ungroupedEntries || []) {
      if (entry?.path === endpoint) entries.push(normalize(entry));
    }
    return Object.freeze({
      provider: "runway",
      endpoint,
      schemaVersion: payload.schemaVersion,
      fetchedAt: new Date().toISOString(),
      source: "https://docs.dev.runwayml.com/api/",
      entries: Object.freeze(entries),
      availableCount: entries.filter(entry => entry.state === "available").length,
      gatedCount: entries.filter(entry => entry.state === "gated").length,
      executableCount: entries.filter(entry => entry.executable).length,
      evidenceType: "live_workspace_model_admission",
      billable: false
    });
  } finally {
    clearTimeout(timer);
  }
}
