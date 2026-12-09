const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const VALID_STATUS=new Set(["pending","running","completed","failed","blocked","awaiting_approval","skipped"]);

export function getNeonWorkflowExpectedNodeIds(snapshot){
 if(!object(snapshot)||!Array.isArray(snapshot.nodes)||snapshot.nodes.length<1||snapshot.nodes.length>500)return null;
 const graphIds=new Set();
 for(const node of snapshot.nodes){
  if(!object(node)||typeof node.id!=="string"||!node.id.trim()||node.id.length>256||graphIds.has(node.id))return null;
  graphIds.add(node.id);
 }
 if(snapshot.runPlan!==undefined&&snapshot.runPlan!==null&&(!object(snapshot.runPlan)||
  (Object.hasOwn(snapshot.runPlan,"includedNodeIds")&&!Array.isArray(snapshot.runPlan.includedNodeIds))))return null;
 const included=Array.isArray(snapshot.runPlan?.includedNodeIds)?snapshot.runPlan.includedNodeIds:
  Array.isArray(snapshot.runPlan?.executionOrder)?snapshot.runPlan.executionOrder:snapshot.nodes.map(node=>node.id);
 if(included.length<1||included.length>500||new Set(included).size!==included.length||
  included.some(id=>typeof id!=="string"||!graphIds.has(id)))return null;
 return included;
}

export function validateNeonWorkflowExecutionNodes(run,nodes){
 const expected=getNeonWorkflowExpectedNodeIds(run?.snapshot);
 if(!expected||!Array.isArray(nodes)||nodes.length!==expected.length)return false;
 const seen=new Set();
 for(const node of nodes){
  if(!object(node)||typeof node.nodeId!=="string"||!node.nodeId.trim()||node.nodeId.length>256||
   !VALID_STATUS.has(node.status)||!Number.isSafeInteger(node.attempt)||node.attempt<0||
   !Number.isSafeInteger(node.nodeIndex)||node.nodeIndex<0||seen.has(node.nodeId))return false;
  const expectedIndex=expected.indexOf(node.nodeId);
  if(expectedIndex<0||node.nodeIndex!==expectedIndex)return false;
  seen.add(node.nodeId);
 }
 return seen.size===expected.length;
}
