import test from "node:test";
import assert from "node:assert/strict";
import {auditCampaignCopy} from "../../src/core/campaign-copy-compliance.ts";
import {auditProductClaimEvidence} from "../../src/core/product-claim-evidence.ts";
const base={campaign:{product:"Northstar Bottle",promise:"Designed to help commuters carry water",proof:"750 ml capacity documented in approved spec",callToAction:"Explore the bottle"},brand:{name:"Northstar",prohibitedTerms:["cheap","miracle"],legalFooter:"Terms apply"},outputs:[{template:{name:"Vertical short",channel:"Reels"},hooks:[{copy:"A practical bottle for busy commutes"}],captionDraft:"Explore the bottle",scriptBeats:[{direction:"Show the documented capacity"}]}]};
test("returns a human-review status for supportable campaign copy",()=>{const r=auditCampaignCopy(base);assert.equal(r.status,"review_required");assert.equal(r.blockerCount,0);assert.ok(r.warningCount>0);assert.equal(r.scannedDeliverableCount,1);});
test("blocks exact prohibited brand terms in generated deliverables",()=>{const r=auditCampaignCopy({...base,outputs:[{...base.outputs[0],captionDraft:"A cheap bottle for every day"}]});assert.ok(r.issues.some(x=>x.code==="prohibited_brand_term"&&x.term==="cheap"));assert.equal(r.status,"blocked");});
test("flags absolute and regulated-sounding claims without pretending to verify them",()=>{const r=auditCampaignCopy({...base,outputs:[{...base.outputs[0],hooks:[{copy:"The world's best guaranteed results"}]}]});assert.ok(r.warningCount>=2);assert.equal(r.status,"review_required");});
test("requires evidence and a measurable call to action",()=>{const r=auditCampaignCopy({...base,campaign:{...base.campaign,proof:"",callToAction:""}});assert.ok(r.issues.some(x=>x.code==="missing_evidence"&&x.severity==="blocker"));assert.ok(r.issues.some(x=>x.code==="missing_call_to_action"));});
test("matches prohibited terms case-insensitively and on word boundaries",()=>{const r=auditCampaignCopy({...base,outputs:[{...base.outputs[0],captionDraft:"CHEAPLY made, never cheap."}]});assert.ok(r.issues.some(x=>x.code==="prohibited_brand_term"&&x.term==="cheap"));});
test("reports unconfigured legal footer as an advisory, not an invented blocker",()=>{const r=auditCampaignCopy({...base,brand:{...base.brand,legalFooter:""}});assert.ok(r.issues.some(x=>x.code==="legal_footer_not_configured"&&x.severity==="info"));});
test("rejects missing pack input",()=>{assert.throws(()=>auditCampaignCopy(null),TypeError);});

test("product claim traceability reports exact normalized phrase matches without asserting truth",()=>{
 const report=auditProductClaimEvidence({
  claims:["750 ml capacity","BPA-free materials"],
  sourceText:"Northstar bottle. 750 ml capacity. Made with BPA-free materials.",
  sourceUrl:"https://example.com/products/northstar"
 });
 assert.equal(report.status,"matched");
 assert.equal(report.mentionedCount,2);
 assert.equal(report.notLocatedCount,0);
 assert.match(report.limitation,/does not verify truth/i);
});

test("product claim traceability distinguishes claims not located in the source",()=>{
 const report=auditProductClaimEvidence({
  claims:["750 ml capacity","Keeps drinks cold for 24 hours"],
  sourceText:"Northstar bottle with a 750 ml capacity.",
  sourceUrl:"https://example.com/products/northstar"
 });
 assert.equal(report.status,"partial");
 assert.equal(report.items[0].status,"mentioned_in_source");
 assert.equal(report.items[1].status,"not_located");
});

test("product claim traceability never treats missing source text as evidence",()=>{
 const report=auditProductClaimEvidence({claims:["Clinically tested formula"],sourceText:""});
 assert.equal(report.status,"source_unavailable");
 assert.equal(report.mentionedCount,0);
 assert.equal(report.items[0].status,"source_unavailable");
});

test("product claim traceability handles empty claims without creating false blockers",()=>{
 const report=auditProductClaimEvidence({claims:["","  ","short"],sourceText:"A product page."});
 assert.equal(report.status,"no_claims");
 assert.equal(report.claimCount,0);
});

test("product claim traceability normalizes punctuation and unicode compatibility",()=>{
 const report=auditProductClaimEvidence({
  claims:["BPA-free materials"],
  sourceText:"Our BPA free materials are selected with care."
 });
 assert.equal(report.status,"matched");
});

test("product claim traceability rejects unsafe source URLs and excessive claims",()=>{
 assert.throws(()=>auditProductClaimEvidence({claims:["A sufficiently long claim"],sourceText:"claim",sourceUrl:"http://example.com"}),/HTTPS/);
 assert.throws(()=>auditProductClaimEvidence({claims:Array(13).fill("A sufficiently long claim")}),/12/);
});


test("scans production notes for prohibited brand language",()=>{
 const report=auditCampaignCopy({...base,outputs:[{...base.outputs[0],productionNotes:["Do not describe this as a miracle solution."]}]});
 assert.ok(report.issues.some(issue=>issue.code==="prohibited_brand_term"&&issue.term==="miracle"&&issue.location==="Production note 1"));
 assert.equal(report.status,"blocked");
});

test("scans production notes for substantiation-sensitive claims",()=>{
 const report=auditCampaignCopy({...base,outputs:[{...base.outputs[0],productionNotes:["This is guaranteed to deliver instant results."]}]});
 assert.ok(report.issues.some(issue=>issue.code==="substantiation_sensitive_claim"&&issue.location==="Production note 1"));
 assert.equal(report.status,"review_required");
});


test("enforces required brand language independently for every channel deliverable",()=>{
 const report=auditCampaignCopy({...base,
  brand:{...base.brand,requiredTerms:["Northstar approved"]},
  outputs:[
   {...base.outputs[0],captionDraft:"Northstar approved. Explore the bottle."},
   {template:{name:"Short video",channel:"TikTok"},hooks:[{copy:"A practical bottle for busy commutes"}]}
  ]
 });
 const missing=report.issues.filter(issue=>issue.code==="required_brand_term_missing");
 assert.equal(missing.length,1);
 assert.equal(missing[0].channel,"TikTok");
 assert.equal(missing[0].term,"Northstar approved");
 assert.equal(report.status,"blocked");
});

test("matches required brand phrases case-insensitively with whole-term boundaries",()=>{
 const accepted=auditCampaignCopy({...base,
  brand:{...base.brand,requiredTerms:["Northstar studio"]},
  outputs:[{...base.outputs[0],captionDraft:"NORTHSTAR STUDIO makes everyday carry simple."}]
 });
 assert.equal(accepted.issues.some(issue=>issue.code==="required_brand_term_missing"),false);
 const rejected=auditCampaignCopy({...base,
  brand:{...base.brand,requiredTerms:["Northstar"]},
  outputs:[{...base.outputs[0],captionDraft:"Northstarish designs for commuters."}]
 });
 assert.ok(rejected.issues.some(issue=>issue.code==="required_brand_term_missing"));
});

test("does not create required-language blockers when the brand kit has no required terms",()=>{
 const report=auditCampaignCopy({...base,brand:{...base.brand,requiredTerms:[]}});
 assert.equal(report.issues.some(issue=>issue.code==="required_brand_term_missing"),false);
});
