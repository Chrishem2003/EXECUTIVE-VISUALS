export const CREATIVE_REFERENCE_ROLES = ["character","product","wardrobe","location","prop","style","brand"] as const;
export type CreativeReferenceRole = typeof CREATIVE_REFERENCE_ROLES[number];
export type CreativeReference = {
 id:string; assetId:string; role:CreativeReferenceRole; label:string; notes:string; createdAt:string;
};
type CreativeReferenceAsset = {id:string;mediaType:string;projectId?:string|null};
type CreativeReferenceMetadata = Record<string,unknown>;
const isRecord=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const boundedText=(value:unknown,max:number)=>typeof value==="string"?value.trim().slice(0,max):"";
const validRole=(value:unknown):value is CreativeReferenceRole=>typeof value==="string"&&(CREATIVE_REFERENCE_ROLES as readonly string[]).includes(value);
export function readCreativeReferences(value:unknown):CreativeReference[] {
 if(!Array.isArray(value))return [];
 const result:CreativeReference[]=[];
 for(const item of value.slice(0,100)){
  if(!isRecord(item))continue;
  const id=boundedText(item.id,80),assetId=boundedText(item.assetId,80),role=item.role,label=boundedText(item.label,120),createdAt=boundedText(item.createdAt,40);
  if(!id||!assetId||!validRole(role)||!label)continue;
  result.push({id,assetId,role,label,notes:boundedText(item.notes,500),createdAt});
 }
 return result;
}
export function addCreativeReference(metadata:CreativeReferenceMetadata,input:Omit<CreativeReference,"createdAt"> & {createdAt?:string},asset:CreativeReferenceAsset,options:{projectId?:string|null}={}):CreativeReferenceMetadata {
 if(!isRecord(metadata))throw new Error("Timeline metadata must be an object.");
 const references=readCreativeReferences(metadata.creativeReferences);
 if(references.length>=100)throw new Error("A timeline can contain at most 100 creative references.");
 const id=boundedText(input.id,80),assetId=boundedText(input.assetId,80),label=boundedText(input.label,120),notes=boundedText(input.notes,500);
 if(!id||!assetId||!label)throw new Error("Reference ID, source asset and label are required.");
 if(!validRole(input.role))throw new Error("Choose a supported creative reference role.");
 if(!asset||asset.id!==assetId)throw new Error("The selected reference asset is no longer available.");
 if(!(asset.mediaType.startsWith("image/")||asset.mediaType.startsWith("video/")))throw new Error("Creative references must use an image or video asset.");
 if(options.projectId&&asset.projectId!==options.projectId)throw new Error("Creative reference assets must belong to the selected cloud project.");
 if(references.some(item=>item.id===id))throw new Error("This creative reference ID already exists.");
 if(references.some(item=>item.assetId===assetId&&item.role===input.role))throw new Error("This asset is already saved with that reference role.");
 const createdAt=boundedText(input.createdAt,40)||new Date().toISOString();
 return {...metadata,creativeReferences:[...references,{id,assetId,role:input.role,label,notes,createdAt}]};
}
export function removeCreativeReference(metadata:CreativeReferenceMetadata,id:string):CreativeReferenceMetadata {
 if(!isRecord(metadata))throw new Error("Timeline metadata must be an object.");
 const references=readCreativeReferences(metadata.creativeReferences);
 if(!references.some(item=>item.id===id))throw new Error("Creative reference was not found.");
 return {...metadata,creativeReferences:references.filter(item=>item.id!==id)};
}
export function assignCreativeReferenceToClip<T extends {metadata?:Record<string,unknown>}>(clip:T,referenceId:string,references:CreativeReference[]):T {
 if(!clip||typeof clip!=="object")throw new Error("Select a timeline clip first.");
 if(!references.some(item=>item.id===referenceId))throw new Error("The selected creative reference is not in this timeline.");
 const assigned=Array.isArray(clip.metadata?.creativeReferenceIds)?clip.metadata!.creativeReferenceIds.filter((id):id is string=>typeof id==="string"):[];
 if(assigned.includes(referenceId))return clip;
 if(assigned.length>=20)throw new Error("A shot can use at most 20 creative references.");
 return {...clip,metadata:{...(clip.metadata||{}),creativeReferenceIds:[...assigned,referenceId]}};
}
export function removeCreativeReferenceFromClip<T extends {metadata?:Record<string,unknown>}>(clip:T,referenceId:string):T {
 const assigned=Array.isArray(clip.metadata?.creativeReferenceIds)?clip.metadata!.creativeReferenceIds.filter((id):id is string=>typeof id==="string"):[];
 return {...clip,metadata:{...(clip.metadata||{}),creativeReferenceIds:assigned.filter(id=>id!==referenceId)}};
}
export function readAssignedCreativeReferenceIds(clip:unknown):string[] {
 if(!isRecord(clip)||!isRecord(clip.metadata)||!Array.isArray(clip.metadata.creativeReferenceIds))return [];
 return clip.metadata.creativeReferenceIds.filter((id):id is string=>typeof id==="string").slice(0,20);
}
