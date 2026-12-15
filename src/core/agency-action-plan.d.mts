import type { AgencyEngagement } from "./agency-engagements.mjs";

export type AgencyActionPriority = "critical" | "warning" | "info";
export type AgencyEngagementHealth = "critical" | "watch" | "healthy";
export type AgencyAction = {
  id: string;
  engagementId: string;
  clientName: string;
  engagementName: string;
  currency: string;
  code: string;
  priority: AgencyActionPriority;
  title: string;
  detail: string;
  recommendation: string;
  dueDate?: string;
  amount?: number;
  daysOverdue?: number;
  daysUntilDue?: number;
  deliverableId?: string;
};
export type AgencyEngagementAssessment = {
  engagementId: string;
  clientName: string;
  engagementName: string;
  currency: string;
  health: AgencyEngagementHealth;
  estimatedMarginPercent: number | null;
  outstanding: number;
  overdueDeliverables: number;
  actions: AgencyAction[];
};
export type AgencyActionPlan = {
  asOfDate: string;
  engagementsAnalyzed: number;
  health: { healthy: number; watch: number; critical: number };
  actionCounts: { critical: number; warning: number; info: number };
  currencySummaries: Array<{
    currency: string; engagements: number; quotedFee: number; paidToDate: number;
    outstanding: number; actualCosts: number; estimatedMargin: number;
    criticalActions: number; warningActions: number; atRiskEngagements: number;
  }>;
  actions: AgencyAction[];
  assessments: AgencyEngagementAssessment[];
};
export function assessAgencyEngagement(engagement: AgencyEngagement, asOfDate?: string): AgencyEngagementAssessment;
export function buildAgencyActionPlan(engagements: AgencyEngagement[], asOfDate?: string): AgencyActionPlan;
export function formatAgencyActionPlanCsv(plan: AgencyActionPlan): string;
