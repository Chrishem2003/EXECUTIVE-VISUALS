const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Read-only bridge to the same Core PostgreSQL project workspace row used by
 * the timeline API. It never provisions identities or mutates workspace data.
 */
export function createNeonWorkflowTimelineWorkspaceContext({repository}={}){
 if(!repository||typeof repository.getProject!=="function"||typeof repository.readWorkspaceDocument!=="function"){
  throw new TypeError("Timeline workspace context requires the Core PostgreSQL project repository.");
 }
 return async function resolveTimelineWorkspace({ownerId,projectId}={}){
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))return null;
  const project=await repository.getProject(ownerId,projectId);
  // The execution owner is the tenant boundary for workflow assets and timeline
  // state. A project visible through a broader collaborator policy must not be
  // rebound to another owner's durable workflow context.
  if(!project||project.id!==projectId||project.ownerId!==ownerId)return null;
  const workspace=await repository.readWorkspaceDocument(ownerId,projectId);
  if(!workspace||workspace.projectId!==projectId||!workspace.document||typeof workspace.document!=="object"||Array.isArray(workspace.document))return null;
  // Revision is the optimistic-concurrency fence for downstream timeline writes.
  // Never invent revision 0 when the canonical workspace omits or corrupts it:
  // callers must stop rather than accidentally treating an unknown version as current.
  if(!Number.isSafeInteger(workspace.revision)||workspace.revision<0)return null;
  return Object.freeze({projectId,revision:workspace.revision,document:workspace.document});
 };
}
