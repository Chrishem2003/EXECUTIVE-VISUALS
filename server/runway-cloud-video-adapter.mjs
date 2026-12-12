import { buildRunwayVideoPayload, buildRunwayImageToVideoPayload, buildRunwayVideoToVideoPayload } from "./runway-video-gateway.mjs";
import { estimateRunwayVideoCredits } from "./runway-video-pricing.mjs";

const API_ORIGIN = "https://api.dev.runwayml.com";
const API_VERSION = "2024-11-06";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RATIOS = Object.freeze({
  "16:9": "1280:720",
  "9:16": "720:1280",
  "1:1": "960:960",
  "4:3": "1104:832",
  "3:4": "832:1104",
  "21:9": "1584:672"
});
const fail = (message, code) => Object.assign(new Error(message), { code });
function validateHappyWanReferenceDurations(videos, audio) {
  for (const [items, label] of [[videos, "video"], [audio, "audio"]]) {
    let total = 0;
    for (const item of items) {
      const seconds = item?.durationSeconds;
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 2 || seconds > 45) {
        throw fail("HappyWan " + label + " references require probed 2–45 second durations.", "VIDEO_INPUT_ASSET_PROBE_INVALID");
      }
      total += seconds;
    }
    if (total > 45) throw fail("HappyWan " + label + " references are limited to 45 seconds combined.", "RUNWAY_INPUT_INVALID");
  }
}
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const UPLOAD_TYPES = Object.freeze({
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
  "video/3gpp": ".3gp",
  "video/ogg": ".ogv",
  "video/x-msvideo": ".avi",
  "video/x-flv": ".flv",
  "video/mpeg": ".mpg",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/wav": ".wav",
  "audio/wave": ".wav",
  "audio/x-wav": ".wav",
  "audio/aac": ".aac",
  "audio/x-aac": ".aac",
  "audio/ogg": ".ogg",
  "audio/webm": ".webm",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac"
});
const isRunwayUri = value => typeof value === "string" && /^runway:\/\/[A-Za-z0-9._~:/?@!const fail = (message, code) => Object.assign(new Error(message), { code });'()*+,;=%-]{1,4980}$/.test(value);

/**
 * Runway multi-model text/image/video-processing adapter for the shared durable worker.
 *
 * Actual billed credits are deliberately not inferred from estimatedCost or
 * the model pricing table. A task-level authoritative billing resolver must
 * be injected before this adapter can be registered.
 */
export function createRunwayCloudVideoAdapter({
  model = process.env.RUNWAY_VIDEO_MODEL || "gen4.5",
  apiKey = process.env.RUNWAY_API_KEY || process.env.RUNWAYML_API_SECRET,
  enabled = process.env.VIDEO_GATEWAY_ENABLED === "true",
  allowRemote = process.env.RUNWAY_VIDEO_ALLOW_REMOTE === "true",
  fetchImpl = globalThis.fetch,
  prepareInput,
  ingestOutputs,
  resolveActualCost,
  assertActualCostReady,
  timeoutMs = 30000
} = {}) {
  const selectedModel = String(model || "").trim();
  if (!["gen4.5", "seedance2_5", "happywan", "happywan_prime", "kling_4", "kling_4_flash", "kling3.0_standard", "kling3.0_pro", "kling3.0_4k", "gemini_omni_flash_1.2", "aleph2", "magnific_video_upscaler_creative", "ruby", "veo3.1", "veo3.1_fast"].includes(selectedModel)) {
    throw fail("This Runway cloud adapter supports only verified Gen-4.5, Seedance, HappyWan, Kling, Gemini Omni, Veo 3.1, Aleph2, Magnific and Ruby profiles.", "RUNWAY_ADAPTER_MODEL_UNSUPPORTED");
  }
  const key = String(apiKey || "").trim();
  if (typeof fetchImpl !== "function") throw new Error("Runway cloud adapter requires fetch.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new Error("Runway timeout is invalid.");
  if (typeof ingestOutputs !== "function" || typeof resolveActualCost !== "function") {
    throw fail("Runway cloud adapter requires private output ingestion and an authoritative task-level billing resolver.", "RUNWAY_EXECUTION_GATES_MISSING");
  }
  if ((selectedModel === "veo3.1" || selectedModel === "veo3.1_fast") && typeof assertActualCostReady !== "function") {
    throw fail("Veo execution requires a live Enterprise task-billing readiness check before provider submission.", "RUNWAY_EXECUTION_GATES_MISSING");
  }

  const assertEnabled = () => {
    if (enabled !== true) throw fail("Video generation is disabled by server configuration.", "VIDEO_GATEWAY_DISABLED");
    if (allowRemote !== true) throw fail("Runway remote video execution is disabled.", "RUNWAY_REMOTE_DISABLED");
    if (!key) throw fail("Configure the Runway API key on the server.", "RUNWAY_CONFIG_INVALID");
  };

  async function request(path, { method = "GET", body = null, submission = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetchImpl(API_ORIGIN + "/v1" + path, {
          method,
          headers: {
            authorization: "Bearer " + key,
            "X-Runway-Version": API_VERSION,
            accept: "application/json",
            ...(body === null ? {} : { "content-type": "application/json" })
          },
          ...(body === null ? {} : { body: JSON.stringify(body) }),
          signal: controller.signal,
          redirect: "error"
        });
      } catch (error) {
        if (submission) {
          throw fail(
            error?.name === "AbortError" ? "Runway submission timed out; task creation is unknown and must be reconciled." : "Runway submission outcome is unknown; reconcile before retrying.",
            "RUNWAY_SUBMISSION_UNKNOWN"
          );
        }
        throw fail(
          error?.name === "AbortError" ? "Runway task request timed out." : "Runway API is temporarily unavailable.",
          error?.name === "AbortError" ? "RUNWAY_TIMEOUT" : "RUNWAY_UNAVAILABLE"
        );
      }
      if (response.status === 429) throw Object.assign(fail("Runway rate limit reached.", "RUNWAY_RATE_LIMITED"), { retryable: true, retryAfterSeconds: 60 });
      if (response.status === 401 || response.status === 403) throw fail("Runway API key is not authorized.", "RUNWAY_ACCESS_DENIED");
      if ([502, 503, 504].includes(response.status)) {
        // Runway Dev documents these load-shedding responses as retryable.
        // The durable queue owns bounded backoff and jitter.
        throw Object.assign(fail("Runway returned a retryable server error.", "RUNWAY_SERVER_ERROR"), { retryable: true, retryAfterSeconds: 30 });
      }
      if (response.status === 500) {
        // HTTP 500 is not listed in the Runway Dev retry matrix. A submission
        // response without a documented no-task guarantee must be reconciled.
        if (submission) throw fail("Runway returned an undocumented HTTP 500 during submission; reconcile before retrying.", "RUNWAY_SUBMISSION_UNKNOWN");
        throw fail("Runway returned an undocumented internal server error.", "RUNWAY_UNAVAILABLE");
      }
      if (response.status >= 500) {
        if (submission) throw fail("Runway returned an undocumented server error during submission; task creation is unknown and must be reconciled before retrying.", "RUNWAY_SUBMISSION_UNKNOWN");
        throw fail("Runway API is temporarily unavailable.", "RUNWAY_UNAVAILABLE");
      }
      if (!response.ok) throw fail("Runway rejected the task request (HTTP " + response.status + ").", "RUNWAY_REQUEST_REJECTED");
      let raw;
      try { raw = await response.text(); }
      catch {
        if (submission) throw fail("Runway accepted or may have accepted the submission but its response could not be read; reconcile before retrying.", "RUNWAY_SUBMISSION_UNKNOWN");
        throw fail("Runway task response could not be read.", "RUNWAY_INVALID_RESPONSE");
      }
      if (Buffer.byteLength(raw) > 1024 * 1024) {
        if (submission) throw fail("Runway submission response exceeded the limit; task creation is unknown and must be reconciled.", "RUNWAY_SUBMISSION_UNKNOWN");
        throw fail("Runway response exceeded the 1 MB limit.", "RUNWAY_INVALID_RESPONSE");
      }
      let data;
      try { data = raw ? JSON.parse(raw) : {}; }
      catch {
        if (submission) throw fail("Runway submission response was invalid; task creation is unknown and must be reconciled.", "RUNWAY_SUBMISSION_UNKNOWN");
        throw fail("Runway returned invalid JSON.", "RUNWAY_INVALID_RESPONSE");
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        if (submission) throw fail("Runway submission response was invalid; task creation is unknown and must be reconciled.", "RUNWAY_SUBMISSION_UNKNOWN");
        throw fail("Runway returned an invalid response object.", "RUNWAY_INVALID_RESPONSE");
      }
      if (submission && (path === "/uploads" ? !isRunwayUri(data.runwayUri) : typeof data.id !== "string" || !data.id.trim())) {
        throw fail("Runway submission response did not include its required task or upload identifier; reconcile before retrying.", "RUNWAY_SUBMISSION_UNKNOWN");
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }


  async function uploadEphemeral({ buffer, filename, mimeType } = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 512 || buffer.length > MAX_UPLOAD_BYTES) {
      throw fail("Runway ephemeral uploads must be between 512 bytes and 200 MiB.", "RUNWAY_INPUT_INVALID");
    }
    const type = String(mimeType || "").toLowerCase();
    const extension = UPLOAD_TYPES[type];
    const name = typeof filename === "string" ? filename.trim() : "";
    if (!extension || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(name) || name.includes("..") ||
        name.slice(name.lastIndexOf(".")).toLowerCase() !== extension) {
      throw fail("Upload filename extension and media type must match.", "RUNWAY_INPUT_INVALID");
    }
    const created = await request("/uploads", {
      method: "POST",
      submission: true,
      body: { filename: name, type: "ephemeral" }
    });
    if (!isRunwayUri(created.runwayUri)) throw fail("Runway returned an invalid ephemeral URI.", "RUNWAY_INVALID_RESPONSE");
    let uploadUrl;
    try { uploadUrl = new URL(created.uploadUrl); } catch {
      throw fail("Runway returned an invalid ephemeral upload URL.", "RUNWAY_INVALID_RESPONSE");
    }
    if (uploadUrl.protocol !== "https:" || uploadUrl.username || uploadUrl.password || uploadUrl.port || uploadUrl.hash) {
      throw fail("Runway returned an unsafe ephemeral upload URL.", "RUNWAY_INVALID_RESPONSE");
    }
    if (!created.fields || typeof created.fields !== "object" || Array.isArray(created.fields) ||
        Object.keys(created.fields).length > 30 ||
        Object.entries(created.fields).some(([field, value]) =>
          !/^[A-Za-z0-9_-]{1,128}$/.test(field) || typeof value !== "string" || value.length > 4096)) {
      throw fail("Runway returned invalid ephemeral upload fields.", "RUNWAY_INVALID_RESPONSE");
    }
    const form = new FormData();
    for (const [field, value] of Object.entries(created.fields)) form.append(field, value);
    form.append("file", new Blob([buffer], { type }), name);
    let response;
    try { response = await fetchImpl(uploadUrl, { method: "POST", body: form, redirect: "error" }); }
    catch { throw fail("Runway ephemeral upload failed; allocate a new upload before retrying.", "RUNWAY_UPLOAD_FAILED"); }
    if (!response.ok) throw fail("Runway ephemeral upload failed; allocate a new upload before retrying.", "RUNWAY_UPLOAD_FAILED");
    return created.runwayUri;
  }

  function taskId(value) {
    const id = String(value || "");
    if (!UUID.test(id)) throw fail("Runway task ID is invalid.", "RUNWAY_TASK_ID_INVALID");
    return id;
  }

  function buildVeoRequest(input) {
    if (!input || input.provider !== "runway" || input.model !== selectedModel) throw fail("Veo job identity does not match the selected adapter.", "VIDEO_JOB_INPUT_MISMATCH");
    if (input.operation && !["text-to-video", "image-to-video"].includes(input.operation)) throw fail("Veo supports only text-to-video and image-to-video operations.", "RUNWAY_INPUT_INVALID");
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    if (prompt.length > 1000) throw fail("Veo prompts are limited to 1,000 characters.", "RUNWAY_INPUT_INVALID");
    const imageToVideo = input.operation === "image-to-video" || input.promptImage !== undefined;
    if (!prompt && !imageToVideo) throw fail("Veo text-to-video requires a prompt.", "RUNWAY_INPUT_INVALID");
    const duration = input.durationSeconds;
    if (![4, 6, 8].includes(duration)) throw fail("Veo duration must be 4, 6 or 8 seconds.", "RUNWAY_INPUT_INVALID");
    const aspect = input.aspectRatio || "16:9";
    if (!["16:9", "9:16"].includes(aspect)) throw fail("Veo supports 16:9 or 9:16 aspect ratios.", "RUNWAY_INPUT_INVALID");
    const resolution = input.resolution || "720p";
    if (!["720p", "1080p"].includes(resolution)) throw fail("Veo resolution must be 720p or 1080p.", "RUNWAY_INPUT_INVALID");
    if (resolution === "1080p" && duration !== 8) throw fail("Veo 1080p output is available only for 8-second clips.", "RUNWAY_INPUT_INVALID");
    if (input.audio !== undefined && typeof input.audio !== "boolean") throw fail("Veo audio must be a boolean.", "RUNWAY_INPUT_INVALID");
    if (input.seed !== undefined && (!Number.isSafeInteger(input.seed) || input.seed < 0 || input.seed > 4294967295)) throw fail("Veo seed must be an unsigned 32-bit integer.", "RUNWAY_INPUT_INVALID");
    if (input.negativePrompt !== undefined && (typeof input.negativePrompt !== "string" || !input.negativePrompt.trim() || input.negativePrompt.length > 1000)) throw fail("Veo negative prompts must contain 1 to 1,000 characters.", "RUNWAY_INPUT_INVALID");
    let promptImage;
    if (imageToVideo) {
      promptImage = input.promptImage;
      if (typeof promptImage === "string") promptImage = [{ uri: promptImage, position: "first" }];
      if (!Array.isArray(promptImage) || promptImage.length < 1 || promptImage.length > 2 ||
          promptImage.some(frame => !frame || !isRunwayUri(frame.uri) || !["first", "last"].includes(frame.position)) ||
          new Set(promptImage.map(frame => frame.position)).size !== promptImage.length ||
          !promptImage.some(frame => frame.position === "first")) {
        throw fail("Veo image-to-video requires one first frame and may include one last frame; last-frame-only requests are invalid.", "RUNWAY_INPUT_INVALID");
      }
    }
    const ratio = resolution === "1080p"
      ? (aspect === "16:9" ? "1920:1080" : "1080:1920")
      : (aspect === "16:9" ? "1280:720" : "720:1280");
    const body = {
      model: selectedModel,
      ...(prompt ? { promptText: prompt } : {}),
      ...(imageToVideo ? { promptImage } : {}),
      ratio, duration,
      ...(typeof input.audio === "boolean" ? { audio: input.audio } : {}),
      ...(input.negativePrompt ? { negativePrompt: input.negativePrompt.trim() } : {}),
      ...(input.seed !== undefined ? { seed: input.seed } : {})
    };
    return Object.freeze({ endpoint: imageToVideo ? "/image_to_video" : "/text_to_video", body, duration, audio: input.audio !== false });
  }

  return Object.freeze({
    provider: "runway",
    model: selectedModel,
    minimumPollIntervalMs: 5000,

    async prepareInput(input, context) {
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          input.provider !== "runway" || input.model !== selectedModel) {
        throw fail("Runway job identity does not match the selected adapter.", "VIDEO_JOB_INPUT_MISMATCH");
      }
      const isVideoEdit = input.operation === "video-to-video";
      const isVideoUpscale = input.operation === "video-upscale";
      const isVideoHdr = input.operation === "video-to-hdr";
      const isVeo = selectedModel === "veo3.1" || selectedModel === "veo3.1_fast";
      const isImageToVideo = input.operation === "image-to-video" || Boolean(input.startFrameAssetId) || Boolean(input.endFrameAssetId);
      const hasReferences = (Array.isArray(input.referenceAssetIds) && input.referenceAssetIds.length > 0) ||
        (Array.isArray(input.referenceImageAssetIds) && input.referenceImageAssetIds.length > 0) ||
        (Array.isArray(input.referenceVideoAssetIds) && input.referenceVideoAssetIds.length > 0) ||
        (Array.isArray(input.referenceAudioAssetIds) && input.referenceAudioAssetIds.length > 0) ||
        Boolean(input.referenceAudioAssetId) || Boolean(input.referenceImageDataUrl) || Boolean(input.sourceVideoAssetId) ||
        Boolean(input.startFrameAssetId) || Boolean(input.endFrameAssetId) ||
        (Array.isArray(input.keyframeAssetIds) && input.keyframeAssetIds.length > 0);
      if ((hasReferences || isVideoEdit || isVideoUpscale || isVideoHdr || isImageToVideo) && typeof prepareInput !== "function") {
        throw fail("Runway source and reference assets require an authenticated project-scoped input resolver.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
      }
      if (typeof prepareInput !== "function") return input;
      const prepared = await prepareInput(input, context);
      if (!prepared || typeof prepared !== "object" || Array.isArray(prepared)) {
        throw fail("Runway private input preparation returned an invalid payload.", "VIDEO_INPUT_ASSET_RESOLUTION_FAILED");
      }
      if (isVeo) {
        if (isImageToVideo) {
          let firstFrameUri = prepared.promptImageUri || prepared.firstFrameUri;
          let lastFrameUri = prepared.lastFrameUri;
          if (prepared.firstFrame) firstFrameUri = await uploadEphemeral(prepared.firstFrame);
          if (prepared.lastFrame) lastFrameUri = await uploadEphemeral(prepared.lastFrame);
          if (!isRunwayUri(firstFrameUri)) throw fail("Veo image-to-video requires an authorized first-frame upload.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
          if (input.endFrameAssetId && !isRunwayUri(lastFrameUri)) throw fail("Veo last-frame interpolation requires an authorized last-frame upload.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
          return { ...input, promptImage: [
            { uri: firstFrameUri, position: "first" },
            ...(lastFrameUri ? [{ uri: lastFrameUri, position: "last" }] : [])
          ] };
        }
        return input;
      }
      if (isImageToVideo) {
        if (!["gen4.5", "seedance2_5", "happywan", "happywan_prime", "kling_4", "kling_4_flash", "kling3.0_standard", "kling3.0_pro", "kling3.0_4k", "gemini_omni_flash_1.2"].includes(selectedModel)) throw fail("The selected Runway model does not support the verified first-frame generation path.", "RUNWAY_ADAPTER_MODEL_UNSUPPORTED");
        if (["happywan","happywan_prime"].includes(selectedModel) && prepared.imageReferenceMode === true) {
          const images = Array.isArray(prepared.referenceImages) ? prepared.referenceImages : [];
          const videos = Array.isArray(prepared.referenceVideos) ? prepared.referenceVideos : [];
          const audio = Array.isArray(prepared.referenceAudio) ? prepared.referenceAudio : [];
          if (images.length < 1 || images.length > 50 || videos.length > 10 || audio.length > 10) throw fail("HappyWan image-reference collections exceed the documented limits.", "RUNWAY_INPUT_INVALID");
          validateHappyWanReferenceDurations(videos, audio);
          const promptImageReferences = [], referenceVideos = [], referenceAudio = [];
          for (const item of images) promptImageReferences.push({ uri: await uploadEphemeral(item) });
          for (const item of videos) referenceVideos.push({ type: "video", uri: await uploadEphemeral(item), durationSeconds: item.durationSeconds });
          for (const item of audio) referenceAudio.push({ type: "audio", uri: await uploadEphemeral(item), durationSeconds: item.durationSeconds });
          return { ...input, promptImageReferences, referenceVideos, referenceAudio };
        }
        if (selectedModel === "seedance2_5" && prepared.imageReferenceMode === true) {
          const images = Array.isArray(prepared.referenceImages) ? prepared.referenceImages : [];
          const audio = Array.isArray(prepared.referenceAudio) ? prepared.referenceAudio : [];
          if (images.length < 1 || images.length > 30 || audio.length > 10) throw fail("Seedance image-to-video reference collections exceed the documented limits.", "RUNWAY_INPUT_INVALID");
          const promptImageReferences = [];
          const referenceAudio = [];
          for (const item of images) promptImageReferences.push({ uri: await uploadEphemeral(item) });
          for (const item of audio) referenceAudio.push({ uri: await uploadEphemeral(item) });
          return { ...input, promptImageReferences, referenceAudio };
        }
        if (["happywan","happywan_prime"].includes(selectedModel) && (prepared.firstFrame || prepared.lastFrame)) {
          if (prepared.referenceVideos?.length || prepared.referenceAudio?.length) throw fail("HappyWan keyframes cannot be combined with video or audio references.", "RUNWAY_INPUT_INVALID");
          const promptImageKeyframes = [];
          if (prepared.firstFrame) promptImageKeyframes.push({ uri: await uploadEphemeral(prepared.firstFrame), position: "first" });
          if (prepared.lastFrame) promptImageKeyframes.push({ uri: await uploadEphemeral(prepared.lastFrame), position: "last" });
          return { ...input, promptImageKeyframes };
        }
        if (selectedModel === "seedance2_5" && prepared.firstFrame) {
          const promptImageKeyframes = [{ uri: await uploadEphemeral(prepared.firstFrame), position: "first" }];
          if (prepared.lastFrame) promptImageKeyframes.push({ uri: await uploadEphemeral(prepared.lastFrame), position: "last" });
          return { ...input, promptImageKeyframes };
        }
        let promptImageUri = prepared.promptImageUri;
        if (prepared.firstFrame) promptImageUri = await uploadEphemeral(prepared.firstFrame);
        if (!isRunwayUri(promptImageUri)) throw fail("Image-to-video requires a Runway ephemeral first-frame upload resolved from the authorized asset.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
        return { ...input, promptImageUri };
      }
      if (isVideoHdr) {
        if (selectedModel !== "ruby") throw fail("HDR conversion requires the verified Ruby profile.", "RUNWAY_ADAPTER_MODEL_UNSUPPORTED");
        let videoUri = prepared.videoUri;
        if (prepared.sourceVideo) videoUri = await uploadEphemeral(prepared.sourceVideo);
        if (!isRunwayUri(videoUri)) throw fail("HDR conversion requires a Runway ephemeral URI resolved from the authorized source asset.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
        return { ...input, videoUri };
      }
      if (["happywan","happywan_prime"].includes(selectedModel) && input.operation === "text-to-video" &&
          (Array.isArray(prepared.referenceImages) || Array.isArray(prepared.referenceVideos) || Array.isArray(prepared.referenceAudio))) {
        const references = [], referenceVideos = [], referenceAudio = [];
        const images = Array.isArray(prepared.referenceImages) ? prepared.referenceImages : [];
        const videos = Array.isArray(prepared.referenceVideos) ? prepared.referenceVideos : [];
        const audio = Array.isArray(prepared.referenceAudio) ? prepared.referenceAudio : [];
        if (images.length > 50 || videos.length > 10 || audio.length > 10) throw fail("HappyWan reference collections exceed the documented limits.", "RUNWAY_INPUT_INVALID");
        validateHappyWanReferenceDurations(videos, audio);
        for (const item of images) references.push({ uri: await uploadEphemeral(item) });
        for (const item of videos) referenceVideos.push({ type: "video", uri: await uploadEphemeral(item), durationSeconds: item.durationSeconds });
        for (const item of audio) referenceAudio.push({ type: "audio", uri: await uploadEphemeral(item), durationSeconds: item.durationSeconds });
        return { ...input, references, referenceVideos, referenceAudio };
      }
      if (selectedModel === "seedance2_5" && input.operation === "text-to-video" &&
          (Array.isArray(prepared.referenceImages) || Array.isArray(prepared.referenceVideos) || Array.isArray(prepared.referenceAudio))) {
        const references = [];
        const referenceVideos = [];
        const referenceAudio = [];
        const images = Array.isArray(prepared.referenceImages) ? prepared.referenceImages : [];
        const videos = Array.isArray(prepared.referenceVideos) ? prepared.referenceVideos : [];
        const audio = Array.isArray(prepared.referenceAudio) ? prepared.referenceAudio : [];
        if (images.length > 30 || videos.length > 10 || audio.length > 10) {
          throw fail("Seedance reference collections exceed the documented limits.", "RUNWAY_INPUT_INVALID");
        }
        for (const item of images) references.push({ uri: await uploadEphemeral(item) });
        for (const item of videos) referenceVideos.push({ uri: await uploadEphemeral(item) });
        for (const item of audio) referenceAudio.push({ uri: await uploadEphemeral(item) });
        return { ...input, references, referenceVideos, referenceAudio };
      }
      if (!isVideoEdit && !isVideoUpscale) return prepared;
      if (isVideoUpscale) {
        if (selectedModel !== "magnific_video_upscaler_creative") throw fail("Video upscaling requires the verified Magnific video-upscaler profile.", "RUNWAY_ADAPTER_MODEL_UNSUPPORTED");
        let videoUri = prepared.videoUri;
        if (prepared.sourceVideo) videoUri = await uploadEphemeral(prepared.sourceVideo);
        if (!isRunwayUri(videoUri)) throw fail("Video upscaling requires a Runway ephemeral URI resolved from the authorized source asset.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
        return { ...input, videoUri };
      }
      let videoUri = prepared.videoUri;
      if (prepared.sourceVideo) videoUri = await uploadEphemeral(prepared.sourceVideo);
      if (!isRunwayUri(videoUri)) throw fail("Video-to-video requires a Runway ephemeral URI resolved from the authorized source asset.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
      const sourceFrames = Array.isArray(prepared.keyframes) ? prepared.keyframes : [];
      if (sourceFrames.length > 5) throw fail("Video-to-video accepts at most five keyframe assets.", "RUNWAY_INPUT_INVALID");
      const keyframes = [];
      for (const frame of sourceFrames) {
        const uri = frame?.buffer
          ? await uploadEphemeral({ buffer: frame.buffer, filename: frame.filename, mimeType: frame.mimeType })
          : frame?.uri;
        if (!isRunwayUri(uri) || !Number.isFinite(frame?.at) || frame.at < 0 || frame.at > 30) {
          throw fail("Video-to-video keyframes must be authorized Runway uploads with valid timestamps.", "RUNWAY_INPUT_INVALID");
        }
        keyframes.push({ uri, at: frame.at });
      }
      if (selectedModel === "aleph2") return { ...input, videoUri, keyframes };
      const metadata = prepared.sourceMetadata;
      const sourceMetadata = metadata;
      const happyWan = ["happywan","happywan_prime"].includes(selectedModel);
      if (happyWan) {
        if (!metadata || !Number.isFinite(metadata.durationSeconds) || metadata.durationSeconds < 2 || metadata.durationSeconds > 45) {
          throw fail("HappyWan video edits require probed source duration between 2 and 45 seconds.", "VIDEO_INPUT_ASSET_PROBE_INVALID");
        }
        if (keyframes.length) throw fail("HappyWan video-to-video uses the source clip and typed references, not timestamped Aleph keyframes.", "RUNWAY_INPUT_INVALID");
        const mode = input.mode || "reference";
        if (!["reference","edit","extend"].includes(mode)) throw fail("HappyWan video mode must be reference, edit or extend.", "RUNWAY_INPUT_INVALID");
        const images = Array.isArray(prepared.referenceImages) ? prepared.referenceImages : [];
        const videos = Array.isArray(prepared.referenceVideos) ? prepared.referenceVideos : [];
        const audio = Array.isArray(prepared.referenceAudio) ? prepared.referenceAudio : [];
        if (images.length > 50 || videos.length > (mode === "reference" ? 9 : 0) || audio.length > (mode === "extend" ? 0 : 10)) {
          throw fail("HappyWan video-edit reference collections exceed the mode-specific documented limits.", "RUNWAY_INPUT_INVALID");
        }
        if (mode === "extend" && (images.length || videos.length || audio.length)) {
          throw fail("HappyWan extend mode accepts only the source video and prompt, with no additional references.", "RUNWAY_INPUT_INVALID");
        }
        if (mode === "edit" && videos.length) throw fail("HappyWan edit mode accepts image and audio references, but no additional video references.", "RUNWAY_INPUT_INVALID");
        if (mode === "edit" && (input.durationSeconds !== undefined || input.duration !== undefined)) {
          throw fail("HappyWan edit mode follows the source length and does not accept a duration field.", "RUNWAY_INPUT_INVALID");
        }
        if (mode === "extend" && input.durationSeconds === undefined && input.duration === undefined) throw fail("HappyWan extend mode requires an explicit output duration.", "RUNWAY_INPUT_INVALID");
        const durationSeconds = mode === "edit" ? undefined : Number(input.durationSeconds ?? input.duration ?? 5);
        if (durationSeconds !== undefined && (!Number.isInteger(durationSeconds) || durationSeconds < 2 || durationSeconds > 45)) {
          throw fail("HappyWan reference and extend duration must be a whole number from 2 to 45 seconds.", "RUNWAY_INPUT_INVALID");
        }
        if (mode !== "edit" && metadata.durationSeconds + durationSeconds > 90) {
          throw fail("HappyWan source video plus output duration cannot exceed 90 seconds.", "RUNWAY_INPUT_INVALID");
        }
        if (mode === "edit" && metadata.durationSeconds * 2 > 90) throw fail("HappyWan edit output must fit the 90-second combined input/output limit.", "RUNWAY_INPUT_INVALID");
        const references = [], referenceVideos = [], referenceAudio = [];
        for (const item of images) references.push({ uri: await uploadEphemeral(item) });
        let referenceVideoSeconds = 0, referenceAudioSeconds = 0;
        for (const item of videos) {
          const seconds = Number(item.durationSeconds);
          if (!Number.isFinite(seconds) || seconds < 2 || seconds > 45) throw fail("HappyWan video references require probed 2–45 second durations.", "VIDEO_INPUT_ASSET_PROBE_INVALID");
          referenceVideoSeconds += seconds;
          referenceVideos.push({ type: "video", uri: await uploadEphemeral(item), durationSeconds: seconds });
        }
        for (const item of audio) {
          const seconds = Number(item.durationSeconds);
          if (!Number.isFinite(seconds) || seconds < 2 || seconds > 45) throw fail("HappyWan audio references require probed 2–45 second durations.", "VIDEO_INPUT_ASSET_PROBE_INVALID");
          referenceAudioSeconds += seconds;
          referenceAudio.push({ type: "audio", uri: await uploadEphemeral(item), durationSeconds: seconds });
        }
        if (referenceVideoSeconds > 45 || referenceAudioSeconds > 45) throw fail("HappyWan video and audio references are each limited to 45 seconds combined.", "RUNWAY_INPUT_INVALID");
        return { ...input, videoUri, mode, sourceMetadata, sourceDurationSeconds: metadata.durationSeconds,
          ...(durationSeconds !== undefined ? { durationSeconds } : {}),
          references, referenceVideos, referenceAudio, referenceVideoSeconds, referenceAudioSeconds };
      }
      if (!metadata || !Number.isFinite(metadata.durationSeconds) || !Number.isInteger(metadata.width) ||
          !Number.isInteger(metadata.height) || !Number.isFinite(metadata.frameRate)) {
        throw fail("Seedance and Kling video edits require probed source metadata before submission.", "VIDEO_INPUT_ASSET_PROBE_INVALID");
      }
      if (selectedModel === "seedance2_5") {
        if (metadata.durationSeconds > 30 || Math.min(metadata.width, metadata.height) < 480) {
          throw fail("Seedance 2.5 source video must be at most 30 seconds and at least 480p.", "RUNWAY_INPUT_INVALID");
        }
        if (keyframes.length) throw fail("Seedance 2.5 video-to-video keyframe overlays are not supported by this worker path.", "RUNWAY_INPUT_INVALID");
        const mode = input.mode || "reference";
        if (!["reference", "extend", "edit"].includes(mode)) throw fail("Seedance 2.5 video mode must be reference, extend or edit.", "RUNWAY_INPUT_INVALID");
        if (mode === "edit" && input.duration !== "auto") throw fail("Seedance 2.5 edit mode requires duration='auto'.", "RUNWAY_INPUT_INVALID");
        return { ...input, videoUri, mode, sourceMetadata };
      }
      if (selectedModel === "kling_4") {
        const aspect = metadata.width / metadata.height;
        if (metadata.durationSeconds < 3 || metadata.durationSeconds > 30 ||
            Math.min(metadata.width, metadata.height) < 700 ||
            metadata.frameRate < 24 || metadata.frameRate > 60 || aspect < 0.4 || aspect > 2.5) {
          throw fail("Kling 4 source video must meet its duration, dimensions, frame-rate and aspect-ratio requirements.", "RUNWAY_INPUT_INVALID");
        }
        if (keyframes.length) throw fail("Kling 4 video-to-video does not accept this worker's timestamped keyframe payload.", "RUNWAY_INPUT_INVALID");
        return { ...input, videoUri, sourceMetadata };
      }
      if (selectedModel === "gemini_omni_flash_1.2") {
        const mode = input.mode || "reference";
        if (!["reference", "extend", "edit"].includes(mode)) throw fail("Gemini Omni 1.2 video mode must be reference, extend or edit.", "RUNWAY_INPUT_INVALID");
        const maxSourceSeconds = mode === "extend" ? 30 : 10;
        if (!Number.isFinite(metadata.durationSeconds) || metadata.durationSeconds <= 0 || metadata.durationSeconds > maxSourceSeconds || mode === "edit" && metadata.durationSeconds >= 10) {
          throw fail("Gemini Omni 1.2 reference sources must be at most 10 seconds, edit sources must be under 10 seconds, and extend sources must be at most 30 seconds.", "RUNWAY_INPUT_INVALID");
        }
        if (keyframes.length) throw fail("Gemini Omni 1.2 video-to-video does not accept timestamped keyframe uploads in this worker.", "RUNWAY_INPUT_INVALID");
        if (mode === "edit" && input.duration !== "auto") throw fail("Gemini Omni 1.2 edit mode requires duration='auto'.", "RUNWAY_INPUT_INVALID");
        if (mode === "extend" && input.duration !== "auto" && (!Number.isInteger(input.duration) || input.duration < 3 || input.duration > 15)) {
          throw fail("Gemini Omni 1.2 extend duration must be auto or 3–15 seconds.", "RUNWAY_INPUT_INVALID");
        }
        return { ...input, videoUri, mode, sourceMetadata };
      }
      if (selectedModel === "kling_4_flash") {
        const aspect = metadata.width / metadata.height;
        if (metadata.durationSeconds < 3 || metadata.durationSeconds > 21 ||
            Math.min(metadata.width, metadata.height) < 700 ||
            metadata.frameRate < 24 || metadata.frameRate > 60 || aspect < 0.4 || aspect > 2.5) {
          throw fail("Kling 4.0 Flash source video must be 3–21 seconds, at least 700px on each side, 24–60 fps and within 0.4–2.5 aspect ratio.", "RUNWAY_INPUT_INVALID");
        }
        if (keyframes.length) throw fail("Kling 4.0 Flash source editing does not accept this worker's timestamped keyframe payload.", "RUNWAY_INPUT_INVALID");
        return { ...input, videoUri, sourceMetadata };
      }
      throw fail("Video-to-video is not enabled for this Runway model profile.", "RUNWAY_ADAPTER_MODEL_UNSUPPORTED");
    },

    ...(selectedModel === "veo3.1" || selectedModel === "veo3.1_fast" ? {
      async preflight(input = {}) {
        // Run the exact model request validator during the non-billable quote
        // so invalid prompts, frame pairs, ratios, seeds and model identities
        // cannot be approved and fail only after the worker starts.
        const requestPlan = buildVeoRequest(input);
        const duration = requestPlan.duration;
        const audio = requestPlan.audio;
        const creditsPerSecond = selectedModel === "veo3.1"
          ? (audio ? 40 : 20)
          : (audio ? 15 : 10);
        const estimatedCredits = duration * creditsPerSecond;
        return Object.freeze({
          billable: false, provider: "runway", model: selectedModel,
          estimatedCredits, estimatedUsd: Number((estimatedCredits * 0.01).toFixed(2)), currency: "USD",
          pricingSource: "https://dev.runwayml.com/learn/veo-3-1-api",
          audio, durationSeconds: duration
        });
      }
    } : {}),

    ...(["happywan","happywan_prime"].includes(selectedModel) ? {
      async preflight(input = {}) {
        const operation = input.operation || "text-to-video";
        const isVideo = operation === "video-to-video";
        const mode = isVideo ? (input.mode || "reference") : null;
        const sourceDurationSeconds = Number(input.sourceDurationSeconds ?? input.sourceMetadata?.durationSeconds ?? input.sourceVideoDurationSeconds);
        if (isVideo && (!Number.isFinite(sourceDurationSeconds) || sourceDurationSeconds < 2 || sourceDurationSeconds > 45)) {
          throw fail("HappyWan video-to-video preflight requires probed source duration between 2 and 45 seconds.", "VIDEO_INPUT_ASSET_PROBE_INVALID");
        }
        if (isVideo && !["reference","edit","extend"].includes(mode)) throw fail("HappyWan video mode must be reference, edit or extend.", "RUNWAY_INPUT_INVALID");
        if (isVideo && mode === "edit" && (input.durationSeconds !== undefined || input.duration !== undefined)) throw fail("HappyWan edit mode does not accept a duration field.", "RUNWAY_INPUT_INVALID");
        if (isVideo && mode === "extend" && input.durationSeconds === undefined && input.duration === undefined) throw fail("HappyWan extend preflight requires an explicit output duration.", "RUNWAY_INPUT_INVALID");
        const durationSeconds = isVideo && mode === "edit" ? sourceDurationSeconds : Number(input.durationSeconds ?? input.duration ?? 5);
        const images = Array.isArray(input.references) ? input.references : Array.isArray(input.promptImageReferences) ? input.promptImageReferences : Array.isArray(input.referenceImages) ? input.referenceImages : [];
        const videos = Array.isArray(input.referenceVideos) ? input.referenceVideos : [];
        const audio = Array.isArray(input.referenceAudio) ? input.referenceAudio : [];
        const imageCount = images.length || (Array.isArray(input.referenceImageAssetIds) ? input.referenceImageAssetIds.length : 0);
        const videoCount = videos.length || (Array.isArray(input.referenceVideoAssetIds) ? input.referenceVideoAssetIds.length : 0);
        const audioCount = audio.length || (Array.isArray(input.referenceAudioAssetIds) ? input.referenceAudioAssetIds.length : input.referenceAudioAssetId ? 1 : 0);
        if (imageCount > 50 || videoCount > (isVideo ? 9 : 10) || audioCount > 10) throw fail("HappyWan reference counts exceed the documented model limits.", "RUNWAY_INPUT_INVALID");
        if (isVideo && mode === "extend" && (imageCount || videoCount || audioCount)) throw fail("HappyWan extend mode accepts no additional references.", "RUNWAY_INPUT_INVALID");
        if (isVideo && mode === "edit" && videoCount) throw fail("HappyWan edit mode accepts image and audio references, but no additional video references.", "RUNWAY_INPUT_INVALID");
        const sumDurations = (items, explicit, count, label) => {
          if (explicit !== undefined) return Number(explicit);
          if (count === 0) return 0;
          if (items.length !== count || items.some(item => !Number.isFinite(Number(item.durationSeconds)))) throw fail(label + " durations are required for a safe preflight estimate.", "RUNWAY_PRICE_INPUT_REQUIRED");
          return items.reduce((sum,item)=>sum+Number(item.durationSeconds),0);
        };
        const referenceVideoSeconds = sumDurations(videos, input.referenceVideoSeconds, videoCount, "HappyWan reference video");
        const referenceAudioSeconds = sumDurations(audio, input.referenceAudioSeconds, audioCount, "HappyWan reference audio");
        const estimate = estimateRunwayVideoCredits({
          model: selectedModel, durationSeconds, resolution: input.resolution || "720p", audio: input.audio,
          inputVideoSeconds: isVideo ? sourceDurationSeconds : 0, referenceVideoSeconds,
          referenceImageCount: imageCount, referenceAudioCount: audioCount, referenceAudioSeconds,
          inputType: isVideo ? "video" : operation === "image-to-video" ? "image" : "text",
          pricingDate: input.pricingDate || new Date().toISOString().slice(0,10)
        });
        return Object.freeze({ ...estimate, provider: "runway", model: selectedModel, billable: false,
          pricingSource: "https://dev.runway.com/learn/happywan-api", operation, mode,
          sourceDurationSeconds: isVideo ? sourceDurationSeconds : null, durationSeconds });
      }
    } : {}),
    async submit(input) {
      assertEnabled();
      if (!input || input.provider !== "runway" || input.model !== selectedModel) {
        throw fail("Runway job identity does not match the selected adapter.", "VIDEO_JOB_INPUT_MISMATCH");
      }
      if (input.draft !== undefined && typeof input.draft !== "boolean") {
        throw fail("Draft mode must be an explicit boolean when supplied.", "RUNWAY_INPUT_INVALID");
      }
      if (input.draft === true && selectedModel !== "seedance2_5") {
        throw fail("Draft previews are supported only by Seedance 2.5.", "RUNWAY_INPUT_INVALID");
      }
      if (input.draft === true && input.resolution !== "480p") {
        throw fail("Seedance draft requests must explicitly reserve and select the 480p preview tier.", "RUNWAY_INPUT_INVALID");
      }
      if (input.draftTaskId !== undefined) {
        if (selectedModel !== "seedance2_5" || input.draft === true || input.resolution !== "1080p" ||
            typeof input.draftTaskId !== "string" || !UUID.test(input.draftTaskId) ||
            input.operation !== "text-to-video") {
          throw fail("Seedance draft enhancement requires a valid succeeded preview task, the 1080p tier and the text-to-video enhancement operation.", "RUNWAY_INPUT_INVALID");
        }
        const submitted = await request("/text_to_video", {
          method: "POST", submission: true,
          body: { model: "seedance2_5", draftTaskId: taskId(input.draftTaskId) }
        });
        return { taskId: taskId(submitted.id), status: "queued", metadata: { operation: "seedance-draft-enhancement", sourceDraftTaskId: input.draftTaskId } };
      }
      if (input.operation === "video-to-hdr") {
        if (selectedModel !== "ruby" || !isRunwayUri(input.videoUri)) {
          throw fail("Ruby HDR requires a prepared source video upload.", "RUNWAY_INPUT_INVALID");
        }
        const outputFormat = input.outputFormat ?? "hdr10";
        if (!["hdr10", "hlg"].includes(outputFormat)) throw fail("Ruby HDR output must be hdr10 or hlg in this MP4 worker.", "RUNWAY_INPUT_INVALID");
        const submitted = await request("/video_to_hdr", {
          method: "POST", submission: true,
          body: { model: "ruby", videoUri: input.videoUri, outputFormat }
        });
        return { taskId: taskId(submitted.id), status: "queued" };
      }
      if (input.operation === "video-upscale") {
        if (selectedModel !== "magnific_video_upscaler_creative" || !isRunwayUri(input.videoUri)) {
          throw fail("Magnific video upscaling requires a prepared source video upload.", "RUNWAY_INPUT_INVALID");
        }
        const resolution = input.resolution ?? "2k";
        if (!["720p", "1k", "2k", "4k"].includes(resolution)) throw fail("Video upscale resolution must be 720p, 1k, 2k or 4k.", "RUNWAY_INPUT_INVALID");
        const bounded = (value, label) => {
          if (value == null) return undefined;
          if (!Number.isInteger(value) || value < 0 || value > 100) throw fail(label + " must be an integer from 0 to 100.", "RUNWAY_INPUT_INVALID");
          return value;
        };
        const flavor = input.flavor ?? "natural";
        if (!["vivid", "natural"].includes(flavor)) throw fail("Video upscale flavor must be vivid or natural.", "RUNWAY_INPUT_INVALID");
        const creativity = bounded(input.creativity, "Creativity");
        const sharpen = bounded(input.sharpen, "Sharpen");
        const smartGrain = bounded(input.smartGrain, "Smart grain");
        const submitted = await request("/video_upscale", {
          method: "POST", submission: true,
          body: {
            model: selectedModel, videoUri: input.videoUri, resolution, flavor,
            ...(creativity !== undefined ? { creativity } : {}),
            ...(sharpen !== undefined ? { sharpen } : {}),
            ...(smartGrain !== undefined ? { smartGrain } : {}),
            ...(typeof input.fpsBoost === "boolean" ? { fpsBoost: input.fpsBoost } : {})
          }
        });
        return { taskId: taskId(submitted.id), status: "queued" };
      }
      if (input.operation === "video-to-video" && ["aleph2", "seedance2_5", "happywan", "happywan_prime", "kling_4", "kling_4_flash", "gemini_omni_flash_1.2"].includes(selectedModel)) {
        const promptLimit = ["happywan","happywan_prime"].includes(selectedModel) ? 25000 : selectedModel === "seedance2_5" ? 15000 : ["kling_4", "kling_4_flash"].includes(selectedModel) ? 26000 : selectedModel === "gemini_omni_flash_1.2" ? 4000 : selectedModel.startsWith("kling3.0_") ? 2500 : 1000;
        const hasMultiPrompt = Array.isArray(input.multiPrompt) && input.multiPrompt.length > 0;
        if ((!hasMultiPrompt && (typeof input.prompt !== "string" || !input.prompt.trim())) || typeof input.prompt === "string" && input.prompt.length > promptLimit) {
          throw fail("Video-edit prompt is empty or exceeds the selected model's limit.", "RUNWAY_INPUT_INVALID");
        }
        if (!isRunwayUri(input.videoUri)) throw fail("Video-to-video requires a prepared private source upload.", "RUNWAY_INPUT_INVALID");
        let body;
        if (selectedModel === "aleph2") {
          const keyframes = Array.isArray(input.keyframes) ? input.keyframes : [];
          if (keyframes.length > 5 || keyframes.some((frame, index) =>
            !isRunwayUri(frame?.uri) || !Number.isFinite(frame.at) || frame.at < 0 || frame.at > 30 ||
            (index > 0 && frame.at <= keyframes[index - 1].at))) {
            throw fail("Video-edit keyframes must be ordered, valid Runway uploads (maximum five).", "RUNWAY_INPUT_INVALID");
          }
          body = { model: selectedModel, videoUri: input.videoUri, promptText: input.prompt.trim(),
            ...(keyframes.length ? { keyframes } : {}), outputFormat: "mp4" };
        } else if (["happywan","happywan_prime"].includes(selectedModel)) {
          body = buildRunwayVideoToVideoPayload({
            model: selectedModel, videoUri: input.videoUri, prompt: input.prompt,
            mode: input.mode || "reference", durationSeconds: input.durationSeconds,
            aspectRatio: input.aspectRatio || "16:9", resolution: input.resolution || "provider_default",
            audio: input.audio, references: input.references, referenceVideos: input.referenceVideos,
            referenceAudio: input.referenceAudio, sourceDurationSeconds: input.sourceDurationSeconds,
            outputFormat: "mp4"
          });

        } else if (selectedModel === "seedance2_5") {
          const mode = input.mode || "reference";
          if (input.draft === true && mode !== "reference") throw fail("Seedance draft previews are supported only in reference mode, not extend or edit mode.", "RUNWAY_INPUT_INVALID");
          if (input.draft === true && input.resolution !== "480p") throw fail("Seedance draft previews are fixed at 480p.", "RUNWAY_INPUT_INVALID");
          body = { model: selectedModel, videoUri: input.videoUri, promptText: input.prompt.trim(), mode,
            ...(input.draft === true ? { draft: true } : {}),
            ...(typeof input.audio === "boolean" ? { audio: input.audio } : {}) };
          if (mode === "reference") {
            const referencePayload = buildRunwayVideoPayload({
              model: selectedModel, prompt: String(input.prompt || "").trim(),
              durationSeconds: input.durationSeconds === undefined ? 5 : input.durationSeconds,
              aspectRatio: input.aspectRatio || "16:9",
              resolution: input.resolution || "provider_default", draft: input.draft === true
            });
            body = { ...body, duration: referencePayload.duration, ratio: referencePayload.ratio };
          } else if (mode === "extend") {
            const duration = input.duration !== undefined ? input.duration : input.durationSeconds === undefined ? "auto" : input.durationSeconds;
            if (duration !== "auto" && (!Number.isInteger(duration) || duration < 4 || duration > 30)) {
              throw fail("Seedance extend duration must be auto or 4–30 seconds.", "RUNWAY_INPUT_INVALID");
            }
            body.duration = duration;
          } else if (mode === "edit") {
            if (input.duration !== "auto") throw fail("Seedance edit mode requires duration='auto'.", "RUNWAY_INPUT_INVALID");
            body.duration = "auto";
          } else throw fail("Seedance video mode must be reference, extend or edit.", "RUNWAY_INPUT_INVALID");
        } else if (selectedModel === "kling_4_flash") {
          const duration = input.durationSeconds === undefined ? 5 : input.durationSeconds;
          if (!Number.isInteger(duration) || duration < 3 || duration > 20) {
            throw fail("Kling 4.0 Flash video edits require an output duration from 3 to 20 seconds.", "RUNWAY_INPUT_INVALID");
          }
          body = { model: selectedModel, videoUri: input.videoUri, promptText: input.prompt.trim(), duration };
        } else if (selectedModel === "gemini_omni_flash_1.2") {
          const mode = input.mode || "reference";
          body = { model: selectedModel, videoUri: input.videoUri, promptText: input.prompt.trim(), mode };
          if (mode === "reference") {
            const duration = input.durationSeconds === undefined ? 5 : input.durationSeconds;
            const resolution = input.resolution || "720p";
            const ratio = buildRunwayVideoPayload({
              model: selectedModel, prompt: input.prompt.trim(), durationSeconds: duration,
              aspectRatio: input.aspectRatio || "16:9", resolution
            });
            body.duration = duration;
            body.ratio = ratio.ratio;
          } else if (mode === "extend") {
            const duration = input.duration === undefined ? "auto" : input.duration;
            if (duration !== "auto" && (!Number.isInteger(duration) || duration < 3 || duration > 15)) {
              throw fail("Gemini Omni 1.2 extend duration must be auto or 3–15 seconds.", "RUNWAY_INPUT_INVALID");
            }
            body.duration = duration;
            body.resolution = input.resolution || "720p";
          } else if (mode === "edit") {
            if (input.duration !== "auto") throw fail("Gemini Omni 1.2 edit mode requires duration='auto'.", "RUNWAY_INPUT_INVALID");
            body.duration = "auto";
            body.resolution = input.resolution || "720p";
          } else {
            throw fail("Gemini Omni 1.2 video mode must be reference, extend or edit.", "RUNWAY_INPUT_INVALID");
          }
        } else {
          body = { model: selectedModel, videoUri: input.videoUri, promptText: input.prompt.trim() };
        }
        const submitted = await request("/video_to_video", { method: "POST", submission: true, body });
        if (["happywan","happywan_prime"].includes(selectedModel)) {
          return { taskId: taskId(submitted.id), status: "queued", metadata: Object.freeze({
            operation: "video-to-video", model: selectedModel, mode: body.mode,
            sourceVideoAssetId: input.sourceVideoAssetId || null,
            sourceDurationSeconds: input.sourceDurationSeconds,
            sourceIsImmutable: true,
            outputSegmentOnly: body.mode === "extend",
            joinSourceRequired: body.mode === "extend"
          }) };
        }
        return { taskId: taskId(submitted.id), status: "queued" };
      }
      if (selectedModel === "veo3.1" || selectedModel === "veo3.1_fast") {
        const requestPlan = buildVeoRequest(input);
        await assertActualCostReady();
        const submitted = await request(requestPlan.endpoint, { method: "POST", submission: true, body: requestPlan.body });
        return { taskId: taskId(submitted.id), status: "queued", metadata: { submittedAt: new Date().toISOString() } };
      }

      if (input.operation && !["text-to-video", "image-to-video"].includes(input.operation)) {
        throw fail("The selected Runway model does not support this operation.", "RUNWAY_INPUT_INVALID");
      }
      const promptLimit = selectedModel === "seedance2_5" ? 15000 : ["kling_4", "kling_4_flash"].includes(selectedModel) ? 26000 : selectedModel === "gemini_omni_flash_1.2" ? 4000 : selectedModel.startsWith("kling3.0_") ? 2500 : 1000;
      const hasMultiPrompt = Array.isArray(input.multiPrompt) && input.multiPrompt.length > 0;
      const hasSeedanceReferences = selectedModel === "seedance2_5" &&
        (Array.isArray(input.references) && input.references.length > 0 ||
         Array.isArray(input.referenceVideos) && input.referenceVideos.length > 0 ||
         Array.isArray(input.promptImageReferences) && input.promptImageReferences.length > 0 ||
         Array.isArray(input.referenceAudio) && input.referenceAudio.length > 0);
      if ((!hasMultiPrompt && !hasSeedanceReferences && (typeof input.prompt !== "string" || !input.prompt.trim())) || typeof input.prompt === "string" && input.prompt.length > promptLimit) {
        throw fail("Runway prompt is empty or exceeds the selected model's limit.", "VIDEO_JOB_INPUT_MISMATCH");
      }
      if (!["seedance2_5","happywan","happywan_prime"].includes(selectedModel) && (
        input.referenceAssetIds?.length || input.referenceImageAssetIds?.length ||
        input.referenceAudioAssetIds?.length || input.referenceVideoAssetIds?.length || input.referenceImageDataUrl
      )) {
        throw fail("Reference collections require a model-specific verified adapter.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
      }
      const imageToVideo = input.operation === "image-to-video" || Boolean(input.startFrameAssetId);
      let payload;
      if (imageToVideo) {
        const happyWan = ["happywan","happywan_prime"].includes(selectedModel);
        const seedanceReferenceMode = selectedModel === "seedance2_5" && Array.isArray(input.promptImageReferences) && input.promptImageReferences.length > 0;
        const seedanceKeyframeMode = selectedModel === "seedance2_5" && Array.isArray(input.promptImageKeyframes) && input.promptImageKeyframes.length > 0;
        const happyWanReferenceMode = happyWan && Array.isArray(input.promptImageReferences) && input.promptImageReferences.length > 0;
        const happyWanKeyframeMode = happyWan && Array.isArray(input.promptImageKeyframes) && input.promptImageKeyframes.length > 0;
        const imageReferencesReady = seedanceReferenceMode || seedanceKeyframeMode || happyWanReferenceMode || happyWanKeyframeMode;
        if (!imageReferencesReady && !isRunwayUri(input.promptImageUri)) throw fail("Image-to-video requires a prepared Runway first-frame upload or verified model-specific reference collection.", "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
        payload = {
          ...buildRunwayImageToVideoPayload({
            model: selectedModel,
            prompt: typeof input.prompt === "string" ? input.prompt.trim() : "",
            promptImage: Array.isArray(input.promptImageReferences) ? input.promptImageReferences : Array.isArray(input.promptImageKeyframes) ? input.promptImageKeyframes : "data:image/png;base64,AA==",
            referenceVideos: input.referenceVideos,
            referenceAudio: input.referenceAudio,
            audio: typeof input.audio === "boolean" ? input.audio : undefined,
            durationSeconds: input.durationSeconds === undefined ? 5 : input.durationSeconds,
            aspectRatio: input.aspectRatio || "16:9",
            resolution: input.resolution || "provider_default", draft: input.draft === true,
            multiPrompt: input.multiPrompt,
            shotType: input.shotType || "customize"
          }),
          promptImage: Array.isArray(input.promptImageReferences) ? input.promptImageReferences : Array.isArray(input.promptImageKeyframes) ? input.promptImageKeyframes : input.promptImageUri,
          ...(Array.isArray(input.referenceVideos) && input.referenceVideos.length ? { referenceVideos: input.referenceVideos.map(item => item?.type ? { type: item.type, uri: item.uri } : { uri: item?.uri }) } : {}),
          ...(Array.isArray(input.referenceAudio) && input.referenceAudio.length ? { referenceAudio: input.referenceAudio.map(item => item?.type ? { type: item.type, uri: item.uri } : { uri: item?.uri }) } : {})
        };
      } else {
        payload = buildRunwayVideoPayload({
          model: selectedModel,
          prompt: typeof input.prompt === "string" ? input.prompt.trim() : "",
          durationSeconds: input.durationSeconds === undefined ? 5 : input.durationSeconds,
          aspectRatio: input.aspectRatio || "16:9",
          resolution: input.resolution || "provider_default", draft: input.draft === true,
          multiPrompt: input.multiPrompt,
          shotType: input.shotType || "customize",
          references: input.references,
          referenceVideos: input.referenceVideos,
          referenceAudio: input.referenceAudio,
          audio: typeof input.audio === "boolean" ? input.audio : undefined
        });
      }
      if (typeof input.audio === "boolean" && ["seedance2_5", "happywan", "happywan_prime", "kling3.0_standard", "kling3.0_pro", "kling3.0_4k"].includes(selectedModel)) {
        payload = { ...payload, audio: input.audio };
      }
      const submitted = await request(imageToVideo ? "/image_to_video" : "/text_to_video", {
        method: "POST",
        submission: true,
        body: payload
      });
      return { taskId: taskId(submitted.id), status: "queued" };
    },

    async getStatus(providerTaskId) {
      assertEnabled();
      const id = taskId(providerTaskId);
      const task = await request("/tasks/" + id);
      if (task.id !== id || typeof task.status !== "string") {
        throw fail("Runway task status response does not match the persisted task.", "RUNWAY_INVALID_RESPONSE");
      }
      if (task.status === "PENDING" || task.status === "THROTTLED") return { status: "queued" };
      if (task.status === "RUNNING") return { status: "running" };
      if (task.status === "FAILED") {
        return { status: "failed", failure: "Runway task failed.", failureCode: "RUNWAY_TASK_FAILED" };
      }
      if (task.status === "CANCELED" || task.status === "CANCELLED") return { status: "canceled", failure: "Runway task was canceled.", failureCode: "RUNWAY_TASK_CANCELED" };
      if (task.status !== "SUCCEEDED") throw fail("Runway returned an unsupported task state.", "RUNWAY_INVALID_RESPONSE");
      if (!Array.isArray(task.output) || task.output.length < 1 || task.output.length > 10) {
        throw fail("Runway completed without a bounded output URL collection.", "VIDEO_OUTPUT_COLLECTION_INVALID");
      }
      const outputUrls = [...new Set(task.output)];
      if (outputUrls.length !== task.output.length || outputUrls.some(raw => {
        try {
          const url = new URL(raw);
          return url.protocol !== "https:" || url.username || url.password || url.port || url.hash;
        } catch { return true; }
      })) {
        throw fail("Runway returned an unsafe or duplicate output URL.", "VIDEO_OUTPUT_URL_REJECTED");
      }
      return { status: "succeeded", taskId: id, outputUrls, provider: "runway", model: selectedModel };
    },

    async cancel(providerTaskId) {
      assertEnabled();
      return request("/tasks/" + taskId(providerTaskId), { method: "DELETE" });
    },

    async ingestOutputs(args) {
      return ingestOutputs({ ...args, provider: "runway", model: selectedModel });
    },

    async resolveActualCost(args) {
      return resolveActualCost({ ...args, provider: "runway", model: selectedModel });
    }
  });
}
