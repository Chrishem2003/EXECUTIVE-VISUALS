const requireText=(value,label)=>{
 if(typeof value!=="string"||!value.trim()||value.length>256)throw new TypeError(label+" must be a non-empty string of at most 256 characters.");
 return value.trim();
};

/**
 * Trusted source and authorization adapters for the approved OTIO execution
 * service. Series data is read from the authenticated PostgreSQL workspace
 * repository, never from the imported OTIO payload or browser request.
 */
export function createCorePostgresSeasonOtioDependencies({repository}={}){
 if(!repository||typeof repository.getProject!=="function"||typeof repository.getProjectAccessRole!=="function"
   ||typeof repository.readWorkspaceDocument!=="function"){
  throw new TypeError("A PostgreSQL project repository with access-role and workspace reads is required.");
 }
 return Object.freeze({
  async authorizeProject({actorId,projectId}={}){
   const actor=requireText(actorId,"actorId"),projectKey=requireText(projectId,"projectId");
   const project=await repository.getProject(actor,projectKey);
   if(!project)return false;
   const role=await repository.getProjectAccessRole(actor,projectKey);
   return role==="owner"||role==="editor";
  },
  async loadAuthoritativeSeason({actorId,projectId,seriesId,seasonId}={}){
   const actor=requireText(actorId,"actorId"),projectKey=requireText(projectId,"projectId");
   const seriesKey=requireText(seriesId,"seriesId"),seasonKey=requireText(seasonId,"seasonId");
   const workspace=await repository.readWorkspaceDocument(actor,projectKey);
   const series=workspace?.document?.seriesProductionPlans?.[seriesKey];
   if(!series||typeof series!=="object"||Array.isArray(series)||series.id!==seriesKey)return null;
   if(!Array.isArray(series.seasons)||!series.seasons.some(season=>season?.id===seasonKey))return null;
   return {projectId:projectKey,series};
  }
 });
}
