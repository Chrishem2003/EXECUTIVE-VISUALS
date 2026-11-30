const DIRECTORY = Object.freeze([
  {id:"runway",name:"Runway",modalities:["video","image","audio"],route:"direct",match:/^(gen4\.5|model-router)$/i,examples:["Gen-4.5","Model Router"],description:"Video generation, in-context editing and routed creative workflows."},
  {id:"fal",name:"fal.ai",modalities:["video","image","audio","3d"],route:"direct",match:null,examples:["Seedance","Kling","Veo","FLUX","Nano Banana"],description:"Multi-lab inference marketplace across image, video, audio and 3D."},
  {id:"luma",name:"Luma Labs",modalities:["video","image"],route:"direct",match:/^ray-3\.2$/i,examples:["Ray 3.2"],description:"Video generation, source editing, reframing and extension."},
  {id:"google-gemini",name:"Google Gemini / Imagen",modalities:["image","video","text","audio"],route:"direct_or_aggregated",match:/gemini|imagen/i,examples:["Gemini Omni","Nano Banana","Imagen"],description:"Gemini image and multimodal models through verified direct or aggregator routes."},
  {id:"kling",name:"Kling AI",modalities:["video","image"],route:"aggregated",match:/^kling/i,examples:["Kling 4.0","Kling 4.0 Flash","Kling 3.0"],description:"Kling models through an enabled aggregator; direct Kling API remains a separate integration."},
  {id:"seedance",name:"ByteDance Seedance",modalities:["video"],route:"aggregated",match:/seedance/i,examples:["Seedance 2.5"],description:"Seedance cinematic video through an enabled aggregator route."},
  {id:"replicate",name:"Replicate",modalities:["video","image","audio","3d"],route:"direct",match:null,examples:["FLUX","Veo","Kling","Seedance"],description:"Version-pinned model marketplace and asynchronous predictions."},
  {id:"openai",name:"OpenAI",modalities:["image","video","text","audio"],route:"planned",match:null,examples:["GPT Image","Sora"],description:"Direct image, video and multimodal integrations."},
  {id:"veo",name:"Google Veo",modalities:["video"],route:"direct",match:/^veo/i,examples:["Veo 3.1","Veo 3.1 Fast"],description:"Direct Veo video generation; a Gemini image key alone does not enable it."},
  {id:"minimax",name:"MiniMax",modalities:["video","audio"],route:"planned",match:/minimax|hailuo/i,examples:["Hailuo","MiniMax H3"],description:"Video generation and speech."},
  {id:"wan",name:"Alibaba Wan",modalities:["video","image"],route:"planned",match:/^wan/i,examples:["Wan 3.0","Wan 3.0 Prime"],description:"Video and image model family."},
  {id:"xai",name:"xAI",modalities:["video","image"],route:"planned",match:/grok/i,examples:["Grok Imagine Video","Grok Imagine Image"],description:"Grok Imagine image and video generation."},
  {id:"pika",name:"Pika",modalities:["video"],route:"planned",match:/pika/i,examples:["Pika"],description:"Creative video generation and effects."},
  {id:"pixverse",name:"PixVerse",modalities:["video","image"],route:"planned",match:/pixverse/i,examples:["PixVerse"],description:"Short-form video generation and effects."},
  {id:"higgsfield",name:"Higgsfield",modalities:["video","image"],route:"planned",match:/higgsfield/i,examples:["Cinema Studio","Soul"],description:"Cinematic and marketing-oriented generation."},
  {id:"stability",name:"Stability AI",modalities:["image","video","audio"],route:"planned",match:/stability|stable/i,examples:["Stable Image","Stable Video"],description:"Image generation, editing and media tools."},
  {id:"flux",name:"Black Forest Labs",modalities:["image"],route:"planned",match:/flux/i,examples:["FLUX"],description:"FLUX image generation and editing."},
  {id:"ideogram",name:"Ideogram",modalities:["image"],route:"planned",match:/ideogram/i,examples:["Ideogram"],description:"Typography-aware image generation and design."},
  {id:"recraft",name:"Recraft",modalities:["image","vector"],route:"planned",match:/recraft/i,examples:["Recraft V4","Recraft Vector"],description:"Brand-consistent raster and editable vector graphics."},
  {id:"firefly",name:"Adobe Firefly",modalities:["image","video"],route:"planned",match:/firefly/i,examples:["Firefly"],description:"Commercial creative generation and Adobe workflow integration."},
  {id:"leonardo",name:"Leonardo AI",modalities:["image","video"],route:"planned",match:/leonardo/i,examples:["Leonardo"],description:"Image generation and consistent creative assets."},
  {id:"bria",name:"Bria",modalities:["image"],route:"planned",match:/bria|fibo/i,examples:["FIBO"],description:"Commercially oriented image generation and editing."},
  {id:"elevenlabs",name:"ElevenLabs",modalities:["audio","speech","dubbing"],route:"direct",match:/eleven/i,examples:["Eleven v4","Eleven Music","Sound Effects"],description:"Speech, voice design, dubbing, music and sound effects."},
  {id:"cartesia",name:"Cartesia",modalities:["audio","speech"],route:"planned",match:/cartesia|sonic/i,examples:["Sonic"],description:"Low-latency speech generation."},
  {id:"deepgram",name:"Deepgram",modalities:["speech","transcription"],route:"planned",match:/deepgram|nova/i,examples:["Nova"],description:"Speech recognition and audio intelligence."},
  {id:"assemblyai",name:"AssemblyAI",modalities:["speech","transcription"],route:"planned",match:/assembly/i,examples:["Universal"],description:"Transcription, diarization and speech understanding."},
  {id:"heygen",name:"HeyGen",modalities:["avatar","video","translation"],route:"direct",match:/heygen/i,examples:["AI Avatars","Video Translate"],description:"Avatar-led video and localization."},
  {id:"synthesia",name:"Synthesia",modalities:["avatar","video"],route:"planned",match:/synthesia/i,examples:["AI Avatars"],description:"Business and training avatar video."},
  {id:"did",name:"D-ID",modalities:["avatar","video"],route:"planned",match:/d-id/i,examples:["Talking Avatars"],description:"Talking-head and avatar video."},
  {id:"scenario",name:"Scenario",modalities:["image","video","3d"],route:"planned",match:/scenario/i,examples:["Scenario"],description:"Customizable game, product and world asset generation."}
]);

