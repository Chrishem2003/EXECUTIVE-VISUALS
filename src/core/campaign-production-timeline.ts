import { createStoryboardTimeline, type StoryboardInput } from "./storyboard-timeline.ts";

type CampaignBlueprint = {
 schemaVersion:number; id:string; status:string; inputDigest:string;
 source:{campaignId:string;campaignTitle:string;generatedAt:string};
 creativeIntent:{creativePromise:string;audienceContract:string;visualGrammar:string[];soundIdentity:string[];proofAndTrustChecks:string[]};
 continuity:{lockAcrossScenes:string[];brandName:string;brandVersion:number|null;brandVoice:string|null;approvedPalette:string[];restrictions:string[]};
 storyboard:{durationSeconds:number;sceneCount:number;shotCount:number;scenes:Array<{
  id:string;sequence:number;title:string;beat:string;purpose:string;durationSeconds:number;proofNote:string;
  shots:Array<{id:string;sequence:number;durationSeconds:number;prompt:string;camera:string;framing:string;movement:string;soundDirection:string;negativePrompt:string}>
 }>};
 productionReadiness:{status:string;missingInputs:string[]};
};

const clean=(value:unknown,max=500)=>typeof value==="string"?value.replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,max):"";
const slug=(value:string)=>value.toLowerCase().replace(/[^a-z0-9._:-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,100)||"campaign";

function validateBlueprint(value:unknown):asserts value is CampaignBlueprint {
 if(!value||typeof value!=="object"||Array.isArray(value))throw new TypeError("A saved campaign production blueprint is required.");
 const blueprint=value as CampaignBlueprint;
 if(blueprint.schemaVersion!==1||typeof blueprint.id!=="string"||!blueprint.id.trim()||
    !blueprint.storyboard||!Array.isArray(blueprint.storyboard.scenes)||blueprint.storyboard.scenes.length<2||
    blueprint.storyboard.scenes.length>12||!Number.isInteger(blueprint.storyboard.durationSeconds)||
    blueprint.storyboard.durationSeconds<15||blueprint.storyboard.durationSeconds>1800||!/^([a-f0-9]{64})$/i.test(String(blueprint.inputDigest||"")))
  throw new TypeError("The saved production blueprint is not a supported storyboard or has no valid source digest.");
 const critical=["audience","product_or_service","offer","primary_call_to_action"];
 if((blueprint.productionReadiness?.missingInputs||[]).some(item=>critical.includes(item)))
  throw new TypeError("Complete the audience, product/service, offer and primary CTA before creating a timeline.");
}

/** Converts an approved campaign blueprint into the existing frame-accurate editable timeline plan. */
export function createCampaignProductionTimeline(projectId:string,timelineId:string,blueprint:CampaignBlueprint){
 validateBlueprint(blueprint);
 const scenes=blueprint.storyboard.scenes.map((scene,sceneIndex)=>({
  id:slug(scene.id),number:sceneIndex+1,title:clean(scene.title,160)||"Scene "+(sceneIndex+1),
  slugline:clean(scene.title,160)||"Scene "+(sceneIndex+1),
  purpose:clean(scene.purpose,500)||clean(blueprint.creativeIntent.creativePromise,500),
  storyBeat:clean(scene.beat,160)||"STORY",
  location:"",timeOfDay:"",durationSeconds:scene.durationSeconds,
  shots:scene.shots.map((shot,shotIndex)=>({
   id:slug(shot.id),number:shotIndex+1,durationSeconds:shot.durationSeconds,
   shotType:clean(shot.framing,100)||"Cinematic coverage",
   framing:clean(shot.framing,120)||"Intentional composition",
   angle:clean(shot.camera,120)||"Eye-level unless the story beat requires otherwise",
   movement:clean(shot.movement,160)||"Motivated camera movement",
   lens:"",action:clean(shot.prompt,600),dialogue:"",narration:"",
   visualPrompt:clean(shot.prompt,1600),motionPrompt:clean(shot.movement,1000),
   negativePrompt:clean(shot.negativePrompt,600),
   lighting:clean(blueprint.continuity.approvedPalette.join("; ")+". "+blueprint.creativeIntent.visualGrammar[0],300),
   soundCue:clean(shot.soundDirection,300),
   continuityIn:clean(blueprint.continuity.lockAcrossScenes.join("; "),300),
   continuityOut:"Preserve brand, subject and screen-direction continuity into the next shot.",
   proofReference:clean(scene.proofNote,300),transitionOut:"cut",characterRefs:[]
  }))
 }));
 const totalShots=scenes.reduce((sum,scene)=>sum+scene.shots.length,0);
 if(totalShots!==blueprint.storyboard.shotCount)throw new TypeError("Storyboard shot count failed its integrity check.");
 const raw={schemaVersion:1,source:"campaign",id:"campaign-storyboard-"+slug(timelineId),
  title:clean(blueprint.source.campaignTitle,160)+" — Campaign Assembly",
  logline:clean(blueprint.creativeIntent.creativePromise,1000),
  inputHash:blueprint.inputDigest.toLowerCase(),
  model:"executive-visuals-campaign-compiler-v1",generatedAt:blueprint.source.generatedAt,
  targetDurationSeconds:blueprint.storyboard.durationSeconds,durationSeconds:blueprint.storyboard.durationSeconds,
  aspectRatio:"16:9",frameRate:24,
  globalContinuityRules:[...new Set([...blueprint.continuity.lockAcrossScenes,...blueprint.continuity.restrictions])].slice(0,10),
  scenes} satisfies StoryboardInput;
 return createStoryboardTimeline(projectId,timelineId,raw,raw.title);
}
