const CURRENCIES = new Set(["USD","UGX","EUR","GBP","KES","NGN"]);
const STAGES = new Set(["lead","proposal","active","in-review","delivered","closed","on-hold"]);
const INVOICE_STATES = new Set(["not-issued","draft","sent","part-paid","paid","overdue"]);
const DELIVERABLE_STATES = new Set(["planned","in-progress","in-review","approved","delivered"]);
const fail = (message, code = "AGENCY_ENGAGEMENT_INVALID") => Object.assign(new Error(message), { code });
const clean = (value, max) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
const money = (value, label) => {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0 || number > 1_000_000_000_000) throw fail(label + " must be a finite, non-negative amount.");
  return Math.round((number + Number.EPSILON) * 100) / 100;
};
const date = (value, label) => {
  const text = clean(value, 10);
  if (!text) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || new Date(text + "T00:00:00.000Z").toISOString().slice(0,10) !== text) throw fail(label + " must be a real YYYY-MM-DD date.");
  return text;
};
function normalizeDeliverables(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) throw fail("An engagement can contain at most 20 deliverables.");
  const ids = new Set();
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw fail("Deliverable " + (index + 1) + " is invalid.");
    const id = clean(item.id, 80) || "deliverable-" + (index + 1);
    const name = clean(item.name, 180);
    if (!name || ids.has(id)) throw fail("Deliverables need a name and unique ID.");
    ids.add(id);
    const status = clean(item.status, 30) || "planned";
    if (!DELIVERABLE_STATES.has(status)) throw fail("Deliverable status is not supported.");
    const revisionAllowance = Number(item.revisionAllowance ?? 2);
    const revisionsUsed = Number(item.revisionsUsed ?? 0);
    if (!Number.isInteger(revisionAllowance) || revisionAllowance < 0 || revisionAllowance > 20 ||
        !Number.isInteger(revisionsUsed) || revisionsUsed < 0 || revisionsUsed > 100) throw fail("Deliverable revision counts are outside the allowed range.");
    return { id, name, channel: clean(item.channel, 80), dueDate: date(item.dueDate, "Deliverable due date"), status, revisionAllowance, revisionsUsed };
  });
}
export function normalizeAgencyEngagements(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) throw fail("A project can contain at most 50 client engagements.");
  const ids = new Set();
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw fail("Client engagement " + (index + 1) + " is invalid.");
    const id = clean(item.id, 80);
    const clientName = clean(item.clientName, 120);
    const engagementName = clean(item.engagementName, 180);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || ids.has(id) || !clientName || !engagementName) throw fail("Each engagement needs a unique ID, client name and engagement name.");
    ids.add(id);
    const currency = clean(item.currency, 3).toUpperCase() || "USD";
    if (!CURRENCIES.has(currency)) throw fail("Engagement currency must be USD, UGX, EUR, GBP, KES or NGN.");
    const stage = clean(item.stage, 30) || "lead";
    const invoiceStatus = clean(item.invoiceStatus, 30) || "not-issued";
    if (!STAGES.has(stage)) throw fail("Engagement stage is not supported.");
    if (!INVOICE_STATES.has(invoiceStatus)) throw fail("Invoice status is not supported.");
    const contactEmail = clean(item.contactEmail, 254);
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw fail("Client contact email is invalid.");
    const quotedFee = money(item.quotedFee, "Quoted fee");
    const productionBudget = money(item.productionBudget, "Production budget");
    const actualCosts = money(item.actualCosts, "Actual costs");
    const paidToDate = money(item.paidToDate, "Paid to date");
    return {
      id, clientName, engagementName, contactEmail, currency,
      quotedFee, productionBudget, actualCosts, paidToDate,
      dueDate: date(item.dueDate, "Engagement due date"),
      stage, invoiceStatus, scope: clean(item.scope, 4000),
      deliverables: normalizeDeliverables(item.deliverables),
      createdAt: clean(item.createdAt, 40), updatedAt: clean(item.updatedAt, 40)
    };
  });
}
export function summarizeAgencyEngagement(engagement) {
  const quotedFee = Number(engagement.quotedFee) || 0;
  const actualCosts = Number(engagement.actualCosts) || 0;
  const paidToDate = Number(engagement.paidToDate) || 0;
  const margin = quotedFee - actualCosts;
  return {
    quotedFee, actualCosts, paidToDate,
    outstanding: Math.max(0, quotedFee - paidToDate),
    overpaid: Math.max(0, paidToDate - quotedFee),
    estimatedMargin: margin,
    estimatedMarginPercent: quotedFee > 0 ? margin / quotedFee * 100 : null,
    remainingProductionBudget: Math.max(0, Number(engagement.productionBudget || 0) - actualCosts),
    budgetOverrun: Math.max(0, actualCosts - Number(engagement.productionBudget || 0)),
    revisionsRemaining: (engagement.deliverables || []).reduce((sum, item) => sum + Math.max(0, item.revisionAllowance - item.revisionsUsed), 0)
  };
}
export function summarizeAgencyPortfolio(engagements) {
  const groups = new Map();
  for (const engagement of engagements || []) {
    const currency = engagement.currency || "USD";
    const current = groups.get(currency) || { currency, engagements: 0, quotedFee: 0, paidToDate: 0, outstanding: 0, actualCosts: 0, estimatedMargin: 0 };
    const summary = summarizeAgencyEngagement(engagement);
    current.engagements += 1;
    current.quotedFee += summary.quotedFee;
    current.paidToDate += summary.paidToDate;
    current.outstanding += summary.outstanding;
    current.actualCosts += summary.actualCosts;
    current.estimatedMargin += summary.estimatedMargin;
    groups.set(currency, current);
  }
  return [...groups.values()].sort((a,b) => a.currency.localeCompare(b.currency));
}
