import { createHash,randomUUID } from "node:crypto";
import { listRoutableModelBenchmarkScorecards } from "./model-benchmark-registry.mjs";
import { planVideoEditRoutes } from "./video-edit-route-planner.mjs";

const GENESIS="0".repeat(64);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
const canonical=value=>{
 const visit=(item,depth=0)=>{
  if(depth>12)fail("ROUTING_POLICY_PAYLOAD_DEPTH","Routing policy exceeds the maximum nesting depth.");
  if(item===null||typeof item==="string"||typeof item==="boolean")return item;
  if(typeof item==="number"){if(!Number.isFinite(item))fail("ROUTING_POLICY_NUMBER_INVALID","Routing policy contains a non-finite number.");return item;}
  if(Array.isArray(item)){if(item.length>100)fail("ROUTING_POLICY_ARRAY_LIMIT","Routing policy array exceeds 100 entries.");return item.map(value=>visit(value,depth+1));}
  if(plain(item)){const out={};for(const key of Object.keys(item).sort()){if(["__proto__","prototype","constructor"].includes(key))fail("ROUTING_POLICY_KEY_INVALID","Unsafe routing policy property.");out[key]=visit(item[key],depth+1);}return out;}
  fail("ROUTING_POLICY_PAYLOAD_INVALID","Routing policy must contain JSON-safe values only.");
 };
 return JSON.stringify(visit(value));
};
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
const identifier=(value,label)=>{if(typeof value!=="string"||! /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value.trim()))fail("ROUTING_POLICY_SCOPE_INVALID",label+" must be a stable identifier without spaces.");return value.trim();};
const timestamp=(now,label)=>{const value=now().toISOString(),parsed=Date.parse(value);if(!Number.isFinite(parsed))fail("ROUTING_POLICY_TIMESTAMP_INVALID",label+" must be a valid timestamp.");return new Date(parsed).toISOString();};
function atomic(db,work){db.exec("BEGIN IMMEDIATE");try{const value=work();db.exec("COMMIT");return value;}catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}}
function ensureSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS production_routing_policies(
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  policy_id TEXT NOT NULL,version TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','published','retired')),
  objective TEXT NOT NULL CHECK(objective IN ('cost','quality','latency')),
  allowed_routes_json TEXT,denied_routes_json TEXT NOT NULL,budgets_json TEXT NOT NULL,
  benchmark_scope_json TEXT,notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,created_at TEXT NOT NULL,
  published_by TEXT REFERENCES users(id) ON DELETE RESTRICT,published_at TEXT,
  PRIMARY KEY(owner_id,policy_id,version)
 );
 CREATE INDEX IF NOT EXISTS production_routing_policies_owner_idx
  ON production_routing_policies(owner_id,status,policy_id,version);
 CREATE TABLE IF NOT EXISTS production_routing_policy_events(
  event_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,payload_json TEXT NOT NULL,occurred_at TEXT NOT NULL,
  previous_hash TEXT NOT NULL,event_hash TEXT NOT NULL,UNIQUE(owner_id,sequence)
 );
 CREATE TABLE IF NOT EXISTS production_routing_decisions(
  decision_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  policy_id TEXT NOT NULL,policy_version TEXT NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  request_sha256 TEXT NOT NULL,plan_json TEXT NOT NULL,occurred_at TEXT NOT NULL,
  previous_hash TEXT NOT NULL,event_hash TEXT NOT NULL,sequence INTEGER NOT NULL,
  FOREIGN KEY(owner_id,policy_id,policy_version) REFERENCES production_routing_policies(owner_id,policy_id,version) ON DELETE RESTRICT,
  UNIQUE(owner_id,sequence)
 );
 CREATE INDEX IF NOT EXISTS production_routing_decisions_owner_idx
  ON production_routing_decisions(owner_id,occurred_at DESC);
 CREATE TRIGGER IF NOT EXISTS production_routing_policy_metadata_immutable
 BEFORE UPDATE ON production_routing_policies
 WHEN OLD.owner_id IS NOT NEW.owner_id OR OLD.policy_id IS NOT NEW.policy_id OR OLD.version IS NOT NEW.version OR
  OLD.objective IS NOT NEW.objective OR OLD.allowed_routes_json IS NOT NEW.allowed_routes_json OR
  OLD.denied_routes_json IS NOT NEW.denied_routes_json OR OLD.budgets_json IS NOT NEW.budgets_json OR
  OLD.benchmark_scope_json IS NOT NEW.benchmark_scope_json OR OLD.notes IS NOT NEW.notes OR
  OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at OR
  (OLD.status='published' AND (NEW.status NOT IN ('published','retired') OR NEW.published_by IS NOT OLD.published_by OR NEW.published_at IS NOT OLD.published_at)) OR
  (OLD.status='retired' AND (NEW.status<>'retired' OR NEW.published_by IS NOT OLD.published_by OR NEW.published_at IS NOT OLD.published_at)) OR
  (OLD.status='draft' AND NEW.status NOT IN ('draft','published','retired'))
 BEGIN SELECT RAISE(ABORT,'ROUTING_POLICY_IMMUTABLE'); END;
 CREATE TRIGGER IF NOT EXISTS production_routing_policy_events_no_update
 BEFORE UPDATE ON production_routing_policy_events BEGIN SELECT RAISE(ABORT,'ROUTING_POLICY_EVENTS_APPEND_ONLY'); END;
 CREATE TRIGGER IF NOT EXISTS production_routing_policy_events_no_delete
 BEFORE DELETE ON production_routing_policy_events BEGIN SELECT RAISE(ABORT,'ROUTING_POLICY_EVENTS_APPEND_ONLY'); END;
 CREATE TRIGGER IF NOT EXISTS production_routing_decisions_no_update
 BEFORE UPDATE ON production_routing_decisions BEGIN SELECT RAISE(ABORT,'ROUTING_DECISIONS_APPEND_ONLY'); END;
 CREATE TRIGGER IF NOT EXISTS production_routing_decisions_no_delete
 BEFORE DELETE ON production_routing_decisions BEGIN SELECT RAISE(ABORT,'ROUTING_DECISIONS_APPEND_ONLY'); END;
 `);
}
function appendEvent(db,{ownerId,actorId,eventType,payload,occurredAt}){
 const prior=db.prepare("SELECT sequence,event_hash FROM production_routing_policy_events WHERE owner_id=? ORDER BY sequence DESC LIMIT 1").get(ownerId);
 const sequence=(prior?.sequence||0)+1,eventId=randomUUID(),previousHash=prior?.event_hash||GENESIS;
 const envelope={canonicalizationVersion:1,hashAlgorithm:"SHA-256",eventId,sequence,ownerId,actorId,eventType,occurredAt,payload,previousHash};
 const eventHash=hash(canonical(envelope));
 db.prepare("INSERT INTO production_routing_policy_events(event_id,owner_id,sequence,actor_id,event_type,payload_json,occurred_at,previous_hash,event_hash) VALUES(?,?,?,?,?,?,?,?,?)")
  .run(eventId,ownerId,sequence,actorId,eventType,canonical(payload),occurredAt,previousHash,eventHash);
 return {eventId,sequence,eventHash};
}
function normalizeRoutes(value,label,nullable=false){
 if(nullable&&value===null)return null;
 if(!Array.isArray(value)||value.length>100)fail("ROUTING_POLICY_ROUTES_INVALID",label+" must be an array of at most 100 provider/model routes.");
 const routes=value.map(item=>typeof item==="string"?item.trim():"");
 if(routes.some(item=>!/^[-a-z0-9_.]+\/[-a-z0-9_.]+$/i.test(item))||new Set(routes).size!==routes.length)
  fail("ROUTING_POLICY_ROUTES_INVALID",label+" contains an invalid or duplicate route.");
 return [...routes].sort();
}
function normalizeBudgets(input){
 if(!plain(input))fail("ROUTING_POLICY_BUDGETS_INVALID","Separate image, video and audio budgets are required.");
 const result={};
 for(const modality of ["image","video","audio"]){
  const value=input[modality];
  if(!plain(value)||typeof value.enabled!=="boolean"||
   typeof value.maxPerGenerationUsd!=="number"||!Number.isFinite(value.maxPerGenerationUsd)||value.maxPerGenerationUsd<0.01||value.maxPerGenerationUsd>100000||
   typeof value.monthlySpendLimitUsd!=="number"||!Number.isFinite(value.monthlySpendLimitUsd)||value.monthlySpendLimitUsd<0.01||value.monthlySpendLimitUsd>1000000||value.maxPerGenerationUsd>value.monthlySpendLimitUsd||
   !Number.isSafeInteger(value.maxConcurrentJobs)||value.maxConcurrentJobs<1||value.maxConcurrentJobs>100)
   fail("ROUTING_POLICY_BUDGETS_INVALID",modality+" budget requires enabled, per-generation and monthly USD ceilings, and a 1–100 concurrent-job limit.");
  result[modality]={enabled:value.enabled,maxPerGenerationUsd:Math.round(value.maxPerGenerationUsd*1e6)/1e6,
   monthlySpendLimitUsd:Math.round(value.monthlySpendLimitUsd*1e6)/1e6,maxConcurrentJobs:value.maxConcurrentJobs};
 }
 return result;
}
function normalizeBenchmarkScope(value,objective){
 if(objective==="cost"&&value==null)return null;
 if(!plain(value))fail("ROUTING_POLICY_BENCHMARK_SCOPE_REQUIRED","Quality and latency policies require an exact benchmark scope.");
 return {benchmarkId:identifier(value.benchmarkId,"benchmarkId"),version:identifier(value.version,"benchmark version"),
  taskCategory:identifier(value.taskCategory,"benchmark task category"),taskType:identifier(value.taskType,"benchmark task type")};
}
function rowToPolicy(row){return row?{ownerId:row.owner_id,policyId:row.policy_id,version:row.version,status:row.status,objective:row.objective,
 allowedRoutes:row.allowed_routes_json===null?null:JSON.parse(row.allowed_routes_json),deniedRoutes:JSON.parse(row.denied_routes_json),
 budgets:JSON.parse(row.budgets_json),benchmarkScope:row.benchmark_scope_json?JSON.parse(row.benchmark_scope_json):null,
 notes:row.notes,createdBy:row.created_by,createdAt:row.created_at,publishedBy:row.published_by,publishedAt:row.published_at}:null;}
function appendDecision(db,{ownerId,actorId,policy,request,plan,occurredAt}){
 const prior=db.prepare("SELECT sequence,event_hash FROM production_routing_decisions WHERE owner_id=? ORDER BY sequence DESC LIMIT 1").get(ownerId);
 const sequence=(prior?.sequence||0)+1,decisionId=randomUUID(),previousHash=prior?.event_hash||GENESIS;
 const requestSha256=hash(canonical(request));
 const payload={decisionId,ownerId,actorId,policyId:policy.policyId,policyVersion:policy.version,requestSha256,
  plan:{routeDecision:plan.routeDecision,selectedRoute:plan.selectedRoute,
   summary:plan.summary},occurredAt,previousHash,sequence};
 const eventHash=hash(canonical(payload));
 db.prepare("INSERT INTO production_routing_decisions(decision_id,owner_id,policy_id,policy_version,actor_id,request_sha256,plan_json,occurred_at,previous_hash,event_hash,sequence) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
  .run(decisionId,ownerId,policy.policyId,policy.version,actorId,requestSha256,canonical({request,plan}),occurredAt,previousHash,eventHash,sequence);
 return {decisionId,sequence,eventHash,requestSha256,occurredAt};
}

export function initializeProductionRoutingPolicyRegistry(db){
 if(!db||typeof db.exec!=="function"||typeof db.prepare!=="function")fail("ROUTING_POLICY_DATABASE_REQUIRED","A database connection is required.");
 ensureSchema(db);return {ready:true,storage:"sqlite",versionedPolicies:true,appendOnlyDecisionHistory:true};
}
export function createProductionRoutingPolicy(db,{ownerId,actorId,policyId,version,objective="cost",allowedRoutes=null,deniedRoutes=[],budgets,benchmarkScope=null,notes="",now=()=>new Date()}={}){
 ensureSchema(db);
 const id=identifier(policyId,"policyId"),v=identifier(version,"version");
 if(!["cost","quality","latency"].includes(objective))fail("ROUTING_POLICY_OBJECTIVE_INVALID","Objective must be cost, quality or latency.");
 if(typeof notes!=="string"||notes.length>2000)fail("ROUTING_POLICY_NOTES_INVALID","Policy notes must be text no longer than 2,000 characters.");
 const allow=normalizeRoutes(allowedRoutes,"allowedRoutes",true),deny=normalizeRoutes(deniedRoutes,"deniedRoutes");
 if(allow&&deny.some(route=>allow.includes(route)))fail("ROUTING_POLICY_CONFLICTING_ROUTES","A route cannot appear in both allowlist and denylist.");
 const normalizedBudgets=normalizeBudgets(budgets),scope=normalizeBenchmarkScope(benchmarkScope,objective);
 if(objective!=="cost"&&!normalizedBudgets.video.enabled)fail("ROUTING_POLICY_VIDEO_DISABLED","Benchmark-driven video policies require video to be enabled.");
 const at=timestamp(now,"createdAt");
 return atomic(db,()=>{
  if(!db.prepare("SELECT id FROM users WHERE id=?").get(ownerId)||!db.prepare("SELECT id FROM users WHERE id=?").get(actorId))
   fail("ROUTING_POLICY_ACTOR_INVALID","Owner and actor must be registered users.");
  const existing=db.prepare("SELECT 1 FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v);
  if(existing)fail("ROUTING_POLICY_VERSION_EXISTS","Policy versions are immutable and cannot be overwritten.");
  db.prepare("INSERT INTO production_routing_policies(owner_id,policy_id,version,status,objective,allowed_routes_json,denied_routes_json,budgets_json,benchmark_scope_json,notes,created_by,created_at) VALUES(?,?,?,'draft',?,?,?,?,?,?,?,?)")
   .run(ownerId,id,v,objective,allow===null?null:canonical(allow),canonical(deny),canonical(normalizedBudgets),scope?canonical(scope):null,notes,actorId,at);
  appendEvent(db,{ownerId,actorId,eventType:"routing_policy.created",payload:{policyId:id,version:v,objective,allowedRoutes:allow,deniedRoutes:deny,budgets:normalizedBudgets,benchmarkScope:scope},occurredAt:at});
  return rowToPolicy(db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v));
 });
}
export function publishProductionRoutingPolicy(db,{ownerId,actorId,policyId,version,now=()=>new Date()}={}){
 ensureSchema(db);const id=identifier(policyId,"policyId"),v=identifier(version,"version"),at=timestamp(now,"publishedAt");
 return atomic(db,()=>{
  const row=db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v);
  if(!row)fail("ROUTING_POLICY_NOT_FOUND","Routing policy was not found in this owner scope.");
  if(row.status!=="draft")fail("ROUTING_POLICY_FINAL","Only draft routing policies can be published.");
  if(!db.prepare("SELECT id FROM users WHERE id=?").get(actorId))fail("ROUTING_POLICY_ACTOR_INVALID","Publisher must be a registered user.");
  db.prepare("UPDATE production_routing_policies SET status='published',published_by=?,published_at=? WHERE owner_id=? AND policy_id=? AND version=? AND status='draft'")
   .run(actorId,at,ownerId,id,v);
  appendEvent(db,{ownerId,actorId,eventType:"routing_policy.published",payload:{policyId:id,version:v},occurredAt:at});
  return rowToPolicy(db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v));
 });
}
export function retireProductionRoutingPolicy(db,{ownerId,actorId,policyId,version,now=()=>new Date()}={}){
 ensureSchema(db);const id=identifier(policyId,"policyId"),v=identifier(version,"version"),at=timestamp(now,"retiredAt");
 return atomic(db,()=>{
  const row=db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v);
  if(!row)fail("ROUTING_POLICY_NOT_FOUND","Routing policy was not found in this owner scope.");
  if(row.status!=="published")fail("ROUTING_POLICY_FINAL","Only published policies can be retired.");
  if(!db.prepare("SELECT id FROM users WHERE id=?").get(actorId))fail("ROUTING_POLICY_ACTOR_INVALID","Retiring actor must be a registered user.");
  db.prepare("UPDATE production_routing_policies SET status='retired' WHERE owner_id=? AND policy_id=? AND version=?").run(ownerId,id,v);
  appendEvent(db,{ownerId,actorId,eventType:"routing_policy.retired",payload:{policyId:id,version:v},occurredAt:at});
  return rowToPolicy(db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v));
 });
}
export function getProductionRoutingPolicy(db,{ownerId,policyId,version}={}){
 ensureSchema(db);const id=identifier(policyId,"policyId"),v=identifier(version,"version");
 return rowToPolicy(db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND policy_id=? AND version=?").get(ownerId,id,v));
}
export function listProductionRoutingPolicies(db,{ownerId,status=null,limit=100}={}){
 ensureSchema(db);if(!Number.isSafeInteger(limit)||limit<1||limit>500)fail("ROUTING_POLICY_LIMIT_INVALID","List limit must be between 1 and 500.");
 if(status!==null&&!["draft","published","retired"].includes(status))fail("ROUTING_POLICY_FILTER_INVALID","Policy status filter is invalid.");
 const rows=status===null?db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? ORDER BY created_at DESC,policy_id,version LIMIT ?").all(ownerId,limit):
  db.prepare("SELECT * FROM production_routing_policies WHERE owner_id=? AND status=? ORDER BY created_at DESC,policy_id,version LIMIT ?").all(ownerId,status,limit);
 return rows.map(rowToPolicy);
}
export function planVideoEditWithProductionPolicy(db,{ownerId,actorId,policyId,version,request={},now=()=>new Date()}={}){
 ensureSchema(db);const policy=getProductionRoutingPolicy(db,{ownerId,policyId,version});
 if(!policy||policy.status!=="published")fail("ROUTING_POLICY_NOT_PUBLISHED","Only an exact published policy version can plan production routes.");
 if(!db.prepare("SELECT id FROM users WHERE id=?").get(actorId))fail("ROUTING_POLICY_ACTOR_INVALID","Planning actor must be a registered user.");
 if(!plain(request))fail("ROUTING_POLICY_REQUEST_INVALID","A plain video-edit planning request is required.");
 if(!policy.budgets.video.enabled)fail("ROUTING_POLICY_MODALITY_DISABLED","Video generation is disabled by this production policy.");
 const requestedCap=request.maxEstimatedUsd;
 if(requestedCap!==undefined&&(typeof requestedCap!=="number"||!Number.isFinite(requestedCap)||requestedCap<=0))
  fail("ROUTING_POLICY_REQUEST_INVALID","A caller-supplied estimate ceiling must be a positive finite number.");
 const maxEstimatedUsd=Math.min(policy.budgets.video.maxPerGenerationUsd,requestedCap??policy.budgets.video.maxPerGenerationUsd);
 let benchmarkScorecards=[];
 if(policy.objective!=="cost"){
  const scope=policy.benchmarkScope;
  benchmarkScorecards=listRoutableModelBenchmarkScorecards(db,{ownerId,benchmarkId:scope.benchmarkId,version:scope.version,taskCategory:scope.taskCategory,taskType:scope.taskType,now});
 }
 const requestFields=["sourceDurationSeconds","resolution","operation","referenceImageCount","referenceVideoSeconds","includeAudio","pricingDate"];
 const safeRequest=Object.fromEntries(requestFields.filter(key=>request[key]!==undefined).map(key=>[key,request[key]]));
 const plan=planVideoEditRoutes({...safeRequest,maxEstimatedUsd,allowedRoutes:policy.allowedRoutes,deniedRoutes:policy.deniedRoutes,
  optimizeFor:policy.objective,benchmarkScorecards,...(policy.benchmarkScope?{benchmarkId:policy.benchmarkScope.benchmarkId,benchmarkVersion:policy.benchmarkScope.version,
   benchmarkTaskCategory:policy.benchmarkScope.taskCategory,benchmarkTaskType:policy.benchmarkScope.taskType}:{})});
 const at=timestamp(now,"decisionAt");
 const audit=atomic(db,()=>appendDecision(db,{ownerId,actorId,policy,request:{...safeRequest,maxEstimatedUsd},plan,occurredAt:at}));
 return Object.freeze({policy:{policyId:policy.policyId,version:policy.version,objective:policy.objective},plan,audit,
  budgetGuard:{modality:"video",enabled:true,perGenerationCeilingUsd:policy.budgets.video.maxPerGenerationUsd,
   requestedCeilingUsd:requestedCap??null,appliedCeilingUsd:maxEstimatedUsd,monthlyLimitConfiguredUsd:policy.budgets.video.monthlySpendLimitUsd,
   monthlySpendEnforced:false,concurrencyLimitConfigured:policy.budgets.video.maxConcurrentJobs,concurrencyEnforced:false},
  executionAllowed:false,providerRequestsSubmitted:false,creditsReserved:false});
}
export function listProductionRoutingDecisions(db,{ownerId,limit=100}={}){
 ensureSchema(db);if(!Number.isSafeInteger(limit)||limit<1||limit>500)fail("ROUTING_POLICY_LIMIT_INVALID","Decision limit must be between 1 and 500.");
 return db.prepare("SELECT decision_id,owner_id,policy_id,policy_version,actor_id,request_sha256,plan_json,occurred_at,previous_hash,event_hash,sequence FROM production_routing_decisions WHERE owner_id=? ORDER BY sequence DESC LIMIT ?")
  .all(ownerId,limit).map(row=>({decisionId:row.decision_id,ownerId:row.owner_id,policyId:row.policy_id,policyVersion:row.policy_version,
   actorId:row.actor_id,requestSha256:row.request_sha256,record:JSON.parse(row.plan_json),occurredAt:row.occurred_at,
   previousHash:row.previous_hash,eventHash:row.event_hash,sequence:row.sequence}));
}
export function listProductionRoutingPolicyEvents(db,{ownerId,limit=500}={}){
 ensureSchema(db);if(!Number.isSafeInteger(limit)||limit<1||limit>5000)fail("ROUTING_POLICY_LIMIT_INVALID","Event limit must be between 1 and 5,000.");
 return db.prepare("SELECT event_id,owner_id,sequence,actor_id,event_type,payload_json,occurred_at,previous_hash,event_hash FROM production_routing_policy_events WHERE owner_id=? ORDER BY sequence ASC LIMIT ?")
  .all(ownerId,limit).map(row=>({eventId:row.event_id,ownerId:row.owner_id,sequence:row.sequence,actorId:row.actor_id,eventType:row.event_type,
   payload:JSON.parse(row.payload_json),occurredAt:row.occurred_at,previousHash:row.previous_hash,eventHash:row.event_hash}));
}
export function verifyProductionRoutingPolicyEventChain(db,{ownerId,expectedHead=null}={}){
 ensureSchema(db);const rows=db.prepare("SELECT * FROM production_routing_policy_events WHERE owner_id=? ORDER BY sequence ASC").all(ownerId);
 let previous=GENESIS,sequence=1,firstBroken=null;
 for(const row of rows){
  const envelope={canonicalizationVersion:1,hashAlgorithm:"SHA-256",eventId:row.event_id,sequence:row.sequence,ownerId:row.owner_id,
   actorId:row.actor_id,eventType:row.event_type,occurredAt:row.occurred_at,payload:JSON.parse(row.payload_json),previousHash:row.previous_hash};
  const digest=hash(canonical(envelope));
  if(row.sequence!==sequence){firstBroken={sequence,reason:"sequence_gap"};break;}
  if(row.previous_hash!==previous){firstBroken={sequence,reason:"previous_hash_mismatch"};break;}
  if(row.event_hash!==digest){firstBroken={sequence,reason:"event_hash_mismatch"};break;}
  previous=row.event_hash;sequence++;
 }
 if(!firstBroken&&expectedHead&&previous!==expectedHead)firstBroken={sequence:sequence-1,reason:"trusted_head_mismatch"};
 return {valid:!firstBroken,verifiedCount:sequence-1,headSequence:sequence-1,headHash:previous,firstBroken,
  limitations:["A trusted independently retained checkpoint is required to detect complete-history replacement.","API authentication and owner authorization remain the caller's responsibility."]};
}

export function verifyProductionRoutingDecisionChain(db,{ownerId,expectedHead=null}={}){
 ensureSchema(db);const total=db.prepare("SELECT COUNT(*) AS count FROM production_routing_decisions WHERE owner_id=?").get(ownerId)?.count||0;
 if(total>10000)fail("ROUTING_DECISION_CHAIN_LIMIT_EXCEEDED","Decision history exceeds the 10,000-record verification limit; use a checkpointed verifier.");
 const rows=db.prepare("SELECT * FROM production_routing_decisions WHERE owner_id=? ORDER BY sequence ASC").all(ownerId);
 let previous=GENESIS,sequence=1,firstBroken=null;
 for(const row of rows){
  const record=JSON.parse(row.plan_json);
  if(hash(canonical(record.request))!==row.request_sha256){firstBroken={sequence,reason:"request_hash_mismatch"};break;}
  const envelope={decisionId:row.decision_id,ownerId:row.owner_id,actorId:row.actor_id,
   policyId:row.policy_id,policyVersion:row.policy_version,requestSha256:row.request_sha256,
   plan:{routeDecision:record.plan.routeDecision,selectedRoute:record.plan.selectedRoute,summary:record.plan.summary},
   occurredAt:row.occurred_at,previousHash:row.previous_hash,sequence:row.sequence};
  const digest=hash(canonical(envelope));
  if(row.sequence!==sequence){firstBroken={sequence,reason:"sequence_gap"};break;}
  if(row.previous_hash!==previous){firstBroken={sequence,reason:"previous_hash_mismatch"};break;}
  if(row.event_hash!==digest){firstBroken={sequence,reason:"event_hash_mismatch"};break;}
  previous=row.event_hash;sequence++;
 }
 if(!firstBroken&&expectedHead&&previous!==expectedHead)firstBroken={sequence:sequence-1,reason:"trusted_head_mismatch"};
 return {valid:!firstBroken,verifiedCount:sequence-1,headSequence:sequence-1,headHash:previous,firstBroken,
  limitations:["A trusted independently retained checkpoint is required to detect complete-history replacement.","API authentication and owner authorization remain the caller's responsibility."]};
}
