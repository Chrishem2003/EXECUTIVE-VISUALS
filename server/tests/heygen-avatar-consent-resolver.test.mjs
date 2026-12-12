import test from "node:test";
import assert from "node:assert/strict";
import {createHeyGenAvatarConsentResolver} from "../heygen-avatar-consent-resolver.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const job={owner_id:ownerId,project_id:projectId};
const now=()=>new Date("2026-12-07T00:00:00.000Z");
const consent={kind:"authorized",scopes:["likeness","face-animation","voice"],evidenceReference:"signed-release:2026-42",expiresAt:"2027-01-01"};

function resolver({identityConsent=consent,voiceConsent=consent,assetState="ready",identityState="ready",voiceState="ready",owner=ownerId,project=projectId}={}){
 return createHeyGenAvatarConsentResolver({
  now,
  resolveIdentityProfile:async()=>({id:"identity-1",ownerId:owner,projectId:project,state:identityState,
   providerAvatarId:"avatar_123456",providerLookId:"look_123456",consent:identityConsent}),
  resolvePrivateAsset:async({assetId})=>({id:assetId,ownerId:owner,projectId:project,state:assetState,mediaType:"image/png"}),
  resolveVoiceProfile:async()=>({id:"voice-profile-1",ownerId:owner,projectId:project,state:voiceState,
   providerVoiceId:"voice_123456",consent:voiceConsent})
 });
}

test("authorizes avatar IV only with project-owned private image and explicit likeness plus voice consent",async()=>{
 const authorize=resolver();
 const result=await authorize({job,avatarId:null,imageAssetId:"image-123",voiceId:"voice_123456",operation:"avatar_iv"});
 assert.equal(result.authorized,true);
 assert.equal(result.consentVerified,true);
 assert.equal(result.imageAssetId,"image-123");
 assert.deepEqual(result.consentBasis,{identity:"documented-authorization",voice:"documented-authorization"});
 assert.deepEqual(result.evidenceReferences,["signed-release:2026-42","signed-release:2026-42"]);
});

test("authorizes Avatar V only for the selected avatar and reference look",async()=>{
 const authorize=resolver();
 const result=await authorize({job,avatarId:"avatar_123456",referenceLookId:"look_123456",
  voiceId:"voice_123456",operation:"avatar_video",requiredApiEngine:"avatar_v"});
 assert.equal(result.requiredApiEngine,"avatar_v");
 await assert.rejects(()=>authorize({job,avatarId:"avatar_other",referenceLookId:"look_123456",
  voiceId:"voice_123456",operation:"avatar_video"}),{code:"HEYGEN_AVATAR_IDENTITY_MISMATCH"});
});

test("blocks expired identity or voice consent before provider submission",async()=>{
 const expired={...consent,expiresAt:"2026-12-06"};
 await assert.rejects(()=>resolver({identityConsent:expired})({job,voiceId:"voice_123456",operation:"avatar_video"}),
  {code:"IDENTITY_PERMISSION_EXPIRED"});
 await assert.rejects(()=>resolver({voiceConsent:expired})({job,voiceId:"voice_123456",operation:"avatar_video"}),
  {code:"IDENTITY_PERMISSION_EXPIRED"});
});

test("blocks consent that omits the requested identity or voice scope",async()=>{
 await assert.rejects(()=>resolver({identityConsent:{...consent,scopes:["likeness"]}})({
  job,voiceId:"voice_123456",operation:"avatar_video"}),{code:"IDENTITY_PERMISSION_REQUIRED"});
 await assert.rejects(()=>resolver({voiceConsent:{...consent,scopes:["likeness"]}})({
  job,voiceId:"voice_123456",operation:"avatar_video"}),{code:"IDENTITY_PERMISSION_REQUIRED"});
});

test("blocks cross-tenant profiles and non-ready source images",async()=>{
 await assert.rejects(()=>resolver({owner:"33333333-3333-4333-8333-333333333333"})({
  job,voiceId:"voice_123456",operation:"avatar_video"}),{code:"HEYGEN_AVATAR_IDENTITY_SCOPE_INVALID"});
 await assert.rejects(()=>resolver({assetState:"quarantined"})({
  job,voiceId:"voice_123456",imageAssetId:"image-123",operation:"avatar_iv"}),{code:"HEYGEN_AVATAR_IMAGE_ASSET_INVALID"});
});

test("requires complete project identity and consent persistence resolvers",()=>{
 assert.throws(()=>createHeyGenAvatarConsentResolver({resolveIdentityProfile:async()=>{}}),/resolvePrivateAsset/);
});


test("blocks pending or suspended identity and voice profiles even when consent evidence exists",async()=>{
 await assert.rejects(()=>resolver({identityState:"pending"})({
  job,voiceId:"voice_123456",operation:"avatar_video"
 }),{code:"HEYGEN_AVATAR_PROFILE_NOT_READY"});
 await assert.rejects(()=>resolver({voiceState:"suspended"})({
  job,voiceId:"voice_123456",operation:"avatar_video"
 }),{code:"HEYGEN_AVATAR_PROFILE_NOT_READY"});
 await assert.rejects(()=>resolver({identityState:"quarantined"})({
  job,voiceId:"voice_123456",operation:"avatar_video"
 }),{code:"HEYGEN_AVATAR_PROFILE_NOT_READY"});
});
