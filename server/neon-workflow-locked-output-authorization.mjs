const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Authorize immutable/reused workflow outputs against the same durable,
 * owner/project-scoped Neon asset registry used by the worker.
 *
 * This function deliberately does not accept a SQLite database or fall back
 * to local asset metadata when durable dispatch is enabled.
 */
export async function authorizeNeonWorkflowLockedOutputs({
  graph,
  reusedNodeIds,
  ownerId,
  projectId,
  assets
}={}) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(reusedNodeIds)) {
    return Object.freeze({ready:false,authorized:false,reason:"input_invalid"});
  }
  const nodes=new Map(graph.nodes.map(node=>[node?.id,node]));
  const assetIds=new Set();
  for (const nodeId of reusedNodeIds) {
    const node=nodes.get(nodeId);
    if (!node) return Object.freeze({ready:false,authorized:false,reason:"node_missing"});
    const locked=Array.isArray(node.lockedOutputIds)?node.lockedOutputIds:[];
    if (locked.length>50) return Object.freeze({ready:false,authorized:false,reason:"asset_limit"});
    for (const assetId of locked) {
      if (typeof assetId!=="string" || !UUID.test(assetId)) {
        return Object.freeze({ready:false,authorized:false,reason:"asset_id_invalid"});
      }
      assetIds.add(assetId);
    }
  }
  if (assetIds.size===0) return Object.freeze({ready:true,authorized:true,checked:0});
  if (!UUID.test(String(ownerId||"")) || !UUID.test(String(projectId||"")) ||
      typeof assets?.get!=="function") {
    return Object.freeze({ready:false,authorized:false,reason:"durable_asset_repository_unavailable"});
  }
  for (const assetId of assetIds) {
    let asset;
    try {
      asset=await assets.get({assetId,ownerId,projectId});
    } catch {
      return Object.freeze({ready:false,authorized:false,reason:"durable_asset_lookup_failed"});
    }
    if (!asset) return Object.freeze({ready:true,authorized:false,reason:"locked_output_missing"});
    if (asset.id!==assetId || asset.ownerId!==ownerId || asset.projectId!==projectId || asset.state!=="ready") {
      return Object.freeze({ready:false,authorized:false,reason:"durable_asset_receipt_invalid"});
    }
  }
  return Object.freeze({ready:true,authorized:true,checked:assetIds.size});
}
