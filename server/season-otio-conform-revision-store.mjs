import { createHash, randomUUID } from "node:crypto";
import { withCorePostgresActorTransaction } from "./core-postgres-project-repository.mjs";
import { canonicalJson } from "./canonical-json.mjs";

const textValue=(value,label,max=256)=>{
  if(typeof value!=="string"||!value.trim()||value.length>max)throw new TypeError(label+" must be a non-empty string of at most "+max+" characters.");
  return value.trim();
};
const parseJson=value=>typeof value==="string"?JSON.parse(value):value;
const mapRevisionSummary=row=>row?({
  id:row.id,projectId:row.project_id,seriesId:row.series_id,seasonId:row.season_id,
  revision:Number(row.revision),parentRevisionId:row.parent_revision_id,approvalId:row.approval_id,
  sourceRevisionToken:row.source_revision_token,planFingerprint:row.plan_fingerprint,
  checksum:row.checksum,appliedBy:row.applied_by,createdAt:row.created_at
}):null;
export function verifySeasonOtioConformRevisionIntegrity(row){
  if(!row||typeof row!=="object")throw new TypeError("A persisted OTIO revision row is required.");
  let snapshot,serialized;
  try{
    snapshot=parseJson(row.otio_snapshot);
    serialized=canonicalJson(snapshot);
  }catch(cause){
    const error=new Error("The persisted OTIO revision snapshot is not valid canonical JSON.");
    error.code="OTIO_REVISION_INTEGRITY_FAILURE";
    error.cause=cause;
    throw error;
  }
  const actual=createHash("sha256").update(serialized,"utf8").digest("hex");
  if(typeof row.checksum!=="string"||!/^[a-f0-9]{64}$/.test(row.checksum)||actual!==row.checksum){
    const error=new Error("The persisted OTIO revision checksum does not match its immutable snapshot.");
    error.code="OTIO_REVISION_INTEGRITY_FAILURE";
    throw error;
  }
  return snapshot;
}
export function verifySeasonOtioConformRevisionHistory(rows){
  if(!Array.isArray(rows))throw new TypeError("A revision history array is required.");
  let previous=null;
  for(let index=0;index<rows.length;index+=1){
    const row=rows[index];
    const revision=Number(row?.revision);
    if(!Number.isSafeInteger(revision)||revision!==index+1){
      const error=new Error("The OTIO revision history contains a missing, duplicated, or out-of-order revision number.");
      error.code="OTIO_REVISION_HISTORY_INTEGRITY_FAILURE";
      throw error;
    }
    if(index===0){
      if(row.parent_revision_id!==null){
        const error=new Error("The first OTIO revision must not reference a parent revision.");
        error.code="OTIO_REVISION_HISTORY_INTEGRITY_FAILURE";
        throw error;
      }
    }else if(row.parent_revision_id!==previous.id||
      row.project_id!==previous.project_id||row.series_id!==previous.series_id||row.season_id!==previous.season_id){
      const error=new Error("The OTIO revision history contains a broken parent link or crosses production scope.");
      error.code="OTIO_REVISION_HISTORY_INTEGRITY_FAILURE";
      throw error;
    }
    verifySeasonOtioConformRevisionIntegrity(row);
    previous=row;
  }
  return Object.freeze({
    valid:true,
    revisionCount:rows.length,
    latestRevisionId:previous?.id??null,
    latestRevision:previous?Number(previous.revision):0
  });
}
const mapRevision=row=>row?({
  id:row.id,projectId:row.project_id,seriesId:row.series_id,seasonId:row.season_id,
  revision:Number(row.revision),parentRevisionId:row.parent_revision_id,
  approvalId:row.approval_id,sourceRevisionToken:row.source_revision_token,
  planFingerprint:row.plan_fingerprint,otioSnapshot:verifySeasonOtioConformRevisionIntegrity(row),
  checksum:row.checksum,appliedBy:row.applied_by,idempotencyKey:row.idempotency_key,
  createdAt:row.created_at
}):null;

