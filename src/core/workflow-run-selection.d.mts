export interface WorkflowRunReference {
  id?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface NormalizedWorkflowRunSummary {
  id: string;
  status: string;
  created_at?: string;
  updated_at?: string;
}

export function normalizeWorkflowRunHistory(
  runs: readonly (WorkflowRunReference | null | undefined)[] | null | undefined
): NormalizedWorkflowRunSummary[];

export function getLatestWorkflowRunId(
  runs: readonly WorkflowRunReference[] | null | undefined
): string;

export type WorkflowRunHistoryFilter =
  | "all"
  | "active"
  | "review"
  | "completed"
  | "failed"
  | "cancelled"
  | "other";

export interface WorkflowRunHistorySummary {
  all: number;
  active: number;
  review: number;
  completed: number;
  failed: number;
  cancelled: number;
  other: number;
}

export function filterWorkflowRunHistory(
  runs: readonly (WorkflowRunReference | null | undefined)[] | null | undefined,
  filter?: WorkflowRunHistoryFilter | string
): NormalizedWorkflowRunSummary[];

export function summarizeWorkflowRunHistory(
  runs: readonly (WorkflowRunReference | null | undefined)[] | null | undefined
): WorkflowRunHistorySummary;
