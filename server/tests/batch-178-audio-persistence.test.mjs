import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createBatch178Persistence } from "../batch-178-persistence.mjs";

const POLICY={provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",operatingCostUsd:0,paymentFeeRate:0.03,paymentFeeFixedUsd:0,targetGrossMargin:0.6,minimumMarkup:0.2,creditsPerUsd:1000};
function fixture(){
 const db=new Database(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE assets(id TEXT PRIMARY KEY);");
 db.prepare("INSERT INTO users(id) VALUES(?)").run("owner-001");
 db.prepare("INSERT INTO projects(id) VALUES(?)").run("project-001");
 return{db,store:createBatch178Persistence({db,now:()=>new Date("2026-12-06T12:00:00.000Z")})};
}

test("SQLite audio journal records pre-submit quote, reservation, cost ceiling and policy snapshot",()=>{
 const {db,store}=fixture();
 const result=store.audio.recordAudioSubmission({ownerId:"owner-001",projectScopeId:"project-001",provider:"elevenlabs",operation:"speech.generate",requestHash:"a".repeat(64),quoteId:"quote-001",reservationId:"reservation-001",rateCardVersion:"rate-1",providerCostCeilingUsd:0.42,commercialPolicySnapshot:POLICY});
 assert.equal(result.created,true);assert.equal(result.state,"submitting");
 const task=store.audio.listDubbingTasks({ownerId:"owner-001",projectId:"project-001"})[0];
 assert.equal(task.providerCostCeilingUsd,0.42);assert.deepEqual(task.commercialPolicySnapshot,POLICY);
 db.close();
});

test("SQLite audio journal deduplicates exact requests and rejects changed policy under the same fingerprint",()=>{
 const {db,store}=fixture();
 const args={ownerId:"owner-001",projectScopeId:"project-001",provider:"elevenlabs",operation:"speech.generate",requestHash:"b".repeat(64),quoteId:"quote-002",reservationId:"reservation-002",rateCardVersion:"rate-1",providerCostCeilingUsd:0.42,commercialPolicySnapshot:POLICY};
 const first=store.audio.recordAudioSubmission(args),second=store.audio.recordAudioSubmission(args);
 assert.equal(first.created,true);assert.equal(second.created,false);assert.equal(first.id,second.id);
 assert.throws(()=>store.audio.recordAudioSubmission({...args,providerCostCeilingUsd:0.5}),e=>e.code==="ELEVENLABS_SUBMISSION_REPLAY");
 db.close();
});

test("SQLite audio journal advances to completed and stores only a private asset reference",()=>{
 const {db,store}=fixture();
 store.audio.recordAudioSubmission({ownerId:"owner-001",projectScopeId:"project-001",provider:"elevenlabs",operation:"speech.generate",requestHash:"c".repeat(64),quoteId:"quote-003",reservationId:"reservation-003",rateCardVersion:"rate-1",providerCostCeilingUsd:0.42,commercialPolicySnapshot:POLICY});
 const result=store.audio.markAudioSubmission({ownerId:"owner-001",requestHash:"c".repeat(64),state:"completed",assetId:"private-asset-001"});
 assert.equal(result.state,"completed");assert.equal(result.outputAssetId,"private-asset-001");
 db.close();
});

test("SQLite dubbing journal requires a provider cost ceiling and commercial policy snapshot",()=>{
 const {db,store}=fixture();
 assert.throws(()=>store.audio.recordDubbingSubmission({ownerId:"owner-001",projectScopeId:"project-001",provider:"elevenlabs",operation:"dubbing.create",requestHash:"d".repeat(64),sourceAssetId:"asset-1",targetLanguage:"fr",sourceAudioSeconds:30,quoteId:"quote-004",reservationId:"reservation-004",rateCardVersion:"rate-1"}),e=>e.code==="ELEVENLABS_COST_CEILING_REQUIRED");
 const result=store.audio.recordDubbingSubmission({ownerId:"owner-001",projectScopeId:"project-001",provider:"elevenlabs",operation:"dubbing.create",requestHash:"d".repeat(64),sourceAssetId:"asset-1",targetLanguage:"fr",sourceAudioSeconds:30,quoteId:"quote-004",reservationId:"reservation-004",rateCardVersion:"rate-1",providerCostCeilingUsd:0.9,commercialPolicySnapshot:{...POLICY,model:"dubbing_v2",operation:"dubbing.create"}});
 assert.equal(result.created,true);
 const task=store.audio.listDubbingTasks({ownerId:"owner-001",projectId:"project-001"})[0];
 assert.equal(task.providerCostCeilingUsd,0.9);assert.equal(task.commercialPolicySnapshot.model,"dubbing_v2");
 db.close();
});
