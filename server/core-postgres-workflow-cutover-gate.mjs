const LEGACY_WORKFLOW_ROUTES = Object.freeze([
  /^\/api\/workflows$/,
  /^\/api\/workflows\/[^/]+(?:\/(?:run|runs))?$/,
  /^\/api\/workflow-runs\/[^/]+(?:\/approve)?$/
]);

export function shouldBlockLegacyWorkflowLifecycle(path,{corePostgresProjectsEnabled=false}={}){
  if(corePostgresProjectsEnabled!==true||typeof path!=="string")return false;
  return LEGACY_WORKFLOW_ROUTES.some(pattern=>pattern.test(path));
}

export function getLegacyQueueExcludedJobTypes({corePostgresProjectsEnabled=false}={}){
  return corePostgresProjectsEnabled===true?Object.freeze(["workflow.execute"]):Object.freeze([]);
}
