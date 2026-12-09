import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowTimelineWorkspaceContext} from "../neon-workflow-timeline-workspace-context.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const other="323e4567-e89b-42d3-a456-426614174000";

test("reads the canonical Core PostgreSQL project workspace without mutating it",async()=>{
 const calls=[];
 const document={timelineDocuments:{"timeline-main":{id:"timeline-main",projectId:project,revision:4,tracks:[],markers:[]}}};
 const repository={
  async getProject(actorId,projectId){calls.push(["project",actorId,projectId]);return{id:projectId,ownerId:actorId};},
  async readWorkspaceDocument(actorId,projectId){calls.push(["workspace",actorId,projectId]);return{projectId,revision:12,document};}
 };
 const resolve=createNeonWorkflowTimelineWorkspaceContext({repository});
 const result=await resolve({ownerId:owner,projectId:project});
 assert.equal(result.projectId,project);
 assert.equal(result.revision,12);
 assert.equal(result.document,document);
 assert.deepEqual(calls,[["project",owner,project],["workspace",owner,project]]);
});

test("fails closed when the canonical workspace revision is missing or invalid",async()=>{
 const invalidRevisions=[undefined,null,-1,1.5,Number.MAX_SAFE_INTEGER+1,"12",NaN,Infinity];
 for(const revision of invalidRevisions){
  const repository={
   async getProject(){return{id:project,ownerId:owner};},
   async readWorkspaceDocument(){return{projectId:project,revision,document:{timelineDocuments:{}}};}
  };
  const resolve=createNeonWorkflowTimelineWorkspaceContext({repository});
  assert.equal(await resolve({ownerId:owner,projectId:project}),null,
   `workspace revision ${String(revision)} must not be silently replaced with revision 0`);
 }
});

test("accepts an explicit zero revision but never synthesizes one",async()=>{
 const repository={
  async getProject(){return{id:project,ownerId:owner};},
  async readWorkspaceDocument(){return{projectId:project,revision:0,document:{timelineDocuments:{}}};}
 };
 const resolve=createNeonWorkflowTimelineWorkspaceContext({repository});
 const result=await resolve({ownerId:owner,projectId:project});
 assert.equal(result.revision,0);
});

test("does not read workspace documents for an inaccessible project",async()=>{
 let reads=0;
 const repository={async getProject(){return null;},async readWorkspaceDocument(){reads++;return null;}};
 const resolve=createNeonWorkflowTimelineWorkspaceContext({repository});
 assert.equal(await resolve({ownerId:owner,projectId:other}),null);
 assert.equal(reads,0);
});

test("does not read a workspace when the returned project belongs to another owner",async()=>{
 let workspaceReads=0;
 const repository={
  async getProject(){return{id:project,ownerId:other};},
  async readWorkspaceDocument(){workspaceReads++;return{projectId:project,revision:4,document:{}};}
 };
 const resolve=createNeonWorkflowTimelineWorkspaceContext({repository});
 assert.equal(await resolve({ownerId:owner,projectId:project}),null);
 assert.equal(workspaceReads,0,"foreign-owner workspace must not be read");
});

test("rejects invalid tenant identifiers before database access",async()=>{
 let calls=0;
 const repository={async getProject(){calls++;return null;},async readWorkspaceDocument(){calls++;return null;}};
 const resolve=createNeonWorkflowTimelineWorkspaceContext({repository});
 assert.equal(await resolve({ownerId:"not-a-uuid",projectId:project}),null);
 assert.equal(calls,0);
});

test("requires read-only Core PostgreSQL project repository methods",()=>{
 assert.throws(()=>createNeonWorkflowTimelineWorkspaceContext({}),/Core PostgreSQL project repository/);
 assert.throws(()=>createNeonWorkflowTimelineWorkspaceContext({repository:{getProject(){}}}),/Core PostgreSQL project repository/);
});
