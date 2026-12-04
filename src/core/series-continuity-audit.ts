import type {SeriesProductionPlan,SeriesEpisode,StoryBibleEntry} from "./series-production";
export type ContinuityIssue={code:string;severity:"blocker"|"warning"|"info";title:string;detail:string;episodeId?:string;episodeTitle?:string;sceneId?:string;shotId?:string;entryId?:string};
export type EpisodeContinuityCoverage={episodeId:string;episodeNumber:number;title:string;shotCount:number;linkedShotCount:number;coveragePercent:number;unlinkedShotIds:string[]};
export type SeriesContinuityAudit={schemaVersion:1;seriesId:string;seriesTitle:string;storyBibleEntryCount:number;sceneCount:number;shotCount:number;linkedShotCount:number;coveragePercent:number;unusedEntryIds:string[];missingReferenceAssetEntryIds:string[];episodes:EpisodeContinuityCoverage[];issues:ContinuityIssue[];blockerCount:number;warningCount:number;infoCount:number;productionReviewReady:boolean;planningOnly:true;providerSubmitted:false;mediaRendered:false;publicationApproved:false};
const ids=(v:unknown):string[]=>Array.isArray(v)?v.filter((x):x is string=>typeof x==="string"&&!!x.trim()):[];
export function auditSeriesContinuity(plan:SeriesProductionPlan):SeriesContinuityAudit{
 if(!plan||!Array.isArray(plan.seasons))throw new TypeError("A valid series production plan is required.");
 const entries:StoryBibleEntry[]=plan.storyBible?.entries??[],issues:ContinuityIssue[]=[],known=new Map<string,StoryBibleEntry>();
 for(const e of entries){const id=typeof e?.id==="string"?e.id.trim():"";if(!id){issues.push({code:"invalid_bible_entry_id",severity:"blocker",title:"Story-bible record has no ID",detail:"Repair or recreate this continuity record."});continue;}if(known.has(id))issues.push({code:"duplicate_bible_entry_id",severity:"blocker",title:"Duplicate continuity record ID",detail:"More than one record uses ID "+id,entryId:id});else known.set(id,e);}
 if(!entries.length)issues.push({code:"missing_story_bible",severity:"warning",title:"No continuity bible yet",detail:"Add recurring characters, locations, wardrobe, props, voice and brand rules before multi-scene production."});
 const referenced=new Set<string>(),episodes:EpisodeContinuityCoverage[]=[];let sceneCount=0,shotCount=0,linkedShotCount=0;
 const allEpisodes:SeriesEpisode[]=plan.seasons.flatMap(s=>s.episodes);
 for(const ep of allEpisodes){let epShots=0,epLinked=0;const unlinkedShotIds:string[]=[];
  for(const scene of ep.scenes??[]){sceneCount++;const sr=ids(scene.storyBibleEntryIds);
   for(const id of sr){if(!known.has(id))issues.push({code:"unknown_scene_reference",severity:"blocker",title:"Scene references a missing bible record",detail:"Remove the stale reference or restore the record.",episodeId:ep.id,episodeTitle:ep.title,sceneId:scene.id,entryId:id});else referenced.add(id);}
   if(entries.length&&!sr.some(id=>known.has(id)))issues.push({code:"unbound_scene",severity:"warning",title:"Scene has no continuity bindings",detail:"Link relevant characters, locations, props or rules.",episodeId:ep.id,episodeTitle:ep.title,sceneId:scene.id});
   for(const sh of scene.shots??[]){shotCount++;epShots++;const refs=ids(sh.storyBibleEntryIds),valid=refs.filter(id=>known.has(id));
    for(const id of refs){if(!known.has(id))issues.push({code:"unknown_shot_reference",severity:"blocker",title:"Shot references a missing bible record",detail:"Remove the stale reference or restore the record.",episodeId:ep.id,episodeTitle:ep.title,sceneId:scene.id,shotId:sh.id,entryId:id});else referenced.add(id);}
    if(valid.length){linkedShotCount++;epLinked++;}else if(entries.length){unlinkedShotIds.push(sh.id);issues.push({code:"unbound_shot",severity:"warning",title:"Shot has no continuity bindings",detail:"Bind this shot to the story-bible records that must remain consistent.",episodeId:ep.id,episodeTitle:ep.title,sceneId:scene.id,shotId:sh.id});}
   }
  }
  episodes.push({episodeId:ep.id,episodeNumber:ep.number,title:ep.title,shotCount:epShots,linkedShotCount:epLinked,coveragePercent:epShots?Math.round(epLinked/epShots*100):0,unlinkedShotIds});
 }
 const unusedEntryIds=entries.filter(e=>e?.id&&!referenced.has(e.id)).map(e=>e.id),missingReferenceAssetEntryIds=entries.filter(e=>e?.id&&!ids(e.referenceAssetIds).length).map(e=>e.id);
 for(const id of unusedEntryIds)issues.push({code:"unused_bible_entry",severity:"info",title:"Continuity record is not used",detail:"This record is not linked to any scene or shot.",entryId:id});
 for(const id of missingReferenceAssetEntryIds)issues.push({code:"missing_reference_asset",severity:"warning",title:"No visual reference attached",detail:"Add approved reference assets where visual identity matters.",entryId:id});
 if(entries.length&&!shotCount)issues.push({code:"no_shots",severity:"info",title:"No shots to audit yet",detail:"Compile an episode storyboard to measure shot-level coverage."});
 const blockerCount=issues.filter(x=>x.severity==="blocker").length,warningCount=issues.filter(x=>x.severity==="warning").length,infoCount=issues.filter(x=>x.severity==="info").length;
 return {schemaVersion:1,seriesId:plan.id,seriesTitle:plan.title,storyBibleEntryCount:entries.length,sceneCount,shotCount,linkedShotCount,coveragePercent:shotCount?Math.round(linkedShotCount/shotCount*100):0,unusedEntryIds,missingReferenceAssetEntryIds,episodes,issues,blockerCount,warningCount,infoCount,productionReviewReady:entries.length>0&&shotCount>0&&!blockerCount&&!warningCount,planningOnly:true,providerSubmitted:false,mediaRendered:false,publicationApproved:false};
}