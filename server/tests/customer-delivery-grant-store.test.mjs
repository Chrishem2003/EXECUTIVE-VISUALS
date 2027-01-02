import test from "node:test";
import assert from "node:assert/strict";
import {createCustomerDeliveryGrantStore} from "../customer-delivery-grant-store.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const actorId="33333333-3333-4333-8333-333333333333";
const assetId="44444444-4444-4444-8444-444444444444";
const digest="a".repeat(64);
function harness(){
 let now=new Date("2027-01-02T10:00:00.000Z");
 const tables={customer_delivery_handoff_grants:[],customer_delivery_handoff_events:[]};
 const fetchImpl=async(url,options={})=>{
  const parsed=new URL(url),table=parsed.pathname.split("/").at(-1),method=options.method||"GET";
  let rows=tables[table]||[];
  if(method==="POST"){
   const body=JSON.parse(options.body);
   if(table==="customer_delivery_handoff_grants"){const row={id:"55555555-5555-4555-8555-555555555555",...body,created_at:now.toISOString()};rows.push(row);return new Response(JSON.stringify([row]),{status:201});}
   if(table==="customer_delivery_handoff_events"){rows.push({...body,id:rows.length+1,created_at:now.toISOString()});return new Response("",{status:201});}
  }
  if(method==="GET"){
   const hash=parsed.searchParams.get("token_hash")?.replace("eq.","");const row=rows.find(x=>x.token_hash===hash);return new Response(JSON.stringify(row?[row]:[]),{status:200});
  }
  if(method==="PATCH"){
   const id=parsed.searchParams.get("id")?.replace("eq.",""),owner=parsed.searchParams.get("owner_id")?.replace("eq.",""),project=parsed.searchParams.get("project_id")?.replace("eq.","");
   const row=rows.find(x=>x.id===id&&x.owner_id===owner&&x.project_id===project&&!x.revoked_at);
   if(!row)return new Response("[]",{status:200});
   Object.assign(row,JSON.parse(options.body));return new Response(JSON.stringify([row]),{status:200});
  }
  return new Response("[]",{status:200});
 };
 return {tables,setNow:value=>{now=new Date(value);},store:createCustomerDeliveryGrantStore({url:"https://example.supabase.co",serviceRoleKey:"service-key",fetchImpl,clock:()=>new Date(now)})};
}
const input={ownerId,projectId,campaignId:"campaign-7",deliveryPackageId:"package-9",manifestDigest:digest,recipientEmail:"Client@Example.com",assetBindings:[{deliverableIndex:0,assetId,sha256:digest}],expiresAt:"2027-01-02T10:05:00.000Z"};

test("creates a high-entropy bearer token but persists only its SHA-256 hash",async()=>{
 const {tables,store}=harness();const result=await store.create(input);
 assert.match(result.token,/^[A-Za-z0-9_-]{43}$/);
 assert.equal(tables.customer_delivery_handoff_grants.length,1);
 const row=tables.customer_delivery_handoff_grants[0];
 assert.equal(row.token_hash.length,64);assert.equal(JSON.stringify(row).includes(result.token),false);
 assert.equal(row.recipient_email,"client@example.com");
 assert.equal(tables.customer_delivery_handoff_events[0].event_type,"created");
 assert.equal(result.grant.projectId,projectId);
});

test("resolves only active grants and records an authorization event",async()=>{
 const {tables,store}=harness();const created=await store.create(input);
 const resolved=await store.resolve(created.token);
 assert.equal(resolved.id,created.grant.id);assert.equal(resolved.assetBindings[0].assetId,assetId);
 assert.equal(tables.customer_delivery_handoff_events.at(-1).event_type,"download_authorized");
});

test("rejects expired grants and records expiry",async()=>{
 const {tables,store,setNow}=harness();const created=await store.create(input);
 setNow("2027-01-02T10:06:00.000Z");
 await assert.rejects(()=>store.resolve(created.token),{code:"DELIVERY_GRANT_EXPIRED"});
 assert.equal(tables.customer_delivery_handoff_events.at(-1).event_type,"expired");
});

test("revocation is owner-scoped, idempotent and blocks later access",async()=>{
 const {tables,store}=harness();const created=await store.create(input);
 assert.deepEqual(await store.revoke({grantId:created.grant.id,ownerId:"66666666-6666-4666-8666-666666666666",projectId,actorId}),{revoked:false});
 const revoked=await store.revoke({grantId:created.grant.id,ownerId,projectId,actorId});
 assert.equal(revoked.revoked,true);
 assert.equal((await store.revoke({grantId:created.grant.id,ownerId,projectId,actorId})).revoked,false);
 await assert.rejects(()=>store.resolve(created.token),{code:"DELIVERY_GRANT_REVOKED"});
 assert.equal(tables.customer_delivery_handoff_events.filter(x=>x.event_type==="revoked").length,1);
 assert.equal(tables.customer_delivery_handoff_events.at(-1).event_type,"download_denied");
});

test("rejects malformed tokens and unsafe persistence configuration",async()=>{
 const {store}=harness();
 await assert.rejects(()=>store.resolve("short"),{code:"DELIVERY_GRANT_INVALID"});
 assert.throws(()=>createCustomerDeliveryGrantStore({url:"http://remote.example",serviceRoleKey:"secret"}),/HTTPS/);
 await assert.rejects(()=>store.create({...input,manifestDigest:"bad"}),{code:"DELIVERY_GRANT_INPUT_INVALID"});
});
