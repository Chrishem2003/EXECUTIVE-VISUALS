const LEGACY_WORKFLOW_ROUTES = Object.freeze([
  /^\/api\/workflows$/,
  /^\/api\/workflows\/[^/]+(?:\/(?:run|runs))?$/,
  /^\/api\/workflow-runs\/[^/]+(?:\/(?:approve|cancel))?$/
]);

export function shouldBlockLegacyWorkflowLifecycle(path,{corePostgresProjectsEnabled=false}={}){
  if(corePostgresProjectsEnabled!==true||typeof path!=="string")return false;
  return LEGACY_WORKFLOW_ROUTES.some(pattern=>pattern.test(path));
}

export function getLegacyQueueExcludedJobTypes({corePostgresProjectsEnabled=false}={}){
  return corePostgresProjectsEnabled===true?Object.freeze(["workflow.execute"]):Object.freeze([]);
}

const LEGACY_TIMELINE_ROUTES = Object.freeze([/^\/api\/timelines$/, /^\/api\/timelines\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:\/otio)?$/i]);
export function shouldBlockLegacyTimelineLifecycle(path,{corePostgresProjectsEnabled=false}={}){
  if(corePostgresProjectsEnabled!==true||typeof path!=="string")return false;
  return LEGACY_TIMELINE_ROUTES.some(pattern=>pattern.test(path));
}
