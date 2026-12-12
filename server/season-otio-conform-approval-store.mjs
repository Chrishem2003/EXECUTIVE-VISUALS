import { createHash, randomUUID } from "node:crypto";
import { withCorePostgresActorTransaction } from "./core-postgres-project-repository.mjs";

const textValue=(value,label,max=256)=>{
  if(typeof value!=="string"||!value.trim()||value.length>max)throw new TypeError(label+" must be a non-empty string of at most "+max+" characters.");
  return value.trim();
};
const parseJson=value=>typeof value==="string"?JSON.parse(value):value;
const mapApproval=row=>row?({
  id:row.id,projectId:row.project_id,seriesId:row.series_id,seasonId:row.season_id,
  sourceRevisionToken:row.source_revision_token,planFingerprint:row.plan_fingerprint,
  planSnapshot:parseJson(row.plan_snapshot),approvedActionIds:parseJson(row.approved_action_ids),
  approvedBy:row.approved_by,idempotencyKey:row.idempotency_key,status:row.status,
  createdAt:row.created_at,consumedAt:row.consumed_at,revokedAt:row.revoked_at
}):null;

function validatePlan(plan){
  if(!plan||typeof plan!=="object"||Array.isArray(plan)||plan.kind!=="executive_visuals.season_otio_conform_plan"
    ||plan.schemaVersion!==1||plan.eligibleForApproval!==true||plan.sourceRevisionMatches!==true||plan.sourceRevisionVerified!==true
    ||plan.approvalRequired!==true||plan.requiresHumanReview!==true||plan.executionMode!=="preview_only"
    ||plan.applied!==false||plan.mediaImported!==false||plan.providerSubmitted!==false||plan.creditsReserved!==false||plan.publicationApproved!==false
    ||!Array.isArray(plan.blockers)||plan.blockers.length||!Array.isArray(plan.actions)
    ||!plan.actions.length||plan.actionCount!==plan.actions.length){
    throw new TypeError("Only a current, unblocked season OTIO conform plan can be approved.");
  }
  const ids=plan.actions.map(action=>action?.id);
  if(ids.some(id=>typeof id!=="string"||!id.trim())||new Set(ids).size!==ids.length){
    throw new TypeError("Conform action IDs must be unique non-empty strings.");
  }
  if(plan.actions.some(action=>!["restore_missing_shot","conform_shot_timing"].includes(action.kind))){
    throw new TypeError("Plans containing manual-reconstruction actions cannot be approved.");
  }
  const serialized=JSON.stringify(plan);
  if(typeof serialized!=="string"||Buffer.byteLength(serialized,"utf8")>1024*1024){
    throw new TypeError("The conform plan must be JSON serializable and no larger than 1 MiB.");
  }
  return {actionIds:ids,fingerprint:createHash("sha256").update(serialized,"utf8").digest("hex"),serialized};
}

async function audit(client,actorId,projectId,eventType,approvalId,details){
  await client.query(
    `INSERT INTO executive_visuals_core.audit_events
       (owner_id,project_id,event_type,subject_type,subject_id,details_json)
     VALUES ($1,$2,$3,'season_otio_conform_approval',$4,$5)`,
    [actorId,projectId,eventType,approvalId,JSON.stringify(details)]
  );
}

