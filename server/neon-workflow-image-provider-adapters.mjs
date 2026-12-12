import {generateGeminiImage} from "./gemini-image-gateway.mjs";
import {generateFalImage} from "./fal-image-gateway.mjs";
import {createFalBillingCostResolver} from "./fal-billing-cost-resolver.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const GEMINI_MODELS=Object.freeze(["gemini-3-pro-image","gemini-3.1-flash-image"]);
const MAX_BYTES=50*1024*1024;

function mediaTypeFromBytes(bytes){
 const b=Buffer.from(bytes);
 if(b.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return "image/png";
 if(b.length>=3&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff)return "image/jpeg";
 if(b.length>=12&&b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WEBP")return "image/webp";
 return null;
}
function promptFrom(node,values){
 const candidates=[values?.prompt,values?.text,values?.input,node?.config?.prompt,node?.config?.text];
 const prompt=candidates.find(value=>typeof value==="string"&&value.trim());
 if(!prompt||prompt.length>12000)throw fail("Image workflow requires a resolved prompt of at most 12,000 characters.","WORKFLOW_IMAGE_PROMPT_REQUIRED");
 return prompt.trim();
}
async function resolveReference({values,job,resolveReferenceImageDataUrl}){
 const directCandidates=[values?.referenceImageDataUrl,values?.referenceImage,values?.image].filter(value=>typeof value==="string"&&value.startsWith("data:image/"));
 const direct=directCandidates[0]||"";
 const ids=[values?.referenceImageAssetId,values?.imageAssetId,values?.referenceImage,values?.image]
  .filter(value=>typeof value==="string"&&value.trim()&&!value.startsWith("data:image/"));
 const list=values?.referenceImageAssetIds||values?.referenceImages;
 if(Array.isArray(list)&&list.length>0)ids.push(...list);
 if(directCandidates.length>1||direct&&ids.length)throw fail("Image request cannot mix multiple or raw and private reference images.","WORKFLOW_IMAGE_REFERENCE_AMBIGUOUS");
 if(ids.length>1)throw fail("This image adapter currently accepts one private reference image per node.","WORKFLOW_IMAGE_REFERENCE_COUNT_UNSUPPORTED");
 if(!direct&&!ids.length)return "";
 if(direct){
  if(direct.length>14*1024*1024||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(direct))
   throw fail("Image reference data URL is invalid or oversized.","WORKFLOW_IMAGE_REFERENCE_INVALID");
  return direct;
 }
 if(typeof resolveReferenceImageDataUrl!=="function")throw fail("Private reference-image resolution is not configured; image-to-image execution is blocked.","WORKFLOW_IMAGE_REFERENCE_RESOLVER_REQUIRED");
 const resolved=await resolveReferenceImageDataUrl({assetId:ids[0],ownerId:job?.owner_id,projectId:job?.project_id});
 if(typeof resolved!=="string"||resolved.length>14*1024*1024||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(resolved))
  throw fail("Private reference-image resolver did not return a bounded supported data URL.","WORKFLOW_IMAGE_REFERENCE_INVALID");
 return resolved;
}
function verifiedPreflight({provider,model,reservation,quote}){
 const evidence=quote?.pricingEvidence;
 if(!object(evidence)||evidence.currency!=="USD"||typeof evidence.rateCardVersion!=="string"||!evidence.rateCardVersion.trim()||
    !/^[a-f0-9]{64}$/i.test(String(evidence.sourceFingerprint||""))||
    !["source_linked","contract_attested","admin_attested"].includes(evidence.verificationStatus)||
    !Number.isSafeInteger(evidence.totalMinor)||evidence.totalMinor<1||
    evidence.provider&&evidence.provider!==provider||evidence.model&&evidence.model!==model){
  throw fail("Image execution requires a verified, source-fingerprinted USD rate card in the immutable quote.","WORKFLOW_IMAGE_RATE_CARD_UNVERIFIED");
 }
 const amount=Number(reservation?.reservedAmount);
 if(!Number.isFinite(amount)||amount<=0||Math.abs(amount-evidence.totalMinor/100)>0.000001){
  throw fail("Image reservation does not equal its verified rate-card total.","WORKFLOW_IMAGE_RATE_CARD_MISMATCH");
 }
 return Object.freeze({billable:false,estimatedUsd:amount,currency:"USD",provider,model,rateCardVersion:evidence.rateCardVersion});
}
function assertOutput(generated,provider,model){
 if(!object(generated)||!(generated.buffer instanceof Uint8Array)||generated.buffer.byteLength<1||generated.buffer.byteLength>MAX_BYTES)
  throw fail(provider+" image gateway returned invalid or oversized image bytes.","WORKFLOW_IMAGE_OUTPUT_INVALID");
 const mediaType=mediaTypeFromBytes(generated.buffer);
 if(!mediaType)throw fail(provider+" image output bytes do not match a supported PNG, JPEG or WebP signature.","WORKFLOW_IMAGE_OUTPUT_INVALID");
 return Object.freeze({buffer:Buffer.from(generated.buffer),mediaType,provider,model,
  usage:object(generated.usage)?generated.usage:null,providerTaskId:typeof generated.requestId==="string"?generated.requestId:
   typeof generated.responseId==="string"?generated.responseId:null});
}

/**
 * Compose existing Gemini and fal gateways into the durable Neon workflow image
 * contract. Generation stays opt-in at the existing gateway boundary. Gemini
 * actual cost requires an injected authoritative billing/usage ledger resolver;
 * fal actual cost is resolved against fal's request-scoped billing events.
 */
export function createNeonWorkflowImageProviderAdapters({
 env=process.env,
 generateGemini=generateGeminiImage,
 generateFal=generateFalImage,
 resolveGeminiActualCost=null,
 resolveFalActualCost=null,
 resolveReferenceImageDataUrl=null,
 now=()=>new Date()
}={}){
 if(typeof generateGemini!=="function"||typeof generateFal!=="function"||typeof now!=="function")throw new TypeError("Image provider gateways and clock must be functions.");
 const adapters=[];
 for(const model of GEMINI_MODELS){
  if(typeof resolveGeminiActualCost!=="function"||!String(env.GEMINI_API_KEY||"").trim())continue;
  adapters.push(Object.freeze({
   provider:"gemini",model,
   async preflight(context){return verifiedPreflight({provider:"gemini",model,reservation:context.reservation,quote:context.quote});},
   async generate({node,values,job}){
    const prompt=promptFrom(node,values);
    const referenceImageDataUrl=await resolveReference({values,job,resolveReferenceImageDataUrl});
    const result=await generateGemini({model,prompt,size:node.config?.size||"1024x1024",quality:node.config?.quality||"medium",referenceImageDataUrl});
    return assertOutput(result,"gemini",model);
   },
   async resolveActualCost({job,run,node,generated,preflight,reservation}){
    const evidence=await resolveGeminiActualCost({ownerId:job.owner_id,projectId:job.project_id,jobId:job.id,runId:run.id,
     nodeId:node.id,provider:"gemini",model,providerResponseId:generated.providerTaskId,usage:generated.usage,
     rateCardVersion:preflight.rateCardVersion,approvedAmount:reservation.reservedAmount,submittedAt:run.createdAt||run.created_at});
    if(!object(evidence)||!Number.isFinite(evidence.amount)||evidence.amount<0||evidence.currency!=="USD"||
       typeof evidence.evidenceId!=="string"||!evidence.evidenceId.trim()||
       typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim()){
     throw fail("Gemini actual cost has not been reconciled against authoritative provider usage evidence.","WORKFLOW_IMAGE_COST_UNRESOLVED");
    }
    return evidence;
   }
  }));
 }
 const falModel=String(env.FAL_IMAGE_MODEL||"").trim();
 if(falModel&&String(env.FAL_KEY||"").trim()){
  const billingResolver=resolveFalActualCost||createFalBillingCostResolver({apiKey:env.FAL_BILLING_KEY||env.FAL_KEY});
  if(typeof billingResolver!=="function")throw new TypeError("fal image execution requires its authoritative billing-event resolver.");
  adapters.push(Object.freeze({
   provider:"fal",model:falModel,
   async preflight(context){return verifiedPreflight({provider:"fal",model:falModel,reservation:context.reservation,quote:context.quote});},
   async generate({node,values,job,onProviderSubmitted}){
    const prompt=promptFrom(node,values);
    const referenceImageDataUrl=await resolveReference({values,job,resolveReferenceImageDataUrl});
    const result=await generateFal({prompt,size:node.config?.size||"1024x1024",quality:node.config?.quality||"medium",referenceImageDataUrl,
     onSubmitted:onProviderSubmitted});
    const output=assertOutput(result,"fal",falModel);
    if(!output.providerTaskId)throw fail("fal image generation did not return a durable provider request ID.","WORKFLOW_IMAGE_PROVIDER_RECEIPT_MISSING");
    return output;
   },
   async recover({node,values,job,checkpointOutput}){
    const prompt=promptFrom(node,values);
    const referenceImageDataUrl=await resolveReference({values,job,resolveReferenceImageDataUrl});
    const result=await generateFal({prompt,size:node.config?.size||"1024x1024",quality:node.config?.quality||"medium",referenceImageDataUrl,
     resumeRequestId:checkpointOutput.providerTaskId});
    const output=assertOutput(result,"fal",falModel);
    if(output.providerTaskId!==checkpointOutput.providerTaskId)throw fail("fal recovery returned a different provider request identity.","WORKFLOW_IMAGE_PROVIDER_RECEIPT_MISMATCH");
    return Object.freeze({...output,submittedAt:checkpointOutput.providerSubmittedAt||output.submittedAt});
   },
   async resolveActualCost({job,generated}){
    const evidence=await billingResolver({providerTaskId:generated.providerTaskId,model:falModel,
     submittedAt:generated.submittedAt||job.created_at||job.createdAt,job});
    if(!object(evidence)||!Number.isFinite(evidence.amount)||evidence.amount<0||evidence.currency!=="USD"||
       typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim()){
     throw fail("fal billing event is not yet available or is ambiguous; retain the reservation for reconciliation.","WORKFLOW_IMAGE_COST_UNRESOLVED");
    }
    return Object.freeze({...evidence,evidenceId:String(evidence.evidenceId||evidence.evidenceReference)});
   }
  }));
 }
 return Object.freeze(adapters);
}
