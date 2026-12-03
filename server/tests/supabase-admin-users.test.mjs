import test from "node:test";
import assert from "node:assert/strict";
import {listSupabaseAdminUsers,setSupabaseUserBan,writeSupabaseAdminAudit,revokeSupabaseUserSessions} from "../supabase-admin-users.mjs";

const userId="56c5ed8b-842d-4a02-b290-e168c00152a9";
const response=(status,payload)=>({ok:status>=200&&status<300,status,async text(){return JSON.stringify(payload);}});
test("lists only bounded safe Supabase account fields and derives current ban state",async()=>{
 let calls=0;
 const users=await listSupabaseAdminUsers({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",fetchImpl:async(url,options)=>{calls++;assert.equal(new URL(url).pathname,"/auth/v1/admin/users");assert.equal(new URL(url).searchParams.get("per_page"),"100");assert.equal(options.redirect,"error");return response(200,{users:[{id:userId,email:"creator@example.test",email_confirmed_at:"2026-01-01T00:00:00Z",created_at:"2026-01-01T00:00:00Z",banned_until:"2999-01-01T00:00:00Z",user_metadata:{secret:"never-return"},app_metadata:{role:"owner"}}]});}});
 assert.equal(calls,1);assert.equal(users[0].isSuspended,true);assert.equal(users[0].emailVerified,true);assert.equal(users[0].user_metadata,undefined);assert.equal(JSON.stringify(users).includes("never-return"),false);
});
test("suspends and restores only a valid Supabase Auth user through the admin API",async()=>{
 const bodies=[];
 await setSupabaseUserBan({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",userId,suspended:true,fetchImpl:async(url,options)=>{bodies.push({url:String(url),body:JSON.parse(options.body)});return response(200,{id:userId,banned_until:"2999-01-01T00:00:00Z"});}});
 await setSupabaseUserBan({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",userId,suspended:false,fetchImpl:async(url,options)=>{bodies.push({url:String(url),body:JSON.parse(options.body)});return response(200,{id:userId,banned_until:null});}});
 assert.equal(bodies[0].body.ban_duration,"876000h");assert.equal(bodies[1].body.ban_duration,"none");assert.match(bodies[0].url,/\/auth\/v1\/admin\/users\//);
 await assert.rejects(()=>setSupabaseUserBan({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"secret",userId:"not-a-uuid",suspended:true}),error=>error.code==="ADMIN_USER_ID_INVALID");
});
test("writes owner security audit events through the append-only financial audit RPC",async()=>{
 let captured;
 await writeSupabaseAdminAudit({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",actorId:userId,eventType:"platform_admin.user_suspended",subjectType:"user",subjectId:"target-id",details:{reason:"confirmed abuse"},fetchImpl:async(url,options)=>{captured={url:String(url),options,body:JSON.parse(options.body)};return response(201,{});}});
 assert.match(captured.url,/\/rest\/v1\/rpc\/write_financial_admin_audit$/);assert.equal(captured.options.headers["content-profile"],"executive_visuals");assert.equal(captured.body.p_actor_id,userId);assert.equal(captured.body.p_action,"platform_admin.user_suspended");
});
test("global session revocation refreshes an expired app session, revokes remotely, then clears local sessions",async()=>{
 let deleted=0,rotated=0,revoked=0;
 const store={listUserSessions(){return[{tokenHash:"a".repeat(64),accessToken:"expired",refreshToken:"refresh",accessExpiresAt:"2000-01-01T00:00:00Z"}];},rotateByHash(hash,session){rotated++;assert.equal(hash,"a".repeat(64));return true;},deleteAllForUser(id){assert.equal(id,userId);deleted++;return 2;}};
 const result=await revokeSupabaseUserSessions({store,userId,supabaseUrl:"https://project.supabase.co",publishableKey:"publishable",now:Date.parse("2026-11-29T00:00:00Z"),refreshSession:async()=>({accessToken:"fresh",refreshToken:"rotated",expiresIn:3600}),revokeGlobally:async input=>{revoked++;assert.equal(input.accessToken,"fresh");}});
 assert.deepEqual(result,{revokedSessions:2,remoteRevoked:true});assert.equal(rotated,1);assert.equal(revoked,1);assert.equal(deleted,1);
});
test("does not delete local sessions when Supabase cannot confirm global revocation",async()=>{
 let deleted=0;
 const store={listUserSessions(){return[{tokenHash:"a".repeat(64),accessToken:"active",refreshToken:"refresh",accessExpiresAt:"2999-01-01T00:00:00Z"}];},deleteAllForUser(){deleted++;return 1;}};
 await assert.rejects(()=>revokeSupabaseUserSessions({store,userId,supabaseUrl:"https://project.supabase.co",publishableKey:"publishable",revokeGlobally:async()=>{throw new Error("upstream unavailable");},refreshSession:async()=>null}),error=>error.code==="SESSION_REVOCATION_UNCONFIRMED");
 assert.equal(deleted,0);
});

test("privileged platform administrator accounts are detected before customer account controls",async()=>{
 const role=await (await import("../supabase-admin-users.mjs")).getSupabasePlatformAdminRole({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",userId,fetchImpl:async(url,options)=>{assert.equal(options.headers["accept-profile"],"executive_visuals");assert.match(String(url),/platform_admins\?select=user_id,role/);return response(200,[{user_id:userId,role:"owner"}]);}});
 assert.equal(role,"owner");
});

test("writes owner MFA events to the append-only security ledger without token material",async()=>{
 let captured;
 await (await import("../supabase-admin-users.mjs")).writeSupabaseSecurityEvent({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",actorId:userId,eventType:"owner.mfa.verification_failed",subjectId:"factor-1",assuranceLevel:"aal1",details:{code:"MFA_CODE_INVALID"},fetchImpl:async(url,options)=>{captured={url:String(url),body:JSON.parse(options.body)};return response(201,{});}});
 assert.match(captured.url,/\/rest\/v1\/owner_security_events$/);assert.equal(captured.body.actor_id,userId);assert.equal(captured.body.assurance_level,"aal1");assert.equal(captured.body.event_type,"owner.mfa.verification_failed");assert.equal(JSON.stringify(captured.body).includes("accessToken"),false);
});
test("combines financial, owner-security and subscription events into a durable audit feed",async()=>{
 const feed=await (await import("../supabase-admin-users.mjs")).listSupabaseAdminAudit({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",limit:20,fetchImpl:async url=>{
  const target=String(url);
  if(target.includes("financial_admin_audit"))return response(200,[{id:"finance-1",actor_id:userId,action:"platform_admin.user_suspended",resource_type:"user",resource_id:"target",created_at:"2026-11-29T00:00:00Z"}]);
  if(target.includes("subscription_events"))return response(200,[{id:"subscription-1",actor_id:userId,owner_id:"44444444-4444-4444-8444-444444444444",event_type:"admin_granted",subscription_id:"subscription-id",created_at:"2026-11-29T00:02:00Z"}]);
  return response(200,[{id:"security-1",actor_id:userId,event_type:"owner.mfa.verified",subject_id:"factor-1",created_at:"2026-11-29T00:01:00Z"}]);
 }});
 assert.equal(feed.length,3);
 assert.equal(feed[0].eventType,"subscription.admin_granted");
 assert.equal(feed[0].subjectType,"customer_subscription");
 assert.equal(feed[0].customerId,"44444444-4444-4444-8444-444444444444");
 assert.equal(feed[1].eventType,"owner.mfa.verified");
 assert.equal(feed[2].eventType,"platform_admin.user_suspended");
 assert.equal(feed[0].durable,true);
});

test("does not report an account ban or restoration unless Supabase confirms the state",async()=>{
 await assert.rejects(()=>setSupabaseUserBan({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"secret",userId,suspended:true,fetchImpl:async()=>response(200,{id:userId,banned_until:null})}),error=>error.code==="SUPABASE_ADMIN_STATUS_UNCONFIRMED");
 await assert.rejects(()=>setSupabaseUserBan({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"secret",userId,suspended:false,fetchImpl:async()=>response(200,{id:userId,banned_until:"2999-01-01T00:00:00Z"})}),error=>error.code==="SUPABASE_ADMIN_STATUS_UNCONFIRMED");
});

test("new Supabase secret keys are sent only as apikey, never as bearer JWTs",async()=>{
 let headers;
 const key="sb_"+"secret_"+"fixture";
 await listSupabaseAdminUsers({supabaseUrl:"https://project.supabase.co",serviceRoleKey:key,fetchImpl:async(url,options)=>{headers=options.headers;return response(200,{users:[]});}});
 assert.equal(headers.apikey,key);
 assert.equal(headers.authorization,undefined);
});

 
test("lists platform-admin roles for UI protection without exposing credential data",async()=>{
 const roles=await (await import("../supabase-admin-users.mjs")).listSupabasePlatformAdminRoles({
  supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",
  fetchImpl:async url=>String(url).includes("platform_admins?select=user_id,role")?response(200,[{user_id:userId,role:"billing_admin"},{user_id:"not-a-uuid",role:"owner"}]):response(200,[])
 });
 assert.deepEqual(roles,[{userId,role:"billing_admin"}]);
});

 
test("fetches one Supabase Auth account for privileged grant validation",async()=>{
 const user=await (await import("../supabase-admin-users.mjs")).getSupabaseAdminUser({
  supabaseUrl:"https://project.supabase.co",serviceRoleKey:"server-secret",userId,
  fetchImpl:async url=>String(url).endsWith("/auth/v1/admin/users/"+userId)?response(200,{id:userId,email:"customer@example.test",email_confirmed_at:"2026-11-29T00:00:00Z",banned_until:null}):response(404,{message:"not found"})
 });
 assert.deepEqual(user,{id:userId,email:"customer@example.test",emailVerified:true,bannedUntil:null,isSuspended:false});
});
