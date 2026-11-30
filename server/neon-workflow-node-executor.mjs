const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const blocked=(message,code="WORKFLOW_NODE_ADAPTER_NOT_READY")=>Object.assign(new Error(message),{code,blocked:true});
const MAX_TEXT=30000;
const MAX_OUTPUT_BYTES=256*1024;

function boundedOutput(value){
  if(!object(value))throw blocked("Workflow node adapter must return a JSON object.","WORKFLOW_NODE_OUTPUT_INVALID");
  let encoded;
  try{encoded=JSON.stringify(value);}catch{throw blocked("Workflow node output is not JSON serializable.","WORKFLOW_NODE_OUTPUT_INVALID");}
  if(Buffer.byteLength(encoded,"utf8")>MAX_OUTPUT_BYTES)throw blocked("Workflow node output exceeds the 256 KiB checkpoint limit.","WORKFLOW_NODE_OUTPUT_TOO_LARGE");
  return value;
}
function outputFor(node,value){
  const ports=Array.isArray(node.outputs)?node.outputs:[];
  const output={};
  if(ports[0]?.id)output[ports[0].id]=value;
  return output;
}
function connectedValues(node,dependencies){
  const values={};
  for(const item of dependencies){
    const edge=item?.edge,upstream=item?.output;
    if(!object(edge)||!object(upstream))continue;
    if(typeof edge.targetPortId!=="string"||typeof edge.sourcePortId!=="string")continue;
    if(!Object.hasOwn(upstream,edge.sourcePortId))continue;
    const current=values[edge.targetPortId],next=upstream[edge.sourcePortId];
    const input=(node.inputs||[]).find(port=>port.id===edge.targetPortId);
    values[edge.targetPortId]=current===undefined?next:input?.multiple?(Array.isArray(current)?[...current,next]:[current,next]):[current,next];
  }
  return values;
}

/**
 * Safe first-party adapter for deterministic workflow nodes.
 * Remote/provider and media nodes intentionally fail closed until their
 * Neon asset, approval, budget, provider-idempotency and settlement adapters
 * are registered. This adapter never calls a provider or touches SQLite.
 */
export function createNeonWorkflowNodeExecutor(){
  return async function executeNeonWorkflowNode({node,dependencies=[],signal,assertLease}={}){
    if(signal?.aborted)throw blocked("Workflow execution was aborted before node evaluation.","WORKFLOW_CANCELLED");
    if(typeof assertLease==="function")await assertLease();
    if(!object(node)||typeof node.id!=="string"||!node.id.trim())throw blocked("Workflow node identity is invalid.","WORKFLOW_NODE_INVALID");
    const config=object(node.config)?node.config:{};
    const values=connectedValues(node,dependencies);
    let output;
    if(node.kind==="text"||node.kind==="prompt"){
      const text=String(config.text??config.prompt??config.value??"");
      if(text.length>MAX_TEXT)throw blocked("Text/prompt node exceeds the 30,000-character limit.","WORKFLOW_TEXT_TOO_LARGE");
      output=outputFor(node,text);
      output.text=text;
    }else if(node.kind==="merge"||node.kind==="batch"){
      const collected=Object.values(values).flat().filter(value=>value!==undefined);
      if(collected.length>1000)throw blocked("Merge/batch node exceeds the 1,000-value limit.","WORKFLOW_BATCH_TOO_LARGE");
      output=outputFor(node,collected);
      output.items=collected;
    }else if(node.kind==="approval"){
      throw blocked("Approval nodes are paused and resumed by the durable approval repository, not the node adapter.","WORKFLOW_APPROVAL_CONTROLLED");
    }else{
      throw blocked("Node type '"+String(node.kind||"unknown")+"' is not enabled in the Neon adapter. Provider, media and asset execution remain blocked until their durable authorization and financial adapters are registered.","WORKFLOW_NODE_ADAPTER_NOT_READY");
    }
    if(signal?.aborted)throw blocked("Workflow execution was aborted during node evaluation.","WORKFLOW_CANCELLED");
    if(typeof assertLease==="function")await assertLease();
    return boundedOutput(output);
  };
}
