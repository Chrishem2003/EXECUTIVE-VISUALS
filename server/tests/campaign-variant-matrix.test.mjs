import test from "node:test";
import assert from "node:assert/strict";
import { buildCampaignVariantMatrix } from "../../src/core/campaign-variant-matrix.ts";
const base={product:"Northstar Bottle",audience:"busy commuters",promise:"stay hydrated throughout the day",proof:"A verified 750 ml capacity and stainless-steel construction",callToAction:"Explore the bottle",tone:"Premium and optimistic",formats:["vertical_short","landscape"]};
test("builds a complete multi-angle, multi-format creative matrix without executing providers",()=>{
 const result=buildCampaignVariantMatrix(base);
 assert.equal(result.variants.length,8);
 assert.deepEqual(result.formats,["vertical_short","landscape"]);
 assert.equal(result.variants[0].aspectRatio,"9:16");
 assert.equal(result.variants[4].aspectRatio,"16:9");
 assert.equal(result.variants[0].reviewRequired,true);
 assert.equal(result.variants[0].evidenceSupplied,true);
 assert.equal(result.planningOnly,true);
 assert.equal(result.providerSubmitted,false);
 assert.equal(result.mediaRendered,false);
 assert.equal(result.publicationApproved,false);
});
test("fails closed when evidence is absent and tells the user what must be reviewed",()=>{
 const result=buildCampaignVariantMatrix({...base,proof:""});
 assert.ok(result.variants.every(item=>item.reviewRequired));
 assert.ok(result.variants.every(item=>!item.evidenceSupplied));
 assert.ok(result.reviewNotes.some(note=>note.includes("Proof is missing")));
 assert.ok(result.variants.every(item=>item.proofDirection.includes("Do not invent")));
});
test("deduplicates selected formats without silently truncating the campaign brief",()=>{
 const result=buildCampaignVariantMatrix({...base,formats:["square","square"]});
 assert.equal(result.variants.length,4);
 assert.equal(result.variants[0].formatLabel,"Square social");
 assert.ok(result.variants[0].direction.length<1000);
 assert.throws(()=>buildCampaignVariantMatrix({...base,product:"x".repeat(161)}),/never silently truncated/);
});
test("rejects missing required fields and empty or unknown formats",()=>{
 assert.throws(()=>buildCampaignVariantMatrix({...base,product:""}),TypeError);
 assert.throws(()=>buildCampaignVariantMatrix({...base,formats:[]}),RangeError);
 assert.throws(()=>buildCampaignVariantMatrix({...base,formats:["vertical_short","unknown"]}),RangeError);
 assert.throws(()=>buildCampaignVariantMatrix({...base,formats:["toString"]}),RangeError);
});
test("creates distinct story structures in the explicitly selected product-launch order",()=>{
 const result=buildCampaignVariantMatrix({...base,objective:"product_launch",formats:["square"]});
 assert.deepEqual(result.variants.map(item=>item.angle),["curiosity","demonstration","objection","problem_solution"]);
 assert.equal(result.objective,"product_launch");
 assert.equal(result.strategy.primaryKpi,"Qualified product-page visits and launch conversion rate");
 assert.equal(new Set(result.variants.map(item=>item.hook)).size,4);
});

test("reorders the same creative angles for a direct-response objective",()=>{
 const result=buildCampaignVariantMatrix({...base,objective:"direct_response",formats:["square"]});
 assert.deepEqual(result.variants.map(item=>item.angle),["problem_solution","objection","demonstration","curiosity"]);
 assert.equal(result.strategy.objective,"direct_response");
 assert.ok(result.reviewNotes.some(note=>note.includes("contribution profit")));
});
test("includes objective-specific guardrails in the production review notes",()=>{
 const result=buildCampaignVariantMatrix({...base,objective:"retargeting",formats:["vertical_short"]});
 assert.ok(result.reviewNotes.some(note=>note.includes("consented")));
 assert.ok(result.reviewNotes.some(note=>note.includes("incrementality")));
});

test("attaches the selected reusable production recipe to every planned variant",()=>{
 const result=buildCampaignVariantMatrix({...base,recipeId:"creator_walkthrough",objective:"consideration",formats:["vertical_short"]});
 assert.equal(result.recipe.id,"creator_walkthrough");
 assert.equal(result.recipe.label,"Creator-style walkthrough");
 assert.equal(result.variants.length,4);
 assert.ok(result.variants.every(item=>item.productionSequence.length===4));
 assert.ok(result.reviewNotes.some(note=>note.includes("never fabricate a testimonial")));
});
test("recipe defaults supply the campaign objective when the operator has not overridden it",()=>{
 const result=buildCampaignVariantMatrix({...base,recipeId:"brand_world",formats:["landscape"]});
 assert.equal(result.objective,"brand_awareness");
 assert.equal(result.strategy.label,"Brand awareness");
});

test("rejects malformed brief objects, non-text fields and unsupported objective or recipe values",()=>{
 assert.throws(()=>buildCampaignVariantMatrix(null),/brief object is required/);
 assert.throws(()=>buildCampaignVariantMatrix({...base,audience:42}),/Audience must be text/);
 assert.throws(()=>buildCampaignVariantMatrix({...base,objective:"unknown"}),/objective is not supported/);
 assert.throws(()=>buildCampaignVariantMatrix({...base,recipeId:"unknown"}),/recipe is not supported/);
});

test("bounds raw format entries before deduplication",()=>{
 assert.throws(()=>buildCampaignVariantMatrix({...base,formats:new Array(9).fill("square")}),/no more than 8/);
});

test("rejects overlong promise, proof, call to action and tone rather than changing their meaning",()=>{
 assert.throws(()=>buildCampaignVariantMatrix({...base,promise:"p".repeat(701)}),/Core promise must be 700/);
 assert.throws(()=>buildCampaignVariantMatrix({...base,proof:"p".repeat(701)}),/Proof must be 700/);
 assert.throws(()=>buildCampaignVariantMatrix({...base,callToAction:"c".repeat(241)}),/Call to action must be 240/);
 assert.throws(()=>buildCampaignVariantMatrix({...base,tone:"t".repeat(121)}),/Tone must be 120/);
});
