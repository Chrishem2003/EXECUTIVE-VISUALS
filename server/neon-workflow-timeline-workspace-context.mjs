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
  if(!project||project.id!==projectId)return null;
  const workspace=await repository.readWorkspaceDocument(ownerId,projectId);
  if(!workspace||workspace.projectId!==projectId||!workspace.document||typeof workspace.document!=="object"||Array.isArray(workspace.document))return null;
  return Object.freeze({projectId,revision:Number.isSafeInteger(workspace.revision)?workspace.revision:0,document:workspace.document});
 };
}
