const API_ORIGIN = "https://api.dev.runwayml.com";
const API_VERSION = "2024-11-06";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

function validDate(value, label) {
  if (typeof value !== "string" || !DATE.test(value)) throw fail(label + " must be YYYY-MM-DD.", "RUNWAY_USAGE_DATE_INVALID");
  const parsed = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw fail(label + " is not a real UTC calendar date.", "RUNWAY_USAGE_DATE_INVALID");
  }
  return parsed;
}

export function validateRunwayUsageWindow({ startDate, beforeDate } = {}) {
  const start = validDate(startDate, "startDate");
  const before = validDate(beforeDate, "beforeDate");
  const days = (before.getTime() - start.getTime()) / 86400000;
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw fail("Runway usage windows must be 1–90 days, with beforeDate exclusive.", "RUNWAY_USAGE_WINDOW_INVALID");
  }
  return Object.freeze({ startDate, beforeDate, days });
}

export function normalizeRunwayOrganizationUsage(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.results)) {
    throw fail("Runway organization usage response is malformed.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
  }
  if (payload.results.length > 90) {
    throw fail("Runway usage response exceeded the 90-day result limit.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
  }
  const totals = new Map();
  let rowCount = 0;
  for (const day of payload.results) {
    const date = day?.date;
    validDate(date, "usage date");
    if (!Array.isArray(day.usedCredits)) throw fail("Runway usage day is missing usedCredits.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
    rowCount += day.usedCredits.length;
    if (rowCount > 50000) {
      throw fail("Runway usage response exceeded the 50,000-entry safety limit.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
    }
    for (const item of day.usedCredits) {
      const model = typeof item?.model === "string" ? item.model.trim() : "";
      const rawAmount = item?.amount;
      const amountTypeValid = typeof rawAmount === "number"
        || (typeof rawAmount === "string" && /^-?(?:0|[1-9]\d*)$/.test(rawAmount));
      const amount = amountTypeValid ? Number(rawAmount) : NaN;
      if (!model || model.length > 128 || /[\u0000-\u001f\u007f]/.test(model)
        || !Number.isSafeInteger(amount) || amount >= 0) {
        throw fail("Runway usage entry contains an invalid model or credit amount.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
      }
      const key = date + "\u0000" + model;
      const total = (totals.get(key) || 0) - amount;
      if (!Number.isSafeInteger(total)) {
        throw fail("Runway provider usage aggregate exceeds the safe integer range.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
      }
      totals.set(key, total);
    }
  }
  return Object.freeze([...totals.entries()].map(([key, actualCredits]) => {
    const [date, model] = key.split("\u0000");
    return Object.freeze({ date, model, actualCredits });
  }).sort((a, b) => a.date.localeCompare(b.date) || a.model.localeCompare(b.model)));
}

export async function queryRunwayOrganizationUsage({
  apiKey = process.env.RUNWAY_API_KEY || process.env.RUNWAYML_API_SECRET,
  startDate,
  beforeDate,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000
} = {}) {
  validateRunwayUsageWindow({ startDate, beforeDate });
  const key = String(apiKey || "").trim();
  if (!key) throw fail("Runway usage reconciliation requires a server-side API key.", "RUNWAY_USAGE_KEY_REQUIRED", 503);
  if (typeof fetchImpl !== "function" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw fail("Runway usage client configuration is invalid.", "RUNWAY_USAGE_CONFIG_INVALID", 500);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(API_ORIGIN + "/v1/organization/usage", {
        method: "POST",
        headers: {
          authorization: "Bearer " + key,
          "X-Runway-Version": API_VERSION,
          accept: "application/json",
          "content-type": "application/json"
        },
        body: JSON.stringify({ startDate, beforeDate }),
        signal: controller.signal,
        redirect: "error"
      });
    } catch (error) {
      throw fail(error?.name === "AbortError" ? "Runway usage query timed out." : "Runway usage service is temporarily unavailable.", "RUNWAY_USAGE_UNAVAILABLE", 503);
    }
    if (response.status === 401 || response.status === 403) throw fail("Runway API key is not authorized to query organization usage.", "RUNWAY_USAGE_ACCESS_DENIED", 403);
    if (response.status === 429) throw fail("Runway usage query was rate limited.", "RUNWAY_USAGE_RATE_LIMITED", 503);
    if (!response.ok) throw fail("Runway usage query failed (HTTP " + response.status + ").", "RUNWAY_USAGE_QUERY_FAILED", 503);
    const raw = await response.text();
    if (Buffer.byteLength(raw) > 2 * 1024 * 1024) throw fail("Runway usage response exceeded the 2 MB limit.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
    let payload;
    try { payload = raw ? JSON.parse(raw) : null; }
    catch { throw fail("Runway usage response was not valid JSON.", "RUNWAY_USAGE_RESPONSE_INVALID", 502); }
    const totals = normalizeRunwayOrganizationUsage(payload);
    if (totals.some(row => row.date < startDate || row.date >= beforeDate)) {
      throw fail("Runway usage response contains dates outside the requested window.", "RUNWAY_USAGE_RESPONSE_INVALID", 502);
    }
    return Object.freeze({
      window: Object.freeze({ startDate, beforeDate }),
      totals,
      evidenceType: "provider_daily_model_aggregate",
      settlementEligible: false
    });
  } finally {
    clearTimeout(timer);
  }
}

export function loadRunwayBillingEstimates(db, { startDate, beforeDate } = {}) {
  validateRunwayUsageWindow({ startDate, beforeDate });
  if (!db || typeof db.prepare !== "function") throw fail("Billing database is required for Runway reconciliation.", "RUNWAY_USAGE_DB_REQUIRED", 500);
  const rows = db.prepare(`
    SELECT substr(created_at,1,10) AS date,
      json_extract(metadata_json,'$.costEstimate.model') AS model,
      SUM(CASE
        WHEN json_type(metadata_json,'$.costEstimate.providerCostCredits') IN ('integer','real')
          AND CAST(json_extract(metadata_json,'$.costEstimate.providerCostCredits') AS REAL) >= 0
          THEN CAST(json_extract(metadata_json,'$.costEstimate.providerCostCredits') AS REAL)
        WHEN json_type(metadata_json,'$.costEstimate.providerCostCredits') IS NULL
          AND json_type(metadata_json,'$.costEstimate.rawCostMicros') IN ('integer','real')
          AND CAST(json_extract(metadata_json,'$.costEstimate.rawCostMicros') AS REAL) >= 0
          THEN CAST(json_extract(metadata_json,'$.costEstimate.rawCostMicros') AS REAL) / 10000.0
        ELSE 0 END) AS estimatedCredits,
      SUM(CASE
        WHEN json_type(metadata_json,'$.costEstimate.providerCostCredits') IN ('integer','real')
          AND CAST(json_extract(metadata_json,'$.costEstimate.providerCostCredits') AS REAL) >= 0 THEN 0
        WHEN json_type(metadata_json,'$.costEstimate.providerCostCredits') IS NULL
          AND json_type(metadata_json,'$.costEstimate.rawCostMicros') IN ('integer','real')
          AND CAST(json_extract(metadata_json,'$.costEstimate.rawCostMicros') AS REAL) >= 0 THEN 0
        ELSE 1 END) AS invalidCostRows,
      SUM(CASE WHEN trim(COALESCE(json_extract(metadata_json,'$.costEstimate.model'),'')) = '' THEN 1 ELSE 0 END) AS invalidModelRows,
      COUNT(*) AS jobCount
    FROM billing_credit_ledger
    WHERE event_type='generation_spend'
      AND json_extract(metadata_json,'$.costEstimate.provider')='runway'
      AND created_at >= ? AND created_at < ?
    GROUP BY substr(created_at,1,10), json_extract(metadata_json,'$.costEstimate.model')
    ORDER BY date, model
  `).all(startDate + "T00:00:00.000Z", beforeDate + "T00:00:00.000Z");
  const invalidCostRows=rows.reduce((sum,row)=>sum+Number(row.invalidCostRows||0),0);
  const invalidModelRows=rows.reduce((sum,row)=>sum+Number(row.invalidModelRows||0),0);
  if(invalidCostRows>0) throw fail("Runway billing evidence contains "+invalidCostRows+" generation spend row(s) without a valid non-negative numeric provider cost. Reconciliation is blocked rather than treating missing cost as zero.", "RUNWAY_USAGE_ESTIMATE_INCOMPLETE", 422);
  if(invalidModelRows>0) throw fail("Runway billing evidence contains generation spend row(s) without a model identity. Reconciliation is blocked.", "RUNWAY_USAGE_MODEL_INCOMPLETE", 422);
  return rows.map(row=>{
    const estimatedCredits=Number(row.estimatedCredits);
    const jobCount=Number(row.jobCount);
    if(!Number.isFinite(estimatedCredits)||estimatedCredits<0||!Number.isSafeInteger(jobCount)||jobCount<0){
      throw fail("Runway billing estimate aggregate is invalid or outside the safe numeric range.", "RUNWAY_USAGE_ESTIMATE_INVALID", 422);
    }
    return Object.freeze({date:row.date,model:row.model,estimatedCredits,jobCount});
  });
}

function creditMicros(value,label){
  if(value===null||value===undefined||(typeof value==="string"&&!value.trim()))throw fail(label+" is required.","RUNWAY_USAGE_INPUT_INVALID");
  const credits=Number(value);
  if(!Number.isFinite(credits)||credits<0)throw fail(label+" must be a finite non-negative credit amount.","RUNWAY_USAGE_INPUT_INVALID");
  const scaled=credits*1_000_000;
  const micros=Math.round(scaled);
  if(!Number.isSafeInteger(micros)||Math.abs(scaled-micros)>0.000001){
    throw fail(label+" exceeds the supported six-decimal credit precision or safe range.","RUNWAY_USAGE_INPUT_INVALID");
  }
  return micros;
}

function addMicros(current,addition,label){
  const total=current+addition;
  if(!Number.isSafeInteger(total))throw fail(label+" aggregate exceeds the safe integer range.","RUNWAY_USAGE_TOTAL_OVERFLOW");
  return total;
}

export function reconcileRunwayDailyUsage({ actualUsage = [], billingEstimates = [] } = {}) {
  if (!Array.isArray(actualUsage) || !Array.isArray(billingEstimates)) {
    throw fail("Runway reconciliation inputs must be arrays.", "RUNWAY_USAGE_INPUT_INVALID");
  }
  if(actualUsage.length>10000||billingEstimates.length>10000){
    throw fail("Runway reconciliation inputs exceed the 10,000-row safety limit.","RUNWAY_USAGE_INPUT_INVALID");
  }
  const map = new Map();
  const normalizeModel=(value)=>{
    const model=typeof value==="string"?value.trim():"";
    if(!model||model.length>128||/[\\u0000-\\u001f\\u007f]/.test(model))throw fail("Runway usage model is invalid.","RUNWAY_USAGE_INPUT_INVALID");
    return model;
  };
  for (const row of actualUsage) {
    validDate(row?.date, "actual usage date");
    const model = normalizeModel(row?.model);
    const actualMicros = creditMicros(row?.actualCredits,"Actual provider credits");
    const key = row.date + "\u0000" + model;
    const current = map.get(key) || { date: row.date, model, actualMicros: 0, estimatedMicros: null, jobCount: 0 };
    current.actualMicros=addMicros(current.actualMicros,actualMicros,"Actual provider credits");
    map.set(key, current);
  }
  for (const row of billingEstimates) {
    validDate(row?.date, "billing estimate date");
    const model = normalizeModel(row?.model);
    const estimatedMicros = creditMicros(row?.estimatedCredits,"Estimated provider credits");
    const jobCount = Number(row?.jobCount ?? 0);
    if (!Number.isSafeInteger(jobCount) || jobCount < 0) {
      throw fail("Billing estimate job count is invalid.", "RUNWAY_USAGE_INPUT_INVALID");
    }
    const key = row.date + "\u0000" + model;
    const current = map.get(key) || { date: row.date, model, actualMicros: null, estimatedMicros: 0, jobCount: 0 };
    current.estimatedMicros=addMicros(current.estimatedMicros,estimatedMicros,"Estimated provider credits");
    current.jobCount+=jobCount;
    if(!Number.isSafeInteger(current.jobCount))throw fail("Billing estimate job count exceeds the safe integer range.","RUNWAY_USAGE_TOTAL_OVERFLOW");
    map.set(key, current);
  }
  return Object.freeze([...map.values()].map(row => {
    const matched = row.actualMicros !== null && row.estimatedMicros !== null;
    const actualCredits=row.actualMicros===null?null:row.actualMicros/1_000_000;
    const estimatedCredits=row.estimatedMicros===null?null:row.estimatedMicros/1_000_000;
    const varianceCredits = matched ? (row.actualMicros-row.estimatedMicros)/1_000_000 : null;
    return Object.freeze({
      date:row.date,model:row.model,actualCredits,estimatedCredits,jobCount:row.jobCount,
      varianceCredits,
      varianceAbsoluteCredits: matched ? Math.abs(row.actualMicros-row.estimatedMicros)/1_000_000 : null,
      variancePercent: matched && row.estimatedMicros > 0 ? Math.round((row.actualMicros-row.estimatedMicros) / row.estimatedMicros * 10000) / 100 : null,
      comparisonStatus: matched
        ? row.actualMicros === row.estimatedMicros ? "exact_match" : "variance_detected"
        : row.actualMicros === null ? "platform_estimate_only" : "provider_usage_only",
      varianceDirection: matched
        ? row.actualMicros > row.estimatedMicros ? "provider_higher" : row.actualMicros < row.estimatedMicros ? "platform_higher" : "equal"
        : null,
      status: matched ? "aggregate_compared" : row.actualMicros === null ? "platform_estimate_only" : "provider_usage_only",
      evidenceType: "provider_daily_model_aggregate",
      settlementEligible: false
    });
  }).sort((a, b) => a.date.localeCompare(b.date) || a.model.localeCompare(b.model)));
}
