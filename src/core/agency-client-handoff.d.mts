export type AgencyClientHandoffOptions = { generatedAt?: string };
export type AgencyClientHandoff = {
  generatedAt: string;
  clientName: string;
  engagementName: string;
  contactEmail: string;
  scope: string;
  engagementDueDate: string;
  stage: string;
  deliverables: Array<{
    name: string;
    channel: string;
    dueDate: string;
    status: string;
    revisionAllowance: number;
    revisionsUsed: number;
    revisionsRemaining: number;
  }>;
  notes: string[];
};
export function buildAgencyClientHandoff(engagement: unknown, options?: AgencyClientHandoffOptions): AgencyClientHandoff;
export function formatAgencyClientHandoffHtml(engagement: unknown, options?: AgencyClientHandoffOptions): string;
