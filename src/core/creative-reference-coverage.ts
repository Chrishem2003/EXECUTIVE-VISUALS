import { CREATIVE_REFERENCE_ROLES, readAssignedCreativeReferenceIds, readCreativeReferences, type CreativeReferenceRole } from "./creative-reference-library.ts";
type TimelineLike={metadata?:Record<string,unknown>;tracks?:Array<{id?:string;name?:string;kind?:string;clips?:Array<{id:string;name?:string;metadata?:Record<string,unknown>}>}>};
const isRecord=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const validRole=(value:unknown):value is CreativeReferenceRole=>typeof value==="string"&&(CREATIVE_REFERENCE_ROLES as readonly string[]).includes(value);
export function readRequiredCreativeReferenceRoles(metadata:unknown):CreativeReferenceRole[] {
 if(!isRecord(metadata)||!isRecord(metadata.creativeReferencePolicy)||!Array.isArray(metadata.creativeReferencePolicy.requiredRoles))return [];
 return [...new Set(metadata.creativeReferencePolicy.requiredRoles.filter(validRole))];
}
export function setRequiredCreativeReferenceRoles(metadata:Record<string,unknown>,roles:unknown[]):Record<string,unknown> {
 if(!isRecord(metadata))throw new Error("Timeline metadata must be an object.");
 if(!Array.isArray(roles)||roles.length>CREATIVE_REFERENCE_ROLES.length||roles.some(role=>!validRole(role)))throw new Error("Required reference roles contain an unsupported value.");
 const requiredRoles=[...new Set(roles as CreativeReferenceRole[])];
 return {...metadata,creativeReferencePolicy:{...(isRecord(metadata.creativeReferencePolicy)?metadata.creativeReferencePolicy:{}),requiredRoles}};
}
export function assessCreativeReferenceCoverage(timeline:TimelineLike,requiredRoles:CreativeReferenceRole[]=readRequiredCreativeReferenceRoles(timeline?.metadata)) {
 const roles=[...new Set(requiredRoles)];
 if(roles.some(role=>!validRole(role)))throw new Error("Coverage assessment received an unsupported required role.");
 const references=readCreativeReferences(timeline?.metadata?.creativeReferences);
 const referenceById=new Map(references.map(reference=>[reference.id,reference]));
 const tracks=Array.isArray(timeline?.tracks)?timeline.tracks:[];
 const videoTracks=tracks.filter(track=>track?.kind==="video");
 const clips=videoTracks.flatMap(track=>(Array.isArray(track.clips)?track.clips:[]).map(clip=>({clip,track}))).slice(0,5000);
 const used=new Set<string>();
 let unresolvedAssignmentCount=0;
 const shots=clips.map(({clip,track})=>{
  const assignedReferenceIds=readAssignedCreativeReferenceIds(clip);
  const assignedReferences=assignedReferenceIds.map(id=>referenceById.get(id)).filter((item):item is NonNullable<typeof item>=>Boolean(item));
  assignedReferenceIds.forEach(id=>{if(referenceById.has(id))used.add(id);else unresolvedAssignmentCount++;});
  const assignedRoles=[...new Set(assignedReferences.map(reference=>reference.role))];
  const missingRoles=roles.filter(role=>!assignedRoles.includes(role));
  return Object.freeze({
   clipId:clip.id,clipName:typeof clip.name==="string"?clip.name.slice(0,160):"Untitled shot",
   trackId:track.id||"",trackName:typeof track.name==="string"?track.name.slice(0,120):"Video",
   assignedReferenceIds,assignedRoles,missingRoles,assignedReferenceCount:assignedReferences.length,
   covered:roles.length>0&&missingRoles.length===0
  });
 });
 const coveredShotCount=shots.filter(shot=>shot.covered).length;
 const unusedReferenceCount=references.filter(reference=>!used.has(reference.id)).length;
 return Object.freeze({
  schemaVersion:1,configured:roles.length>0,requiredRoles:roles,shotCount:shots.length,
  coveredShotCount:roles.length?coveredShotCount:null,
  uncoveredShotCount:roles.length?shots.length-coveredShotCount:null,
  coveragePercent:roles.length&&shots.length?Math.round(coveredShotCount/shots.length*100):null,
  referenceCount:references.length,assignedReferenceCount:used.size,unusedReferenceCount,
  unresolvedAssignmentCount,shots:Object.freeze(shots)
 });
}
