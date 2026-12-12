import { createHash } from "node:crypto";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate=value=>{
 if(typeof value!=="string"||!value.trim())return null;
 const parsed=new Date(value);
 return Number.isFinite(parsed.getTime())?parsed:null;
};

/**
 * Accept only an explicit final task-level cost. The public task-detail example
 * documents estimatedCost, not a guaranteed terminal cost field; therefore a
 * missing cost.credits stays unresolved. Never promote estimatedCost or an
 * organization-level daily/tag aggregate into actual task billing.
 */
export function createRunwayTaskActualCostResolver({enabled=true}={}){
 if(enabled!==true)throw fail("Runway task-level final-cost reconciliation is disabled.","RUNWAY_TASK_BILLING_DISABLED");
 async function assertAvailable(){return true;}
 const resolveRunwayTaskActualCost=async function({input,task,providerTaskId}={}){
  const model=input?.model||task?.model;
  const status=String(task?.status||"").toLowerCase();
  const taskId=task?.id||task?.taskId;
  const taskIdentityMatches=(task?.id===undefined||task.id===providerTaskId)&&
   (task?.taskId===undefined||task.taskId===providerTaskId);
  if(input?.provider!=="runway"||task?.provider!=="runway"||
     typeof model!=="string"||!model.trim()||task?.model!==model||
     typeof providerTaskId!=="string"||!UUID.test(providerTaskId)||taskId!==providerTaskId||!taskIdentityMatches||
     !["succeeded","failed","cancelled","canceled"].includes(status)){
   throw fail("Runway settlement requires the exact terminal provider task and model identity.","RUNWAY_TASK_BILLING_INPUT_INVALID");
  }
  const credits=task?.cost?.credits;
  if(!Number.isSafeInteger(credits)||credits<0){
   throw fail("Runway terminal task has not supplied its final cost.estimatedCost is never accepted as actual billing.","VIDEO_PROVIDER_POLL_DEFERRED");
  }
  const createdAt=validDate(task.createdAt||task.created_at);
  if(!createdAt)throw fail("Runway terminal task omitted its authoritative creation timestamp.","RUNWAY_TASK_BILLING_TIMESTAMP_INVALID");
  const actualCostMicros=credits*10_000;
  if(!Number.isSafeInteger(actualCostMicros))throw fail("Runway final task cost exceeds the supported integer-micros range.","RUNWAY_TASK_COST_INVALID");
  const evidencePayload=JSON.stringify({provider:"runway",model,taskId:providerTaskId,status,
   createdAt:createdAt.toISOString(),credits});
  const digest=createHash("sha256").update(evidencePayload).digest("hex");
  const evidenceReference="runway-task-cost:"+providerTaskId+":"+credits+"credits:"+digest;
  return Object.freeze({
   amount:credits/100,currency:"USD",actualCostMicros,creditsCharged:credits,
   evidenceReference,evidenceId:evidenceReference,evidenceType:"provider_task_cost",
   provider:"runway",model,providerTaskId,status,createdAt:createdAt.toISOString()
  });
 };
 resolveRunwayTaskActualCost.assertAvailable=assertAvailable;
 return resolveRunwayTaskActualCost;
}
