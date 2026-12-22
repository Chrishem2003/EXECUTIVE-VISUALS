import { createHash, randomUUID } from "node:crypto";
import { CorePostgresPermissionError, WorkspaceRevisionConflictError } from "./core-postgres-project-repository.mjs";

const response=(status,body)=>({status,body});
const errorResponse=(status,code,message,details={})=>response(status,{error:{code,message,...details}});
const isObject=value=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const text=(value,max)=>typeof value==="string"&&value.trim().length>0&&value.length<=max?value.trim():null;
const strings=(value,maxItems,maxLength)=>{
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>maxItems||value.some(item=>typeof item!=="string"||!item.trim()||item.length>maxLength))return null;
 return [...new Set(value.map(item=>item.trim()))];
};
const sha256=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

function normalizeCreativeDNA(input){
 if(!isObject(input))throw Object.assign(new TypeError("A Creative DNA profile object is required."),{code:"CREATIVE_DNA_INPUT_INVALID"});
 const brandName=text(input.brandName,120);
 if(!brandName)throw Object.assign(new TypeError("Brand name is required and must be at most 120 characters."),{code:"CREATIVE_DNA_BRAND_NAME_REQUIRED"});
 const description=typeof input.description==="string"?input.description.trim().slice(0,2000):"";
 const voice=isObject(input.voice)?input.voice:{};
 const tone=text(voice.tone||"consistent",120);
 const audience=typeof voice.audience==="string"?voice.audience.trim().slice(0,500):"";
 const writingRules=strings(voice.writingRules,30,300);
 if(!tone||writingRules===null)throw Object.assign(new TypeError("Voice guidance is invalid."),{code:"CREATIVE_DNA_VOICE_INVALID"});
 const colors=input.colors===undefined?[]:input.colors;
 if(!Array.isArray(colors)||colors.length>16||colors.some(color=>!isObject(color)||!/^#[0-9a-f]{6}$/i.test(color.hex||"")||!text(color.name,60)))throw Object.assign(new TypeError("Colors must contain named six-digit hex values."),{code:"CREATIVE_DNA_COLORS_INVALID"});
 const typography=isObject(input.typography)?input.typography:{};
 const fonts=["primary","secondary","display"].map(key=>[key,typography[key]===undefined?"":text(typography[key],120)]);
 if(fonts.some(([,value])=>value===null))throw Object.assign(new TypeError("Typography entries must be at most 120 characters."),{code:"CREATIVE_DNA_TYPOGRAPHY_INVALID"});
 const references=input.assetReferences===undefined?[]:input.assetReferences;
 if(!Array.isArray(references)||references.length>50||references.some(ref=>!isObject(ref)||!text(ref.assetId,256)||!["logo","product","character","location","style","other"].includes(ref.kind)||!text(ref.label,120)))throw Object.assign(new TypeError("Asset references require a valid asset ID, kind and label."),{code:"CREATIVE_DNA_ASSET_REFERENCES_INVALID"});
 const rules=isObject(input.rules)?input.rules:{};
 const normalizedRules={};
 for(const key of ["mustInclude","mustAvoid","disclaimers","safeAreas"]){
  const values=strings(rules[key],30,300);
  if(values===null)throw Object.assign(new TypeError("Brand rules are invalid."),{code:"CREATIVE_DNA_RULES_INVALID"});
  normalizedRules[key]=values;
 }
 const normalized={
  brandName,description,
  voice:{tone,audience,writingRules},
  colors:colors.map(color=>({name:color.name.trim(),hex:color.hex.toUpperCase()})),
  typography:Object.fromEntries(fonts),
  assetReferences:references.map(ref=>({assetId:ref.assetId.trim(),kind:ref.kind,label:ref.label.trim(),usage:typeof ref.usage==="string"?ref.usage.trim().slice(0,300):""})),
  rules:normalizedRules
 };
 if(Buffer.byteLength(JSON.stringify(normalized),"utf8")>64000)throw Object.assign(new TypeError("Creative DNA profile exceeds the 64 KB limit."),{code:"CREATIVE_DNA_TOO_LARGE"});
 return normalized;
}

function currentDocument(document){
 const value=isObject(document)?document:{};
 const dna=isObject(value.creativeDNA)?value.creativeDNA:{};
 return {document:value,dna:{versions:Array.isArray(dna.versions)?dna.versions:[],activeVersion:Number.isSafeInteger(dna.activeVersion)?dna.activeVersion:null}};
}

export function createCorePostgresCreativeDnaApi({repository,idFactory=randomUUID,clock=()=>new Date()}={}){
 return Object.freeze({
  async handle({method,path,user,readJson}){
   const match=path.match(/^\/api\/core-postgres\/projects\/([^/]+)\/creative-dna(?:\/versions(?:\/([1-9][0-9]*)\/approve)?)?$/);
   if(!match)return null;
   if(!repository)return errorResponse(503,"CREATIVE_DNA_DISABLED","Creative DNA is unavailable until the isolated PostgreSQL project workspace is enabled.");
   if(!user?.id||typeof user.id!=="string")return errorResponse(401,"AUTH_REQUIRED","Sign in to manage this project's Creative DNA.");
   let projectId;
   try{projectId=decodeURIComponent(match[1]);}catch{return errorResponse(400,"PROJECT_ID_INVALID","Project identifier is invalid.");}
   if(!projectId||projectId.length>256)return errorResponse(400,"PROJECT_ID_INVALID","Project identifier is invalid.");
   const versionToApprove=match[2]?Number(match[2]):null;
   const isVersions=path.endsWith("/versions");
   const isApproval=versionToApprove!==null;
   try{
    const project=await repository.getProject(user.id,projectId);
    if(!project)return errorResponse(404,"PROJECT_NOT_FOUND","Project not found.");
    const role=await repository.getProjectAccessRole(user.id,projectId);
    if(method==="GET"&&!isVersions&&!isApproval){
     const workspace=await repository.readWorkspaceDocument(user.id,projectId);
     const state=currentDocument(workspace?.document);
     return response(200,{projectId,creativeDNA:state.dna,workspaceRevision:workspace?.revision??0});
    }
    if(method!=="POST"||(!isVersions&&!isApproval))return errorResponse(405,"METHOD_NOT_ALLOWED","Use GET for the profile or POST to create or approve a version.");
    if(!["owner","editor"].includes(role))return errorResponse(403,"PROJECT_EDIT_REQUIRED","Project owner or editor access is required.");
    if(isApproval&&role!=="owner")return errorResponse(403,"CREATIVE_DNA_OWNER_APPROVAL_REQUIRED","Only the project owner can approve and activate a Creative DNA version.");
    const body=await readJson();
    if(!isObject(body)||!Number.isSafeInteger(body.expectedWorkspaceRevision)||body.expectedWorkspaceRevision<0)return errorResponse(400,"WORKSPACE_REVISION_REQUIRED","Provide the workspace revision you last read.");
    const workspace=await repository.readWorkspaceDocument(user.id,projectId);
    const state=currentDocument(workspace?.document);
    const currentRevision=workspace?.revision??0;
    if(body.expectedWorkspaceRevision!==currentRevision)return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed. Reload before continuing.",{currentRevision});
    if(isApproval){
     const target=state.dna.versions.find(version=>version.version===versionToApprove);
     if(!target)return errorResponse(404,"CREATIVE_DNA_VERSION_NOT_FOUND","Creative DNA version not found.");
     if(target.status==="approved"&&state.dna.activeVersion===target.version)return response(200,{projectId,version:target,activeVersion:target.version,workspaceRevision:currentRevision,unchanged:true});
     if(target.status!=="draft")return errorResponse(409,"CREATIVE_DNA_VERSION_NOT_APPROVABLE","Only a draft version can be approved.");
     const approved={...target,status:"approved",approvedBy:user.id,approvedAt:clock().toISOString()};
     const versions=state.dna.versions.map(version=>version.version===versionToApprove?approved:version);
     const nextDocument={...state.document,creativeDNA:{...state.dna,versions,activeVersion:versionToApprove}};
     const saved=await repository.saveWorkspaceDocument(user.id,projectId,nextDocument,currentRevision);
     return response(200,{projectId,version:approved,activeVersion:versionToApprove,workspaceRevision:saved.revision});
    }
    if(role!=="owner"&&role!=="editor")return errorResponse(403,"PROJECT_EDIT_REQUIRED","Project owner or editor access is required.");
    const profile=normalizeCreativeDNA(body.profile);
    const nextVersion=state.dna.versions.reduce((max,version)=>Math.max(max,Number(version.version)||0),0)+1;
    const version={id:idFactory(),version:nextVersion,status:"draft",createdBy:user.id,createdAt:clock().toISOString(),digest:sha256(profile),profile};
    const nextDocument={...state.document,creativeDNA:{...state.dna,versions:[...state.dna.versions,version]}};
    const saved=await repository.saveWorkspaceDocument(user.id,projectId,nextDocument,currentRevision);
    return response(201,{projectId,version,activeVersion:state.dna.activeVersion,workspaceRevision:saved.revision});
   }catch(error){
    if(error instanceof CorePostgresPermissionError||error?.code==="CORE_POSTGRES_PERMISSION_DENIED")return errorResponse(403,"PROJECT_ACCESS_DENIED","You do not have permission to access this project.");
    if(error instanceof WorkspaceRevisionConflictError||error?.code==="WORKSPACE_REVISION_CONFLICT")return errorResponse(409,"WORKSPACE_REVISION_CONFLICT","The project workspace changed. Reload before continuing.",{currentRevision:error.currentRevision??null});
    if(error instanceof TypeError)return errorResponse(400,error.code||"CREATIVE_DNA_INPUT_INVALID",error.message);
    return errorResponse(503,error?.code||"CREATIVE_DNA_UNAVAILABLE","Creative DNA could not be saved. No generation was started.");
   }
  }
 });
}
