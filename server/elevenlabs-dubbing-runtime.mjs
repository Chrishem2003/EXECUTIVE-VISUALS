import { createElevenLabsAudioAdapter } from "./elevenlabs-audio-adapter.mjs";
import { createElevenLabsDubbingWorker } from "./elevenlabs-dubbing-worker.mjs";
import { startElevenLabsDubbingWorker } from "./elevenlabs-dubbing-worker-supervisor.mjs";

/**
 * Explicit composition root for Dubbing v2. All money, tenant, journal,
 * storage and webhook persistence boundaries remain injected by the hosting
 * runtime. Nothing is enabled or started merely by importing this module.
 */
export function createElevenLabsDubbingRuntime({
 workerId,repository,adapterOptions,supervisorOptions={}
}={}){
 if(!adapterOptions||typeof adapterOptions!=="object"||Array.isArray(adapterOptions))throw new TypeError("Dubbing runtime requires explicit audio adapter options.");
 for(const name of ["authorizeAndReserve","settleActualCost","releaseReservation"]){
  if(typeof adapterOptions[name]!=="function")throw new TypeError("Dubbing runtime requires the governed "+name+" dependency.");
 }
 const audioAdapter=createElevenLabsAudioAdapter(adapterOptions);
 const worker=createElevenLabsDubbingWorker({workerId,repository,audioAdapter});
 return Object.freeze({
  audioAdapter,
  worker,
  start:()=>startElevenLabsDubbingWorker({worker,...supervisorOptions})
 });
}
