export type CampaignShotQualitySeverity="blocker"|"warning"|"info";
export type CampaignShotQualityFinding={code:string;severity:CampaignShotQualitySeverity;shotId:string;sceneId:string;title:string;detail:string;repair:string};
export type CampaignShotQualityAudit={
 schemaVersion:1;campaignId:string;blueprintId:string;blueprintDigest:string;generatedAt:string;
 shotCount:number;averageScore:number;readyShotCount:number;blockerCount:number;warningCount:number;infoCount:number;
 status:"blocked"|"review_required"|"ready_for_human_approval";
 shots:Array<{shotId:string;sceneId:string;sequence:number;score:number;status:"blocked"|"review_required"|"ready_for_human_approval";dimensions:Record<string,number>;findingCodes:string[]}>;
 findings:CampaignShotQualityFinding[];
 planningOnly:true;visualPixelsInspected:false;providerSubmitted:false;creditsReserved:false;mediaRendered:false;publicationApproved:false;
 limitations:string[];
};
type Shot={id:string;sequence:number;durationSeconds:number;prompt:string;camera:string;framing:string;movement:string;soundDirection:string;negativePrompt:string};
type Scene={id:string;title:string;purpose:string;durationSeconds:number;proofNote:string;shots:Shot[]};
type Blueprint={schemaVersion:number;id:string;inputDigest:string;source:{campaignId:string;generatedAt:string};creativeIntent:{creativePromise:string;visualGrammar:string[];soundIdentity:string[];proofAndTrustChecks:string[]};continuity:{lockAcrossScenes:string[];approvedPalette:string[];restrictions:string[]};storyboard:{scenes:Scene[];shotCount:number}};
const present=(value:unknown)=>typeof value==="string"&&value.trim().length>0;
const normalized=(value:string)=>value.trim().toLocaleLowerCase().replace(/\\s+/g," ");
const score=(checks:Record<string,boolean>)=>Math.round(Object.values(checks).reduce((n,v)=>n+(v?1:0),0)/Object.keys(checks).length*100);
export function auditCampaignShotQuality(blueprint:Blueprint,generatedAt=new Date().toISOString()):CampaignShotQualityAudit{
 if(!blueprint||blueprint.schemaVersion!==1||!blueprint.source?.campaignId||!blueprint.id||!/^([a-f0-9]{64})$/i.test(String(blueprint.inputDigest||""))||!Array.isArray(blueprint.storyboard?.scenes)||blueprint.storyboard.scenes.length<1||blueprint.storyboard.scenes.length>12)throw new TypeError("A valid, source-linked campaign production blueprint is required.");
 const scenes=blueprint.storyboard.scenes,allShots=scenes.flatMap(scene=>Array.isArray(scene.shots)?scene.shots:[]);
 if(allShots.length<1||allShots.length>120||allShots.length!==blueprint.storyboard.shotCount)throw new TypeError("Campaign shot count is invalid or does not match the blueprint.");
 const findings:CampaignShotQualityFinding[]=[],shotResults:CampaignShotQualityAudit["shots"]=[];
 const promptOwners=new Map<string,string>();
 for(const [sceneIndex,scene] of scenes.entries()){
  if(!scene||typeof scene.id!=="string"||!Array.isArray(scene.shots))throw new TypeError("Campaign scene structure is invalid.");
  for(const [shotIndex,shot] of scene.shots.entries()){
   if(!shot||typeof shot.id!=="string"||!shot.id.trim())throw new TypeError("Every campaign shot must have a stable ID.");
   const add=(code:string,severity:CampaignShotQualitySeverity,title:string,detail:string,repair:string)=>findings.push({code,severity,shotId:shot.id,sceneId:scene.id,title,detail,repair});
   const prompt=present(shot.prompt),camera=present(shot.camera),framing=present(shot.framing),movement=present(shot.movement),sound=present(shot.soundDirection),negative=present(shot.negativePrompt);
   const duration=Number.isInteger(shot.durationSeconds)&&shot.durationSeconds>=1&&shot.durationSeconds<=30;
   const scenePurpose=present(scene.purpose),proofNote=present(scene.proofNote);
   const continuity=Array.isArray(blueprint.continuity?.lockAcrossScenes)&&blueprint.continuity.lockAcrossScenes.length>0;
   const dimensions={prompt:prompt?100:0,camera:camera?100:0,framing:framing?100:0,movement:movement?100:0,soundDirection:sound?100:0,negativePrompt:negative?100:0,duration:duration?100:0,scenePurpose:scenePurpose?100:0,proofAndTrust:proofNote?100:0,continuity:continuity?100:0};
   if(!prompt)add("SHOT_PROMPT_MISSING","blocker","Shot prompt is missing","The shot has no actionable visual prompt.","Write the subject, action, environment and intended visual outcome.");
   else if(shot.prompt.trim().length<60)add("SHOT_PROMPT_UNDER_SPECIFIED","warning","Shot prompt needs more detail","The prompt is short and may not communicate enough production intent.","Add subject behaviour, environment, visual outcome and relevant constraints.");
   if(!camera)add("SHOT_CAMERA_DIRECTION_MISSING","warning","Camera direction is missing","No camera angle or movement direction is declared.","Specify a motivated camera angle and movement, or explicitly state locked-off.");
   if(!framing)add("SHOT_FRAMING_MISSING","warning","Shot framing is missing","The composition size is unspecified.","Choose an intentional wide, medium, close-up, insert or other framing.");
   if(!movement)add("SHOT_SUBJECT_MOVEMENT_MISSING","info","Subject movement is unspecified","The planned action does not declare subject movement.","Describe the action or explicitly state that the subject remains still.");
   if(!sound)add("SHOT_SOUND_DIRECTION_MISSING","info","Sound direction is unspecified","No sound or audio intent is recorded for this shot.","Specify dialogue, ambience, music, effects or intentional silence.");
   if(!negative)add("SHOT_NEGATIVE_CONSTRAINTS_MISSING","info","Negative constraints are missing","No shot-specific avoidances are recorded.","Add relevant exclusions such as unwanted text, artifacts or off-brand elements.");
   if(!duration)add("SHOT_DURATION_INVALID","blocker","Shot duration is outside planning limits","The shot duration must be a whole number from 1 to 30 seconds.","Rebalance or split the shot to fit the clip planning limit.");
   if(!scenePurpose)add("SCENE_PURPOSE_MISSING","warning","Scene purpose is missing","The shot is not anchored to a clear scene purpose.","State the narrative or commercial job this scene must accomplish.");
   if(!proofNote)add("PROOF_NOTE_MISSING","warning","Proof and trust note is missing","No evidence guidance is attached to the scene.","State what substantiates claims, or explicitly say that no proof is supplied and claims must be omitted.");
   if(!continuity)add("CONTINUITY_LOCKS_MISSING","warning","Continuity locks are missing","The blueprint contains no declared cross-scene continuity constraints.","Define stable subject, product, wardrobe, palette, location or brand rules.");
   const promptKey=prompt?normalized(shot.prompt):"";
   if(promptKey){const prior=promptOwners.get(promptKey);if(prior)add("DUPLICATE_SHOT_PROMPT","warning","Duplicate shot prompt","This prompt duplicates shot "+prior+" and may produce redundant coverage.","Differentiate the action, framing, story purpose or visual progression.");else promptOwners.set(promptKey,shot.id);}
   const shotFindings=findings.filter(item=>item.shotId===shot.id);
   const shotScore=score({prompt,camera,framing,movement,soundDirection:sound,negativePrompt:negative,duration,scenePurpose,proofAndTrust:proofNote,continuity});
   const blocked=shotFindings.some(item=>item.severity==="blocker");
   const warned=shotFindings.some(item=>item.severity==="warning");
   shotResults.push({shotId:shot.id,sceneId:scene.id,sequence:Number.isInteger(shot.sequence)?shot.sequence:shotIndex+1,score:shotScore,status:blocked?"blocked":warned||shotScore<80?"review_required":"ready_for_human_approval",dimensions,findingCodes:shotFindings.map(item=>item.code)});
  }
 }
 const blockerCount=findings.filter(item=>item.severity==="blocker").length,warningCount=findings.filter(item=>item.severity==="warning").length,infoCount=findings.filter(item=>item.severity==="info").length;
 const readyShotCount=shotResults.filter(item=>item.status==="ready_for_human_approval").length;
 const averageScore=Math.round(shotResults.reduce((sum,item)=>sum+item.score,0)/shotResults.length);
 return {schemaVersion:1,campaignId:blueprint.source.campaignId,blueprintId:blueprint.id,blueprintDigest:blueprint.inputDigest.toLowerCase(),generatedAt,shotCount:shotResults.length,averageScore,readyShotCount,blockerCount,warningCount,infoCount,status:blockerCount?"blocked":warningCount?"review_required":"ready_for_human_approval",shots:shotResults,findings,planningOnly:true,visualPixelsInspected:false,providerSubmitted:false,creditsReserved:false,mediaRendered:false,publicationApproved:false,limitations:["This audit scores declared storyboard metadata only; it does not inspect generated frames, audio or pixels.","A high score is not proof of factual accuracy, rights clearance, brand compliance or visual continuity.","Human creative and rights review remains mandatory before production or publication."]};
}
