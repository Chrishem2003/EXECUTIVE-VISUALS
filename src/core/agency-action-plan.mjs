import { normalizeAgencyEngagements, summarizeAgencyEngagement, summarizeAgencyPortfolio } from "./agency-engagements.mjs";

const PRIORITY_ORDER = Object.freeze({ critical: 0, warning: 1, info: 2 });
const OPEN_DELIVERABLE_STATES = new Set(["planned", "in-progress", "in-review", "approved"]);

function validDate(value, label = "Date") {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) {
    throw Object.assign(new Error(label + " must use YYYY-MM-DD."), { code: "AGENCY_ACTION_DATE_INVALID" });
  }
  const parsed = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw Object.assign(new Error(label + " must be a real calendar date."), { code: "AGENCY_ACTION_DATE_INVALID" });
  }
  return parsed;
}

function daysBetween(from, to) {
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

function localDateString(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function addAction(actions, engagement, action) {
  actions.push({
    id: engagement.id + ":" + action.code + (action.deliverableId ? ":" + action.deliverableId : ""),
    engagementId: engagement.id,
    clientName: engagement.clientName,
    engagementName: engagement.engagementName,
    currency: engagement.currency,
    ...action
  });
}

export function assessAgencyEngagement(engagement, asOfDate = localDateString()) {
  const asOf = validDate(asOfDate, "As-of date");
  const summary = summarizeAgencyEngagement(engagement);
  const actions = [];
  const due = engagement.dueDate ? validDate(engagement.dueDate, "Engagement due date") : null;

  if (engagement.invoiceStatus === "overdue" && summary.outstanding > 0) {
    addAction(actions, engagement, {
      code: "overdue-receivable", priority: "critical", title: "Collect overdue client balance",
      detail: "The invoice is marked overdue and " + summary.outstanding + " " + engagement.currency + " remains unpaid.",
      recommendation: "Contact the client, confirm the payment date and record settlement only after it is verified.",
      amount: summary.outstanding, dueDate: engagement.dueDate || ""
    });
  } else if (["delivered", "closed"].includes(engagement.stage) && summary.outstanding > 0) {
    addAction(actions, engagement, {
      code: "delivered-unpaid", priority: "warning", title: "Follow up on delivered work",
      detail: "Work is marked " + engagement.stage + " with " + summary.outstanding + " " + engagement.currency + " still outstanding.",
      recommendation: "Send the agreed payment reminder and reconcile the balance against confirmed receipts.",
      amount: summary.outstanding, dueDate: engagement.dueDate || ""
    });
  }

  if (summary.budgetOverrun > 0) {
    addAction(actions, engagement, {
      code: "budget-overrun", priority: "critical", title: "Production budget exceeded",
      detail: "Actual costs exceed the production budget by " + summary.budgetOverrun + " " + engagement.currency + ".",
      recommendation: "Pause unapproved scope expansion, reconcile supplier costs and obtain a written change approval before further spend.",
      amount: summary.budgetOverrun, dueDate: engagement.dueDate || ""
    });
  }

  if (summary.estimatedMarginPercent !== null && summary.estimatedMarginPercent <= 0 && engagement.quotedFee > 0) {
    addAction(actions, engagement, {
      code: "negative-margin", priority: "critical", title: "Engagement is loss-making",
      detail: "Recorded production costs meet or exceed the quoted fee.",
      recommendation: "Review scope, remaining costs and client change requests before committing more production time.",
      amount: Math.max(0, -summary.estimatedMargin), dueDate: engagement.dueDate || ""
    });
  } else if (summary.estimatedMarginPercent !== null && summary.estimatedMarginPercent < 15 && engagement.quotedFee > 0) {
    addAction(actions, engagement, {
      code: "low-margin", priority: "warning", title: "Profit margin is below 15%",
      detail: "Estimated margin is " + summary.estimatedMarginPercent.toFixed(1) + "% based on recorded costs.",
      recommendation: "Review supplier spend and remaining scope; price approved changes separately rather than absorbing them.",
      amount: summary.estimatedMargin, dueDate: engagement.dueDate || ""
    });
  }

  if (due && due.getTime() < asOf.getTime() && !["delivered", "closed"].includes(engagement.stage)) {
    const daysOverdue = daysBetween(due, asOf);
    addAction(actions, engagement, {
      code: "engagement-overdue", priority: "critical", title: "Engagement delivery date has passed",
      detail: "The engagement is " + daysOverdue + " day(s) past its due date and is not marked delivered.",
      recommendation: "Confirm the delivery status with the production lead and agree a revised client communication plan.",
      dueDate: engagement.dueDate, daysOverdue
    });
  } else if (due && !["delivered", "closed"].includes(engagement.stage)) {
    const daysUntilDue = daysBetween(asOf, due);
    if (daysUntilDue >= 0 && daysUntilDue <= 3) {
      addAction(actions, engagement, {
        code: "engagement-due-soon", priority: "info", title: "Engagement due soon",
        detail: "The engagement is due in " + daysUntilDue + " day(s).",
        recommendation: "Check approvals, dependencies and final delivery ownership.",
        dueDate: engagement.dueDate, daysUntilDue
      });
    }
  }

  for (const deliverable of engagement.deliverables || []) {
    if (!deliverable.dueDate || !OPEN_DELIVERABLE_STATES.has(deliverable.status)) continue;
    const deliverableDue = validDate(deliverable.dueDate, "Deliverable due date");
    if (deliverableDue.getTime() < asOf.getTime()) {
      const daysOverdue = daysBetween(deliverableDue, asOf);
      addAction(actions, engagement, {
        code: "deliverable-overdue", priority: daysOverdue > 3 ? "critical" : "warning",
        title: "Deliverable is overdue: " + deliverable.name,
        detail: deliverable.name + " is " + daysOverdue + " day(s) overdue and is still " + deliverable.status + ".",
        recommendation: "Assign an owner, confirm the blocker and update the client delivery plan.",
        dueDate: deliverable.dueDate, daysOverdue, deliverableId: deliverable.id
      });
    } else {
      const daysUntilDue = daysBetween(asOf, deliverableDue);
      if (daysUntilDue <= 3) {
        addAction(actions, engagement, {
          code: "deliverable-due-soon", priority: "info", title: "Deliverable due soon: " + deliverable.name,
          detail: deliverable.name + " is due in " + daysUntilDue + " day(s).",
          recommendation: "Check review capacity and confirm the client approval window.",
          dueDate: deliverable.dueDate, daysUntilDue, deliverableId: deliverable.id
        });
      }
    }
    if (deliverable.revisionsUsed > deliverable.revisionAllowance) {
      addAction(actions, engagement, {
        code: "revision-overrun", priority: "warning", title: "Revision allowance exceeded: " + deliverable.name,
        detail: deliverable.revisionsUsed + " revisions used against an allowance of " + deliverable.revisionAllowance + ".",
        recommendation: "Document the additional revision request and agree whether it is billable before continuing.",
        deliverableId: deliverable.id
      });
    }
  }

  if (["active", "in-review"].includes(engagement.stage) && (engagement.deliverables || []).length === 0) {
    addAction(actions, engagement, {
      code: "missing-delivery-plan", priority: "warning", title: "Active engagement has no deliverables",
      detail: "The engagement is in production or review but has no tracked deliverables.",
      recommendation: "Record the agreed outputs, channels and due dates so delivery can be managed against scope."
    });
  }

  actions.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
    String(a.dueDate || "9999-12-31").localeCompare(String(b.dueDate || "9999-12-31")) ||
    a.title.localeCompare(b.title));

  const health = actions.some(item => item.priority === "critical") ? "critical" :
    actions.some(item => item.priority === "warning") ? "watch" : "healthy";
  return {
    engagementId: engagement.id, clientName: engagement.clientName, engagementName: engagement.engagementName,
    currency: engagement.currency, health, estimatedMarginPercent: summary.estimatedMarginPercent,
    outstanding: summary.outstanding, overdueDeliverables: actions.filter(item => item.code === "deliverable-overdue").length,
    actions
  };
}

export function buildAgencyActionPlan(engagements, asOfDate = localDateString()) {
  validDate(asOfDate, "As-of date");
  const normalized = normalizeAgencyEngagements(engagements);
  const assessments = normalized.map(item => assessAgencyEngagement(item, asOfDate));
  const actions = assessments.flatMap(item => item.actions).sort((a, b) =>
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
    String(a.dueDate || "9999-12-31").localeCompare(String(b.dueDate || "9999-12-31")) ||
    a.clientName.localeCompare(b.clientName) || a.title.localeCompare(b.title));
  const currencySummaries = summarizeAgencyPortfolio(normalized).map(item => {
    const rows = assessments.filter(assessment => assessment.currency === item.currency);
    return {
      ...item,
      criticalActions: rows.reduce((sum, row) => sum + row.actions.filter(action => action.priority === "critical").length, 0),
      warningActions: rows.reduce((sum, row) => sum + row.actions.filter(action => action.priority === "warning").length, 0),
      atRiskEngagements: rows.filter(row => row.health !== "healthy").length
    };
  });
  return {
    asOfDate,
    engagementsAnalyzed: normalized.length,
    health: {
      healthy: assessments.filter(item => item.health === "healthy").length,
      watch: assessments.filter(item => item.health === "watch").length,
      critical: assessments.filter(item => item.health === "critical").length
    },
    actionCounts: {
      critical: actions.filter(item => item.priority === "critical").length,
      warning: actions.filter(item => item.priority === "warning").length,
      info: actions.filter(item => item.priority === "info").length
    },
    currencySummaries,
    actions,
    assessments
  };
}

function csvCell(value, protectFormula = true) {
  let text = String(value ?? "");
  if (protectFormula && /^[\\s]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function formatAgencyActionPlanCsv(plan) {
  const header = ["Priority", "Client", "Engagement", "Currency", "Action", "Details", "Recommended next step", "Due date", "Amount", "Days overdue"];
  const rows = (plan?.actions || []).map(item => [
    item.priority, item.clientName, item.engagementName, item.currency, item.title, item.detail,
    item.recommendation, item.dueDate || "", item.amount === undefined ? "" : String(item.amount), item.daysOverdue === undefined ? "" : String(item.daysOverdue)
  ]);
  return [header, ...rows].map(row => row.map((value, index) => csvCell(value, index !== 8 && index !== 9)).join(",")).join("\r\n") + "\r\n";
}
