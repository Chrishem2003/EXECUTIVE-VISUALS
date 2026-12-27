const fail=(message,code)=>Object.assign(new Error(message),{code});
const HASH=/^[a-f0-9]{64}$/i;

/**
 * Joins the durable Neon workflow asset registry to the existing private
 * provider asset store. The Neon registry is the authority for campaign
 * ownership/readiness; the provider store remains the authority for bytes
 * and short-lived signed reads. Both records must describe the same object.
 */
export function createNeonCampaignProviderAssetRepository({workflowAssets,providerAssets}={}){
 if(typeof workflowAssets?.get!=="function"||
    typeof providerAssets?.get!=="function"||
    typeof providerAssets?.createSignedUrl!=="function"){
  throw new Error("Campaign provider asset bridge requires both Neon workflow assets and the private provider asset repository.");
 }
 async function resolve({ownerId,projectId,assetId}={}){
  if(typeof ownerId!=="string"||!ownerId||typeof projectId!=="string"||!projectId||
     typeof assetId!=="string"||!assetId){
   throw fail("Campaign provider asset lookup requires exact owner, project and asset identity.","CAMPAIGN_PROVIDER_ASSET_SCOPE_INVALID");
  }
  const workflow=await workflowAssets.get({ownerId,projectId,assetId});
  if(!workflow||workflow.id!==assetId||workflow.ownerId!==ownerId||workflow.projectId!==projectId||
     workflow.state!=="ready"||!HASH.test(String(workflow.sha256||""))||
     !Number.isSafeInteger(Number(workflow.byteSize))||Number(workflow.byteSize)<1||
     typeof workflow.objectPath!=="string"||!workflow.objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")){
   throw fail("Campaign asset is not ready in the exact Neon owner/project scope.","CAMPAIGN_PROVIDER_ASSET_NOT_READY");
  }
  const provider=await providerAssets.get({ownerId,projectId,assetId});
  if(!provider||provider.id!==assetId||provider.ownerId!==ownerId||
     (provider.projectId||null)!==projectId||
     provider.objectPath!==workflow.objectPath||
     provider.mediaType!==workflow.mediaType||
     Number(provider.size)!==Number(workflow.byteSize)||
     String(provider.sha256||"").toLowerCase()!==String(workflow.sha256).toLowerCase()||
     provider.storageBucket!=="executive-visuals-media"){
   throw fail("Neon workflow asset and provider private-object records do not match exactly.","CAMPAIGN_PROVIDER_ASSET_REGISTRY_MISMATCH");
  }
  return {workflow,provider};
 }
 return Object.freeze({
  campaignRegistryBacked:true,
  async get({ownerId,projectId,assetId}={}){
   const {provider}=await resolve({ownerId,projectId,assetId});
   return provider;
  },
  async createSignedUrl({ownerId,projectId,assetId,expiresIn=300}={}){
   // Re-read both authorities immediately before signing. A previously
   // validated campaign record must not remain sufficient after its ownership,
   // readiness or private-object metadata has changed.
   await resolve({ownerId,projectId,assetId});
   const {workflow,provider}=await resolve({ownerId,projectId,assetId});
   const signed=await providerAssets.createSignedUrl({ownerId,projectId,assetId,expiresIn});
   if(!signed?.asset||signed.asset.id!==assetId||signed.asset.ownerId!==ownerId||
      (signed.asset.projectId||null)!==projectId||
      signed.asset.objectPath!==workflow.objectPath||
      signed.asset.mediaType!==workflow.mediaType||
      Number(signed.asset.size)!==Number(workflow.byteSize)||
      String(signed.asset.sha256||"").toLowerCase()!==String(workflow.sha256).toLowerCase()||
      signed.asset.storageBucket!=="executive-visuals-media"||
      signed.asset.id!==provider.id){
    throw fail("Private signing returned an asset that no longer matches the Neon campaign registry.","CAMPAIGN_PROVIDER_ASSET_SIGNING_MISMATCH");
   }
   return signed;
  }
 });
}


/**
 * Lazy provider-worker facade: the workflow repository is created by the
 * runtime after provider adapters are composed. Resolve it at use time, but
 * fail closed until the live repository is available.
 */
export function createLazyNeonCampaignProviderAssetRepository({getWorkflowAssets,providerAssets}={}){
 if(typeof getWorkflowAssets!=="function"||
    typeof providerAssets?.get!=="function"||
    typeof providerAssets?.createSignedUrl!=="function"){
  throw new Error("Lazy campaign provider asset bridge requires a workflow repository getter and private provider asset repository.");
 }
 function resolve(){
  const workflowAssets=getWorkflowAssets();
  if(!workflowAssets)throw fail("Neon workflow asset registry is not available to the provider worker.","CAMPAIGN_PROVIDER_ASSET_BRIDGE_NOT_READY");
  return createNeonCampaignProviderAssetRepository({workflowAssets,providerAssets});
 }
 return Object.freeze({
  campaignRegistryBacked:true,
  async get(args){return resolve().get(args);},
  async createSignedUrl(args){return resolve().createSignedUrl(args);}
 });
}
