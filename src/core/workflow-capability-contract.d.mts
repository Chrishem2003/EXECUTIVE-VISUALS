export interface WorkflowNodeCapabilityContract {
  ready: boolean;
  requirement?: string;
  reasonCode?: string | null;
}

export function normalizeWorkflowCapabilities(
  response: unknown
): Record<string, WorkflowNodeCapabilityContract> | null;
