import test from "node:test";
import assert from "node:assert/strict";
import {assessCreativeReferenceCoverage,readRequiredCreativeReferenceRoles,setRequiredCreativeReferenceRoles} from "../../src/core/creative-reference-coverage.ts";
const refs=[
 {id:"ref-character",assetId:"asset-1",role:"character",label:"Lead",notes:"",createdAt:"2026-12-04T00:00:00.000Z"},
 {id:"ref-product",assetId:"asset-2",role:"product",label:"Product",notes:"",createdAt:"2026-12-04T00:00:00.000Z"},
 {id:"ref-style",assetId:"asset-3",role:"style",label:"Palette",notes:"",createdAt:"2026-12-04T00:00:00.000Z"}
];
const timeline={metadata:{creativeReferences:refs},tracks:[
 {id:"v1",name:"Video 1",kind:"video",clips:[
  {id:"shot-1",name:"Opening",metadata:{creativeReferenceIds:["ref-character","ref-product"]}},
  {id:"shot-2",name:"Hero close-up",metadata:{creativeReferenceIds:["ref-character"]}},
  {id:"shot-3",name:"End card",metadata:{creativeReferenceIds:["missing-ref"]}}
 ]},
 {id:"a1",name:"Music",kind:"audio",clips:[{id:"audio-1",metadata:{}}]}
]};
test("persists and reads a bounded required-role policy",()=>{
 const metadata=setRequiredCreativeReferenceRoles({campaign:"Launch" },["character","product","character"]);
 assert.equal(metadata.campaign,"Launch");
 assert.deepEqual(readRequiredCreativeReferenceRoles(metadata),["character","product"]);
 assert.throws(()=>setRequiredCreativeReferenceRoles({},["unknown"]),/unsupported value/);
});
test("reports per-shot required-role coverage, unused references and unresolved assignments",()=>{
 const report=assessCreativeReferenceCoverage(timeline,["character","product"]);
 assert.equal(report.shotCount,3);
 assert.equal(report.coveredShotCount,1);
 assert.equal(report.uncoveredShotCount,2);
 assert.equal(report.coveragePercent,33);
 assert.deepEqual(report.shots[1].missingRoles,["product"]);
 assert.deepEqual(report.shots[2].missingRoles,["character","product"]);
 assert.equal(report.unresolvedAssignmentCount,1);
 assert.equal(report.unusedReferenceCount,1);
});
test("does not claim coverage before the user configures required roles",()=>{
 const report=assessCreativeReferenceCoverage(timeline,[]);
 assert.equal(report.configured,false);
 assert.equal(report.coveragePercent,null);
 assert.equal(report.coveredShotCount,null);
 assert.equal(report.shotCount,3);
});
test("ignores non-video tracks and bounds the number of assessed clips",()=>{
 const onlyAudio={tracks:[{kind:"audio",clips:[{id:"audio",name:"Music"}]}]};
 assert.equal(assessCreativeReferenceCoverage(onlyAudio,["character"]).shotCount,0);
});