function validateTimelineEnvelope(timeline){
  if(!timeline||typeof timeline!=="object"||Array.isArray(timeline)||timeline.OTIO_SCHEMA!=="Timeline.1"){
    throw new TypeError("A serialized OpenTimelineIO Timeline.1 snapshot is required.");
  }
  const tracks=timeline.tracks;
  if(!tracks||typeof tracks!=="object"||Array.isArray(tracks)||tracks.OTIO_SCHEMA!=="Stack.1"||!Array.isArray(tracks.children)){
    throw new TypeError("The OTIO timeline must contain a valid Stack.1 track container.");
  }
  const validSchema=value=>typeof value==="string"&&/^[A-Za-z][A-Za-z0-9]*\.\d+$/.test(value);
  if(!tracks.children.every(track=>track&&typeof track==="object"&&!Array.isArray(track)
    &&typeof track.OTIO_SCHEMA==="string"&&/^Track\.\d+$/.test(track.OTIO_SCHEMA)
    &&Array.isArray(track.children)&&track.children.every(child=>child&&typeof child==="object"&&!Array.isArray(child)
      &&validSchema(child.OTIO_SCHEMA)))){
    throw new TypeError("The OTIO Stack must contain versioned Track objects with versioned composable children.");
  }
  let serialized;
  try{serialized=canonicalJson(timeline);}catch{
    throw new TypeError("The OTIO snapshot must be JSON serializable.");
  }
  if(typeof serialized!=="string"||Buffer.byteLength(serialized,"utf8")>20*1024*1024){
    throw new TypeError("The OTIO snapshot must be JSON serializable and no larger than 20 MiB.");
  }
  return serialized;
}

function validateConformSnapshot(timeline,approvalId,actorId,sourceRevisionToken,approvedActionIds){
  const serialized=validateTimelineEnvelope(timeline);
  const metadata=timeline.metadata&&typeof timeline.metadata==="object"&&!Array.isArray(timeline.metadata)?timeline.metadata:{};
  const ev=metadata.executive_visuals&&typeof metadata.executive_visuals==="object"?metadata.executive_visuals:{};
  const marker=ev.lastConform;
  if(!marker||marker.approvalId!==approvalId||marker.approvedBy!==actorId||
    marker.sourceRevisionToken!==sourceRevisionToken||marker.appliedInMemory!==true||marker.persisted!==false||
    !Array.isArray(marker.actionIds)||marker.actionIds.length!==approvedActionIds.length||
    marker.actionIds.some((id,index)=>id!==approvedActionIds[index])){
    throw new TypeError("The OTIO snapshot does not match the approved conform identity and action set.");
  }
  const detached=JSON.parse(serialized);
  const detachedMeta=detached.metadata||{};
  const detachedEv=detachedMeta.executive_visuals||{};
  detachedEv.lastConform={...detachedEv.lastConform,persisted:true};
  detachedMeta.executive_visuals=detachedEv;
  detached.metadata=detachedMeta;
  const persistedJson=canonicalJson(detached);
  return {snapshot:detached,serialized:persistedJson,checksum:createHash("sha256").update(persistedJson,"utf8").digest("hex")};
}

async function audit(client,actorId,projectId,revisionId,details){
  await client.query(
    `INSERT INTO executive_visuals_core.audit_events
       (owner_id,project_id,event_type,subject_type,subject_id,details_json)
     VALUES ($1,$2,'season.otio.conform.persisted','season_otio_conform_revision',$3,$4)`,
    [actorId,projectId,revisionId,JSON.stringify(details)]
  );
}

/**
 * Internal persistence boundary for the server-side conform executor.
 * It deliberately has no HTTP route: a browser-supplied OTIO document must
 * never be treated as an authoritative conform result.
 */
