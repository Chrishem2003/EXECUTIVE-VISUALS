export async function resolveDurableCreativeArtifactProject({projectId,actorId,repository,write=false}={}){
 if(!repository||typeof repository.getAccess!=="function"||typeof repository.get!=="function")throw Object.assign(new Error("Durable project repository is unavailable."),{code:"CLOUD_PROJECT_DATABASE_UNAVAILABLE"});
 const access=await repository.getAccess({ownerId:actorId,projectId});
 if(!access)throw Object.assign(new Error("Project not found or not accessible."),{code:"CREATIVE_ARTIFACT_PROJECT_NOT_FOUND"});
 if(write&&!["owner","editor"].includes(access.accessRole))throw Object.assign(new Error("Owner or editor access is required."),{code:"CREATIVE_ARTIFACT_EDITOR_REQUIRED"});
 const project=await repository.get({ownerId:actorId,projectId});
 if(!project||project.id!==projectId||project.ownerId!==access.ownerId)throw Object.assign(new Error("Durable project identity could not be verified."),{code:"CREATIVE_ARTIFACT_PROJECT_NOT_FOUND"});
 return {id:project.id,owner_id:project.ownerId,name:project.name,description:project.description||"",access_role:access.accessRole};
}
