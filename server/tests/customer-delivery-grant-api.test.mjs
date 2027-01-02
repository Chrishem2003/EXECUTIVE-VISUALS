import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";

const owner="owner-1",project="project-1",path="/api/core-postgres/projects/"+project+"/delivery-grants";
function harness(role="owner"){
 const calls=[];
 const repository={getProject:async()=>({id:project}),getProjectAccessRole:async()=>role};
 const deliveryGrantStore={list:async args=>{calls.push(args);return [{id:"grant-1",projectId:project,expiresAt:"2027-01-02T11:00:00.000Z",revokedAt:null}];},revoke:async()=>({revoked:true})};
 return {calls,api:createCorePostgresCampaignIntelligenceApi({repository,deliveryGrantStore})};
}
const request=(method,userId=owner)=>({method,path,user:{id:userId},readJson:async()=>({})});

test("lists delivery grants only for the owning project member",async()=>{
 const {api,calls}=harness();
 const result=await api.handle(request("GET"));
 assert.equal(result.status,200);assert.equal(result.body.items.length,1);
 assert.deepEqual(calls[0],{ownerId:owner,projectId:project,limit:50});
});

test("denies delivery grant listing to non-owners",async()=>{
 const {api,calls}=harness("editor");
 const result=await api.handle(request("GET"));
 assert.equal(result.status,403);assert.equal(calls.length,0);
});

test("rejects mutation methods on the listing endpoint",async()=>{
 const {api}=harness();
 const result=await api.handle(request("POST"));
 assert.equal(result.status,405);
});
