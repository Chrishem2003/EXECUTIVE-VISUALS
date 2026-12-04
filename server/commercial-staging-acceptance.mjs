const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const check=(id,passed,detail)=>({id,status:passed?"passed":"blocked",detail});

export function evaluateCommercialStagingHealth({httpStatus,payload}={}){
  const body=object(payload)?payload:{};
  const auth=object(body.authSession)?body.authSession:{};
  const projects=object(body.cloudProjects)?body.cloudProjects:{};
  const artifacts=object(body.creativeArtifacts)?body.creativeArtifacts:{};
  const media=object(body.cloudMedia)?body.cloudMedia:{};
  const worker=object(body.cloudVideoWorker)?body.cloudVideoWorker:{};
  const billing=object(body.billing)?body.billing:{};
  const paddlePesapal=object(billing.paddlePesapal)?billing.paddlePesapal:{};
  const checks=[
    check("health-endpoint",httpStatus===200&&body.status==="ok","The staging health endpoint must return HTTP 200 and status=ok."),
    check("supabase-owner-auth",body.authMode==="supabase"&&auth.configurationReady===true&&auth.opaqueCookie===true&&auth.encryptedServerTokens===true,"Supabase authentication and encrypted server-managed sessions must be configured."),
    check("durable-project-database",body.database!=="sqlite"&&projects.ready===true&&projects.durableAcrossDeploys===true,"Project metadata must use a verified durable database, not SQLite."),
    check("durable-creative-artifacts",artifacts.ready===true&&artifacts.durableAcrossDeploys===true,"Creative direction and storyboard artifacts must pass their live durable-storage check."),
    check("private-cloud-media",media.enabled===true&&media.ready===true&&media.storage!=="local-disk","Private cloud media storage must be enabled and verified."),
    check("remote-video-worker",worker.enabled===true&&worker.remoteExecutionGates===true&&worker.providerCredentialConfigured===true&&worker.outputHostAllowlistConfigured===true,"A real provider-backed worker, remote execution gates and output host allowlist must be configured."),
    check("commercial-billing",billing.enabled===true&&billing.providerKeyConfigured===true&&billing.webhookSecretConfigured===true&&paddlePesapal.ready===true,"Provider credentials, webhook verification and Paddle/Pesapal sandbox acceptance must all pass.")
  ];
  return {ready:checks.every(item=>item.status==="passed"),checks};
}
