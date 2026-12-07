import {createHash} from "node:crypto";
import {createVideoWorkflowCloudRequest} from "./video-workflow-cloud-contract.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>Object.assign(new Error(message),{code});
const boundedCards=raw=>{
 if(typeof raw!=="string"||!raw.trim())return [];
 let parsed;
 try{parsed=JSON.parse(raw);}catch{throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON must contain valid JSON.");}
 if(!Array.isArray(parsed)||parsed.length<1||parsed.length>100||parsed.some(card=>!object(card))){
  throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","Workflow provider rate-card configuration must contain 1–100 JSON objects.");
 }
 return parsed.map(card=>JSON.parse(JSON.stringify(card)));
};

/**
 * Build a deterministic Runway Model Router quote descriptor and a resolver
 * for administrator-attested, source-fingerprinted USD rate cards. No provider
 * or database requests are made while constructing this configuration.
 */
export function createNeonWorkflowVideoQuoteConfiguration({env=process.env}={}){
 const cards=boundedCards(env.NEON_WORKFLOW_PROVIDER_RATE_CARDS_JSON);
 if(!cards.length)return null;
 const keys=new Set();
 for(const card of cards){
  const key=String(card.provider||"").toLowerCase()+":"+String(card.model||"");
  if(!key.startsWith("runway:")||keys.has(key))throw fail("WORKFLOW_RATE_CARD_CONFIG_INVALID","Workflow rate cards must use unique exact provider/model keys.");
  keys.add(key);
 }
 const resolveRateCard=async({provider,model}={})=>{
  const card=cards.find(item=>String(item.provider||"").toLowerCase()===String(provider||"").toLowerCase()&&item.model===model);
  return card?JSON.parse(JSON.stringify(card)):null;
 };
 const describeNode=async({node,nodeId,runId,projectId}={})=>{
  if(!object(node)||node.kind!=="video.generate")return null;
  if(String(node.config?.provider||"").toLowerCase()!=="runway"||String(node.config?.model||"")!=="model-router")return null;
  if(typeof projectId!=="string"||!projectId.trim()||typeof runId!=="string"||!runId.trim()){
   throw fail("WORKFLOW_VIDEO_QUOTE_SCOPE_INVALID","Runway workflow quote requires immutable project and run identities.");
  }
  const requestId="workflow-"+createHash("sha256").update(runId+":"+String(nodeId||node.id)).digest("hex").slice(0,48);
  const request=createVideoWorkflowCloudRequest({node,values:{},projectId,requestId});
  return Object.freeze({
   provider:request.provider,model:request.model,request:request.input,
   usage:Object.freeze({outputVideoSeconds:request.input.durationSeconds,requestCount:1})
  });
 };
 return Object.freeze({resolveRateCard,describeNode,cardCount:cards.length});
}
