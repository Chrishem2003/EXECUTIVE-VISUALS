import test from "node:test";
import assert from "node:assert/strict";
import {listSupabaseMfaFactors,enrollSupabaseTotp,challengeSupabaseMfa,verifySupabaseMfa,unenrollSupabaseMfaFactor,assertSupabaseMfaFactorRemovalAllowed} from "../supabase-mfa-auth.mjs";
const base={supabaseUrl:"https://example.supabase.co",publishableKey:"sb_publishable_test",accessToken:"verified-session-token"};
function fakeFetch(expectedPath,payload={id:"11111111-1111-4111-8111-111111111111"}){return async(url,options)=>{assert.equal(new URL(url).pathname,expectedPath);assert.equal(options.headers.authorization,"Bearer "+base.accessToken);assert.equal(options.headers.apikey,base.publishableKey);return new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json"}});};}
test("MFA factor listing uses the caller's verified session",async()=>{const result=await listSupabaseMfaFactors({...base,fetchImpl:fakeFetch("/auth/v1/factors",{factors:[{id:"f1",status:"verified"}]})});assert.equal(result.factors[0].status,"verified");});
test("TOTP enrollment creates an authenticator factor without logging or exposing it elsewhere",async()=>{const result=await enrollSupabaseTotp({...base,fetchImpl:fakeFetch("/auth/v1/factors",{id:"f1",totp:{qr_code:"data:image/svg+xml;base64,abc",secret:"secret"}})});assert.equal(result.totp.secret,"secret");});
test("MFA challenge and verify validate factor, challenge and numeric code",async()=>{const id="11111111-1111-4111-8111-111111111111";const challenge=await challengeSupabaseMfa({...base,factorId:id,fetchImpl:fakeFetch("/auth/v1/factors/"+id+"/challenge",{id})});assert.equal(challenge.id,id);const verified=await verifySupabaseMfa({...base,factorId:id,challengeId:id,code:"123456",fetchImpl:fakeFetch("/auth/v1/factors/"+id+"/verify",{access_token:"aal2",refresh_token:"refresh"})});assert.equal(verified.access_token,"aal2");await assert.rejects(()=>verifySupabaseMfa({...base,factorId:id,challengeId:id,code:"12x",fetchImpl:async()=>{throw new Error("Invalid local code must not reach Supabase.");}}),error=>error?.code==="MFA_CODE_INVALID");});

test("unenrolls only a well-formed authenticator factor through the caller session",async()=>{
 const id="11111111-1111-4111-8111-111111111111";
 const result=await unenrollSupabaseMfaFactor({...base,factorId:id,fetchImpl:async(url,options)=>{assert.equal(new URL(url).pathname,"/auth/v1/factors/"+id);assert.equal(options.method,"DELETE");assert.equal(options.headers.authorization,"Bearer "+base.accessToken);return new Response(JSON.stringify({id}),{status:200,headers:{"content-type":"application/json"}});}});
 assert.equal(result.id,id);
 await assert.rejects(()=>unenrollSupabaseMfaFactor({...base,factorId:"bad",fetchImpl:async()=>{throw new Error("invalid factor must not reach Supabase");}}),error=>error.code==="MFA_FACTOR_INVALID");
});

test("protects the last verified TOTP factor while allowing backup rotation",()=>{
 const one=[{id:"11111111-1111-4111-8111-111111111111",factor_type:"totp",status:"verified"}];
 assert.throws(()=>assertSupabaseMfaFactorRemovalAllowed(one,one[0].id),error=>error.code==="MFA_LAST_FACTOR_PROTECTED");
 const two=[...one,{id:"22222222-2222-4222-8222-222222222222",factor_type:"totp",status:"verified"}];
 assert.equal(assertSupabaseMfaFactorRemovalAllowed(two,two[0].id).remainingVerifiedFactors,1);
 const withPending=[...one,{id:"33333333-3333-4333-8333-333333333333",factor_type:"totp",status:"unverified"}];
 assert.equal(assertSupabaseMfaFactorRemovalAllowed(withPending,withPending[1].id).remainingVerifiedFactors,1);
 assert.throws(()=>assertSupabaseMfaFactorRemovalAllowed(two,"33333333-3333-4333-8333-333333333333"),error=>error.code==="MFA_FACTOR_NOT_FOUND");
});
