import { evaluateCommercialStagingHealth } from "../server/commercial-staging-acceptance.mjs";

const base=String(process.env.STAGING_BASE_URL||"").trim();
if(!base){
  console.error("Set STAGING_BASE_URL to the isolated staging origin. No secrets are required.");
  process.exit(2);
}
let url;
try{
  url=new URL(base);
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw new Error();
}catch{
  console.error("STAGING_BASE_URL must be an HTTPS origin without credentials, query or fragment.");
  process.exit(2);
}
const controller=new AbortController();
const timer=setTimeout(()=>controller.abort(),15000);
let response,payload;
try{
  response=await fetch(new URL("/api/health",url.origin),{headers:{accept:"application/json"},redirect:"error",signal:controller.signal});
  const raw=await response.text();
  try{payload=JSON.parse(raw);}catch{payload=null;}
}catch(error){
  console.error(error?.name==="AbortError"?"Staging health request timed out.":"Staging health request failed.");
  process.exitCode=1;
}finally{clearTimeout(timer);}
if(response){
  const result=evaluateCommercialStagingHealth({httpStatus:response.status,payload});
  console.log("Executive Visuals commercial staging acceptance");
  for(const item of result.checks)console.log((item.status==="passed"?"PASS":"BLOCK")+" "+item.id+" — "+item.detail);
  const health=payload&&typeof payload==="object"?payload:{};
  if(health.creativeArtifacts?.errorCode)console.log("Observed creative-artifact error code: "+String(health.creativeArtifacts.errorCode).slice(0,100));
  if(Array.isArray(health.cloudMedia?.blockers)&&health.cloudMedia.blockers.length)console.log("Cloud-media blockers: "+health.cloudMedia.blockers.map(x=>String(x).slice(0,80)).join(", "));
  console.log(result.ready?"RESULT: READY FOR THE NEXT CUSTOMER-JOURNEY TESTS":"RESULT: NOT READY — do not enable paid customer traffic");
  if(!result.ready)process.exitCode=1;
}
