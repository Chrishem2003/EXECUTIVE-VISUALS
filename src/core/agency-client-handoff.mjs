import { normalizeAgencyEngagements } from "./agency-engagements.mjs";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[character]));
const label = (value) => String(value || "Not set").replace(/-/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());

/** Client-safe handoff: intentionally excludes all internal commercial fields. */
export function buildAgencyClientHandoff(engagement, options = {}) {
  const item = normalizeAgencyEngagements([engagement])[0];
  const parsed = new Date(options.generatedAt || new Date().toISOString());
  if (!Number.isFinite(parsed.getTime())) throw new TypeError("Handoff generation time must be a valid date.");
  return {
    generatedAt: parsed.toISOString(),
    clientName: item.clientName,
    engagementName: item.engagementName,
    contactEmail: item.contactEmail,
    scope: item.scope,
    engagementDueDate: item.dueDate,
    stage: item.stage,
    deliverables: item.deliverables.map(deliverable => ({
      name: deliverable.name, channel: deliverable.channel, dueDate: deliverable.dueDate,
      status: deliverable.status, revisionAllowance: deliverable.revisionAllowance,
      revisionsUsed: deliverable.revisionsUsed,
      revisionsRemaining: Math.max(0, deliverable.revisionAllowance - deliverable.revisionsUsed)
    })),
    notes: [
      "This handoff summarizes the current project scope and delivery status.",
      "Any changes to scope, deliverables or dates should be agreed by the client and production team in writing."
    ]
  };
}

export function formatAgencyClientHandoffHtml(engagement, options = {}) {
  const handoff = buildAgencyClientHandoff(engagement, options);
  const rows = handoff.deliverables.length ? handoff.deliverables.map(item =>
    `<tr><td><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.channel || "Channel to be confirmed")}</small></td><td>${escapeHtml(label(item.status))}</td><td>${escapeHtml(item.dueDate || "To be confirmed")}</td><td>${item.revisionsRemaining} of ${item.revisionAllowance}</td></tr>`
  ).join("") : '<tr><td colspan="4">Deliverables have not yet been added.</td></tr>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(handoff.engagementName)} — Project handoff</title>
<style>
:root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#172033;background:#f3f5f9}*{box-sizing:border-box}body{margin:0;padding:36px 18px}.sheet{max-width:900px;margin:auto;background:#fff;border:1px solid #e4e8f0;border-radius:18px;overflow:hidden;box-shadow:0 18px 55px #17203312}.hero{padding:42px 48px;background:linear-gradient(130deg,#111827,#253b63);color:#fff}.eyebrow{text-transform:uppercase;letter-spacing:.14em;font-size:11px;font-weight:750;color:#a9c5f7}.hero h1{font-size:32px;line-height:1.15;margin:12px 0}.hero p{color:#d2dced;margin:0}.content{padding:36px 48px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:28px}.meta div,.scope{padding:16px;border:1px solid #e7eaf0;border-radius:12px}.meta small,.scope small{display:block;color:#64748b;font-size:11px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:7px}.meta strong{font-size:14px}.scope p{white-space:pre-wrap;line-height:1.65;margin:0;color:#334155}.section-title{margin:30px 0 12px;font-size:17px}table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;background:#f5f7fb;color:#536178;font-size:11px;text-transform:uppercase;letter-spacing:.06em}td,th{padding:13px 12px;border-bottom:1px solid #e8ecf2;vertical-align:top}td small{display:block;color:#64748b;margin-top:4px}.notes{margin-top:28px;padding:18px 20px;border-radius:12px;background:#f5f7fb;color:#536178;font-size:12px;line-height:1.6}.footer{padding:18px 48px;border-top:1px solid #e8ecf2;color:#718096;font-size:11px;display:flex;justify-content:space-between;gap:12px}.toolbar{max-width:900px;margin:0 auto 14px;display:flex;justify-content:flex-end}.toolbar button{border:0;border-radius:9px;background:#172b4d;color:white;padding:11px 16px;font-weight:650;cursor:pointer}@media(max-width:620px){body{padding:12px}.hero,.content{padding:26px 22px}.footer{padding:16px 22px}.meta{grid-template-columns:1fr}.hero h1{font-size:25px}table{font-size:11px}td,th{padding:9px 7px}}@media print{body{padding:0;background:white}.sheet{border:0;border-radius:0;box-shadow:none}.toolbar{display:none}.hero{-webkit-print-color-adjust:exact;print-color-adjust:exact}.content{padding:28px 36px}}
</style></head><body><div class="toolbar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<main class="sheet"><header class="hero"><div class="eyebrow">Executive Visuals · Client project handoff</div><h1>${escapeHtml(handoff.engagementName)}</h1><p>Prepared for ${escapeHtml(handoff.clientName)}</p></header>
<section class="content"><div class="meta"><div><small>Client / organization</small><strong>${escapeHtml(handoff.clientName)}</strong></div><div><small>Client contact</small><strong>${escapeHtml(handoff.contactEmail || "Not provided")}</strong></div><div><small>Engagement status</small><strong>${escapeHtml(label(handoff.stage))}</strong></div><div><small>Target delivery date</small><strong>${escapeHtml(handoff.engagementDueDate || "To be confirmed")}</strong></div></div>
<div class="scope"><small>Agreed project scope</small><p>${escapeHtml(handoff.scope || "Scope details to be confirmed with the client.")}</p></div><h2 class="section-title">Deliverables and review status</h2>
<table><thead><tr><th>Deliverable</th><th>Status</th><th>Target date</th><th>Revisions remaining</th></tr></thead><tbody>${rows}</tbody></table>
<div class="notes"><strong>Project coordination</strong><br>${handoff.notes.map(escapeHtml).join("<br>")}<br><br>Prepared ${escapeHtml(handoff.generatedAt.slice(0,10))}. This is a project-status handoff, not an invoice, payment receipt or legal contract.</div></section>
<footer class="footer"><span>Executive Visuals · Creative production</span><span>Client-facing project summary</span></footer></main></body></html>`;
}
