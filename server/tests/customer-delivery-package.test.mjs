import test from "node:test";
import assert from "node:assert/strict";
import {compileCustomerDeliveryPackage,verifyCustomerDeliveryPackage} from "../../src/core/customer-delivery-package.ts";
const plan={id:"plan-1",campaignId:"campaign-1",blueprintId:"blueprint-1",blueprintDigest:"a".repeat(64),inputDigest:"b".repeat(64),status:"draft_for_human_review",items:[
 {channel:"tiktok",format:"9:16",deliverable:"Vertical master",openingDirection:"Open with proof",captionDirection:"Short local copy",cta:"Learn more",adaptationChecks:["Check rights","Check crop"]},
 {channel:"youtube",format:"16:9",deliverable:"Landscape master",openingDirection:"Establish scene",captionDirection:"Searchable title",cta:"Visit site",adaptationChecks:["Check claims"]}
]};
const campaign={id:"campaign-1",title:"Launch"};
test("compiles a market-aware package with channel export profiles and review gates",()=>{
 const result=compileCustomerDeliveryPackage({id:"pkg-1",campaign,distributionPlan:plan,market:"Uganda",locale:"en-UG",createdAt:"2027-01-01T00:00:00.000Z"});
 assert.equal(result.status,"pending_human_signoff");
 assert.equal(result.deliverables[0].resolution,"1080x1920");
 assert.equal(result.deliverables[1].resolution,"1920x1080");
 assert.deepEqual(result.deliverables[0].captionFiles,["SRT","VTT"]);
 assert.ok(result.review.requiredChecks.length>=5);
 assert.equal(result.review.signoffs.length,0);
 assert.match(result.manifestDigest,/^[a-f0-9]{64}$/);
 assert.equal(result.mediaGenerated,false);
 assert.equal(result.providerCalls,0);
 assert.equal(result.creditsReserved,0);
 assert.equal(result.creditsDeducted,0);
 assert.equal(result.published,false);
});
test("rejects stale or cross-campaign plans and invalid locale or market",()=>{
 assert.throws(()=>compileCustomerDeliveryPackage({id:"p",campaign,distributionPlan:{...plan,campaignId:"other"},market:"Uganda",locale:"en-UG",createdAt:"now"}));
 assert.throws(()=>compileCustomerDeliveryPackage({id:"p",campaign,distributionPlan:plan,market:"",locale:"en-UG",createdAt:"now"}));
 assert.throws(()=>compileCustomerDeliveryPackage({id:"p",campaign,distributionPlan:plan,market:"Uganda",locale:"english",createdAt:"now"}));
 assert.throws(()=>compileCustomerDeliveryPackage({id:"p",campaign,distributionPlan:{...plan,blueprintDigest:"bad"},market:"Uganda",locale:"en-UG",createdAt:"now"}));
});

test("verifies package manifest integrity against the current campaign and distribution plan",()=>{
 const deliveryPackage=compileCustomerDeliveryPackage({id:"pkg-verified",campaign,distributionPlan:plan,market:"Uganda",locale:"en-UG",createdAt:"2027-01-01T00:00:00.000Z"});
 assert.deepEqual(verifyCustomerDeliveryPackage({deliveryPackage,campaign,distributionPlan:plan}),{valid:true,reason:null});
 const altered={...deliveryPackage,deliverables:deliveryPackage.deliverables.map((item,index)=>index===0?{...item,resolution:"640x480"}:item)};
 assert.equal(verifyCustomerDeliveryPackage({deliveryPackage:altered,campaign,distributionPlan:plan}).reason,"DELIVERY_PACKAGE_MANIFEST_MISMATCH");
 assert.equal(verifyCustomerDeliveryPackage({deliveryPackage,campaign,distributionPlan:{...plan,id:"changed-plan"}}).valid,false);
});
test("rejects forged review state, side-effect flags and invalid signoff history",()=>{
 const deliveryPackage=compileCustomerDeliveryPackage({id:"pkg-state",campaign,distributionPlan:plan,market:"Uganda",locale:"en-UG",createdAt:"2027-01-01T00:00:00.000Z"});
 assert.equal(verifyCustomerDeliveryPackage({deliveryPackage:{...deliveryPackage,published:true},campaign,distributionPlan:plan}).reason,"DELIVERY_PACKAGE_SIDE_EFFECT_STATE_INVALID");
 assert.equal(verifyCustomerDeliveryPackage({deliveryPackage:{...deliveryPackage,status:"approved_for_delivery"},campaign,distributionPlan:plan}).reason,"DELIVERY_PACKAGE_REVIEW_STATE_INVALID");
 const approved={...deliveryPackage,status:"approved_for_delivery",review:{...deliveryPackage.review,status:"approved_for_delivery",signoffs:[{reviewerId:"reviewer-1",decision:"approved_for_delivery",note:"Reviewed",createdAt:"2027-01-01T00:00:00.000Z"}]}};
 assert.deepEqual(verifyCustomerDeliveryPackage({deliveryPackage:approved,campaign,distributionPlan:plan}),{valid:true,reason:null});
});
