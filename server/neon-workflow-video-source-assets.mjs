const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BUCKET="executive-visuals-media";
const HASH=/^[a-f0-9]{64}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});

function normalizeWorkflowAsset(asset,{ownerId,projectId,assetId}={}){
 if(!asset||asset.id!==assetId||asset.ownerId!==ownerId||asset.projectId!==projectId||
    asset.state!=="ready"||typeof asset.objectPath!=="string"||
    !asset.objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")||asset.objectPath.includes(String.fromCharCode(92))||
    asset.objectPath.split("/").some(part=>!part||part==="."||part===".."||!/^[A-Za-z0-9._-]{1,180}$/.test(part))||!HASH.test(String(asset.sha256||""))||
    !Number.isSafeInteger(Number(asset.byteSize))||Number(asset.byteSize)<1||
    typeof asset.mediaType!=="string"||!asset.mediaType.trim()||
    typeof asset.originalName!=="string"||!asset.originalName.trim()){
  throw fail("Neon workflow source lookup returned an invalid or cross-project asset record.","VIDEO_INPUT_ASSET_RESOLUTION_FAILED");
 }
 return Object.freeze({
  id:asset.id,ownerId:asset.ownerId,projectId:asset.projectId,
  name:asset.originalName,mediaType:asset.mediaType,
  size:Number(asset.byteSize),sha256:asset.sha256,
  objectPath:asset.objectPath,storageBucket:BUCKET
 });
}

/**
 * Read-through source repository for Runway-compatible provider adapters.
 * Neon workflow assets remain in their own tenant-scoped registry; legacy
 * cloud assets remain supported as a fallback. Signed URLs are minted only
 * after the exact owner/project record has been resolved.
 */
export function createNeonWorkflowVideoSourceAssets({workflowAssets,storage,fallbackAssets}={}){
 if(typeof workflowAssets?.get!=="function")throw new TypeError("Neon video source adapter requires the durable workflow asset repository.");
 if(typeof storage?.createSignedUrl!=="function")throw new TypeError("Neon video source adapter requires private object storage signing.");
 if(typeof fallbackAssets?.get!=="function"||typeof fallbackAssets?.createSignedUrl!=="function"){
  throw new TypeError("Neon video source adapter requires the existing authorized cloud asset fallback.");
 }
 if(storage.bucket&&storage.bucket!==BUCKET)throw new TypeError("Neon workflow video source adapter requires the canonical private bucket.");

 async function findWorkflowAsset({ownerId,projectId,assetId}={}){
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(assetId||"")))return null;
  const asset=await workflowAssets.get({ownerId,projectId,assetId});
  return asset?normalizeWorkflowAsset(asset,{ownerId,projectId,assetId}):null;
 }
 return Object.freeze({
  async get(args={}){
   const asset=await findWorkflowAsset(args);
   return asset||fallbackAssets.get(args);
  },
  async createSignedUrl(args={}){
   const asset=await findWorkflowAsset(args);
   if(!asset)return fallbackAssets.createSignedUrl(args);
   const expiresIn=args.expiresIn===undefined?300:args.expiresIn;
   const url=await storage.createSignedUrl(asset.objectPath,expiresIn);
   if(typeof url!=="string"||!/^https:\/\//i.test(url)){
    throw fail("Neon private source signing did not return an HTTPS URL.","VIDEO_INPUT_ASSET_RESOLUTION_FAILED");
   }
   return Object.freeze({asset,url});
  }
 });
}
