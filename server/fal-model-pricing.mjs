const API_ORIGIN = "https://api.fal.ai";
const fail = (message, code) => Object.assign(new Error(message), { code });
async function readBoundedText(response, maxBytes = 256 * 1024) {
  const declared = Number(response.headers?.get?.("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    try { await response.body?.cancel?.(); } catch {}
    throw fail("FAL pricing response is oversized.", "FAL_PRICING_INVALID_RESPONSE");
  }
  const reader = response.body?.getReader?.();
  if (!reader) throw fail("FAL pricing response is not stream-readable.", "FAL_PRICING_INVALID_RESPONSE");
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw fail("FAL pricing response is oversized.", "FAL_PRICING_INVALID_RESPONSE");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}


/**
 * Fetch the current published price for one exact fal model endpoint.
 * This is informational quote evidence, not a substitute for the request-level
 * billing event used to reconcile actual provider cost after execution.
 */
export async function resolveFalModelPricing({ model, apiKey = process.env.FAL_KEY, fetchImpl = globalThis.fetch, timeoutMs = 12000, now = () => new Date() } = {}) {
  const endpointId = String(model || "").trim();
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.:-]+){1,8}$/.test(endpointId) || endpointId.includes("..")) {
    throw fail("FAL pricing requires an exact, valid model endpoint ID.", "FAL_PRICING_INPUT_INVALID");
  }
  const key = String(apiKey || "").trim();
  if (!key) throw fail("Live FAL pricing requires a server-side FAL_KEY.", "FAL_PRICING_CONFIG_INVALID");
  if (typeof fetchImpl !== "function") throw fail("FAL pricing requires fetch support.", "FAL_PRICING_CONFIG_INVALID");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) throw fail("FAL pricing timeout is invalid.", "FAL_PRICING_CONFIG_INVALID");

  const url = new URL("/v1/models/pricing", API_ORIGIN);
  url.searchParams.set("endpoint_id", endpointId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: { authorization: "Key " + key, accept: "application/json" },
        signal: controller.signal,
        redirect: "error"
      });
    } catch (error) {
      throw fail(error?.name === "AbortError" ? "FAL pricing lookup timed out." : "FAL pricing service is unavailable.",
        error?.name === "AbortError" ? "FAL_PRICING_TIMEOUT" : "FAL_PRICING_UNAVAILABLE");
    }
    if (response.status === 401 || response.status === 403) throw fail("FAL pricing access is not authorized for this server key.", "FAL_PRICING_ACCESS_DENIED");
    if (response.status === 404) throw fail("FAL has no published pricing record for this model endpoint.", "FAL_PRICING_NOT_FOUND");
    if (response.status === 429) throw fail("FAL pricing API rate limit reached.", "FAL_PRICING_RATE_LIMITED");
    if (!response.ok) throw fail("FAL pricing lookup failed (HTTP " + response.status + ").", "FAL_PRICING_LOOKUP_FAILED");
    const raw = await readBoundedText(response);
    let payload;
    try { payload = JSON.parse(raw); } catch { throw fail("FAL pricing API returned invalid JSON.", "FAL_PRICING_INVALID_RESPONSE"); }
    if (!payload || !Array.isArray(payload.prices)) throw fail("FAL pricing API returned an invalid price collection.", "FAL_PRICING_INVALID_RESPONSE");
    const matches = payload.prices.filter(item => item && item.endpoint_id === endpointId);
    if (matches.length !== 1) throw fail(matches.length ? "FAL returned ambiguous prices for this endpoint." : "FAL returned no exact price for this endpoint.",
      matches.length ? "FAL_PRICING_AMBIGUOUS" : "FAL_PRICING_NOT_FOUND");
    const price = matches[0];
    if (typeof price.unit_price !== "number" || !Number.isFinite(price.unit_price) || price.unit_price < 0 ||
        typeof price.unit !== "string" || !/^[a-zA-Z0-9 _/-]{1,64}$/.test(price.unit) ||
        typeof price.currency !== "string" || !/^[A-Z]{3}$/.test(price.currency)) {
      throw fail("FAL returned malformed pricing evidence.", "FAL_PRICING_INVALID_RESPONSE");
    }
    return Object.freeze({
      provider: "fal",
      model: endpointId,
      unitPrice: price.unit_price,
      unit: price.unit,
      currency: price.currency,
      source: "fal-platform-model-pricing",
      fetchedAt: now().toISOString(),
      informationalOnly: true,
      actualCostRequiresBillingEvent: true
    });
  } finally {
    clearTimeout(timer);
  }
}
