import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCreativeDnaApi} from "../core-postgres-creative-dna-api.mjs";
import {WorkspaceRevisionConflictError} from "../core-postgres-project-repository.mjs";

const actor="user-owner";
const project="project-123";
const profile={
 brandName:"Northstar Studio",
 description:"A premium, precise creative identity.",
 voice:{tone:"confident and warm",audience:"Small business owners",writingRules:["Use clear language","Avoid unsupported claims"]},
 colors:[{name:"Midnight",hex:"#101820"},{name:"Signal",hex:"#E6B84A"}],
 typography:{primary:"Inter",secondary:"Georgia",display:"Inter Display"},
 assetReferences:[{assetId:"asset-logo-1",kind:"logo",label:"Primary logo",usage:"Use on light backgrounds"}],
 rules:{mustInclude:["Clear call to action"],mustAvoid:["Guaranteed results"],disclaimers:["Results vary"],safeAreas:["Keep logo clear of edges"]}
};

function harness({role="owner",exists=true,initialDocument={projectNotes:{keep:true}},revision=3}={}){
 let document=structuredClone(initialDocument),currentRevision=revision,saves=0;
 const repository={
  async getProject(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return exists?{id:project}:null;},
  async getProjectAccessRole(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return role;},
  async readWorkspaceDocument(userId,projectId){assert.equal(userId,actor);assert.equal(projectId,project);return document===null?null:{projectId,revision:currentRevision,document:structuredClone(document)};},
  async saveWorkspaceDocument(userId,projectId,next,expected){assert.equal(userId,actor);assert.equal(projectId,project);if(expected!==currentRevision)throw new WorkspaceRevisionConflictError(expected,currentRevision);document=structuredClone(next);currentRevision++;saves++;return{projectId,revision:currentRevision,document};}
 };
 return {api:createCorePostgresCreativeDnaApi({repository,idFactory:()=>"version-id",clock:()=>new Date("2026-12-22T00:00:00.000Z")}),repository,get document(){return document;},get revision(){return currentRevision;},get saves(){return saves;}};
}
const request=(method,path,body)=>({method,path,user:{id:actor},readJson:async()=>body});
const base="/api/core-postgres/projects/"+project+"/creative-dna";

test("reads the Creative DNA history from the actor-scoped project workspace",async()=>{
 const h=harness();
 const result=await h.api.handle(request("GET",base));
 assert.equal(result.status,200);
 assert.equal(result.body.workspaceRevision,3);
 assert.deepEqual(result.body.creativeDNA.versions,[]);
});

test("creates a normalized draft version while preserving unrelated workspace data",async()=>{
 const h=harness();
 const result=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:3,profile}));
 assert.equal(result.status,201);
 assert.equal(result.body.version.version,1);
 assert.equal(result.body.version.status,"draft");
 assert.match(result.body.version.digest,/^[a-f0-9]{64}$/);
 assert.equal(result.body.version.profile.colors[0].hex,"#101820");
 assert.deepEqual(h.document.projectNotes,{keep:true});
 assert.equal(h.document.creativeDNA.versions.length,1);
 assert.equal(h.saves,1);
});

test("requires a valid brand identity and blocks invalid colors and asset references",async()=>{
 const h=harness();
 const missing=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:3,profile:{...profile,brandName:" "}}));
 assert.equal(missing.status,400);
 assert.equal(missing.body.error.code,"CREATIVE_DNA_BRAND_NAME_REQUIRED");
 const badColor=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:3,profile:{...profile,colors:[{name:"Red",hex:"red"}]}}));
 assert.equal(badColor.status,400);
 assert.equal(badColor.body.error.code,"CREATIVE_DNA_COLORS_INVALID");
 const badAsset=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:3,profile:{...profile,assetReferences:[{assetId:"",kind:"logo",label:"Logo"}]}}));
 assert.equal(badAsset.status,400);
 assert.equal(badAsset.body.error.code,"CREATIVE_DNA_ASSET_REFERENCES_INVALID");
 assert.equal(h.saves,0);
});

test("rejects stale workspace revisions before writing a new version",async()=>{
 const h=harness({revision:5});
 const result=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:4,profile}));
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"WORKSPACE_REVISION_CONFLICT");
 assert.equal(h.saves,0);
});

test("only the project owner can approve and activate a draft version",async()=>{
 const h=harness();
 await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:3,profile}));
 const editor=harness({role:"editor",initialDocument:h.document,revision:h.revision});
 const denied=await editor.api.handle(request("POST",base+"/versions/1/approve",{expectedWorkspaceRevision:4}));
 assert.equal(denied.status,403);
 assert.equal(denied.body.error.code,"CREATIVE_DNA_OWNER_APPROVAL_REQUIRED");
 const approved=await h.api.handle(request("POST",base+"/versions/1/approve",{expectedWorkspaceRevision:4}));
 assert.equal(approved.status,200);
 assert.equal(approved.body.activeVersion,1);
 assert.equal(approved.body.version.status,"approved");
 assert.equal(approved.body.version.approvedBy,actor);
 assert.equal(h.document.creativeDNA.activeVersion,1);
});

test("creates a new version instead of mutating an approved version",async()=>{
 const h=harness();
 await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:3,profile}));
 await h.api.handle(request("POST",base+"/versions/1/approve",{expectedWorkspaceRevision:4}));
 const revised={...profile,description:"A revised identity, preserved as a new version."};
 const next=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:5,profile:revised}));
 assert.equal(next.body.version.version,2);
 assert.equal(h.document.creativeDNA.versions[0].status,"approved");
 assert.equal(h.document.creativeDNA.versions[0].profile.description,profile.description);
 assert.equal(h.document.creativeDNA.versions[1].status,"draft");
 assert.equal(h.document.creativeDNA.activeVersion,1);
});

test("does not reveal or create data for projects outside the actor's access",async()=>{
 const h=harness({exists:false});
 const read=await h.api.handle(request("GET",base));
 const write=await h.api.handle(request("POST",base+"/versions",{expectedWorkspaceRevision:0,profile}));
 assert.equal(read.status,404);
 assert.equal(write.status,404);
 assert.equal(h.saves,0);
});
