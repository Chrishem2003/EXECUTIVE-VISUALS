import { randomUUID } from "node:crypto";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const parse=value=>{try{const parsed=JSON.parse(value||"{}");return object(parsed)?parsed:{};}catch{return {};}};
const fail=(message,code)=>Object.assign(new Error(message),{code});
const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":object(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}":JSON.stringify(value);
const same=(a,b)=>stable(a)===stable(b);
const timestamp=value=>value instanceof Date?value.toISOString():new Date(value||Date.now()).toISOString();

/**
 * Durable-first mirror for owner-owned project metadata.
 *
 * Neon/Supabase Postgres is the durable source of truth when enabled. SQLite
 * remains a local operational mirror for legacy routes. Reconciliation never
 * overwrites a conflicting revision; it fails closed and leaves both copies
 * available for operator review.
 */
export function createCloudProjectMirror({db,repository,now=()=>new Date()}={}){
 if(!db||typeof db.prepare!=="function"||!repository||typeof repository.create!=="function"||typeof repository.list!=="function"||typeof repository.update!=="function"||typeof repository.archive!=="function"){
  throw new TypeError("Cloud project mirror requires a local database and cloud project repository.");
 }
 function local(projectId){
  return db.prepare("SELECT id,owner_id,name,description,settings_json,revision,created_at,updated_at,archived_at FROM projects WHERE id=?").get(projectId)||null;
 }
 function assertLocalIdentity(row,ownerId,projectId){
  if(row&&row.owner_id!==ownerId)throw fail("Local project ID belongs to another account.","CLOUD_PROJECT_ACCESS_DENIED");
  if(row&&row.id!==projectId)throw fail("Local project identity is inconsistent.","CLOUD_PROJECT_IDENTITY_INVALID");
 }
 function metadata(row){
  return {name:row.name,description:row.description||"",settings:parse(row.settings_json),revision:Number(row.revision)};
 }
 function reconcileActiveProject(localRow,cloudRow){
  if(localRow.owner_id!==cloudRow.ownerId)throw fail("A cloud project ID conflicts with another local owner.","CLOUD_PROJECT_ACCESS_DENIED");
  const a=metadata(localRow);
  if(a.revision===cloudRow.revision&&a.name===cloudRow.name&&a.description===cloudRow.description&&same(a.settings,cloudRow.settings))return cloudRow;
  // A one-revision cloud lead is the recoverable crash window after a durable
  // Postgres update committed but before the SQLite mirror was updated.
  if(cloudRow.revision===a.revision+1&&!localRow.archived_at){
   const result=db.prepare("UPDATE projects SET name=?,description=?,settings_json=?,revision=?,updated_at=? WHERE id=? AND owner_id=? AND revision=?")
    .run(cloudRow.name,cloudRow.description||"",JSON.stringify(cloudRow.settings||{}),cloudRow.revision,timestamp(cloudRow.updatedAt||now()),cloudRow.id,cloudRow.ownerId,a.revision);
   if(Number(result?.changes)===1)return cloudRow;
  }
  throw fail("Local and cloud project revisions differ. Automatic sync stopped without overwriting either copy.","CLOUD_PROJECT_MIRROR_CONFLICT");
 }
 function hydrate(cloud){
  const current=local(cloud.id);
  if(current){
   if(current.owner_id!==cloud.ownerId)throw fail("A cloud project ID conflicts with another local owner.","CLOUD_PROJECT_ACCESS_DENIED");
   if(current.archived_at)return null;
   return reconcileActiveProject(current,cloud);
  }
  const created=timestamp(cloud.createdAt||now());
  const updated=timestamp(cloud.updatedAt||now());
  db.prepare("INSERT INTO projects(id,owner_id,name,description,settings_json,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
   .run(cloud.id,cloud.ownerId,cloud.name,cloud.description||"",JSON.stringify(cloud.settings||{}),cloud.revision||1,created,updated);
  return cloud;
 }
 async function ensureExistingLocal(localRow){
  let cloud;
  try{
   cloud=await repository.create({
    ownerId:localRow.owner_id,projectId:localRow.id,name:localRow.name,
    description:localRow.description||"",settings:parse(localRow.settings_json),
    revision:Number(localRow.revision)||1
   });
  }catch(error){
   if(error?.code==="CLOUD_PROJECT_ARCHIVED"){
    await repository.archive({ownerId:localRow.owner_id,projectId:localRow.id,expectedRevision:Number(localRow.revision)||1});
    if(!localRow.archived_at)db.prepare("UPDATE projects SET archived_at=?,updated_at=? WHERE id=? AND owner_id=? AND archived_at IS NULL")
     .run(timestamp(now()),timestamp(now()),localRow.id,localRow.owner_id);
    return null;
   }
   throw error;
  }
  if(localRow.archived_at){
   await repository.archive({ownerId:localRow.owner_id,projectId:localRow.id,expectedRevision:cloud.revision});
   return null;
  }
  return reconcileActiveProject(localRow,cloud);
 }
 return Object.freeze({
  async get({ownerId,projectId}={}){
   if(typeof ownerId!=="string"||!ownerId||typeof projectId!=="string"||!projectId)throw fail("Authenticated owner and project ID are required.","CLOUD_PROJECT_OWNER_REQUIRED");
   let cloud=await repository.get({ownerId,projectId});
   if(!cloud){const current=local(projectId);if(!current||current.owner_id!==ownerId||current.archived_at)return null;cloud=await ensureExistingLocal(current);}
   if(!cloud||cloud.ownerId!==ownerId||cloud.archivedAt)return null;
   return hydrate(cloud);
  },
  async create({ownerId,name,description="",settings={}}={}){
   if(typeof ownerId!=="string"||!ownerId)throw fail("Authenticated owner is required.","CLOUD_PROJECT_OWNER_REQUIRED");
   if(typeof name!=="string"||!name.trim()||name.trim().length>160)throw fail("Project name must contain 1–160 characters.","PROJECT_NAME_REQUIRED");
   if(typeof description!=="string"||description.length>4000)throw fail("Project description is too long.","PROJECT_DESCRIPTION_INVALID");
   if(!object(settings))throw fail("Project settings must be a JSON object.","PROJECT_SETTINGS_INVALID");
   const id=randomUUID();
   const cloud=await repository.create({ownerId,projectId:id,name:name.trim(),description,settings,revision:1});
   const existing=local(id);
   if(existing){assertLocalIdentity(existing,ownerId,id);reconcileActiveProject(existing,cloud);}
   else db.prepare("INSERT INTO projects(id,owner_id,name,description,settings_json,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id,ownerId,cloud.name,cloud.description,JSON.stringify(cloud.settings),cloud.revision,timestamp(cloud.createdAt||now()),timestamp(cloud.updatedAt||now()));
   return cloud;
  },
  async list({ownerId,limit=50,offset=0}={}){
   if(typeof ownerId!=="string"||!ownerId)throw fail("Authenticated owner is required.","CLOUD_PROJECT_OWNER_REQUIRED");
   const safeLimit=Number.isInteger(limit)?Math.max(1,Math.min(100,limit)):50;
   const safeOffset=Number.isInteger(offset)?Math.max(0,Math.min(100000,offset)):0;
   const locals=db.prepare("SELECT id,owner_id,name,description,settings_json,revision,created_at,updated_at,archived_at FROM projects WHERE owner_id=? ORDER BY updated_at DESC LIMIT ? OFFSET ?").all(ownerId,safeLimit,safeOffset);
   const cloudRows=await repository.list({ownerId,limit:safeLimit,offset:safeOffset});
   const byId=new Map(cloudRows.filter(row=>row.ownerId===ownerId&&!row.archivedAt).map(row=>[row.id,row]));
   const sharedRows=cloudRows.filter(row=>row.ownerId!==ownerId&&!row.archivedAt);
   for(const row of locals){
    const cloud=byId.get(row.id);
    if(cloud){
     if(row.archived_at){
      await repository.archive({ownerId,projectId:row.id,expectedRevision:cloud.revision});
      byId.delete(row.id);
     }else reconcileActiveProject(row,cloud);
    }else{
     const created=await ensureExistingLocal(row);
     if(created)byId.set(created.id,created);
    }
   }
   const result=[];
   for(const row of byId.values()){const hydrated=hydrate(row);if(hydrated)result.push(hydrated);}
   return [...result,...sharedRows];
  },
  async update({ownerId,projectId,expectedRevision,name,description,settings}={}){
   const current=local(projectId);
   if(!current||current.owner_id!==ownerId||current.archived_at)throw fail("Project not found.","CLOUD_PROJECT_NOT_FOUND");
   const cloud=await ensureExistingLocal(current);
   if(!cloud)throw fail("Archived projects cannot be updated.","CLOUD_PROJECT_ARCHIVED");
   if(Number(expectedRevision)!==cloud.revision)throw fail("Project revision changed. Refresh and retry.","CLOUD_PROJECT_REVISION_CONFLICT");
   const updated=await repository.update({ownerId,projectId,expectedRevision:cloud.revision,name,description,settings});
   const result=db.prepare("UPDATE projects SET name=?,description=?,settings_json=?,revision=?,updated_at=? WHERE id=? AND owner_id=? AND revision=?")
    .run(updated.name,updated.description,JSON.stringify(updated.settings),updated.revision,timestamp(updated.updatedAt||now()),projectId,ownerId,current.revision);
   if(Number(result?.changes)!==1)throw fail("Cloud project was updated, but the local mirror needs reconciliation. Retry project refresh; the cloud revision is preserved.","CLOUD_PROJECT_MIRROR_RECONCILIATION_REQUIRED");
   return updated;
  },
  async archive({ownerId,projectId,expectedRevision}={}){
   const current=local(projectId);
   if(!current||current.owner_id!==ownerId)throw fail("Only the project owner can archive this project.","CLOUD_PROJECT_ACCESS_DENIED");
   const cloud=await ensureExistingLocal(current);
   const result=await repository.archive({ownerId,projectId,expectedRevision:expectedRevision??cloud?.revision??Number(current.revision)});
   db.prepare("UPDATE projects SET archived_at=?,updated_at=? WHERE id=? AND owner_id=? AND archived_at IS NULL")
    .run(timestamp(now()),timestamp(now()),projectId,ownerId);
   return result;
  }
 });
}