export function createSeasonOtioConformApprovalStore(pool,{idFactory=randomUUID,now=()=>new Date()}={}){
  if(!pool||typeof pool.connect!=="function")throw new TypeError("A PostgreSQL pool with connect() is required.");
  if(typeof idFactory!=="function"||typeof now!=="function")throw new TypeError("Approval ID and clock factories must be functions.");

  return Object.freeze({
    async create({actorId,projectId,seriesId,seasonId,sourceRevisionToken,plan,idempotencyKey}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId");
      const series=textValue(seriesId,"seriesId"),season=textValue(seasonId,"seasonId");
      const source=textValue(sourceRevisionToken,"sourceRevisionToken",512),key=textValue(idempotencyKey,"idempotencyKey",128);
      const {actionIds,fingerprint,serialized}=validatePlan(plan);
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const id=idFactory(),createdAt=new Date(now()).toISOString();
        const inserted=await client.query(
          `INSERT INTO executive_visuals_core.season_otio_conform_approvals
             (id,project_id,series_id,season_id,source_revision_token,plan_fingerprint,plan_snapshot,
              approved_action_ids,approved_by,idempotency_key,status,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,'approved',$11)
           ON CONFLICT (project_id,approved_by,idempotency_key) DO NOTHING
           RETURNING *`,
          [id,project,series,season,source,fingerprint,serialized,JSON.stringify(actionIds),actor,key,createdAt]
        );
        if(inserted.rows[0]){
          await audit(client,actor,project,"season.otio.conform.approved",id,{seriesId:series,seasonId:season,sourceRevisionToken:source,planFingerprint:fingerprint,actionCount:actionIds.length});
          return {approval:mapApproval(inserted.rows[0]),duplicate:false};
        }
        const existing=await client.query(
          `SELECT * FROM executive_visuals_core.season_otio_conform_approvals
           WHERE project_id=$1 AND approved_by=$2 AND idempotency_key=$3 LIMIT 1`,
          [project,actor,key]
        );
        if(!existing.rows[0])throw new Error("The approval could not be created under the current project permissions.");
        if(existing.rows[0].plan_fingerprint!==fingerprint||existing.rows[0].source_revision_token!==source){
          const error=new Error("This idempotency key was already used for a different conform plan.");
          error.code="OTIO_APPROVAL_IDEMPOTENCY_CONFLICT";
          throw error;
        }
        return {approval:mapApproval(existing.rows[0]),duplicate:true};
      });
    },

    async get({actorId,projectId,approvalId}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId"),id=textValue(approvalId,"approvalId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const result=await client.query(
          "SELECT * FROM executive_visuals_core.season_otio_conform_approvals WHERE project_id=$1 AND id=$2 LIMIT 1",
          [project,id]
        );
        return mapApproval(result.rows[0]);
      });
    },

    async list({actorId,projectId,seasonId,limit=50}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId");
      const safeLimit=Number.isSafeInteger(limit)?Math.min(100,Math.max(1,limit)):50;
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const result=await client.query(
          `SELECT * FROM executive_visuals_core.season_otio_conform_approvals
           WHERE project_id=$1 AND ($2::text IS NULL OR season_id=$2)
           ORDER BY created_at DESC,id DESC LIMIT $3`,
          [project,seasonId===undefined?null:textValue(seasonId,"seasonId"),safeLimit]
        );
        return result.rows.map(mapApproval);
      });
    },

    async consume({actorId,projectId,approvalId}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId"),id=textValue(approvalId,"approvalId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const timestamp=new Date(now()).toISOString();
        const result=await client.query(
          `UPDATE executive_visuals_core.season_otio_conform_approvals
           SET status='consumed',consumed_at=$4
           WHERE project_id=$1 AND id=$2 AND approved_by=$3 AND status='approved'
           RETURNING *`,
          [project,id,actor,timestamp]
        );
        if(!result.rows[0])return null;
        await audit(client,actor,project,"season.otio.conform.consumed",id,{consumedAt:timestamp});
        return mapApproval(result.rows[0]);
      });
    },

    async revoke({actorId,projectId,approvalId}={}){
      const actor=textValue(actorId,"actorId"),project=textValue(projectId,"projectId"),id=textValue(approvalId,"approvalId");
      return withCorePostgresActorTransaction(pool,actor,async client=>{
        const timestamp=new Date(now()).toISOString();
        const result=await client.query(
          `UPDATE executive_visuals_core.season_otio_conform_approvals
           SET status='revoked',revoked_at=$4
           WHERE project_id=$1 AND id=$2 AND status='approved'
             AND (approved_by=$3 OR executive_visuals_core.project_access_role($1)='owner')
           RETURNING *`,
          [project,id,actor,timestamp]
        );
        if(!result.rows[0])return null;
        await audit(client,actor,project,"season.otio.conform.revoked",id,{revokedAt:timestamp});
        return mapApproval(result.rows[0]);
      });
    }
  });
}
