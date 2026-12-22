import test from "node:test";
import assert from "node:assert/strict";
import {createCorePostgresCampaignIntelligenceApi} from "../core-postgres-campaign-intelligence-api.mjs";
import {WorkspaceRevisionConflictError} from "../core-postgres-project-repository.mjs";

const owner="owner-367",project="project-367",base="/api/core-postgres/projects/"+project+"/campaigns";
const profile={brandName:"Northstar",voice:{tone:"clear"},rules:{mustInclude:["Northstar"],mustAvoid:["guaranteed profit"],disclaimers:["Terms apply"]},assetReferences:[{assetId:"approved-logo",kind:"logo",label:"Approved logo"}]};
const dna={versions:[{id:"brand-v1",version:1,status:"approved",digest:"b".repeat(64),profile}],activeVersion:1};
let sequence=0;
function harness({role="owner",actor=owner,revision=10,document={creativeDNA:dna,notes:{preserve:true}}}={}){
 let doc=structuredClone(document),rev=revision,saves=0;
 const repository={
  async getProject(userId,id){assert.equal(userId,actor);assert.equal(id,project);return{id};},
  async getProjectAccessRole(userId,id){assert.equal(userId,actor);assert.equal(id,project);return role;},
  async readWorkspaceDocument(userId,id){assert.equal(userId,actor);assert.equal(id,project);return{projectId:id,revision:rev,document:structuredClone(doc)};},
  async saveWorkspaceDocument(userId,id,next,expected){if(expected!==rev)throw new WorkspaceRevisionConflictError(expected,rev);doc=structuredClone(next);rev++;saves++;return{projectId:id,revision:rev,document:structuredClone(doc)};}
 };
 return{api:createCorePostgresCampaignIntelligenceApi({repository,idFactory:()=>"assurance-"+(++sequence),clock:()=>new Date("2026-12-22T10:00:00.000Z")}),get doc(){return doc;},get revision(){return rev;},get saves(){return saves;},replaceSnapshot(next,nextRevision){doc=structuredClone(next);rev=nextRevision;}};
}
const req=(method,path,body,actor=owner)=>({method,path,user:{id:actor},readJson:async()=>body});
async function seeded(options={}){
 const h=harness(options);
 const created=await h.api.handle(req("POST",base,{expectedWorkspaceRevision:10,title:"Northstar launch",objective:"sales",brandVersion:1,primaryCta:"Get started"}));
 assert.equal(created.status,201);
 return{h,campaign:created.body.campaign,revision:created.body.workspaceRevision};
}
async function approveRightsPassport(h,campaign,revision){
 const created=await h.api.handle(req("POST",base+"/"+campaign.id+"/rights",{expectedWorkspaceRevision:revision,assetId:"approved-logo",rightsHolder:"Northstar Media",licenseType:"licensed",evidenceReference:"contract:northstar-license-2026",channels:["meta","youtube"],territories:["UG","KE"],expiresAt:"2027-12-31T23:59:59.000Z",modelReleaseStatus:"verified"}));
 assert.equal(created.status,201);assert.equal(created.body.passport.brandDigest,campaign.brandDigest);
 const reviewer=harness({role:"reviewer",actor:"reviewer-367",document:h.doc,revision:h.revision});
 const reviewed=await reviewer.api.handle(req("POST",base+"/"+campaign.id+"/rights/"+created.body.passport.id+"/review",{expectedWorkspaceRevision:reviewer.revision,decision:"approved",note:"Reviewed licence and release evidence."},"reviewer-367"));
 assert.equal(reviewed.status,200);
 h.replaceSnapshot(reviewer.doc,reviewer.revision);
 return h.revision;
}
const validInput={expectedWorkspaceRevision:11,headline:"Northstar launches faster",bodyCopy:"Discover the studio for your next campaign.",disclaimer:"Terms apply",cta:"Get started",assetId:"approved-logo",aspectRatio:"9:16",durationSec:15,width:1080,height:1920,claims:["Supports campaign production"],claimsVerified:true,rightsConfirmed:true,channel:"meta",territory:"UG"};

test("assurance report passes rule checks but remains explicitly human-approval-only",async()=>{
 const{h,campaign,revision}=await seeded();
 const rightsRevision=await approveRightsPassport(h,campaign,revision);
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,expectedWorkspaceRevision:rightsRevision}));
 assert.equal(result.status,201);
 assert.equal(result.body.report.status,"ready_for_human_approval");
 assert.equal(result.body.report.score,100);
 assert.equal(result.body.report.publishable,undefined);
 assert.equal(result.body.providerCalls,0);
 assert.equal(result.body.creditsCharged,0);
 assert.equal(result.body.published,false);
 assert.equal(result.body.report.brandVersion,1);
 assert.equal(h.doc.campaignIntelligence.assuranceReports.length,1);
 assert.deepEqual(h.doc.notes,{preserve:true});
 assert.match(result.body.report.limitations.join(" "),/not certification/);
});

