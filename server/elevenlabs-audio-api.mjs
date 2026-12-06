const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(message,code,status=400)=>Object.assign(new Error(message),{code,status});
function publicTask(task){
 return{id:task.id,projectId:task.projectId,sourceAssetId:task.sourceAssetId,targetLanguage:task.targetLanguage,
  sourceLanguage:task.sourceLanguage,state:task.state,providerProjectId:task.providerProjectId,
  providerLanguageId:task.providerLanguageId,outputAssetId:task.outputAssetId,errorCode:task.errorCode,
  createdAt:task.createdAt,updatedAt:task.updatedAt};
}
function statusFor(error){
 const code=String(error?.code||"");
 if(error?.status&&Number.isInteger(error.status))return error.status;
 if(/PERMISSION|FORBIDDEN|CONSENT/.test(code))return 403;
 if(/NOT_FOUND/.test(code))return 404;
 if(/RATE_LIMITED/.test(code))return 429;
 if(/INSUFFICIENT_CREDITS/.test(code))return 402;
 if(/UNAVAILABLE|DISABLED|NOT_CONFIGURED/.test(code))return 503;
 if(/SUBMISSION_UNKNOWN|SUBMISSION_REPLAY|RECONCILIATION|COST_UNRESOLVED|SETTLEMENT/.test(code))return 409;
 return 400;
}
function publicMessage(error){
 const code=String(error?.code||"");
 if(code==="BILLING_INSUFFICIENT_CREDITS")return "There are not enough credits for this audio operation.";
 if(code==="ELEVENLABS_RATE_LIMITED")return "The audio provider is rate limited. Try again later.";
 if(["ELEVENLABS_SUBMISSION_UNKNOWN","ELEVENLABS_TEMPORARY_ERROR","ELEVENLABS_UNAVAILABLE"].includes(code))return "The provider submission outcome is uncertain. Check the task status before retrying.";
 if(code.includes("COST_UNRESOLVED")||code.includes("SETTLEMENT"))return "Audio usage requires financial reconciliation before the output can be released.";
 if(code.includes("CONSENT"))return "A valid voice consent record is required for this voice.";
 return "The audio operation could not be completed.";
}

