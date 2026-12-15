import test from "node:test";
import assert from "node:assert/strict";
import { writeSupabaseSecurityEvent } from "../supabase-security-events.mjs";

const actorId="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

test("writes a durable owner security event to the private Supabase schema", async () => {
  let request;
  const result=await writeSupabaseSecurityEvent({
    supabaseUrl:"https://example.supabase.co",
    serviceRoleKey:"sb_secret_test_key",
    actorId,
    eventType:"owner.sqlite_source_inspected",
    subjectId:"canonical-staging-sqlite",
    assuranceLevel:"aal2",
    details:{tableCount:27,sourceValuesExported:false},
    fetchImpl:async(url,options)=>{request={url:String(url),options};return {ok:true,status:201};}
  });
  assert.deepEqual(result,{recorded:true});
  assert.equal(request.url,"https://example.supabase.co/rest/v1/owner_security_events");
  assert.equal(request.options.method,"POST");
  assert.equal(request.options.headers.apikey,"sb_secret_test_key");
  assert.equal(request.options.headers.authorization,undefined);
  assert.equal(request.options.headers["content-profile"],"executive_visuals");
  assert.deepEqual(JSON.parse(request.options.body),{
    actor_id:actorId,event_type:"owner.sqlite_source_inspected",subject_id:"canonical-staging-sqlite",
    assurance_level:"aal2",details:{tableCount:27,sourceValuesExported:false}
  });
});

test("fails closed when the owner identity or server audit credential is missing", async () => {
  await assert.rejects(()=>writeSupabaseSecurityEvent({
    supabaseUrl:"https://example.supabase.co",serviceRoleKey:"sb_secret_test_key",actorId:"bad",
    eventType:"owner.sqlite_source_inspected",fetchImpl:async()=>{throw new Error("must not fetch");}
  }),{code:"SECURITY_EVENT_ACTOR_INVALID"});
  await assert.rejects(()=>writeSupabaseSecurityEvent({
    supabaseUrl:"https://example.supabase.co",actorId,eventType:"owner.sqlite_source_inspected",
    fetchImpl:async()=>{throw new Error("must not fetch");}
  }),{code:"SECURITY_EVENT_AUDIT_UNAVAILABLE"});
});

test("fails closed when Supabase cannot persist the security event", async () => {
  await assert.rejects(()=>writeSupabaseSecurityEvent({
    supabaseUrl:"https://example.supabase.co",serviceRoleKey:"sb_secret_test_key",actorId,
    eventType:"owner.sqlite_source_inspected",fetchImpl:async()=>({ok:false,status:500})
  }),{code:"SECURITY_EVENT_AUDIT_FAILED"});
});
