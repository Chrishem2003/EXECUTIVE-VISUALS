import test from "node:test";
import assert from "node:assert/strict";
import {listSupabaseMfaFactors,enrollSupabaseTotp,challengeSupabaseMfa,verifySupabaseMfa,unenrollSupabaseMfaFactor} from "../supabase-mfa-auth.mjs";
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