test("missing disclosures, prohibited copy, unverified claims and unconfirmed rights block the asset",async()=>{
 const{h,campaign,revision}=await seeded();
 const rightsRevision=await approveRightsPassport(h,campaign,revision);
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,expectedWorkspaceRevision:rightsRevision,headline:"Guaranteed profit for everyone",disclaimer:"",claimsVerified:false,rightsConfirmed:false}));
 assert.equal(result.status,201);
 assert.equal(result.body.report.status,"blocked");
 assert.ok(result.body.report.checks.some(item=>item.code==="BRAND_PROHIBITED_PHRASE"&&item.severity==="block"));
 assert.ok(result.body.report.checks.some(item=>item.code==="BRAND_REQUIRED_DISCLOSURE"&&item.severity==="block"));
 assert.ok(result.body.report.checks.some(item=>item.code==="CLAIMS_HUMAN_VERIFICATION"&&item.severity==="block"));
 assert.ok(result.body.report.checks.some(item=>item.code==="RIGHTS_CONFIRMATION"&&item.severity==="block"));
});

test("unsupported placement metadata and mismatched variant specifications require review",async()=>{
 const{h,campaign,revision}=await seeded();
 const rightsRevision=await approveRightsPassport(h,campaign,revision);
 const matrix=await h.api.handle(req("POST",base+"/"+campaign.id+"/variants",{expectedWorkspaceRevision:rightsRevision,axes:{durationsSec:[30],aspectRatios:["16:9"]}}));
 const variant=matrix.body.variants[0];
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,expectedWorkspaceRevision:matrix.body.workspaceRevision,variantId:variant.id,aspectRatio:"9:16",durationSec:15,width:640,height:360}));
 assert.equal(result.status,201);
 assert.equal(result.body.report.status,"review_required");
 assert.ok(result.body.report.checks.some(item=>item.code==="VARIANT_ASPECT_MISMATCH"));
 assert.ok(result.body.report.checks.some(item=>item.code==="VARIANT_DURATION_MISMATCH"));
 assert.ok(result.body.report.checks.some(item=>item.code==="DELIVERY_RESOLUTION"&&item.severity==="warning"));
});

test("unapproved source assets and variants from another campaign are rejected",async()=>{
 const{h,campaign}=await seeded();
 const badAsset=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,assetId:"unapproved"}));
 assert.equal(badAsset.status,400);
 assert.equal(badAsset.body.error.code,"CREATIVE_ASSURANCE_ASSET_NOT_APPROVED");
 const badVariant=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,variantId:"foreign-variant"}));
 assert.equal(badVariant.status,404);
});

test("assurance writes enforce workspace revisions and project reads retain report history",async()=>{
 const{h,campaign,revision}=await seeded();
 const rightsRevision=await approveRightsPassport(h,campaign,revision);
 const stale=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,expectedWorkspaceRevision:rightsRevision-1}));
 assert.equal(stale.status,409);
 assert.equal(h.saves,2);
 const saved=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,expectedWorkspaceRevision:rightsRevision}));
 const listed=await h.api.handle(req("GET",base+"/"+campaign.id+"/assurance"));
 assert.equal(listed.status,200);
 assert.equal(listed.body.reports.length,1);
 assert.equal(listed.body.reports[0].id,saved.body.report.id);
 assert.match(saved.body.report.inputDigest,/^[a-f0-9]{64}$/);
 const exported=await h.api.handle(req("GET",base+"/"+campaign.id+"/export"));
 assert.equal(exported.body.exportPack.assuranceReports[0].inputDigest,saved.body.report.inputDigest);
 const overview=await h.api.handle(req("GET",base));
 assert.equal(overview.body.assuranceReports.length,1);
});

test("creative assurance writes require project editor or owner access",async()=>{
 const existingCampaign={id:"campaign-367",title:"Existing",objective:"sales",brandVersion:1,brandDigest:dna.versions[0].digest,primaryCta:"Get started",variants:[]};
 const viewer=harness({role:"viewer",document:{creativeDNA:dna,campaignIntelligence:{campaigns:[existingCampaign]}}});
 const denied=await viewer.api.handle(req("POST",base+"/campaign-367/assurance",{...validInput,expectedWorkspaceRevision:10},"owner-367"));
 assert.equal(denied.status,403);
 assert.equal(denied.body.error.code,"PROJECT_EDIT_REQUIRED");
 assert.equal(viewer.saves,0);
});

test("prohibited brand language is checked in the structured claims inventory",async()=>{
 const{h,campaign,revision}=await seeded();
 const rightsRevision=await approveRightsPassport(h,campaign,revision);
 const result=await h.api.handle(req("POST",base+"/"+campaign.id+"/assurance",{...validInput,claims:["Guaranteed profit"],expectedWorkspaceRevision:rightsRevision}));
 assert.equal(result.status,201);
 assert.ok(result.body.report.checks.some(item=>item.code==="BRAND_PROHIBITED_PHRASE"&&item.severity==="block"));
});
