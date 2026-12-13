import test from "node:test";
import assert from "node:assert/strict";
import {decodeSupabaseAssurance,isPlatformOwnerIdentity,isPlatformOwner,isPlatformAdministrator,isRecentOwnerAal2,isRecentPlatformAdminAal2} from "../owner-admin-security.mjs";
const token=claims=>"x."+Buffer.from(JSON.stringify(claims)).toString("base64url")+".x";
test("owner identity requires exact configured and verified email",()=>{const env={PLATFORM_OWNER_EMAIL:"owner@example.com"};assert.equal(isPlatformOwnerIdentity({email:"OWNER@example.com",emailVerified:true},env),true);assert.equal(isPlatformOwnerIdentity({email:"owner@example.com",emailVerified:false},env),false);assert.equal(isPlatformOwnerIdentity({email:"attacker@example.com",emailVerified:true},env),false);assert.equal(isPlatformOwnerIdentity({email:"owner@example.com",emailVerified:true},{}),false);});
test("owner and administrator require AAL2 in addition to explicit allowlisting",()=>{const env={PLATFORM_OWNER_EMAIL:"owner@example.com",ADMIN_EMAILS:"ops@example.com"};assert.equal(isPlatformOwner({email:"owner@example.com",emailVerified:true,assuranceLevel:"aal1"},env),false);assert.equal(isPlatformOwner({email:"owner@example.com",emailVerified:true,assuranceLevel:"aal2"},env),true);assert.equal(isPlatformAdministrator({email:"ops@example.com",emailVerified:true,assuranceLevel:"aal1"},env),false);assert.equal(isPlatformAdministrator({email:"ops@example.com",emailVerified:true,assuranceLevel:"aal2"},env),false);assert.equal(isPlatformAdministrator({email:"ops@example.com",emailVerified:false,assuranceLevel:"aal2"},env),false);});
test("assurance parser recognizes only signed-token AAL2 claim and safely defaults",()=>{assert.equal(decodeSupabaseAssurance(token({aal:"aal2",amr:[{method:"password"},{method:"totp",timestamp:123}]})).assuranceLevel,"aal2");assert.deepEqual(decodeSupabaseAssurance(token({aal:"aal1"})).authMethods,[]);assert.equal(decodeSupabaseAssurance("not-a-jwt").assuranceLevel,"aal1");});

test("sensitive owner actions require recent AAL2 and reject future auth times",()=>{
 const base={email:"owner@example.test",emailVerified:true,assuranceLevel:"aal2"};
 const now=1_800_000_000_000;
 assert.equal(isRecentOwnerAal2({...base,authTime:Math.floor(now/1000)-120},{now,env:{PLATFORM_OWNER_EMAIL:"owner@example.test"}}),true);
 assert.equal(isRecentOwnerAal2({...base,authTime:Math.floor(now/1000)-601},{now,env:{PLATFORM_OWNER_EMAIL:"owner@example.test"}}),false);
 assert.equal(isRecentOwnerAal2({...base,authTime:Math.floor(now/1000)+60},{now,env:{PLATFORM_OWNER_EMAIL:"owner@example.test"}}),false);
 assert.equal(isRecentOwnerAal2({...base,authTime:Math.floor(now/1000)-10,assuranceLevel:"aal1"},{now,env:{PLATFORM_OWNER_EMAIL:"owner@example.test"}}),false);
});

test("separately provisioned platform operators require verified fresh AAL2 without owner-email impersonation",()=>{
 const now=1_800_000_000_000;
 const operator={email:"operator@example.com",emailVerified:true,assuranceLevel:"aal2",authTime:Math.floor(now/1000)-120};
 assert.equal(isRecentPlatformAdminAal2(operator,{now}),true);
 assert.equal(isRecentPlatformAdminAal2({...operator,emailVerified:false},{now}),false);
 assert.equal(isRecentPlatformAdminAal2({...operator,assuranceLevel:"aal1"},{now}),false);
 assert.equal(isRecentPlatformAdminAal2({...operator,authTime:Math.floor(now/1000)-601},{now}),false);
 assert.equal(isRecentPlatformAdminAal2({...operator,authTime:Math.floor(now/1000)+60},{now}),false);
 assert.equal(isPlatformAdministrator(operator,{PLATFORM_OWNER_EMAIL:"owner@example.com"}),false);
});
