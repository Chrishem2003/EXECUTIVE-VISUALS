import type {SeriesProductionPlan,SeriesEpisode,EpisodeScene,EpisodeShot,StoryBibleEntry} from "./series-production.ts";
import {MAX_GENERATED_CLIP_SECONDS} from "./series-production.ts";
export type ShotReadinessSeverity="blocker"|"warning"|"info";
export type ShotReadinessIssue={code:string;severity:ShotReadinessSeverity;title:string;detail:string;episodeId:string;episodeTitle:string;sceneId:string;sceneTitle:string;shotId?:string};
export type ShotReadinessEpisode={episodeId:string;episodeTitle:string;shotCount:number;readyShotCount:number;readinessPercent:number};
export type SeriesShotReadinessAudit={schemaVersion:1;seriesId:string;seriesTitle:string;shotCount:number;readyShotCount:number;readinessPercent:number;blockerCount:number;warningCount:number;infoCount:number;episodes:ShotReadinessEpisode[];issues:ShotReadinessIssue[];productionReviewReady:boolean;planningOnly:true;providerSubmitted:false;creditsReserved:false;mediaRendered:false;publicationApproved:false};
const present=(value:unknown)=>typeof value==="string"&&value.trim().length>0;
const placeholder=(value:string)=>/^(add the specific|todo\b|tbd\b|placeholder\b|write (the|a) (shot|prompt)|describe (the|a) (shot|action))/i.test(value.trim());
const validIds=(value:unknown)=>Array.isArray(value)?value.filter((x):x is string=>typeof x==="string"&&!!x.trim()):[];
function scoreShot(shot:EpisodeShot,hasBible:boolean,known:Set<string>){
 const prompt=present(shot.prompt)&&!placeholder(shot.prompt);
 const camera=present(shot.camera),framing=present(shot.framing),movement=present(shot.movement),lens=present(shot.lens);
 const refs=validIds(shot.storyBibleEntryIds);
 const validRefs=refs.filter(id=>known.has(id));
 const points=(prompt?40:0)+(camera?15:0)+(framing?15:0)+(movement?15:0)+(lens?5:0)+(!hasBible||validRefs.length?10:0);
 return {score:points,validRefs,hasBible,prompt,camera,framing,movement,lens};
}
export function auditSeriesShotReadiness(plan:SeriesProductionPlan):SeriesShotReadinessAudit{
 if(!plan||!Array.isArray(plan.seasons))throw new TypeError("A valid series production plan is required.");
 const entries:StoryBibleEntry[]=plan.storyBible?.entries??[];
 const known=new Set(entries.map(entry=>entry.id));
 const issues:ShotReadinessIssue[]=[],episodes:ShotReadinessEpisode[]=[];
 let shotCount=0,readyShotCount=0;
 const add=(severity:ShotReadinessSeverity,code:string,title:string,detail:string,episode:SeriesEpisode,scene:EpisodeScene,shot?:EpisodeShot)=>issues.push({severity,code,title,detail,episodeId:episode.id,episodeTitle:episode.title,sceneId:scene.id,sceneTitle:scene.title,...(shot?{shotId:shot.id}:{})});
 for(const season of plan.seasons){
  for(const episode of season.episodes){
   let epShots=0,epReady=0;
   for(const scene of episode.scenes){
    if(!present(scene.purpose))add("warning","scene_purpose_missing","Scene purpose is missing","Add the narrative or visual purpose so the shot sequence has a clear job.",episode,scene);
    for(const shot of scene.shots){
     shotCount++;epShots++;
     const result=scoreShot(shot,entries.length>0,known);
     if(result.score>=85&&result.prompt&&result.camera&&result.framing) {readyShotCount++;epReady++;}
     if(!result.prompt)add("blocker","shot_prompt_incomplete","Shot needs an actionable prompt","Replace the scaffold or placeholder with a concrete subject, action and visual outcome.",episode,scene,shot);
     else if(shot.prompt.trim().length<45)add("warning","shot_prompt_thin","Shot prompt needs more production detail","Expand the prompt with subject, action, environment and the intended visual result.",episode,scene,shot);
     if(!result.camera)add("warning","camera_direction_missing","Camera direction is missing","Specify a camera move or a deliberate locked-off camera.",episode,scene,shot);
     if(!result.framing)add("warning","shot_framing_missing","Shot framing is missing","Specify wide, medium, close-up, insert or another intentional framing.",episode,scene,shot);
     if(!result.movement)add("info","subject_movement_missing","Subject movement is unspecified","Describe how the subject moves, or explicitly state that the subject remains still.",episode,scene,shot);
     if(!result.lens)add("info","lens_language_missing","Lens language is unspecified","Add a focal-length or depth-of-field intention when it matters to the look.",episode,scene,shot);
     if(!Number.isInteger(shot.durationSeconds)||shot.durationSeconds<1||shot.durationSeconds>MAX_GENERATED_CLIP_SECONDS)add("blocker","shot_duration_out_of_range","Shot exceeds the clip planning limit","Split or rebalance this shot. The current production contract supports clips up to "+MAX_GENERATED_CLIP_SECONDS+" seconds.",episode,scene,shot);
     const refs=validIds(shot.storyBibleEntryIds);
     const stale=refs.filter(id=>!known.has(id));
     if(stale.length)add("blocker","stale_story_bible_reference","Shot references missing story-bible records","Remove stale IDs or reconnect this shot to existing continuity records.",episode,scene,shot);
     for(const id of result.validRefs){const entry=entries.find(item=>item.id===id);if(entry&&!entry.referenceAssetIds?.length)add("warning","reference_asset_missing","Linked continuity record has no reference asset","Attach a visual reference for "+entry.kind+": "+entry.name+" when visual identity must remain stable.",episode,scene,shot);}
    }
   }
   episodes.push({episodeId:episode.id,episodeTitle:episode.title,shotCount:epShots,readyShotCount:epReady,readinessPercent:epShots?Math.round(epReady/epShots*100):0});
  }
 }
 const blockerCount=issues.filter(x=>x.severity==="blocker").length,warningCount=issues.filter(x=>x.severity==="warning").length,infoCount=issues.filter(x=>x.severity==="info").length;
 const readinessPercent=shotCount?Math.round(readyShotCount/shotCount*100):0;
 return {schemaVersion:1,seriesId:plan.id,seriesTitle:plan.title,shotCount,readyShotCount,readinessPercent,blockerCount,warningCount,infoCount,episodes,issues,productionReviewReady:shotCount>0&&blockerCount===0&&readinessPercent>=75,planningOnly:true,providerSubmitted:false,creditsReserved:false,mediaRendered:false,publicationApproved:false};
}
