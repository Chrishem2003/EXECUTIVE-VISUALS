import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresSeasonOtioDependencies } from "../core-postgres-season-otio-dependencies.mjs";

const series={id:"series-1",schemaVersion:1,title:"Northstar",seasons:[{id:"season-1",episodes:[]}]};
function fixture({project=true,role="editor",workspace=series}={}){
 const calls=[];
 const repository={
  async getProject(actorId,projectId){calls.push(["project",actorId,projectId]);return project?{id:projectId}:null;},
  async getProjectAccessRole(actorId,projectId){calls.push(["role",actorId,projectId]);return role;},
  async readWorkspaceDocument(actorId,projectId){calls.push(["workspace",actorId,projectId]);return workspace?{revision:3,document:{seriesProductionPlans:{"series-1":workspace}}}:null;}
 };
 return {dependencies:createCorePostgresSeasonOtioDependencies({repository}),calls};
}

test("trusted source loader reads the canonical project workspace series and selected season",async()=>{
 const {dependencies,calls}=fixture();
 const result=await dependencies.loadAuthoritativeSeason({actorId:"actor-1",projectId:"project-1",seriesId:"series-1",seasonId:"season-1"});
 assert.deepEqual(result,{projectId:"project-1",series});
 assert.deepEqual(calls,[["workspace","actor-1","project-1"]]);
});

test("trusted source loader rejects missing series and seasons",async()=>{
 const missing=fixture({workspace:null});
 assert.equal(await missing.dependencies.loadAuthoritativeSeason({actorId:"actor-1",projectId:"project-1",seriesId:"series-1",seasonId:"season-1"}),null);
 const wrong=fixture({workspace:{...series,seasons:[]}});
 assert.equal(await wrong.dependencies.loadAuthoritativeSeason({actorId:"actor-1",projectId:"project-1",seriesId:"series-1",seasonId:"season-1"}),null);
});

test("only project owners and editors may apply conform changes",async()=>{
 for(const role of ["owner","editor"]){
  const {dependencies}=fixture({role});
  assert.equal(await dependencies.authorizeProject({actorId:"actor-1",projectId:"project-1"}),true);
 }
 for(const role of ["reviewer","viewer",null]){
  const {dependencies}=fixture({role});
  assert.equal(await dependencies.authorizeProject({actorId:"actor-1",projectId:"project-1"}),false);
 }
 const missing=fixture({project:false});
 assert.equal(await missing.dependencies.authorizeProject({actorId:"actor-1",projectId:"project-1"}),false);
});

test("trusted adapters reject malformed identifiers before repository access",async()=>{
 const {dependencies,calls}=fixture();
 await assert.rejects(dependencies.loadAuthoritativeSeason({actorId:" ",projectId:"p",seriesId:"s",seasonId:"x"}),/actorId/);
 assert.equal(calls.length,0);
});
