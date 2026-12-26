import test from "node:test";import assert from "node:assert/strict";import {buildCampaignVariantDelivery} from "../../src/core/campaign-variant-delivery.ts";
const base={product:"Northstar Bottle",audience:"busy commuters",promise:"stay hydrated throughout the day",proof:"Verified 750 ml capacity and stainless-steel construction",callToAction:"Explore the bottle",tone:"Premium and optimistic",formats:["vertical_short","landscape"]};
const templates=[{id:"vertical",name:"Vertical short-form",channel:"Reels",aspectRatio:"9:16",width:1080,height:1920,maxDurationSeconds:30,subtitleSafeArea:true,enabled:true},{id:"landscape",name:"Landscape commercial",channel:"YouTube",aspectRatio:"16:9",width:1920,height:1080,maxDurationSeconds:30,subtitleSafeArea:true,enabled:true},{id:"square",name:"Square social",channel:"Instagram",aspectRatio:"1:1",width:1080,height:1080,maxDurationSeconds:30,enabled:true}];
test("compiles creative angles and channel production deliverables from one brief",()=>{const r=buildCampaignVariantDelivery({...base,templates,brandKit:{name:"Northstar",voice:"Clear",visualStyle:"Premium"}});assert.equal(r.matrix.variants.length,8);assert.equal(r.selectedTemplateCount,2);assert.equal(r.deliveryPack.outputs.length,2);assert.equal(r.deliveryPack.campaign.product,base.product);assert.equal(r.deliveryPack.status,"planning_only_requires_human_review");assert.equal(r.matrix.providerSubmitted,false);assert.equal(r.matrix.mediaRendered,false);});
test("filters templates to the selected formats and excludes disabled templates",()=>{const r=buildCampaignVariantDelivery({...base,formats:["square"],templates:[...templates,{...templates[2],id:"disabled",enabled:false}]});assert.equal(r.selectedTemplateCount,1);assert.equal(r.deliveryPack.outputs.length,1);assert.equal(r.deliveryPack.outputs[0].template.aspectRatio,"1:1");});
test("fails closed when no enabled delivery template matches selected formats",()=>{assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[templates[2]]}),RangeError);});
test("preserves research as unverified source material and requires claim review",()=>{const r=buildCampaignVariantDelivery({...base,templates,researchSource:{title:"Product details",url:"https://example.com/product",excerpt:"Product description"}});assert.equal(r.deliveryPack.researchSource.status,"unverified_source_material");assert.ok(r.deliveryPack.claimReview.some(x=>x.status==="requires_substantiation"));});
test("rejects malformed research URLs before creating a handoff",()=>{assert.throws(()=>buildCampaignVariantDelivery({...base,templates,researchSource:{url:"http://example.com"}}));});

test("rejects duplicate enabled template IDs and normalized channel identities",()=>{
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[templates[0],{...templates[1],id:templates[0].id}]}),/IDs must be unique/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[templates[0],{...templates[0],id:"vertical-copy",name:" Vertical   short-form "}]}),/unique channel, name and aspect-ratio/);
});

test("rejects selected templates whose dimensions contradict their advertised aspect ratio",()=>{
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[{...templates[0],width:1920,height:1080}]}),/match its selected aspect ratio/);
});

test("bounds template catalog evaluation and rejects malformed enabled templates",()=>{
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:new Array(101).fill(templates[0])}),/At most 100/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[null]}),/valid object/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[{...templates[0],enabled:"yes"}]}),/enabled state/);
});

test("does not let disabled duplicate templates block the selected production set",()=>{
 const r=buildCampaignVariantDelivery({...base,templates:[templates[0],{...templates[0],id:"disabled-copy",enabled:false}]});
 assert.equal(r.selectedTemplateCount,1);
 assert.equal(r.deliveryPack.outputs.length,1);
});

test("rejects overlong brand and research metadata instead of silently truncating it",()=>{
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates,brandKit:{legalFooter:"L".repeat(601)}}),/Brand legalFooter must be 600/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates,brandKit:{name:"N".repeat(121)}}),/Brand name must be 120/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates,researchSource:{url:"https://brand.example",title:"T".repeat(181)}}),/Research source title must be 180/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates,researchSource:{url:"https://brand.example",excerpt:"E".repeat(1601)}}),/Research source excerpt must be 1600/);
});

test("rejects overlong template metadata and oversized combined channel handoffs",()=>{
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:[{...templates[0],channel:"C".repeat(101)}]}),/Template name, channel or aspect ratio/);
 const many=Array.from({length:3},(_,index)=>({...templates[0],id:"channel-"+index,name:"Template "+index,channel:"Channel-"+index+"-"+ "x".repeat(90)}));
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates:many}),/240-character campaign handoff/);
});

test("rejects malformed brand kit structure rather than replacing it with empty defaults",()=>{
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates,brandKit:{colors:"blue"}}),/Brand colors must be a structured object/);
 assert.throws(()=>buildCampaignVariantDelivery({...base,templates,brandKit:{prohibitedTerms:new Array(81).fill("blocked")}}),/no more than 80/);
});
