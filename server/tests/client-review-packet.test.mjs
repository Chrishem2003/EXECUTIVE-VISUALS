import test from "node:test";
import assert from "node:assert/strict";
import { buildClientReviewPacket } from "../client-review-packet.mjs";
const project={id:"423e4567-e89b-42d3-a456-426614174000",name:"Campaign A"};
const timeline={id:"523e4567-e89b-42d3-a456-426614174000",projectId:project.id,name:"Master",revision:7,timeline:{width:1920,height:1080,frameRate:{numerator:24,denominator:1},tracks:[{id:"v1",clips:[{id:"c1",assetId:"623e4567-e89b-42d3-a456-426614174000",timelineStart:{value:0,rate:24},duration:{value:240,rate:24}}]}]}};
const asset={id:"623e4567-e89b-42d3-a456-426614174000",projectId:project.id,name:"master.mp4",mediaType:"video/mp4",size:1000,sha256:"a".repeat(64)};
const review=(overrides={})=>({id:"723e4567-e89b-42d3-a456-426614174000",timelineId:timeline.id,timelineRevision:7,visibility:"project",body:"Looks good",decision:"approve",status:"resolved",frameNumber:12,durationFrames:1,timecodeSeconds:0.5,assetId:asset.id,createdAt:"2026-12-31T10:00:00.000Z",...overrides});
test("builds a revision-bound, customer-safe packet and stable fingerprint",()=>{
 const result=buildClientReviewPacket({project,timeline,reviews:[review()],assets:[asset],generatedAt:"2026-12-31T11:00:00.000Z"});
 assert.equal(result.packet.timeline.revision,7);
 assert.equal(result.packet.timeline.durationSeconds,10);
 assert.equal(result.packet.decisionSummary.approvals,1);
 assert.equal(result.packet.assets[0].fingerprintStatus,"verified");
 assert.match(result.fingerprint,/^[a-f0-9]{64}$/);
 assert.equal(result.integrity.signed,false);
 assert.equal(JSON.stringify(result.packet).includes("service_role"),false);
});
test("excludes internal and stale-revision feedback from client-facing decisions",()=>{
 const result=buildClientReviewPacket({project,timeline,reviews:[review(),review({id:"823e4567-e89b-42d3-a456-426614174000",visibility:"internal",decision:"request_changes"}),review({id:"923e4567-e89b-42d3-a456-426614174000",timelineRevision:6,decision:"request_changes"})],assets:[asset]});
 assert.equal(result.packet.reviews.length,1);
 assert.equal(result.packet.staleReviewCount,1);
 assert.equal(result.packet.decisionSummary.changesRequested,0);
});
test("does not attach cross-project assets or unverified asset hashes",()=>{
 const result=buildClientReviewPacket({project,timeline,reviews:[review()],assets:[{...asset,projectId:"123e4567-e89b-42d3-a456-426614174000",sha256:"bad"}]});
 assert.equal(result.packet.assets.length,0);
 assert.equal(result.packet.timeline.unresolvedAssetCount,1);
});
test("rejects a timeline that is not scoped to the supplied project",()=>{
 assert.throws(()=>buildClientReviewPacket({project,timeline:{...timeline,projectId:"123e4567-e89b-42d3-a456-426614174000"}}),error=>error.code==="CLIENT_REVIEW_PACKET_CONTEXT_INVALID");
});
