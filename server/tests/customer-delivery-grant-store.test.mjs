import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createCustomerDeliveryGrantStore} from "../customer-delivery-grant-store.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const actorId="33333333-3333-4333-8333-333333333333";
const assetId="44444444-4444-4444-8444-444444444444";
const digest="a".repeat(64);
const hash=token=>createHash("sha256").update(token).digest("hex");
function harness(){
 let now=new Date("2027-01-02T10:00:00.000Z"),nextId=0;
 const tables={customer_delivery_handoff_grants:[],customer_delivery_handoff_events:[]};
 const fetchImpl=async(url,options={})=>{
  const name=new URL(url).pathname.split("/").at(-1),p=JSON.parse(options.body||"{}");
  const grant=tables.customer_delivery_handoff_grants;
  const events=tables.customer_delivery_handoff_events;
  const event=(g,type,actor,metadata={})=>events.push({grant_id:g.id,event_type:type,actor_id:actor,event_metadata:metadata});
  let result;
  if(name==="create_customer_delivery_grant"){
   const existing=grant.find(g=>g.owner_id===p.p_owner_id&&g.project_id===p.p_project_id&&g.idempotency_key===p.p_idempotency_key);
   if(existing)result={status:"existing",grant:existing};
   else{
    const row={id:"55555555-5555-4555-8555-"+String(++nextId).padStart(12,"0"),owner_id:p.p_owner_id,project_id:p.p_project_id,campaign_id:p.p_campaign_id,delivery_package_id:p.p_delivery_package_id,manifest_digest:p.p_manifest_digest,token_hash:p.p_token_hash,recipient_email:p.p_recipient_email,asset_bindings:p.p_asset_bindings,expires_at:p.p_expires_at,created_at:now.toISOString(),revoked_at:null,revoked_by:null,idempotency_key:p.p_idempotency_key};
    grant.push(row);event(row,"created",row.owner_id,{assetCount:row.asset_bindings.length,recipientBound:Boolean(row.recipient_email)});
    result={status:"created",grant:Object.fromEntries(Object.entries(row).filter(([k])=>k!=="token_hash"))};
   }
  }else if(name==="resolve_customer_delivery_grant"){
   const row=grant.find(g=>g.token_hash===p.p_token_hash);
   if(!row)result={status:"not_found"};
   else if(row.revoked_at){event(row,"download_denied",p.p_actor_id,{reason:"revoked"});result={status:"revoked"};}
   else if(Date.parse(row.expires_at)<=now.getTime()){event(row,"expired",p.p_actor_id,{reason:"expired"});result={status:"expired"};}
   else{event(row,"download_authorized",p.p_actor_id,{assetCount:row.asset_bindings.length});result={status:"authorized",grant:Object.fromEntries(Object.entries(row).filter(([k])=>k!=="token_hash"))};}
  }else if(name==="revoke_customer_delivery_grant"){
   const row=grant.find(g=>g.id===p.p_grant_id&&g.owner_id===p.p_owner_id&&g.project_id===p.p_project_id);
   if(!row||row.revoked_at)result={revoked:false};
   else{row.revoked_at=now.toISOString();row.revoked_by=p.p_actor_id;event(row,"revoked",p.p_actor_id);result={revoked:true,grantId:row.id,revokedAt:row.revoked_at};}
  }else if(name==="list_customer_delivery_grants"){
   result={items:grant.filter(g=>g.owner_id===p.p_owner_id&&g.project_id===p.p_project_id).map(({token_hash,...g})=>g).slice(0,p.p_limit)};
  }else return new Response(JSON.stringify({message:"Unknown RPC"}),{status:404});
  return new Response(JSON.stringify(result),{status:200});
 };
 return {tables,setNow:value=>{now=new Date(value);},store:createCustomerDeliveryGrantStore({url:"https://example.supabase.co",serviceRoleKey:"service-key",fetchImpl,clock:()=>new Date(now)})};
}
const input={ownerId,projectId,campaignId:"campaign-7",deliveryPackageId:"package-9",manifestDigest:digest,recipientEmail:"Client@Example.com",assetBindings:[{deliverableIndex:0,assetId,sha256:digest}],expiresAt:"2027-01-02T10:05:00.000Z"};

