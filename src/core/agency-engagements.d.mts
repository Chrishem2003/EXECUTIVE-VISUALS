export type AgencyDeliverable = {
  id: string; name: string; channel: string; dueDate: string;
  status: "planned" | "in-progress" | "in-review" | "approved" | "delivered";
  revisionAllowance: number; revisionsUsed: number;
};
export type AgencyEngagement = {
  id: string; clientName: string; engagementName: string; contactEmail: string; currency: string;
  quotedFee: number; productionBudget: number; actualCosts: number; paidToDate: number;
  dueDate: string;
  stage: "lead" | "proposal" | "active" | "in-review" | "delivered" | "closed" | "on-hold";
  invoiceStatus: "not-issued" | "draft" | "sent" | "part-paid" | "paid" | "overdue";
  scope: string; deliverables: AgencyDeliverable[]; createdAt: string; updatedAt: string;
};
export type AgencyEngagementSummary = {
  quotedFee: number; actualCosts: number; paidToDate: number; outstanding: number; overpaid: number;
  estimatedMargin: number; estimatedMarginPercent: number | null; remainingProductionBudget: number;
  budgetOverrun: number; revisionsRemaining: number;
};
export type AgencyPortfolioSummary = {
  currency: string; engagements: number; quotedFee: number; paidToDate: number;
  outstanding: number; actualCosts: number; estimatedMargin: number;
};
export function normalizeAgencyEngagements(value: unknown): AgencyEngagement[];
export function summarizeAgencyEngagement(engagement: AgencyEngagement): AgencyEngagementSummary;
export function summarizeAgencyPortfolio(engagements: AgencyEngagement[]): AgencyPortfolioSummary[];
