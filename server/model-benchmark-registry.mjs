import { buildModelBenchmarkScorecard } from "./model-benchmark-scorecard.mjs";
import { createHash,randomUUID } from "node:crypto";

const GENESIS="0".repeat(64);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const clean=(value,max=160)=>typeof value==="string"?value.trim().replace(/\\s+/g," ").slice(0,max):"";
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
function normalize(value,depth=0){
 if(depth>16)fail("BENCHMARK_REGISTRY_PAYLOAD_DEPTH","Benchmark evidence exceeds the maximum nesting depth.");
 if(value===null||typeof value==="string"||typeof value==="boolean")return value;
 if(typeof value==="number"){if(!Number.isFinite(value))fail("BENCHMARK_REGISTRY_NUMBER_INVALID","Benchmark evidence contains a non-finite number.");return value;}
 if(Array.isArray(value)){if(value.length>10000)fail("BENCHMARK_REGISTRY_ARRAY_LIMIT","Benchmark evidence array exceeds 10,000 entries.");return value.map(item=>normalize(item,depth+1));}
 if(plain(value)){
  const keys=Object.keys(value);if(keys.length>200)fail("BENCHMARK_REGISTRY_OBJECT_LIMIT","Benchmark evidence object exceeds 200 properties.");
  const out={};for(const key of keys.sort()){if(["__proto__","prototype","constructor"].includes(key))fail("BENCHMARK_REGISTRY_KEY_INVALID","Unsafe benchmark evidence property.");out[key]=normalize(value[key],depth+1);}return out;
 }
 fail("BENCHMARK_REGISTRY_PAYLOAD_INVALID","Benchmark evidence must contain JSON-safe values only.");
}
export function canonicalBenchmarkRegistryJson(value){return JSON.stringify(normalize(value));}
function atomic(db,work){
 db.exec("BEGIN IMMEDIATE");
 try{const result=work();db.exec("COMMIT");return result;}
 catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
}
function iso(value,label){
 const parsed=Date.parse(value);
 if(typeof value!=="string"||!Number.isFinite(parsed))fail("BENCHMARK_REGISTRY_TIMESTAMP_INVALID",label+" must be a valid ISO-8601 timestamp.");
 return new Date(parsed).toISOString();
}
function ensureSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS model_benchmark_definitions(
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  benchmark_id TEXT NOT NULL,version TEXT NOT NULL,task_category TEXT NOT NULL,task_type TEXT NOT NULL,
  rubric_version TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','published','retired')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,published_by TEXT REFERENCES users(id) ON DELETE RESTRICT,published_at TEXT,
  PRIMARY KEY(owner_id,benchmark_id,version,task_category,task_type)
 );
 CREATE TABLE IF NOT EXISTS model_benchmark_scorecards(
  id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  benchmark_id TEXT NOT NULL,benchmark_version TEXT NOT NULL,task_category TEXT NOT NULL,task_type TEXT NOT NULL,
  provider TEXT NOT NULL,model TEXT NOT NULL,submitted_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL,payload_json TEXT NOT NULL,payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending_review','approved','rejected','superseded')),
  submitted_at TEXT NOT NULL,expires_at TEXT NOT NULL,reviewed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TEXT,review_note TEXT,
  UNIQUE(owner_id,submitted_by,idempotency_key),
  FOREIGN KEY(owner_id,benchmark_id,benchmark_version,task_category,task_type)
   REFERENCES model_benchmark_definitions(owner_id,benchmark_id,version,task_category,task_type) ON DELETE RESTRICT
 );
 CREATE INDEX IF NOT EXISTS model_benchmark_scorecards_scope_idx
  ON model_benchmark_scorecards(owner_id,benchmark_id,benchmark_version,task_category,task_type,provider,model,status,submitted_at DESC);
 CREATE UNIQUE INDEX IF NOT EXISTS model_benchmark_scorecards_one_approved_idx
  ON model_benchmark_scorecards(owner_id,benchmark_id,benchmark_version,task_category,task_type,provider,model)
  WHERE status='approved';
 CREATE TABLE IF NOT EXISTS model_benchmark_registry_events(
  event_id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,payload_json TEXT NOT NULL,occurred_at TEXT NOT NULL,
  previous_hash TEXT NOT NULL,event_hash TEXT NOT NULL,
  UNIQUE(owner_id,sequence)
 );
 CREATE INDEX IF NOT EXISTS model_benchmark_registry_events_owner_idx
  ON model_benchmark_registry_events(owner_id,sequence);
 CREATE TRIGGER IF NOT EXISTS model_benchmark_definitions_metadata_immutable
 BEFORE UPDATE ON model_benchmark_definitions
 WHEN OLD.owner_id IS NOT NEW.owner_id OR OLD.benchmark_id IS NOT NEW.benchmark_id OR
  OLD.version IS NOT NEW.version OR OLD.task_category IS NOT NEW.task_category OR
  OLD.task_type IS NOT NEW.task_type OR OLD.rubric_version IS NOT NEW.rubric_version OR
  OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at OR
  (OLD.status='published' AND NEW.status NOT IN ('published','retired')) OR
  (OLD.status='retired' AND NEW.status<>'retired') OR
  (OLD.status='draft' AND NEW.status NOT IN ('draft','published','retired'))
 BEGIN SELECT RAISE(ABORT,'BENCHMARK_DEFINITION_IMMUTABLE'); END;
 CREATE TRIGGER IF NOT EXISTS model_benchmark_scorecards_payload_immutable
 BEFORE UPDATE ON model_benchmark_scorecards
 WHEN OLD.id IS NOT NEW.id OR OLD.owner_id IS NOT NEW.owner_id OR
  OLD.benchmark_id IS NOT NEW.benchmark_id OR OLD.benchmark_version IS NOT NEW.benchmark_version OR
  OLD.task_category IS NOT NEW.task_category OR OLD.task_type IS NOT NEW.task_type OR
  OLD.provider IS NOT NEW.provider OR OLD.model IS NOT NEW.model OR
  OLD.submitted_by IS NOT NEW.submitted_by OR OLD.idempotency_key IS NOT NEW.idempotency_key OR
  OLD.payload_json IS NOT NEW.payload_json OR OLD.payload_sha256 IS NOT NEW.payload_sha256 OR
  OLD.submitted_at IS NOT NEW.submitted_at OR OLD.expires_at IS NOT NEW.expires_at OR
  NOT ((OLD.status='pending_review' AND NEW.status IN ('approved','rejected')) OR
       (OLD.status='approved' AND NEW.status='superseded'))
 BEGIN SELECT RAISE(ABORT,'BENCHMARK_SCORECARD_IMMUTABLE'); END;
 CREATE TRIGGER IF NOT EXISTS model_benchmark_scorecards_no_delete
 BEFORE DELETE ON model_benchmark_scorecards BEGIN SELECT RAISE(ABORT,'BENCHMARK_SCORECARD_APPEND_ONLY'); END;
 CREATE TRIGGER IF NOT EXISTS model_benchmark_registry_events_no_update
 BEFORE UPDATE ON model_benchmark_registry_events BEGIN SELECT RAISE(ABORT,'BENCHMARK_REGISTRY_EVENTS_APPEND_ONLY'); END;
 CREATE TRIGGER IF NOT EXISTS model_benchmark_registry_events_no_delete
 BEFORE DELETE ON model_benchmark_registry_events BEGIN SELECT RAISE(ABORT,'BENCHMARK_REGISTRY_EVENTS_APPEND_ONLY'); END;
 `);
}
function appendEvent(db,{ownerId,actorId,eventType,payload,occurredAt}){
 const prior=db.prepare("SELECT sequence,event_hash FROM model_benchmark_registry_events WHERE owner_id=? ORDER BY sequence DESC LIMIT 1").get(ownerId);
 const sequence=(prior?.sequence||0)+1,previousHash=prior?.event_hash||GENESIS,eventId=randomUUID();
 const envelope={canonicalizationVersion:1,hashAlgorithm:"SHA-256",eventId,sequence,ownerId,actorId,eventType,occurredAt,payload:normalize(payload),previousHash};
 const eventHash=createHash("sha256").update(canonicalBenchmarkRegistryJson(envelope),"utf8").digest("hex");
 db.prepare("INSERT INTO model_benchmark_registry_events(event_id,owner_id,sequence,actor_id,event_type,payload_json,occurred_at,previous_hash,event_hash) VALUES(?,?,?,?,?,?,?,?,?)")
  .run(eventId,ownerId,sequence,actorId,eventType,JSON.stringify(envelope.payload),occurredAt,previousHash,eventHash);
 return {eventId,sequence,eventHash};
}
function definitionRow(row){return row?{ownerId:row.owner_id,benchmarkId:row.benchmark_id,version:row.version,taskCategory:row.task_category,taskType:row.task_type,rubricVersion:row.rubric_version,status:row.status,createdBy:row.created_by,createdAt:row.created_at,publishedBy:row.published_by,publishedAt:row.published_at}:null;}
function scorecardRow(row){return row?{id:row.id,ownerId:row.owner_id,benchmark:{id:row.benchmark_id,version:row.benchmark_version,taskCategory:row.task_category,taskType:row.task_type},subject:{provider:row.provider,model:row.model},status:row.status,submittedBy:row.submitted_by,submittedAt:row.submitted_at,expiresAt:row.expires_at,payloadSha256:row.payload_sha256,reviewedBy:row.reviewed_by,reviewedAt:row.reviewed_at,reviewNote:row.review_note,payload:JSON.parse(row.payload_json)}:null;}
function scope(input){
 const fields={benchmarkId:clean(input.benchmarkId),version:clean(input.version),taskCategory:clean(input.taskCategory),taskType:clean(input.taskType)};
 for(const [key,value] of Object.entries(fields))if(!value)fail("BENCHMARK_REGISTRY_SCOPE_INVALID",key+" is required.");
 for(const [key,value] of Object.entries(fields)){
  if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value))
   fail("BENCHMARK_REGISTRY_SCOPE_INVALID",key+" must be a stable identifier without spaces.");
 }
 return fields;
}
function validateScorecard(payload,fields,provider,model){
 if(!plain(payload)||payload.schemaVersion!==1)fail("BENCHMARK_REGISTRY_SCORECARD_INVALID","Only benchmark scorecard schema version 1 is accepted.");
 const b=payload.benchmark||{},s=payload.subject||{},sample=payload.sample||{},quality=payload.quality||{},economics=payload.economics||{},latency=payload.latency||{},ready=payload.routingReadiness||{};
 if(b.id!==fields.benchmarkId||b.version!==fields.version||b.taskCategory!==fields.taskCategory||b.taskType!==fields.taskType)
  fail("BENCHMARK_REGISTRY_SCOPE_MISMATCH","Scorecard benchmark identity does not match the submitted registry scope.");
 if(s.provider!==provider||s.model!==model)fail("BENCHMARK_REGISTRY_SUBJECT_MISMATCH","Scorecard provider/model does not match its registry subject.");
 if(!Number.isSafeInteger(sample.attemptCount)||sample.attemptCount<20||typeof sample.usableRate!=="number"||sample.usableRate<0||sample.usableRate>1||
  !Number.isFinite(quality.meanComposite)||quality.meanComposite<1||quality.meanComposite>5||quality.reviewMethod!=="versioned-human-review"||
  !Number.isFinite(latency.p95)||latency.p95<1||latency.p95>86400000||
  !Number.isFinite(economics.costPerUsableOutputUsd)||economics.costPerUsableOutputUsd<0||
  economics.costEvidenceComplete!==true||ready.eligible!==true||ready.qualityObjectiveReady!==true||ready.latencyObjectiveReady!==true)
  fail("BENCHMARK_REGISTRY_SCORECARD_NOT_READY","A routable scorecard needs at least 20 attempts, versioned human reviews, complete verified costs and complete quality/latency evidence.");
 let recomputed;
 try{
  recomputed=buildModelBenchmarkScorecard({
   benchmarkId:b.id,benchmarkVersion:b.version,taskCategory:b.taskCategory,taskType:b.taskType,
   provider:s.provider,model:s.model,rubricVersion:b.rubricVersion,attempts:payload.attempts,minSampleSize:20
  });
 }catch(error){
  fail("BENCHMARK_REGISTRY_EVIDENCE_RECOMPUTE_FAILED","Scorecard attempts could not be independently re-aggregated: "+(error?.code||"invalid_evidence"));
 }
 const digest=canonicalBenchmarkRegistryJson(payload);
 if(canonicalBenchmarkRegistryJson(recomputed)!==digest)
  fail("BENCHMARK_REGISTRY_AGGREGATE_MISMATCH","Submitted scorecard metrics do not match an independent recomputation of its attempts.");
 if(Buffer.byteLength(digest,"utf8")>2_000_000)fail("BENCHMARK_REGISTRY_SCORECARD_TOO_LARGE","A scorecard payload cannot exceed 2 MB.");
 return digest;
}

/** Creates the SQLite registry tables and append-only integrity triggers. */
export function initializeModelBenchmarkRegistry(db){ensureSchema(db);return Object.freeze({ready:true,storage:"sqlite",appendOnlyEvents:true});}

export function createModelBenchmarkDefinition(db,{ownerId,actorId=ownerId,benchmarkId,version,taskCategory,taskType,rubricVersion,now=()=>new Date()}={}){
 ensureSchema(db);
 if(!clean(ownerId)||!clean(actorId))fail("BENCHMARK_REGISTRY_ACTOR_REQUIRED","Owner and actor identities are required.");
 const fields=scope({benchmarkId,version,taskCategory,taskType}),rubric=clean(rubricVersion,80);
 if(!rubric)fail("BENCHMARK_REGISTRY_RUBRIC_REQUIRED","A rubric version is required.");
 const at=iso(now().toISOString(),"createdAt");
 return atomic(db,()=>{
  db.prepare("INSERT INTO model_benchmark_definitions(owner_id,benchmark_id,version,task_category,task_type,rubric_version,status,created_by,created_at) VALUES(?,?,?,?,?,?,'draft',?,?)")
   .run(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType,rubric,actorId,at);
  appendEvent(db,{ownerId,actorId,eventType:"benchmark.created",payload:{...fields,rubricVersion:rubric},occurredAt:at});
  return definitionRow(db.prepare("SELECT * FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?").get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType));
 });
}

export function listModelBenchmarkDefinitions(db,{ownerId,benchmarkId=null,status=null,limit=100}={}){
 ensureSchema(db);
 if(!clean(ownerId))fail("BENCHMARK_REGISTRY_OWNER_REQUIRED","Owner scope is required.");
 if(!Number.isSafeInteger(limit)||limit<1||limit>500)fail("BENCHMARK_REGISTRY_LIMIT_INVALID","List limit must be between 1 and 500.");
 const clauses=["owner_id=?"],values=[ownerId];
 if(benchmarkId!==null){const id=clean(benchmarkId);if(!id)fail("BENCHMARK_REGISTRY_FILTER_INVALID","Benchmark ID filter cannot be blank.");clauses.push("benchmark_id=?");values.push(id);}
 if(status!==null){if(!["draft","published","retired"].includes(status))fail("BENCHMARK_REGISTRY_FILTER_INVALID","Benchmark status filter is invalid.");clauses.push("status=?");values.push(status);}
 return db.prepare("SELECT * FROM model_benchmark_definitions WHERE "+clauses.join(" AND ")+" ORDER BY created_at DESC,benchmark_id,version LIMIT ?")
  .all(...values,limit).map(definitionRow);
}

export function publishModelBenchmarkDefinition(db,{ownerId,actorId,benchmarkId,version,taskCategory,taskType,now=()=>new Date()}={}){
 ensureSchema(db);const fields=scope({benchmarkId,version,taskCategory,taskType});
 const at=iso(now().toISOString(),"publishedAt");
 return atomic(db,()=>{
  const row=db.prepare("SELECT * FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?").get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType);
  if(!row)fail("BENCHMARK_REGISTRY_DEFINITION_NOT_FOUND","Benchmark definition was not found in this owner scope.");
  if(row.status!=="draft")fail("BENCHMARK_REGISTRY_DEFINITION_FINAL","Only a draft benchmark definition can be published.");
  db.prepare("UPDATE model_benchmark_definitions SET status='published',published_by=?,published_at=? WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?")
   .run(actorId,at,ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType);
  appendEvent(db,{ownerId,actorId,eventType:"benchmark.published",payload:fields,occurredAt:at});
  return definitionRow(db.prepare("SELECT * FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?").get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType));
 });
}

export function retireModelBenchmarkDefinition(db,{ownerId,actorId,benchmarkId,version,taskCategory,taskType,now=()=>new Date()}={}){
 ensureSchema(db);const fields=scope({benchmarkId,version,taskCategory,taskType});
 const at=iso(now().toISOString(),"retiredAt");
 return atomic(db,()=>{
  const row=db.prepare("SELECT * FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?")
   .get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType);
  if(!row)fail("BENCHMARK_REGISTRY_DEFINITION_NOT_FOUND","Benchmark definition was not found in this owner scope.");
  if(row.status!=="published")fail("BENCHMARK_REGISTRY_DEFINITION_FINAL","Only a published benchmark definition can be retired.");
  db.prepare("UPDATE model_benchmark_definitions SET status='retired' WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?")
   .run(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType);
  appendEvent(db,{ownerId,actorId,eventType:"benchmark.retired",payload:fields,occurredAt:at});
  return definitionRow(db.prepare("SELECT * FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?")
   .get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType));
 });
}

export function submitModelBenchmarkScorecard(db,{ownerId,actorId,benchmarkId,version,taskCategory,taskType,provider,model,idempotencyKey,payload,freshnessDays=30,now=()=>new Date()}={}){
 ensureSchema(db);const fields=scope({benchmarkId,version,taskCategory,taskType}),p=clean(provider,120),m=clean(model,120),key=clean(idempotencyKey,160);
 if(!p||!m||!/^[-a-z0-9_.]+$/i.test(p)||!/^[-a-z0-9_.]+$/i.test(m))fail("BENCHMARK_REGISTRY_SUBJECT_INVALID","Provider and model identifiers are invalid.");
 if(!key||key.length<8||!/^[A-Za-z0-9:_-]+$/.test(key))fail("BENCHMARK_REGISTRY_IDEMPOTENCY_INVALID","A valid idempotency key is required.");
 if(!Number.isSafeInteger(freshnessDays)||freshnessDays<1||freshnessDays>90)fail("BENCHMARK_REGISTRY_FRESHNESS_INVALID","Scorecard freshness must be between 1 and 90 days.");
 const digest=validateScorecard(payload,fields,p,m),at=iso(now().toISOString(),"submittedAt"),expiresAt=new Date(Date.parse(at)+freshnessDays*86400000).toISOString(),id=randomUUID();
 const reviewerIds=[...new Set((payload.attempts||[]).filter(item=>item.status==="succeeded").map(item=>item.humanReview?.reviewedBy).filter(Boolean))];
 for(const reviewerId of reviewerIds){
  if(reviewerId===actorId||!db.prepare("SELECT id FROM users WHERE id=?").get(reviewerId))
   fail("BENCHMARK_REGISTRY_REVIEWER_IDENTITY_INVALID","Every human review must identify a registered reviewer distinct from the scorecard submitter.");
 }
 return atomic(db,()=>{
  const definition=db.prepare("SELECT status,rubric_version FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?")
   .get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType);
  if(!definition||definition.status!=="published")fail("BENCHMARK_REGISTRY_DEFINITION_NOT_PUBLISHED","Scorecards require a published benchmark definition.");
  if(payload.benchmark.rubricVersion!==definition.rubric_version)
   fail("BENCHMARK_REGISTRY_RUBRIC_MISMATCH","Scorecard rubric version must exactly match the published benchmark definition.");
  const existing=db.prepare("SELECT * FROM model_benchmark_scorecards WHERE owner_id=? AND submitted_by=? AND idempotency_key=?").get(ownerId,actorId,key);
  if(existing){
   if(existing.payload_sha256!==createHash("sha256").update(digest).digest("hex"))fail("BENCHMARK_REGISTRY_IDEMPOTENCY_CONFLICT","Idempotency key was already used for different scorecard evidence.");
   return scorecardRow(existing);
  }
  const hash=createHash("sha256").update(digest,"utf8").digest("hex");
  db.prepare("INSERT INTO model_benchmark_scorecards(id,owner_id,benchmark_id,benchmark_version,task_category,task_type,provider,model,submitted_by,idempotency_key,payload_json,payload_sha256,status,submitted_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending_review',?,?)")
   .run(id,ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType,p,m,actorId,key,digest,hash,at,expiresAt);
  appendEvent(db,{ownerId,actorId,eventType:"scorecard.submitted",payload:{scorecardId:id,...fields,provider:p,model:m,payloadSha256:hash,expiresAt},occurredAt:at});
  return scorecardRow(db.prepare("SELECT * FROM model_benchmark_scorecards WHERE id=?").get(id));
 });
}

export function reviewModelBenchmarkScorecard(db,{ownerId,actorId,scorecardId,decision,note,now=()=>new Date()}={}){
 ensureSchema(db);
 if(!["approved","rejected"].includes(decision))fail("BENCHMARK_REGISTRY_REVIEW_DECISION_INVALID","Review decision must be approved or rejected.");
 const reason=clean(note,2000);if(reason.length<8)fail("BENCHMARK_REGISTRY_REVIEW_NOTE_REQUIRED","A meaningful review note of at least eight characters is required.");
 const at=iso(now().toISOString(),"reviewedAt");
 return atomic(db,()=>{
  const row=db.prepare("SELECT * FROM model_benchmark_scorecards WHERE id=? AND owner_id=?").get(scorecardId,ownerId);
  if(!row)fail("BENCHMARK_REGISTRY_SCORECARD_NOT_FOUND","Scorecard was not found in this owner scope.");
  if(row.status!=="pending_review")fail("BENCHMARK_REGISTRY_SCORECARD_FINAL","Only pending scorecards can be reviewed.");
  if(row.submitted_by===actorId)fail("BENCHMARK_REGISTRY_SELF_REVIEW_FORBIDDEN","Scorecard submitters cannot approve or reject their own evidence.");
  if(Date.parse(row.expires_at)<=Date.parse(at))fail("BENCHMARK_REGISTRY_SCORECARD_EXPIRED","Expired scorecards cannot be approved.");
  const payload=JSON.parse(row.payload_json);
  if(decision==="approved"){
   const prior=db.prepare("SELECT * FROM model_benchmark_scorecards WHERE owner_id=? AND benchmark_id=? AND benchmark_version=? AND task_category=? AND task_type=? AND provider=? AND model=? AND status='approved'")
    .get(ownerId,row.benchmark_id,row.benchmark_version,row.task_category,row.task_type,row.provider,row.model);
   if(prior){
    db.prepare("UPDATE model_benchmark_scorecards SET status='superseded' WHERE id=?").run(prior.id);
    appendEvent(db,{ownerId,actorId,eventType:"scorecard.superseded",payload:{scorecardId:prior.id,replacedBy:row.id},occurredAt:at});
   }
  }
  db.prepare("UPDATE model_benchmark_scorecards SET status=?,reviewed_by=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending_review'")
   .run(decision,actorId,at,reason,scorecardId);
  appendEvent(db,{ownerId,actorId,eventType:"scorecard."+decision,payload:{scorecardId,provider:row.provider,model:row.model,payloadSha256:row.payload_sha256,note:reason},occurredAt:at});
  return scorecardRow(db.prepare("SELECT * FROM model_benchmark_scorecards WHERE id=?").get(scorecardId));
 });
}

export function listModelBenchmarkScorecards(db,{ownerId,benchmarkId=null,version=null,taskCategory=null,taskType=null,status=null,limit=100}={}){
 ensureSchema(db);if(!clean(ownerId))fail("BENCHMARK_REGISTRY_OWNER_REQUIRED","Owner scope is required.");
 if(!Number.isSafeInteger(limit)||limit<1||limit>500)fail("BENCHMARK_REGISTRY_LIMIT_INVALID","List limit must be between 1 and 500.");
 const clauses=["owner_id=?"],values=[ownerId];
 for(const [column,value] of [["benchmark_id",benchmarkId],["benchmark_version",version],["task_category",taskCategory],["task_type",taskType],["status",status]]){
  if(value!==null&&value!==undefined){if(!clean(value))fail("BENCHMARK_REGISTRY_FILTER_INVALID","Registry filters cannot be blank.");clauses.push(column+"=?");values.push(value);}
 }
 return db.prepare("SELECT * FROM model_benchmark_scorecards WHERE "+clauses.join(" AND ")+" ORDER BY submitted_at DESC,id DESC LIMIT ?").all(...values,limit).map(scorecardRow);
}

export function listRoutableModelBenchmarkScorecards(db,{ownerId,benchmarkId,version,taskCategory,taskType,now=()=>new Date()}={}){
 ensureSchema(db);const fields=scope({benchmarkId,version,taskCategory,taskType}),at=iso(now().toISOString(),"now");
 const definition=db.prepare("SELECT status FROM model_benchmark_definitions WHERE owner_id=? AND benchmark_id=? AND version=? AND task_category=? AND task_type=?")
  .get(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType);
 if(!definition||definition.status!=="published")return [];
 const rows=db.prepare("SELECT * FROM model_benchmark_scorecards WHERE owner_id=? AND benchmark_id=? AND benchmark_version=? AND task_category=? AND task_type=? AND status='approved' AND expires_at>? ORDER BY submitted_at DESC,id DESC")
  .all(ownerId,fields.benchmarkId,fields.version,fields.taskCategory,fields.taskType,at);
 const seen=new Set(),out=[];
 for(const row of rows){
  const key=row.provider+"/"+row.model;if(seen.has(key))continue;seen.add(key);
  const item=scorecardRow(row);
  out.push(item.payload);
 }
 return out;
}

export function listModelBenchmarkRegistryEvents(db,{ownerId,limit=500}={}){
 ensureSchema(db);if(!clean(ownerId))fail("BENCHMARK_REGISTRY_OWNER_REQUIRED","Owner scope is required.");
 if(!Number.isSafeInteger(limit)||limit<1||limit>5000)fail("BENCHMARK_REGISTRY_LIMIT_INVALID","Event limit must be between 1 and 5,000.");
 return db.prepare("SELECT event_id,owner_id,sequence,actor_id,event_type,payload_json,occurred_at,previous_hash,event_hash FROM model_benchmark_registry_events WHERE owner_id=? ORDER BY sequence ASC LIMIT ?")
  .all(ownerId,limit).map(row=>({eventId:row.event_id,ownerId:row.owner_id,sequence:row.sequence,actorId:row.actor_id,eventType:row.event_type,payload:JSON.parse(row.payload_json),occurredAt:row.occurred_at,previousHash:row.previous_hash,eventHash:row.event_hash}));
}

export function verifyModelBenchmarkRegistryChain(db,{ownerId,expectedHead=null}={}){
 const total=db.prepare("SELECT COUNT(*) AS count FROM model_benchmark_registry_events WHERE owner_id=?").get(ownerId)?.count||0;
 if(total>5000)fail("BENCHMARK_REGISTRY_CHAIN_LIMIT_EXCEEDED","Registry chain exceeds the 5,000-event verification limit; use a checkpointed verifier.");
 const events=listModelBenchmarkRegistryEvents(db,{ownerId,limit:5000});let previous=GENESIS,sequence=1,firstBroken=null;
 for(const event of events){
  const envelope={canonicalizationVersion:1,hashAlgorithm:"SHA-256",eventId:event.eventId,sequence:event.sequence,ownerId:event.ownerId,actorId:event.actorId,eventType:event.eventType,occurredAt:event.occurredAt,payload:event.payload,previousHash:event.previousHash};
  const digest=createHash("sha256").update(canonicalBenchmarkRegistryJson(envelope),"utf8").digest("hex");
  if(event.sequence!==sequence){firstBroken={sequence,reason:"sequence_gap"};break;}
  if(event.previousHash!==previous){firstBroken={sequence,reason:"previous_hash_mismatch"};break;}
  if(event.eventHash!==digest){firstBroken={sequence,reason:"event_hash_mismatch"};break;}
  previous=event.eventHash;sequence++;
 }
 if(!firstBroken&&expectedHead&&previous!==expectedHead)firstBroken={sequence:sequence-1,reason:"trusted_head_mismatch"};
 return {valid:!firstBroken,verifiedCount:sequence-1,headSequence:sequence-1,headHash:previous,firstBroken,genesisHash:GENESIS,limitations:["A trusted independently retained checkpoint is required to detect complete-history replacement.","The registry records reviewer identity; authentication and authorization must be enforced by the calling API."]};
}