test("atomically creates a grant and creation event while persisting only token hash",async()=>{
 const {tables,store}=harness();const result=await store.create(input);
 assert.match(result.token,/^[A-Za-z0-9_-]{43}$/);
 assert.equal(tables.customer_delivery_handoff_grants.length,1);
 const row=tables.customer_delivery_handoff_grants[0];
 assert.equal(row.token_hash,hash(result.token));assert.equal(JSON.stringify(row).includes(result.token),false);
 assert.equal(row.recipient_email,"client@example.com");
 assert.equal(tables.customer_delivery_handoff_events[0].event_type,"created");
 assert.equal(result.grant.projectId,projectId);
});

test("deduplicates repeated creation attempts with the same idempotency key",async()=>{
 const {tables,store}=harness();const key="77777777-7777-4777-8777-777777777777";
 await store.create({...input,idempotencyKey:key});
 await assert.rejects(()=>store.create({...input,idempotencyKey:key}),{code:"DELIVERY_GRANT_PERSISTENCE_INVALID"});
 assert.equal(tables.customer_delivery_handoff_grants.length,1);
 assert.equal(tables.customer_delivery_handoff_events.filter(x=>x.event_type==="created").length,1);
});

test("resolves only active grants and atomically records authorization",async()=>{
 const {tables,store}=harness();const created=await store.create(input);
 const resolved=await store.resolve(created.token);
 assert.equal(resolved.id,created.grant.id);assert.equal(resolved.assetBindings[0].assetId,assetId);
 assert.equal(tables.customer_delivery_handoff_events.at(-1).event_type,"download_authorized");
});

test("rejects expired grants and records expiry in the same transaction",async()=>{
 const {tables,store,setNow}=harness();const created=await store.create(input);
 setNow("2027-01-02T10:06:00.000Z");
 await assert.rejects(()=>store.resolve(created.token),{code:"DELIVERY_GRANT_EXPIRED"});
 assert.equal(tables.customer_delivery_handoff_events.at(-1).event_type,"expired");
});

test("revocation is owner and project scoped, idempotent and blocks later access",async()=>{
 const {tables,store}=harness();const created=await store.create(input);
 assert.deepEqual(await store.revoke({grantId:created.grant.id,ownerId:"66666666-6666-4666-8666-666666666666",projectId,actorId}),{revoked:false});
 const revoked=await store.revoke({grantId:created.grant.id,ownerId,projectId,actorId});
 assert.equal(revoked.revoked,true);
 assert.equal((await store.revoke({grantId:created.grant.id,ownerId,projectId,actorId})).revoked,false);
 await assert.rejects(()=>store.resolve(created.token),{code:"DELIVERY_GRANT_REVOKED"});
 assert.equal(tables.customer_delivery_handoff_events.filter(x=>x.event_type==="revoked").length,1);
 assert.equal(tables.customer_delivery_handoff_events.at(-1).event_type,"download_denied");
});

test("lists project-scoped grants without exposing token hashes",async()=>{
 const {store}=harness();await store.create(input);
 const items=await store.list({ownerId,projectId,limit:10});
 assert.equal(items.length,1);assert.equal(items[0].token_hash,undefined);
});

test("rejects malformed tokens, invalid bindings and unsafe persistence configuration",async()=>{
 const {store}=harness();
 await assert.rejects(()=>store.resolve("short"),{code:"DELIVERY_GRANT_INVALID"});
 assert.throws(()=>createCustomerDeliveryGrantStore({url:"http://remote.example",serviceRoleKey:"secret"}),/HTTPS/);
 await assert.rejects(()=>store.create({...input,manifestDigest:"bad"}),{code:"DELIVERY_GRANT_INPUT_INVALID"});
 await assert.rejects(()=>store.create({...input,assetBindings:[{deliverableIndex:0,assetId,sha256:"bad"}]}),{code:"DELIVERY_GRANT_INPUT_INVALID"});
});
