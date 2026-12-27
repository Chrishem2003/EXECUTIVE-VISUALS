import test from "node:test";
import assert from "node:assert/strict";
import { createAgencyProductionCostPanel, buildAgencyProductionCostCsv } from "../../src/platform/agency-production-cost-panel.ts";

test("agency production cost panel calls the owner-scoped project report endpoint",async()=>{
 const projectId="11111111-1111-4111-8111-111111111111";let requestPath="";
 const report={projectId,periodStart:"2026-12-01",periodEnd:"2026-12-27",generatedAt:"2026-12-27T08:00:00.000Z",
  byProviderModel:[{provider:"<script>alert(1)</script>",model:"model-x",operation:"video",currency:"USD",costBasis:"provider-reported",eventCount:2,failedCount:1,succeededCount:1,knownCostMinor:1250}],
  byCurrencyAndEvidence:[{currency:"USD",costBasis:"provider-reported",eventCount:2,knownCostMinor:1250,unpricedEvents:0}],
  memberUsage:[{memberId:"member-1",generationCount:2,reservedCredits:50,settledCredits:40,openReservations:1,releasedReservations:0}],
  settledVideoGeneration:{byProviderModel:[{provider:"video-provider",model:"v1",currency:"USD",settlementCount:1,reservedAmount:2,actualAmount:1.5,unusedReservationAmount:.5}]},
  limitations:["Provider reported costs are not invoice confirmed."]};
 const panel=createAgencyProductionCostPanel(async(path)=>{requestPath=path;return{report};},()=>projectId);
 await panel.load(projectId);await panel.refresh();
 assert.match(requestPath,/^\/api\/cloud\/projects\/11111111-1111-4111-8111-111111111111\/production-cost-report\?/);
 assert.match(requestPath,/periodStart=\d{4}-\d{2}-\d{2}/);
 assert.doesNotMatch(requestPath,/ownerId|owner_id/);
 const html=panel.render();
 assert.match(html,/Production cost intelligence/);
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.doesNotMatch(html,/<script>alert\(1\)<\/script>/);
 assert.match(html,/Settled video-generation ledger/);
 assert.match(html,/Team credit activity/);
 assert.match(html,/Known cost \(minor units\)/);
});

test("agency production cost panel hides the report when no project is selected",()=>{
 const panel=createAgencyProductionCostPanel(async()=>({report:{}}),()=> "");
 assert.equal(panel.render(),"");
});

test("production cost CSV preserves evidence sections and neutralizes spreadsheet formulas",()=>{
 const report={projectId:"project-1",periodStart:"2026-12-01",periodEnd:"2026-12-27",generatedAt:"2026-12-27T08:00:00.000Z",
  byProviderModel:[{provider:"=HYPERLINK(\"https://bad.example\")",model:"model-a",operation:"video",currency:"USD",costBasis:"provider-reported",eventCount:1,knownCostMinor:null,unpricedEvents:1}],
  byCurrencyAndEvidence:[],memberUsage:[],settledVideoGeneration:{byProviderModel:[]},limitations:["Provider costs are not invoice-confirmed."]};
 const csv=buildAgencyProductionCostCsv(report);
 assert.ok(csv.charCodeAt(0)===0xFEFF);
 assert.match(csv,/"'=HYPERLINK\(""https:\/\/bad\.example""\)"/);
 assert.match(csv,/Provider\/model usage/);
 assert.match(csv,/Evidence limitations/);
 assert.doesNotMatch(csv,/Known cost.*0/);
});