function usableModels(provider) {
  if (!provider || provider.status !== "ready") return [];
  return (Array.isArray(provider.availableModels) ? provider.availableModels : [])
    .filter(model => model && model.available === true && model.executionVerified === true &&
      (model.qualityVerified === true || model.readiness === "ready"))
    .map(model => ({id:String(model.id),name:String(model.label || model.id),provider:String(provider.provider || "")}));
}
function resolveProvider(definition, records) {
  const direct = records.filter(record =>
    (definition.id === "runway" && record.provider === "runway") ||
    (definition.id === "fal" && record.provider === "fal") ||
    (definition.id === "luma" && record.provider === "luma") ||
    (definition.id === "google-gemini" && (record.provider === "gemini" || record.provider === "google")) ||
    (definition.id === "replicate" && record.provider === "replicate") ||
    (definition.id === "veo" && record.provider === "google-veo") ||
    (definition.id === "heygen" && record.provider === "heygen") ||
    (definition.id === "elevenlabs" && record.provider === "elevenlabs"));
  const allModels = records.flatMap(usableModels);
  const routed = definition.match ? allModels.filter(model => definition.match.test(model.id) || definition.match.test(model.name)) : [];
  let models = [], status = "adapter_not_integrated", selectable = false, route = definition.route;
  let reason = "Listed in the provider directory; a production adapter, cost reconciliation and private-output acceptance are not yet complete.";
  if (direct.length) {
    const record = direct.find(item => item.status === "ready") || direct[0];
    models = usableModels(record);
    if (record.status === "ready" && (models.length || (definition.id === "fal" && record.model))) {
      if (definition.id === "fal" && !models.length) models = [{id:String(record.model),name:String(record.model),provider:"fal"}];
      status = "selectable"; selectable = true;
      reason = "Configured adapter passed readiness checks. Each paid job still requires an exact current quote and project-owner approval.";
    } else {
      status = record.status === "ready" ? "unverified" : (record.status || "needs_configuration");
      reason = record.status === "ready" ? "The provider gateway is configured, but no model has passed execution verification." : String(record.reason || "Provider configuration or remote execution approval is incomplete.");
    }
    route = "direct";
  } else if (routed.length) {
    status = "selectable"; selectable = true; route = "aggregated"; models = routed;
    reason = "Selectable through a configured aggregator. Exact model pricing, approval and private-output checks remain mandatory.";
  }
  const contributingRecords = direct.length
    ? direct.filter(record => record.status === "ready" && (usableModels(record).length || (definition.id === "fal" && record.model)))
    : records.filter(record => record.status === "ready" &&
        usableModels(record).some(model => routed.some(match => match.id === model.id && match.provider === model.provider)));
  const capabilitySet = new Set(contributingRecords.flatMap(record => Array.isArray(record.capabilities) ? record.capabilities : []));
  const connectedModalities = [];
  if ([...capabilitySet].some(value => value.startsWith("video."))) connectedModalities.push("video");
  if ([...capabilitySet].some(value => value.startsWith("image."))) connectedModalities.push("image");
  if ([...capabilitySet].some(value => value.startsWith("audio.") || value.startsWith("voice."))) connectedModalities.push("audio");
  if ([...capabilitySet].some(value => value.startsWith("text."))) connectedModalities.push("text");
  if ([...capabilitySet].some(value => value.includes("transcrib") || value.includes("speech.") || value.includes("voice."))) connectedModalities.push("speech");
  return {id:definition.id,name:definition.name,modalities:[...definition.modalities],connectedModalities,route,status,selectable,
    modelCount:models.length,models,modelExamples:[...definition.examples],description:definition.description,reason};
}

/** Provider directory metadata only: no credentials, network requests or generation. */
export function buildCreativeProviderMarketplace({providerCatalog} = {}) {
  const records = Array.isArray(providerCatalog?.providers) ? providerCatalog.providers.filter(item => item && typeof item === "object") : [];
  const providers = DIRECTORY.map(definition => resolveProvider(definition, records));
  const selectable = providers.filter(provider => provider.selectable).length;
  return {
    version:1,providers,
    summary:{total:providers.length,selectable,adapterNotIntegrated:providers.filter(x=>x.status==="adapter_not_integrated").length,
      needsConfiguration:providers.filter(x=>x.status==="needs_configuration"||x.status==="disabled"||x.status==="remote_opt_in_required").length,
      unverified:providers.filter(x=>x.status==="unverified").length},
    policy:{credentialsExposed:false,providerRequestsSubmitted:false,paidGenerationEnabled:false,
      selectableMeansConfiguredAdapterOnly:true,unintegratedProvidersCannotBeSelected:true}
  };
}
