import {assertIdentityUseAllowed} from "./identity-consent.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code="HEYGEN_AVATAR_CONSENT_REQUIRED")=>Object.assign(new Error(message),{code});

function owned(record,ownerId,projectId,label,requireReady=false){
 if(!object(record)||record.ownerId!==ownerId||record.projectId!==projectId||record.state==="deleted"||record.state==="revoked")
  throw fail(label+" is not available in the active owner/project scope.","HEYGEN_AVATAR_IDENTITY_SCOPE_INVALID");
 if(requireReady&&record.state!=="ready")
  throw fail(label+" must be in the ready state before HeyGen generation can use it.","HEYGEN_AVATAR_PROFILE_NOT_READY");
 return record;
}

/**
 * Project-scoped consent authorizer for HeyGen avatar rendering.
 * Persistence remains injected so callers must bind these resolvers to their
 * authoritative owner/project database rather than trusting workflow JSON.
 */
export function createHeyGenAvatarConsentResolver({resolveIdentityProfile,resolvePrivateAsset,resolveVoiceProfile,now=()=>new Date()}={}){
 for(const [name,value] of Object.entries({resolveIdentityProfile,resolvePrivateAsset,resolveVoiceProfile}))
  if(typeof value!=="function")throw new TypeError("HeyGen avatar consent resolver requires "+name+".");
 if(typeof now!=="function")throw new TypeError("HeyGen avatar consent resolver clock must be a function.");

 return async function authorizeAvatar({job,avatarId=null,referenceLookId=null,imageAssetId=null,voiceId,operation,requiredApiEngine}={}){
  const ownerId=job?.owner_id,projectId=job?.project_id;
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
   typeof voiceId!=="string"||!voiceId.trim()||voiceId.length>160||
   !["avatar_iv","avatar_video"].includes(operation))
   throw fail("HeyGen avatar authorization requires canonical job scope, selected voice and operation.","HEYGEN_AVATAR_CONSENT_CONTEXT_INVALID");

  const identity=owned(await resolveIdentityProfile({ownerId,projectId,avatarId,referenceLookId,imageAssetId,operation,requiredApiEngine}),ownerId,projectId,"Selected identity profile",true);
  if(avatarId&&identity.providerAvatarId!==avatarId)throw fail("The authorized identity profile does not match the selected HeyGen avatar.","HEYGEN_AVATAR_IDENTITY_MISMATCH");
  if(referenceLookId&&identity.providerLookId!==referenceLookId)throw fail("The authorized identity profile does not match the selected HeyGen reference look.","HEYGEN_AVATAR_IDENTITY_MISMATCH");
  const identityScope=operation==="avatar_iv"?"likeness":"face-animation";
  const identityConsent=assertIdentityUseAllowed(identity,identityScope,now());

  let imageAsset=null;
  if(imageAssetId){
   imageAsset=owned(await resolvePrivateAsset({assetId:imageAssetId,ownerId,projectId}),ownerId,projectId,"Avatar source image");
   if(imageAsset.id!==imageAssetId||imageAsset.state!=="ready"||typeof imageAsset.mediaType!=="string"||!imageAsset.mediaType.startsWith("image/"))
    throw fail("Avatar IV requires a ready, project-owned private image asset.","HEYGEN_AVATAR_IMAGE_ASSET_INVALID");
  }

  const voice=owned(await resolveVoiceProfile({voiceId,ownerId,projectId}),ownerId,projectId,"Selected voice profile",true);
  if(voice.providerVoiceId!==voiceId)throw fail("The authorized voice profile does not match the selected voice ID.","HEYGEN_AVATAR_VOICE_MISMATCH");
  const voiceConsent=assertIdentityUseAllowed(voice,"voice",now());

  const evidenceReferences=[identityConsent.evidenceReference,voiceConsent.evidenceReference].filter(Boolean);
  return Object.freeze({
   authorized:true,consentVerified:true,ownerId,projectId,operation,
   identityProfileId:String(identity.id),voiceProfileId:String(voice.id),
   imageAssetId:imageAsset?.id||null,requiredApiEngine:requiredApiEngine||null,
   consentBasis:Object.freeze({identity:identityConsent.basis,voice:voiceConsent.basis}),
   evidenceReferences:Object.freeze(evidenceReferences),
   consentExpiresAt:[identityConsent.expiresAt,voiceConsent.expiresAt].filter(Boolean).sort()[0]||null
  });
 };
}