export function createElevenLabsAudioApi({adapter,authorizeProject,getDubbingTask,listDubbingTasks,logger=()=>{}}={}){
 if(typeof authorizeProject!=="function"||typeof getDubbingTask!=="function"||typeof listDubbingTasks!=="function")throw new TypeError("ElevenLabs audio API requires project authorization and durable dubbing task repositories.");
 const handle=async({method="GET",path="",user,readJson,searchParams}={})=>{
  if(!String(path).startsWith("/api/audio/"))return null;
  if(!user?.id||!UUID.test(String(user.id)))return{status:401,body:{error:{code:"AUTH_REQUIRED",message:"Authentication is required."}}};
  if(!adapter)return{status:503,body:{error:{code:"ELEVENLABS_AUDIO_DISABLED",message:"ElevenLabs audio generation is not enabled."}}};
  try{
   if(method==="POST"&&path==="/api/audio/speech"){
    const body=await readJson();
    if(!body||typeof body.projectId!=="string"||!UUID.test(body.projectId)||typeof body.voiceConsentRef!=="string"||!UUID.test(body.voiceConsentRef))throw fail("Project ID and voice consent reference are required.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");
    if(await authorizeProject({ownerId:user.id,projectId:body.projectId,action:"generate_audio",operation:"speech.generate"})!==true)throw fail("Project write access is required.","PROJECT_PERMISSION_DENIED",403);
    const result=await adapter.generateSpeech({ownerId:user.id,projectId:body.projectId,voiceConsentRef:body.voiceConsentRef,
      text:body.text,voiceId:body.voiceId,modelId:body.modelId,outputFormat:body.outputFormat,settings:body.settings});
    return{status:201,body:{operation:"speech.generate",assetId:result.assetId,model:result.model,usage:result.usage,settlement:result.settlement}};
   }
   if(method==="POST"&&path==="/api/audio/sfx"){
    const body=await readJson();
    if(!body||typeof body.projectId!=="string"||!UUID.test(body.projectId))throw fail("A project ID is required.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");
    if(await authorizeProject({ownerId:user.id,projectId:body.projectId,action:"generate_audio",operation:"sound_effect.generate"})!==true)throw fail("Project write access is required.","PROJECT_PERMISSION_DENIED",403);
    const result=await adapter.generateSoundEffect({ownerId:user.id,projectId:body.projectId,prompt:body.prompt,
      durationSeconds:body.durationSeconds,modelId:body.modelId,promptInfluence:body.promptInfluence});
    return{status:201,body:{operation:"sound_effect.generate",assetId:result.assetId,model:result.model,usage:result.usage,settlement:result.settlement}};
   }
   if(method==="POST"&&path==="/api/audio/dubbing"){
    const body=await readJson();
    if(!body||typeof body.projectId!=="string"||!UUID.test(body.projectId))throw fail("A project ID is required.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");
    if(await authorizeProject({ownerId:user.id,projectId:body.projectId,action:"generate_audio",operation:"dubbing.create"})!==true)throw fail("Project write access is required.","PROJECT_PERMISSION_DENIED",403);
    const result=await adapter.createDubbing({ownerId:user.id,projectId:body.projectId,sourceAssetId:body.sourceAssetId,
      targetLanguage:body.targetLanguage,sourceLanguage:body.sourceLanguage});
    return{status:202,body:{operation:"dubbing.create",status:result.status,projectId:result.projectId,languages:result.languages}};
   }
   if(method==="GET"&&path==="/api/audio/dubbing"){
    const projectId=searchParams?.get?.("projectId")||"";
    if(!UUID.test(projectId))throw fail("A valid projectId query parameter is required.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");
    if(await authorizeProject({ownerId:user.id,projectId,action:"read_audio",operation:"dubbing.list"})!==true)throw fail("Project access is required.","PROJECT_PERMISSION_DENIED",403);
    const tasks=await listDubbingTasks({ownerId:user.id,projectId,limit:50});
    return{status:200,body:{tasks:(Array.isArray(tasks)?tasks:[]).map(publicTask)}};
   }
   const taskMatch=path.match(/^\/api\/audio\/dubbing\/([0-9a-f-]{36})\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})(\/complete)?$/i);
   if(taskMatch&&((method==="GET"&&!taskMatch[4])||(method==="POST"&&taskMatch[4]==="/complete"))){
    const [,projectScopeId,providerProjectId,languageId,complete]=taskMatch;
    if(!UUID.test(projectScopeId))throw fail("A valid project scope is required.","ELEVENLABS_PROJECT_SCOPE_REQUIRED");
    if(await authorizeProject({ownerId:user.id,projectId:projectScopeId,action:method==="GET"?"read_audio":"generate_audio",operation:"dubbing.status"})!==true)throw fail("Project access is required.","PROJECT_PERMISSION_DENIED",403);
    const task=await getDubbingTask({ownerId:user.id,projectScopeId,projectId:providerProjectId,languageId});
    if(!task||task.ownerId!==user.id||task.projectId!==projectScopeId)throw fail("Dubbing task was not found in this project.","ELEVENLABS_TASK_NOT_FOUND",404);
    if(method==="GET"){
     const status=await adapter.getDubbingStatus(providerProjectId,languageId);
     return{status:200,body:{projectId:providerProjectId,languageId,status:status?.status||"unknown",updatedAt:task.updatedAt}};
    }
    const result=await adapter.completeDubbing({ownerId:user.id,projectScopeId,projectId:providerProjectId,languageId});
    return{status:200,body:{projectId:providerProjectId,languageId,status:result.status,assetId:result.assetId||null}};
   }
   return null;
  }catch(error){
   try{logger({event:"elevenlabs_audio_api_error",code:error?.code||"AUDIO_API_ERROR",method,path,userId:user.id});}catch{}
   return{status:statusFor(error),body:{error:{code:error?.code||"AUDIO_API_ERROR",message:publicMessage(error)}}};
  }
 };
 return Object.freeze({handle});
}
