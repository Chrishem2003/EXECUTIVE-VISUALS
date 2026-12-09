const EXECUTION_METHODS=Object.freeze({
  resolveApprovedBudget:"resolveApprovedBudget",
  createRun:"create",
  getRun:"get",
  getRunScope:"getScope",
  getRunForProject:"getForProject",
  listRunsForProject:"listForProject",
  listRuns:"list",
  resumeRunAfterApproval:"resumeAfterApproval",
  getFinancialSettlementContext:"getFinancialSettlementContext",
  finalizeFinancials:"finalizeFinancials",
  setRunState:"setRunState",
  setNodeState:"setNodeState",
  cancelRun:"cancel"
});
const QUEUE_METHODS=Object.freeze({
  enqueueJob:"enqueue",
  deferJob:"defer",
  quarantineJob:"quarantine",
  claimJob:"claim",
  renewJobLease:"renew",
  assertJobLease:"assertLease",
  isCancellationRequested:"cancellationRequested",
  getOwnedJob:"getOwnedJob",
  listOwnedJobEvents:"listOwnedJobEvents",
  cancelQueuedVideoJob:"cancelQueuedVideoJob",
  recoverExpiredJobs:"recover",
  finishJob:"finish"
});
const fail=(message,code="WORKFLOW_REPOSITORY_CONTRACT_INVALID")=>Object.assign(new TypeError(message),{code});
function requireMethods(service,label,mapping){
  if(!service||typeof service!=="object")throw fail("Workflow lifecycle "+label+" adapter is required.");
  for(const [publicName,adapterName] of Object.entries(mapping)){
    if(typeof service[adapterName]!=="function")throw fail("Workflow lifecycle "+label+" adapter is missing "+adapterName+".");
  }
}
function delegate(service,method){
  return async (...args)=>await service[method](...args);
}

/**
 * One asynchronous lifecycle facade over the existing durable execution
 * repository and PostgreSQL queue. Workflow creation remains the execution
 * repository's single transaction (run + job + credit/provider reservations);
 * the queue adapter owns fenced claims, leases, cancellation and recovery.
 *
 * This facade is a contract/composition primitive only. It does not switch
 * the legacy SQLite API executor or create a dual-write path.
 */
export function createWorkflowLifecycleRepository({executionRepository,queue}={}){
  requireMethods(executionRepository,"execution",EXECUTION_METHODS);
  requireMethods(queue,"queue",QUEUE_METHODS);
  if(typeof executionRepository.checkReadiness!=="function")throw fail("Workflow lifecycle execution adapter is missing checkReadiness.");
  if(typeof queue.checkReadiness!=="function")throw fail("Workflow lifecycle queue adapter is missing checkReadiness.");
  if(typeof queue.close!=="function")throw fail("Workflow lifecycle queue adapter is missing close.");

  const facade={};
  for(const [publicName,adapterName] of Object.entries(EXECUTION_METHODS)){
    facade[publicName]=delegate(executionRepository,adapterName);
  }
  for(const [publicName,adapterName] of Object.entries(QUEUE_METHODS)){
    facade[publicName]=delegate(queue,adapterName);
  }
  facade.checkReadiness=async()=>{
    const [execution,queueState]=await Promise.all([
      executionRepository.checkReadiness(),queue.checkReadiness()
    ]);
    const ready=execution?.configured===true&&queueState?.configured===true&&\n      execution?.ready===true&&queueState?.ready===true&&\n      execution?.durableAcrossDeploys===true&&queueState?.durableAcrossDeploys===true;
    return Object.freeze({
      backend:"neon-postgres",
      configured:execution?.configured===true&&queueState?.configured===true,
      ready,
      durableAcrossDeploys:execution?.durableAcrossDeploys===true&&queueState?.durableAcrossDeploys===true,
      execution:Object.freeze({...execution}),
      queue:Object.freeze({...queueState})
    });
  };
  facade.close=async()=>await queue.close();
  return Object.freeze(facade);
}

export const WORKFLOW_LIFECYCLE_EXECUTION_METHODS=Object.freeze(Object.keys(EXECUTION_METHODS));
export const WORKFLOW_LIFECYCLE_QUEUE_METHODS=Object.freeze(Object.keys(QUEUE_METHODS));
