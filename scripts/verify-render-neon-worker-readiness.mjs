import {evaluateRenderNeonWorkerReadiness} from "../server/render-neon-worker-readiness.mjs";

const result=evaluateRenderNeonWorkerReadiness({
 env:process.env,
 render:{
  serviceType:process.env.RENDER_SERVICE_TYPE,
  plan:process.env.RENDER_SERVICE_PLAN,
  environment:process.env.RENDER_SERVICE_ENVIRONMENT,
  branch:process.env.RENDER_SERVICE_BRANCH,
  autoDeploy:process.env.RENDER_AUTO_DEPLOY
 }
});
console.log(JSON.stringify(result,null,2));
if(!result.ready)process.exitCode=1;
