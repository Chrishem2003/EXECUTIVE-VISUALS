import { createElevenLabsAudioAdapter } from "./elevenlabs-audio-adapter.mjs";
import { createElevenLabsDubbingWorker } from "./elevenlabs-dubbing-worker.mjs";
import { startElevenLabsDubbingWorker } from "./elevenlabs-dubbing-worker-supervisor.mjs";
import { createNeonElevenLabsDubbingEventRepository, createNeonElevenLabsDubbingTaskRepository, composeNeonElevenLabsDubbingRepository } from "./neon-elevenlabs-dubbing-event-repository.mjs";

/**
 * Explicit composition root for Dubbing v2. All money, tenant, journal,
 * storage and webhook persistence boundaries remain injected by the hosting
 * runtime. Nothing is enabled or started merely by importing this module.
 */
export function createElevenLabsDubbingRuntime({
 workerId,repository,pool,adapterOptions,supervisorOptions={}
}={}){
 if(!adapterOptions||typeof adapterOptions!=="object"||Array.isArray(adapterOptions))throw new TypeError("Dubbing runtime requires explicit audio adapter options.");
 for(const name of ["authorizeAndReserve","settleActualCost","releaseReservation"]){
  if(typeof adapterOptions[name]!=="function")throw new TypeError("Dubbing runtime requires the governed "+name+" dependency.");
 }
 let resolvedRepository=repository;
 let taskRepository=null;
 if(!resolvedRepository&&pool){
  const eventRepository=createNeonElevenLabsDubbingEventRepository({pool});
  taskRepository=createNeonElevenLabsDubbingTaskRepository({pool});
  resolvedRepository=composeNeonElevenLabsDubbingRepository({eventRepository,taskRepository});
 }
 if(!resolvedRepository)throw new TypeError("Dubbing runtime requires either a composed repository or a Neon PostgreSQL pool.");
 const audioAdapter=createElevenLabsAudioAdapter({...taskRepository,...adapterOptions});
 const worker=createElevenLabsDubbingWorker({workerId,repository:resolvedRepository,audioAdapter});
 return Object.freeze({
  repository:resolvedRepository,
  audioAdapter,
  worker,
  start:()=>startElevenLabsDubbingWorker({worker,...supervisorOptions})
 });
}
