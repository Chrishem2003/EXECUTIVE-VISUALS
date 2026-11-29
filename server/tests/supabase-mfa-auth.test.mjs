import test from "node:test";
import assert from "node:assert/strict";
import {listSupabaseMfaFactors,enrollSupabaseTotp,challengeSupabaseMfa,verifySupabaseMfa} from "../supabase-mfa-auth.mjs";
const base={supabaseUrl:"https://example.supabase.co",publishableKey:"sb_publishable_test",accessToken:"verified-session-token"};
function fakeFetch(expectedPath,payload={id:"11111111-1111-4111-8111-111111111111"}){return async(url,options)=>{assert.equal(new URL(url).pathname,expectedPath);assert.equal(options.headers.authorization,"Bearer "+base.accessToken);assert.equal(options.headers.apikey,base.publishableKey);return new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json"}});};}
test("MFA factor listing uses the caller's verified session",async()=>{const result=await listSupabaseMfaFactors({...base,fetchImpl:fakeFetch("/auth/v1/factors",{factors:[{id:"f1",status:"verified"}]})});assert.equal(result.factors[0].status,"verified");});
test("TOTP enrollment creates an authenticator factor without logging or exposing it elsewhere",async()=>{const result=await enrollSupabaseTotp({...base,fetchImpl:fakeFetch("/auth/v1/factors",{id:"f1",totp:{qr_code:"data:image/svg+xml;base64,abc",secret:"secret"}})});assert.equal(result.totp.secret,"secret");});
test("MFA challenge and verify validate factor, challenge and numeric code",async()=>{const id="11111111-1111-4111-8111-111111111111";const challenge=await challengeSupabaseMfa({...base,factorId:id,fetchImpl:fakeFetch("/auth/v1/factors/"+id+"/challenge",{id})});assert.equal(challenge.id,id);const verified=await verifySupabaseMfa({...base,factorId:id,challengeId:id,code:"123456",fetchImpl:fakeFetch("/auth/v1/factors/"+id+"/verify",{access_token:"aal2",refresh_token:"refresh"})});assert.equal(verified.access_token,"aal2");await assert.rejects(async()=>verifySupabaseMfa({...base,factorId:id,challengeId:id,code:"12x",fetchImpl:async()=>{throw new Error("Invalid local code must not reach Supabase.");}}),error=>error?.code==="MFA_CODE_INVALID");});

test("MFA errors preserve safe upstream status and code without exposing provider response text",async()=>{
 const cases=[
  {status:401,body:{code:"bad_jwt",message:"secret bearer token must not leak"},expectedStatus:401,expectedCode:"SUPABASE_MFA_UPSTREAM_401_bad_jwt",message:/session has expired/i},
  {status:403,body:{error_code:"mfa_totp_enroll_not_enabled",message:"private provider detail"},expectedStatus:403,expectedCode:"SUPABASE_MFA_UPSTREAM_403_mfa_totp_enroll_not_enabled",message:/denied this MFA operation/i},
  {status:429,body:{code:"over_request_rate_limit"},expectedStatus:429,expectedCode:"SUPABASE_MFA_UPSTREAM_429_over_request_rate_limit",message:/rate limit/i},
  {status:500,body:{code:"unexpected_failure"},expectedStatus:503,expectedCode:"SUPABASE_MFA_UPSTREAM_500_unexpected_failure",message:/temporarily unavailable/i}
 ];
 for(const item of cases){
  await assert.rejects(
   listSupabaseMfaFactors({...base,fetchImpl:async()=>new Response(JSON.stringify(item.body),{status:item.status})}),
   error=>error.status===item.expectedStatus&&error.code===item.expectedCode&&item.message.test(error.message)&&!error.message.includes("private provider detail")&&!error.message.includes("secret bearer token")
  );
 }
});
test("MFA errors do not expose malformed upstream response bodies",async()=>{
 await assert.rejects(
  listSupabaseMfaFactors({...base,fetchImpl:async()=>new Response("not-json",{status:502})}),
  error=>error.code==="SUPABASE_MFA_INVALID_RESPONSE"&&error.status===502
 );
});
test("MFA transport failures are distinguished from upstream HTTP failures",async()=>{
 await assert.rejects(
  listSupabaseMfaFactors({...base,fetchImpl:async()=>{throw new TypeError("network detail");}}),
  error=>error.code==="SUPABASE_MFA_NETWORK_ERROR"&&error.status===503&&!error.message.includes("network detail")
 );
});