export function createSeasonOtioConformRevisionStore(pool,{idFactory=randomUUID,now=()=>new Date()}={}){
  if(!pool||typeof pool.connect!=="function")throw new TypeError("A PostgreSQL pool with connect() is required.");
  if(typeof idFactory!=="function"||typeof now!=="function")throw new TypeError("Revision ID and clock factories must be functions.");

  return Object.freeze({
    async persistApprovedConform({actorId,projectId,approvalId,sourceRevisionToken,planFingerprint,timeline,expectedParentRevisionId=null,idempotencyKey}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId");
      const approval=textValue(approvalId,"approvalId"),source=textValue(sourceRevisionToken,"sourceRevisionToken",512);
      const fingerprint=textValue(planFingerprint,"planFingerprint",64),key=textValue(idempotencyKey,"idempotencyKey",128);
      if(!/^[a-f0-9]{64}$/.test(fingerprint))throw new TypeError("planFingerprint must be a SHA-256 hex digest.");
      validateTimelineEnvelope(timeline);
      const expectedParent=expectedParentRevisionId===null?null:textValue(expectedParentRevisionId,"expectedParentRevisionId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const approvalResult=await client.query(
          "SELECT * FROM executive_visuals_core.season_otio_conform_approvals WHERE project_id=$1 AND id=$2 FOR UPDATE",
          [project,approval]
        );
        const approved=approvalResult.rows[0];
        if(!approved)throw Object.assign(new Error("The conform approval is not visible in this project."),{code:"OTIO_APPROVAL_NOT_FOUND"});
        if(approved.approved_by!==actor)throw Object.assign(new Error("Only the original approver may apply this conform."),{code:"OTIO_APPROVAL_ACTOR_MISMATCH"});
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[project+"|"+approved.series_id+"|"+approved.season_id]);
        if(approved.source_revision_token!==source||approved.plan_fingerprint!==fingerprint){
          throw Object.assign(new Error("The approved source revision or plan fingerprint no longer matches."),{code:"OTIO_APPROVAL_STALE"});
        }
        const actionIds=parseJson(approved.approved_action_ids);
        const {snapshot,checksum}=validateConformSnapshot(timeline,approval,actor,source,actionIds);
        const existing=await client.query(
          "SELECT * FROM executive_visuals_core.season_otio_conform_revisions WHERE project_id=$1 AND (approval_id=$2 OR idempotency_key=$3) LIMIT 1",
          [project,approval,key]
        );
        if(existing.rows[0]){
          const prior=mapRevision(existing.rows[0]);
          if(prior.approvalId!==approval||prior.idempotencyKey!==key||prior.checksum!==checksum||prior.planFingerprint!==fingerprint){
            throw Object.assign(new Error("The idempotency key or approval was already used for a different conform snapshot."),{code:"OTIO_REVISION_IDEMPOTENCY_CONFLICT"});
          }
          return {revision:prior,duplicate:true};
        }
        if(approved.status!=="approved")throw Object.assign(new Error("The conform approval is no longer available for application."),{code:"OTIO_APPROVAL_NOT_CONSUMABLE"});
        const latestResult=await client.query(
          `SELECT id,revision FROM executive_visuals_core.season_otio_conform_revisions
           WHERE project_id=$1 AND series_id=$2 AND season_id=$3
           ORDER BY revision DESC LIMIT 1`,
          [project,approved.series_id,approved.season_id]
        );
        const latest=latestResult.rows[0]||null;
        if((latest?.id||null)!==(expectedParent||null)){
          throw Object.assign(new Error("A newer conform revision exists. Reload the season and rebuild the plan before applying."),{code:"OTIO_REVISION_PARENT_CONFLICT",currentRevisionId:latest?.id||null});
        }
        const id=idFactory(),createdAt=new Date(now()).toISOString(),revision=Number(latest?.revision||0)+1;
        const inserted=await client.query(
          `INSERT INTO executive_visuals_core.season_otio_conform_revisions
             (id,project_id,series_id,season_id,revision,parent_revision_id,approval_id,source_revision_token,
              plan_fingerprint,otio_snapshot,checksum,applied_by,idempotency_key,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14)
           RETURNING *`,
          [id,project,approved.series_id,approved.season_id,revision,latest?.id||null,approval,source,fingerprint,
            JSON.stringify(snapshot),checksum,actor,key,createdAt]
        );
        const consumed=await client.query(
          `UPDATE executive_visuals_core.season_otio_conform_approvals
           SET status='consumed',consumed_at=$3
           WHERE project_id=$1 AND id=$2 AND status='approved'
           RETURNING id`,
          [project,approval,createdAt]
        );
        if(!consumed.rows[0])throw Object.assign(new Error("The conform approval changed while the revision was being persisted."),{code:"OTIO_APPROVAL_NOT_CONSUMABLE"});
        const result=mapRevision(inserted.rows[0]);
        await audit(client,actor,project,id,{approvalId:approval,seriesId:approved.series_id,seasonId:approved.season_id,revision,sourceRevisionToken:source,planFingerprint:fingerprint,checksum,parentRevisionId:latest?.id||null});
        return {revision:result,duplicate:false};
      });
    },

    async get({actorId,projectId,revisionId}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId"),id=textValue(revisionId,"revisionId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const result=await client.query(
          "SELECT * FROM executive_visuals_core.season_otio_conform_revisions WHERE project_id=$1 AND id=$2 LIMIT 1",
          [project,id]
        );
        return mapRevision(result.rows[0]);
      });
    },

    async list({actorId,projectId,seriesId,seasonId,limit=50}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId");
      const series=textValue(seriesId,"seriesId"),season=textValue(seasonId,"seasonId");
      const safeLimit=Number.isSafeInteger(limit)?Math.min(100,Math.max(1,limit)):50;
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const result=await client.query(
          `SELECT id,project_id,series_id,season_id,revision,parent_revision_id,approval_id,
                  source_revision_token,plan_fingerprint,checksum,applied_by,created_at
           FROM executive_visuals_core.season_otio_conform_revisions
           WHERE project_id=$1 AND series_id=$2 AND season_id=$3
           ORDER BY revision DESC LIMIT $4`,
          [project,series,season,safeLimit]
        );
        return result.rows.map(mapRevisionSummary);
      });
    },

    async verifyHistory({actorId,projectId,seriesId,seasonId}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId");
      const series=textValue(seriesId,"seriesId"),season=textValue(seasonId,"seasonId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const scope=project+"|"+series+"|"+season;
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[scope]);
        const size=await client.query(
          `SELECT count(*)::bigint AS revision_count,
                  coalesce(sum(pg_column_size(otio_snapshot)),0)::bigint AS snapshot_bytes
           FROM executive_visuals_core.season_otio_conform_revisions
           WHERE project_id=$1 AND series_id=$2 AND season_id=$3`,
          [project,series,season]
        );
        const revisionCount=Number(size.rows[0]?.revision_count||0);
        const snapshotBytes=Number(size.rows[0]?.snapshot_bytes||0);
        if(!Number.isSafeInteger(revisionCount)||revisionCount>5000||
          !Number.isSafeInteger(snapshotBytes)||snapshotBytes>64*1024*1024){
          const error=new Error("The OTIO revision history exceeds the bounded integrity-verification limits.");
          error.code="OTIO_REVISION_HISTORY_LIMIT_EXCEEDED";
          throw error;
        }
        const result=await client.query(
          `SELECT id,project_id,series_id,season_id,revision,parent_revision_id,otio_snapshot,checksum
           FROM executive_visuals_core.season_otio_conform_revisions
           WHERE project_id=$1 AND series_id=$2 AND season_id=$3
           ORDER BY revision ASC,id ASC`,
          [project,series,season]
        );
        return verifySeasonOtioConformRevisionHistory(result.rows);
      });
    },

    async getLatestVerified({actorId,projectId,seriesId,seasonId}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId");
      const series=textValue(seriesId,"seriesId"),season=textValue(seasonId,"seasonId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const scope=project+"|"+series+"|"+season;
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[scope]);
        const size=await client.query(
          `SELECT count(*)::bigint AS revision_count,
                  coalesce(sum(pg_column_size(otio_snapshot)),0)::bigint AS snapshot_bytes
           FROM executive_visuals_core.season_otio_conform_revisions
           WHERE project_id=$1 AND series_id=$2 AND season_id=$3`,
          [project,series,season]
        );
        const revisionCount=Number(size.rows[0]?.revision_count||0);
        const snapshotBytes=Number(size.rows[0]?.snapshot_bytes||0);
        if(!Number.isSafeInteger(revisionCount)||revisionCount>5000||
          !Number.isSafeInteger(snapshotBytes)||snapshotBytes>64*1024*1024){
          const error=new Error("The OTIO revision history exceeds the bounded recovery limits.");
          error.code="OTIO_REVISION_HISTORY_LIMIT_EXCEEDED";
          throw error;
        }
        const result=await client.query(
          `SELECT * FROM executive_visuals_core.season_otio_conform_revisions
           WHERE project_id=$1 AND series_id=$2 AND season_id=$3
           ORDER BY revision ASC,id ASC`,
          [project,series,season]
        );
        const integrity=verifySeasonOtioConformRevisionHistory(result.rows);
        return Object.freeze({integrity,revision:mapRevision(result.rows.at(-1)||null)});
      });
    }
  });
}
