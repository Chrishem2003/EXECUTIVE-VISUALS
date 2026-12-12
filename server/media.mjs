import { spawn, spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, unlink, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { Transform } from "node:stream";
import { addJobEvent, getAccessibleAsset, json, parseJson } from "./db.mjs";
import { createRealEsrganAdapter } from "./ai-upscale-engine.mjs";
import { createVideoAiUpscaleProcessor } from "./video-ai-upscale.mjs";
import { createFlashVsrAdapter } from "./flashvsr-adapter.mjs";
import { createC2paTransformationPreserver } from "./c2pa-transformation-preserver.mjs";
import { buildTimelineClipEffects } from "./timeline-clip-effects.mjs";
import { buildTimelineMotionFilters } from "./timeline-motion.mjs";
import { normalizeClipSpeed, sourceDurationForTimeline, buildAtempoFilter } from "./time-remap.mjs";

const defaultC2paPreserver=createC2paTransformationPreserver();
import { parseBlackFrameEvents, parseSilenceEvents, parseAudioMetrics, parseAudioEnergySamples, parseFreezeEvents, parseSceneChangeTimes, parseTemporalLumaSamples, runOptionalSignalCheck } from "./media-signal-analysis.mjs";
import { buildMediaQualityReport } from "./media-quality.mjs";

const ALLOWED_JOBS = new Set(["media.probe", "media.thumbnail", "media.transcode", "media.audio_extract", "media.audio_replace", "media.proxy", "media.denoise", "media.color", "media.resize", "media.interpolate", "media.upscale", "media.audio-clean", "media.audio-master", "media.ai-upscale", "media.video-ai-upscale", "timeline.render"]);
const CONTAINERS = new Set(["mp4", "webm", "mov", "mkv", "mp3", "wav"]);
const VIDEO_CODECS = new Set(["libx264", "libx265", "libvpx-vp9", "copy"]);
const AUDIO_CODECS = new Set(["aac", "libmp3lame", "libopus", "copy"]);
const PRESETS = new Set(["ultrafast", "veryfast", "fast", "medium", "slow"]);
const MIME_BY_EXT = { jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", webp:"image/webp", mp4:"video/mp4", webm:"video/webm", mov:"video/quicktime", mkv:"video/x-matroska", mp3:"audio/mpeg", wav:"audio/wav" };


function parseSubtitleTime(value){
 const parts=String(value||"").trim().replace(",",".").split(":");
 if(parts.length===3)return Number(parts[0])*3600+Number(parts[1])*60+Number(parts[2]);
 if(parts.length===2)return Number(parts[0])*60+Number(parts[1]);
 return NaN;
}
function formatSubtitleTime(value){
 const ms=Math.max(0,Math.round(value*1000)),hours=Math.floor(ms/3600000),minutes=Math.floor(ms%3600000/60000),seconds=Math.floor(ms%60000/1000),millis=ms%1000;
 return String(hours).padStart(2,"0")+":"+String(minutes).padStart(2,"0")+":"+String(seconds).padStart(2,"0")+","+String(millis).padStart(3,"0");
}
export function buildSrt(content,clip){
 const sourceStart=Number(clip.sourceRange?.start?.value)/Number(clip.sourceRange?.start?.rate);
 const sourceDuration=Number(clip.sourceRange?.duration?.value)/Number(clip.sourceRange?.duration?.rate);
 const timelineStart=Number(clip.timelineStart?.value)/Number(clip.timelineStart?.rate);
 const timelineDuration=Number(clip.duration?.value)/Number(clip.duration?.rate);
 const sourceEnd=sourceStart+sourceDuration,timelineEnd=timelineStart+timelineDuration;
 const blocks=String(content||"").replace(/^\uFEFF/,"").replace(/\r/g,"").split(/\n\s*\n/);
 const cues=[];
 for(const block of blocks){
  const lines=block.split("\n"),timeIndex=lines.findIndex(line=>line.includes("-->"));
  if(timeIndex<0)continue;
  const timing=lines[timeIndex].split("-->"),start=parseSubtitleTime(timing[0]?.trim().split(/\s+/)[0]),end=parseSubtitleTime(timing[1]?.trim().split(/\s+/)[0]);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)continue;
  const clippedStart=Math.max(start,sourceStart),clippedEnd=Math.min(end,sourceEnd);
  if(clippedEnd<=clippedStart)continue;
  const outStart=timelineStart+clippedStart-sourceStart,outEnd=Math.min(timelineEnd,timelineStart+clippedEnd-sourceStart);
  if(outEnd<=outStart)continue;
  const text=lines.slice(timeIndex+1).join("\n").replace(/<[^>]*>/g,"").replace(/\{[^}]*\}/g,"").trim().slice(0,2000);
  if(text)cues.push({start:outStart,end:outEnd,text});
  if(cues.length>5000)throw Object.assign(new Error("Caption file exceeds the 5,000 cue limit."),{code:"CAPTION_LIMIT_EXCEEDED"});
 }
 return cues.map((cue,index)=>(index+1)+"\n"+formatSubtitleTime(cue.start)+" --> "+formatSubtitleTime(cue.end)+"\n"+cue.text).join("\n\n");
}
export function escapeFilterPath(value){
 return String(value).replace(/\\/g,"\\\\").replace(/:/g,"\\:").replace(/'/g,"\\'").replace(/,/g,"\\,").replace(/\[/g,"\\[").replace(/\]/g,"\\]");
}
export function captionStyle(metadata={}){
 const fontName=String(metadata.fontName||"DejaVu Sans").replace(/[^A-Za-z0-9 _-]/g,"").slice(0,48)||"DejaVu Sans";
 const fontSize=Math.max(12,Math.min(96,Math.round(Number(metadata.fontSize)||32)));
 const alignment=Math.max(1,Math.min(9,Math.round(Number(metadata.alignment)||2)));
 const marginV=Math.max(0,Math.min(240,Math.round(Number(metadata.marginV)||42)));
 const outline=Math.max(0,Math.min(8,Number(metadata.outline??2)));
 const shadow=Math.max(0,Math.min(8,Number(metadata.shadow??1)));
 const colour=value=>/^&H[0-9A-Fa-f]{8}$/.test(String(value||""))?String(value):null;
 const hex=value=>{const match=String(value||"").match(/^#([0-9A-Fa-f]{6})$/);if(!match)return null;const rgb=match[1];return "&H00"+rgb.slice(4,6)+rgb.slice(2,4)+rgb.slice(0,2);};
 const primary=colour(metadata.primaryColour)||hex(metadata.primaryColor)||"&H00FFFFFF";
 const outlineColour=colour(metadata.outlineColour)||"&H00000000";
 const backgroundHex=String(metadata.backgroundColor||"#000000").match(/^#([0-9A-Fa-f]{6})$/)?.[1]||"000000";
 const opacity=Math.max(0,Math.min(1,Number(metadata.backgroundOpacity??0.68)));
 const alpha=Math.round((1-opacity)*255).toString(16).padStart(2,"0").toUpperCase();
 const backColour="&H"+alpha+backgroundHex.slice(4,6)+backgroundHex.slice(2,4)+backgroundHex.slice(0,2);
 const box=metadata.backgroundMode!=="none";
 return ["FontName="+fontName,"FontSize="+fontSize,"PrimaryColour="+primary,"OutlineColour="+outlineColour,"BackColour="+backColour,"BorderStyle="+(box?3:1),"Outline="+outline,"Shadow="+shadow,"Alignment="+alignment,"MarginV="+marginV].join(",");
}
export function buildMediaOperationArgs({jobType,input={},sourcePath,outputPath}){
 const fail=message=>{throw Object.assign(new Error(message),{code:"INVALID_MEDIA_OPTIONS"})};
 if(jobType==="media.audio_replace"){
  if(typeof sourcePath!=="string"||!sourcePath||typeof outputPath!=="string"||!outputPath||typeof input.replacementAudioPath!=="string"||!input.replacementAudioPath)fail("Video and replacement audio paths are required.");
  return ["-hide_banner","-y","-i",sourcePath,"-i",input.replacementAudioPath,"-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac","-b:a","192k","-af","apad","-shortest","-movflags","+faststart",outputPath];
 }
 const number=(value,fallback,min,max)=>{const parsed=Number(value??fallback);if(!Number.isFinite(parsed)||parsed<min||parsed>max)fail("Media operation parameter is outside the supported range.");return parsed};
 const base=["-hide_banner","-y","-i",sourcePath],video=["-c:v","libx264","-preset","veryfast","-crf","19","-pix_fmt","yuv420p","-c:a","aac","-b:a","192k","-movflags","+faststart",outputPath];
 let filter;
 if(jobType==="media.audio-clean"){
  const noiseFloor=number(input.noiseFloor,-25,-60,-5),target=number(input.targetLufs,-16,-24,-12);
  const audioFilter="afftdn=nf="+noiseFloor.toFixed(1)+":tn=1,loudnorm=I="+target.toFixed(1)+":TP=-1.5:LRA=11";
  return [...base,"-vn","-af",audioFilter,"-c:a","pcm_s16le","-ar","48000",outputPath];
 }else if(jobType==="media.denoise"){
  const luma=number(input.luma,4,0,10),chroma=number(input.chroma,3,0,10);
  filter=`hqdn3d=${luma.toFixed(2)}:${chroma.toFixed(2)}:${(luma*0.75).toFixed(2)}:${(chroma*0.75).toFixed(2)}`;
 }else if(jobType==="media.color"){
  const brightness=number(input.brightness,0,-1,1),contrast=number(input.contrast,1,0,2),saturation=number(input.saturation,1,0,3);
  filter=`eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}`;
 }else if(jobType==="media.resize"||jobType==="media.upscale"){
  const width=Math.round(number(input.width,jobType==="media.upscale"?2560:1920,256,4320)/2)*2;
  const height=Math.round(number(input.height,jobType==="media.upscale"?1440:1080,144,4320)/2)*2;
  const mode=String(input.fit||"contain");
  if(!["contain","cover"].includes(mode))fail("Choose contain or cover for the resize fit mode.");
  const algorithm=jobType==="media.upscale"?String(input.algorithm||"lanczos"):"lanczos";
  if(!["lanczos","bicubic","spline36"].includes(algorithm))fail("Choose lanczos, bicubic, or spline36 for scaling.");
  const ffmpegScaleFlag=algorithm==="spline36"?"spline":algorithm;
  filter=mode==="cover"?`scale=${width}:${height}:force_original_aspect_ratio=increase:flags=${ffmpegScaleFlag},crop=${width}:${height}`:`scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=${ffmpegScaleFlag},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`;
  if(jobType==="media.upscale"){
   const sharpness=number(input.sharpness,0,0,1.5);
   if(sharpness>0)filter+=`,unsharp=5:5:${sharpness.toFixed(2)}:5:5:0.0`;
  }
  filter+=",setsar=1";
 }else if(jobType==="media.interpolate"){
  const fps=number(input.fps,30,24,60);
  filter=`minterpolate=fps=${fps.toFixed(3)}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`;
 }else fail("Unsupported local media operation.");
 return [...base,"-vf",filter,...video];
}
export function buildAudioMasterAnalysisArgs({sourcePath,input={}}={}) {
 const fail=message=>{throw Object.assign(new Error(message),{code:"INVALID_MEDIA_OPTIONS"})};
 const targetLufs=Number(input.targetLufs??-16),targetLra=Number(input.targetLra??11),truePeakDbtp=Number(input.truePeakDbtp??-1.5);
 if(typeof sourcePath!=="string"||!sourcePath)fail("An audio source path is required.");
 if(!Number.isFinite(targetLufs)||targetLufs< -24||targetLufs> -12)fail("Integrated loudness target must be between -24 and -12 LUFS.");
 if(!Number.isFinite(targetLra)||targetLra<1||targetLra>20)fail("Loudness range target must be between 1 and 20 LU.");
 if(!Number.isFinite(truePeakDbtp)||truePeakDbtp< -9||truePeakDbtp> -1)fail("True-peak ceiling must be between -9 and -1 dBTP.");
 const filter="loudnorm=I="+targetLufs.toFixed(1)+":LRA="+targetLra.toFixed(1)+":TP="+truePeakDbtp.toFixed(1)+":print_format=json";
 return ["-hide_banner","-nostats","-i",sourcePath,"-map","0:a:0","-af",filter,"-f","null","-"];
}
export function parseAudioMasterMeasurement(stderr) {
 const source=String(stderr||"");
 const start=source.lastIndexOf("{");
 const end=source.indexOf("}",start);
 if(start<0||end<0)throw Object.assign(new Error("FFmpeg did not return EBU R128 loudness measurements."),{code:"AUDIO_MASTER_MEASUREMENT_INVALID"});
 let parsed;
 try{parsed=JSON.parse(source.slice(start,end+1));}catch{throw Object.assign(new Error("FFmpeg loudness measurements could not be parsed."),{code:"AUDIO_MASTER_MEASUREMENT_INVALID"});}
 const fields=["input_i","input_tp","input_lra","input_thresh","target_offset"];
 const values={};
 for(const field of fields){
  const value=Number(parsed[field]);
  if(!Number.isFinite(value))throw Object.assign(new Error("Audio is silent or its loudness measurement is incomplete ("+field+")."),{code:"AUDIO_MASTER_MEASUREMENT_INVALID"});
  values[field]=Number(value.toFixed(3));
 }
 return {integratedLufs:values.input_i,truePeakDbtp:values.input_tp,loudnessRangeLu:values.input_lra,thresholdLufs:values.input_thresh,targetOffsetDb:values.target_offset};
}
export function buildAudioMasterRenderArgs({sourcePath,outputPath,input={},measurement}={}) {
 const fail=message=>{throw Object.assign(new Error(message),{code:"INVALID_MEDIA_OPTIONS"})};
 if(typeof sourcePath!=="string"||!sourcePath||typeof outputPath!=="string"||!outputPath)fail("Audio source and output paths are required.");
 if(!measurement||![measurement.integratedLufs,measurement.truePeakDbtp,measurement.loudnessRangeLu,measurement.thresholdLufs,measurement.targetOffsetDb].every(Number.isFinite))fail("A valid first-pass loudness measurement is required.");
 const targetLufs=Number(input.targetLufs??-16),targetLra=Number(input.targetLra??11),truePeakDbtp=Number(input.truePeakDbtp??-1.5);
 if(!Number.isFinite(targetLufs)||targetLufs< -24||targetLufs> -12||!Number.isFinite(targetLra)||targetLra<1||targetLra>20||!Number.isFinite(truePeakDbtp)||truePeakDbtp< -9||truePeakDbtp> -1)fail("Audio mastering targets are outside supported ranges.");
 const filter="loudnorm=I="+targetLufs.toFixed(1)+":LRA="+targetLra.toFixed(1)+":TP="+truePeakDbtp.toFixed(1)+":measured_I="+measurement.integratedLufs.toFixed(3)+":measured_TP="+measurement.truePeakDbtp.toFixed(3)+":measured_LRA="+measurement.loudnessRangeLu.toFixed(3)+":measured_thresh="+measurement.thresholdLufs.toFixed(3)+":offset="+measurement.targetOffsetDb.toFixed(3)+":linear=true:print_format=summary,aresample=48000";
 return ["-hide_banner","-y","-i",sourcePath,"-map","0:a:0","-vn","-af",filter,"-c:a","pcm_s24le","-ar","48000",outputPath];
}
export function executableAvailable(name) {
  const executable=name==="ffmpeg"?(process.env.FFMPEG_PATH||name):name==="ffprobe"?(process.env.FFPROBE_PATH||name):name;
  const result = spawnSync(executable, ["-version"], { stdio: "ignore", timeout: 3000, windowsHide: true });
  return !result.error && result.status === 0;
}
export function run(bin, args, timeoutMs = 30 * 60 * 1000, jobId = null, activeProcesses = null, shouldCancel = null, maxCaptureBytes = 16000, onResourceMeasurement = null) {
  return new Promise((resolve, reject) => {
    const executable=bin==="ffmpeg"?(process.env.FFMPEG_PATH||bin):bin==="ffprobe"?(process.env.FFPROBE_PATH||bin):bin;
    const startedAt=process.hrtime.bigint();
    const measurementId=randomUUID();
    const child = spawn(executable, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    if(jobId&&activeProcesses)activeProcesses.set(jobId,child);
    let stdout = "", stderr = "", timer, cancellationTimer;
    const append = (current, chunk) => (current + chunk.toString()).slice(-maxCaptureBytes);
    child.stdout.on("data", chunk => { stdout = append(stdout, chunk); });
    child.stderr.on("data", chunk => { stderr = append(stderr, chunk); });
    timer = setTimeout(() => { child.kill("SIGKILL"); reject(Object.assign(new Error("Media operation timed out."), { code:"MEDIA_TIMEOUT" })); }, timeoutMs);
    if(shouldCancel)cancellationTimer=setInterval(()=>{try{if(shouldCancel()&&!child.killed)child.kill("SIGTERM");}catch{}},500);
    child.on("error", error => { clearTimeout(timer); if(cancellationTimer)clearInterval(cancellationTimer); if(jobId&&activeProcesses)activeProcesses.delete(jobId); reject(Object.assign(new Error("Media engine could not start."), { code:"MEDIA_ENGINE_MISSING", cause:error })); });
    child.on("close", code => {
      clearTimeout(timer);
      if(cancellationTimer)clearInterval(cancellationTimer);
      if(jobId&&activeProcesses)activeProcesses.delete(jobId);
      if(bin==="ffmpeg"&&typeof onResourceMeasurement==="function"){
        const quantity=Number(process.hrtime.bigint()-startedAt)/1e9;
        if(Number.isFinite(quantity)&&quantity>0){try{onResourceMeasurement({measurementId,resourceType:"ffmpeg_second",quantity,unit:"second",measuredAt:new Date().toISOString()});}catch{}}
      }
      if (code === 0) resolve({ stdout, stderr });
      else reject(Object.assign(new Error((stderr || "Media operation failed.").slice(-3000)), { code:"MEDIA_PROCESS_FAILED" }));
    });
  });
}
function safeExtension(name, fallback) {
  const ext = extname(name || "").replace(".","").toLowerCase();
  return CONTAINERS.has(ext) || ["jpg","jpeg","png","webp"].includes(ext) ? ext : fallback;
}
export function validateMediaOutputProbe(metadata, mediaType) {
  const streams=Array.isArray(metadata?.streams)?metadata.streams:[];
  const expected=String(mediaType||"").startsWith("video/")?"video":
    String(mediaType||"").startsWith("audio/")?"audio":
    String(mediaType||"").startsWith("image/")?"video":null;
  if(!expected||!streams.some(stream=>stream?.codec_type===expected))
    throw Object.assign(new Error("Media output failed stream validation."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"});
  const duration=Number(metadata?.format?.duration);
  if(Number.isFinite(duration)&&duration<=0)
    throw Object.assign(new Error("Media output has an invalid duration."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"});
  if(!Number.isFinite(duration)&&!streams.some(stream=>Number(stream?.duration)>0))
    throw Object.assign(new Error("Media output has no verifiable duration."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"});
  return {streamCount:streams.length,durationSeconds:Number.isFinite(duration)?duration:null,validatedStreamType:expected};
}

export function buildProxyVideoArgs({sourcePath,outputPath,input={}}={}) {
  const widthValue=Number(input.proxyWidth??960),crfValue=Number(input.proxyCrf??28);
  const width=Number.isFinite(widthValue)?Math.max(320,Math.min(1920,Math.round(widthValue))):960;
  const crf=Number.isFinite(crfValue)?Math.max(18,Math.min(35,Math.round(crfValue))):28;
  if(typeof sourcePath!=="string"||!sourcePath||typeof outputPath!=="string"||!outputPath)throw new Error("Proxy source and output paths are required.");
  return ["-hide_banner","-y","-i",sourcePath,"-vf","scale='min("+width+",iw)':-2","-c:v","libx264","-preset","veryfast","-crf",String(crf),"-maxrate","2M","-bufsize","4M","-c:a","aac","-b:a","128k","-movflags","+faststart",outputPath];
}

export function buildMediaProcessingProvenance({jobType,input={},sourceAsset={}}={}) {
  const allowed = {
    "media.denoise":["luma","chroma"],
    "media.color":["brightness","contrast","saturation"],
    "media.resize":["width","height","fit"],
    "media.upscale":["width","height","fit","algorithm","sharpness"],
    "media.interpolate":["fps"],
    "media.audio-clean":["noiseFloor","targetLufs"],
    "media.audio-master":["targetLufs","targetLra","truePeakDbtp"],
    "media.transcode":["container","videoCodec","audioCodec","preset"],
    "media.proxy":["container","videoCodec","audioCodec","preset","proxyWidth","proxyCrf","proxyProfile"],
    "media.audio_extract":[],
    "media.thumbnail":["seconds"]
  };
  if (!Object.hasOwn(allowed,jobType)) return null;
  const parameters={};
  for(const key of allowed[jobType]) {
    const value=input?.[key];
    if(typeof value==="string"&&value.length<=32) parameters[key]=value;
    else if(typeof value==="number"&&Number.isFinite(value)) parameters[key]=value;
    else if(typeof value==="boolean") parameters[key]=value;
  }
  return {
    schemaVersion:1,
    operation:jobType,
    engine:"ffmpeg",
    method:jobType==="media.upscale"||jobType==="media.resize"?"deterministic-resampling":
      jobType==="media.interpolate"?"optical-flow-frame-interpolation":
      jobType==="media.denoise"?"classical-video-denoising":
      jobType==="media.color"?"deterministic-color-adjustment":
      jobType==="media.audio-clean"?"classical-audio-filtering":
      jobType==="media.audio-master"?"ebu-r128-two-pass-mastering":
      jobType==="media.audio_extract"?"audio-stream-extraction":
      jobType==="media.thumbnail"?"frame-extraction":jobType==="media.proxy"?"editing-proxy-transcode":"deterministic-transcoding",
    sourceAssetId:typeof sourceAsset.id==="string"?sourceAsset.id:null,
    sourceSha256:typeof sourceAsset.sha256==="string"?sourceAsset.sha256:null,
    parameters,
    aiInferencePerformed:false
  };
}

function addAsset(db, job, filePath, originalName, mediaType, size, sha256, derivativeOf, metadata = {}) {
  const id = randomUUID();
  db.prepare("INSERT INTO assets(id,owner_id,project_id,original_name,media_type,byte_size,sha256,storage_path,derivative_of,metadata_json) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(id, job.owner_id, job.project_id, originalName, mediaType, size, sha256, filePath, derivativeOf, json(metadata));
  return { id, name:originalName, mediaType, size, sha256, derivativeOf, metadata };
}


const speedCurveFailure=(message,code)=>{throw Object.assign(new Error(message),{code});};
const speedCurveNumber=value=>Number(value.toFixed(9)).toString();
export function buildTimelineSpeedCurveSegments(clip,duration){
 const curve=clip?.speedCurve;
 if(curve===undefined)return null;
 const clipDurationValue=Number(clip?.duration?.value)/Number(clip?.duration?.rate),clipDuration=Number.isFinite(clipDurationValue)&&clipDurationValue>0?clipDurationValue:duration;
 if(!Array.isArray(curve)||curve.length<2||curve.length>64||curve[0]?.timeSeconds!==0||
    curve.some((point,index)=>!point||!Number.isFinite(point.timeSeconds)||!Number.isFinite(point.speed)||
      point.speed<0.25||point.speed>4||point.timeSeconds<0||point.timeSeconds>clipDuration||
      (index>0&&point.timeSeconds<=curve[index-1].timeSeconds)))
  speedCurveFailure("Variable-speed keyframes require 2–64 ordered points, start at zero and stay within the clip at 0.25×–4×.","INVALID_SPEED_CURVE");
 const evaluate=time=>{
  if(time<=curve[0].timeSeconds)return curve[0].speed;
  for(let index=1;index<curve.length;index++){
   const left=curve[index-1],right=curve[index];
   if(time<=right.timeSeconds){
    const span=right.timeSeconds-left.timeSeconds,ratio=span>0?(time-left.timeSeconds)/span:1;
    return left.speed+(right.speed-left.speed)*ratio;
   }
  }
  return curve[curve.length-1].speed;
 };
 const points=curve.filter(point=>point.timeSeconds<duration).map(point=>({time:point.timeSeconds,speed:point.speed}));
 if(!points.length||points[0].time!==0)speedCurveFailure("Variable-speed keyframes must start at zero.","INVALID_SPEED_CURVE");
 points.push({time:duration,speed:evaluate(duration)});
 let source=0;
 return points.slice(1).map((point,index)=>{
  const previous=points[index],elapsed=point.time-previous.time,sourceStart=source;
  if(elapsed<=0)speedCurveFailure("Variable-speed keyframe intervals must have positive duration.","INVALID_SPEED_CURVE");
  source+=(previous.speed+point.speed)*0.5*elapsed;
  return{timelineStart:previous.time,timelineEnd:point.time,sourceStart,sourceEnd:source,startSpeed:previous.speed,endSpeed:point.speed,slope:(point.speed-previous.speed)/elapsed};
 });
}
export function sourceDurationForTimelineClip(clip,duration){
 const segments=buildTimelineSpeedCurveSegments(clip,duration);
 if(!segments)return sourceDurationForTimeline(duration,normalizeClipSpeed(clip?.speed??1));
 return segments.reduce((total,segment)=>total+segment.sourceEnd-segment.sourceStart,0);
}
export function buildTimelineSpeedCurveSetptsExpression(clip,duration){
 const segments=buildTimelineSpeedCurveSegments(clip,duration);
 if(!segments)return null;
 let expression="("+speedCurveNumber(duration)+"+(T-"+speedCurveNumber(segments[segments.length-1].sourceEnd)+")/"+speedCurveNumber(segments[segments.length-1].endSpeed)+")";
 for(let index=segments.length-1;index>=0;index--){
  const segment=segments[index],delta="(T-"+speedCurveNumber(segment.sourceStart)+")";
  const local=Math.abs(segment.slope)<1e-9?delta+"/"+speedCurveNumber(segment.startSpeed):
   "2*"+delta+"/("+speedCurveNumber(segment.startSpeed)+"+sqrt("+speedCurveNumber(segment.startSpeed*segment.startSpeed)+"+2*"+speedCurveNumber(segment.slope)+"*"+delta+"))";
  expression="if(lt(T,"+speedCurveNumber(segment.sourceEnd)+"),("+speedCurveNumber(segment.timelineStart)+"+("+local+")),"+expression+")";
 }
 return expression;
}
const timelineSpeedAt=(segments,time)=>{
 const segment=segments.find(item=>time<=item.timelineEnd+1e-9)||segments[segments.length-1];
 const elapsed=Math.max(0,Math.min(segment.timelineEnd-segment.timelineStart,time-segment.timelineStart));
 return segment.startSpeed+segment.slope*elapsed;
};
const timelineSourceAt=(segments,time)=>{
 const segment=segments.find(item=>time<=item.timelineEnd+1e-9)||segments[segments.length-1];
 const elapsed=Math.max(0,Math.min(segment.timelineEnd-segment.timelineStart,time-segment.timelineStart));
 return segment.sourceStart+segment.startSpeed*elapsed+0.5*segment.slope*elapsed*elapsed;
};
export function buildTimelineRubberbandCommands(clip,duration,fps){
 const segments=buildTimelineSpeedCurveSegments(clip,duration);
 if(!segments)return null;
 const frameCount=Math.ceil(duration*fps);
 if(frameCount>100000)speedCurveFailure("Variable-speed audio automation exceeds the 100,000-command render safety limit.","SPEED_CURVE_COMPLEXITY_LIMIT");
 const commands=[];
 for(let frame=1;frame<frameCount;frame++){
  const timelineTime=frame/fps,sourceTime=timelineSourceAt(segments,timelineTime),speed=timelineSpeedAt(segments,timelineTime);
  commands.push(speedCurveNumber(sourceTime)+" rubberband@rb tempo "+speedCurveNumber(speed)+";");
 }
 return commands.length?commands.join("\n")+"\n":"";
}

async function renderTimelineJob({db,job,mediaRoot,activeProcesses,onProgress,onResourceMeasurement=null,c2paPreserver=defaultC2paPreserver,c2paSigner=null,c2paSignerMode="local"}){
  const input=parseJson(job.input_json);
  const record=db.prepare("SELECT * FROM timelines WHERE id=? AND archived_at IS NULL").get(String(input.timelineId||""));
  if(!record)throw Object.assign(new Error("Timeline not found."),{code:"TIMELINE_NOT_FOUND"});
  if(record.project_id){
    const access=db.prepare("SELECT p.owner_id,m.role FROM projects p LEFT JOIN project_members m ON m.project_id=p.id AND m.member_id=? WHERE p.id=? AND p.archived_at IS NULL").get(job.owner_id,record.project_id);
    if(!access||access.owner_id!==job.owner_id&&!["editor","owner"].includes(access.role))throw Object.assign(new Error("Timeline is not accessible for rendering."),{code:"TIMELINE_ACCESS_DENIED"});
  }else if(record.owner_id!==job.owner_id)throw Object.assign(new Error("Timeline is not accessible for rendering."),{code:"TIMELINE_ACCESS_DENIED"});
  const timeline=parseJson(record.timeline_json);
  const activeTracks=(timeline.tracks||[]).filter(track=>track.enabled!==false&&(track.clips||[]).some(clip=>clip.enabled!==false));
  const videoTracks=activeTracks.filter(track=>track.kind==="video");
  const audioTracks=activeTracks.filter(track=>track.kind==="audio");
  const overlayTracks=activeTracks.filter(track=>track.kind==="overlay");
  const captionTracks=activeTracks.filter(track=>track.kind==="caption");
  const unsupported=activeTracks.filter(track=>!["video","audio","overlay","caption"].includes(track.kind));
  if(videoTracks.length!==1||unsupported.length)throw Object.assign(new Error("The master renderer requires exactly one primary video track. Unsupported track types: "+unsupported.map(track=>track.kind).join(", ")),{code:"UNSUPPORTED_TIMELINE_FEATURE"});
  const clips=videoTracks[0].clips.filter(clip=>clip.enabled!==false).sort((a,b)=>Number(a.timelineStart.value)/Number(a.timelineStart.rate)-Number(b.timelineStart.value)/Number(b.timelineStart.rate));
  const audioClips=audioTracks.flatMap(track=>track.clips.filter(clip=>clip.enabled!==false)).sort((a,b)=>Number(a.timelineStart.value)/Number(a.timelineStart.rate)-Number(b.timelineStart.value)/Number(b.timelineStart.rate));
  const needsRubberband=audioClips.some(clip=>clip.speedCurve!==undefined);
  if(needsRubberband){
    const capabilities=await run("ffmpeg",["-hide_banner","-filters"],15000,job.id,activeProcesses,()=>db.prepare("SELECT status FROM jobs WHERE id=?").get(job.id)?.status==="cancelled",262144);
    if(!/\brubberband\b/.test((capabilities.stdout||"")+"\n"+(capabilities.stderr||"")))throw Object.assign(new Error("Variable-speed audio export requires an FFmpeg build with librubberband support; this local worker does not provide that filter."),{code:"RUBBERBAND_UNAVAILABLE"});
  }
  const overlayClips=overlayTracks.flatMap(track=>track.clips.filter(clip=>clip.enabled!==false)).sort((a,b)=>Number(a.timelineStart.value)/Number(a.timelineStart.rate)-Number(b.timelineStart.value)/Number(b.timelineStart.rate));
  const captionClips=captionTracks.flatMap(track=>track.clips.filter(clip=>clip.enabled!==false)).sort((a,b)=>Number(a.timelineStart.value)/Number(a.timelineStart.rate)-Number(b.timelineStart.value)/Number(b.timelineStart.rate));
  if(!clips.length)throw Object.assign(new Error("Add at least one enabled clip to the primary video track."),{code:"EMPTY_TIMELINE"});
  const width=Math.max(256,Math.min(7680,Math.floor(Number(timeline.width)||1920)));
  const height=Math.max(144,Math.min(4320,Math.floor(Number(timeline.height)||1080)));
  const fpsNum=Number(timeline.frameRate?.numerator)||24,fpsDen=Number(timeline.frameRate?.denominator)||1,fps=fpsNum/fpsDen;
  const outputDir=join(mediaRoot,"derived");await mkdir(outputDir,{recursive:true});
  const outputId=randomUUID(),outputPath=join(outputDir,outputId+".mp4"),args=["-hide_banner","-y"];
  const segments=[];let cursor=0,inputIndex=0,segmentIndex=0;
  const safeSeconds=value=>Math.max(0,Math.min(86400,Number(value)||0));
  for(const clip of clips){
    const start=safeSeconds(Number(clip.timelineStart.value)/Number(clip.timelineStart.rate));
    const duration=safeSeconds(Number(clip.duration.value)/Number(clip.duration.rate));
    if(duration<=0)continue;
    const speed=normalizeClipSpeed(clip.speed??1),sourceDuration=sourceDurationForTimelineClip(clip,duration),speedExpression=buildTimelineSpeedCurveSetptsExpression(clip,duration);
    if(start+0.000001<cursor)throw Object.assign(new Error("Primary video track contains overlapping clips."),{code:"TIMELINE_OVERLAP"});
    if(start>cursor+0.000001){
      const gap=start-cursor;
      args.push("-f","lavfi","-t",gap.toFixed(6),"-i",`color=c=black:s=${width}x${height}:r=${fpsNum}/${fpsDen}`);
      const label="v"+segmentIndex++;
      segments.push({label,filter:`[${inputIndex}:v]fps=${fpsNum}/${fpsDen},format=yuv420p,setsar=1[${label}]`});
      inputIndex++;
    }
    const asset=getAccessibleAsset(db,job.owner_id,String(clip.assetId),true);
    if(!asset)throw Object.assign(new Error("A timeline source asset is no longer accessible."),{code:"SOURCE_ASSET_NOT_FOUND"});
    const file=join(mediaRoot,asset.storage_path);
    const label="v"+segmentIndex++;
    const sourceStart=safeSeconds(Number(clip.sourceRange?.start?.value)/Number(clip.sourceRange?.start?.rate));
    if(asset.media_type.startsWith("image/")){if(speed!==1||clip.speedCurve!==undefined)throw Object.assign(new Error("Still-image clips do not support speed changes."),{code:"UNSUPPORTED_IMAGE_TIME_REMAP"});args.push("-loop","1","-t",duration.toFixed(6),"-i",file);}
    else if(asset.media_type.startsWith("video/")){args.push("-ss",sourceStart.toFixed(6),"-t",sourceDuration.toFixed(6),"-i",file);}
    else throw Object.assign(new Error("Only still images and video clips are supported on the primary video track."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    const effect=buildTimelineClipEffects(clip.metadata||{}),metadata=clip.metadata||{},motionPoints=Array.isArray(metadata.motionKeyframes)?metadata.motionKeyframes:[];
    const hasMotion=motionPoints.length>0||Number(metadata.x||0)!==0||Number(metadata.y||0)!==0||(metadata.width!==undefined&&Number(metadata.width)!==width)||(metadata.height!==undefined&&Number(metadata.height)!==height)||Number(metadata.opacity??1)!==1||Number(metadata.rotation||0)!==0;
    const retimeFilters=speedExpression?["setpts=\'"+speedExpression+"/TB\'"]:speed===1?[]:["setpts=(PTS-STARTPTS)/"+speed.toFixed(6)];
    const sourceInputIndex=inputIndex,baseFilters=["trim=duration="+sourceDuration.toFixed(6),"setpts=PTS-STARTPTS",...retimeFilters,...effect.preScale];
    if(hasMotion){
      const motion=buildTimelineMotionFilters({x:0,y:0,width,height,opacity:1,rotation:0,...metadata},duration,width,height);
      if(!motion)throw Object.assign(new Error("Video transform settings could not be compiled."),{code:"INVALID_MOTION_KEYFRAMES"});
      const blackInputIndex=sourceInputIndex+1,transformLabel=label+"-transform";
      args.push("-f","lavfi","-t",duration.toFixed(6),"-i",`color=c=black:s=${width}x${height}:r=${fpsNum}/${fpsDen}`);
      inputIndex+=2;
      const sourceFilter="["+sourceInputIndex+":v]"+[...baseFilters,...motion.filters,"fps="+fpsNum+"/"+fpsDen,...effect.postScale,"setsar=1"].join(",")+"["+transformLabel+"]";
      const compositeFilter="["+blackInputIndex+":v]["+transformLabel+"]"+motion.overlay+"["+label+"]";
      segments.push({label,filter:sourceFilter+";"+compositeFilter,effectsEnabled:effect.enabled});
    }else{
      const filterParts=[...baseFilters,"scale="+width+":"+height+":force_original_aspect_ratio=decrease","pad="+width+":"+height+":(ow-iw)/2:(oh-ih)/2","fps="+fpsNum+"/"+fpsDen,"format=yuv420p",...effect.postScale,"setsar=1"];
      const filter="["+sourceInputIndex+":v]"+filterParts.join(",")+"["+label+"]";
      segments.push({label,filter,effectsEnabled:effect.enabled});
      inputIndex++;
    }
    cursor=start+duration;
    onProgress(Math.min(70,10+Math.round(segmentIndex/Math.max(clips.length,1)*55)));
  }
  if(!segments.length)throw Object.assign(new Error("No renderable clips were found."),{code:"EMPTY_TIMELINE"});
  const audioFilters=[];let audioIndex=0;
  const videoEffects=[],captionTempPaths=[];
  for(const clip of audioClips){
    const start=safeSeconds(Number(clip.timelineStart.value)/Number(clip.timelineStart.rate));
    if(start>=cursor)continue;
    const requested=safeSeconds(Number(clip.duration.value)/Number(clip.duration.rate)),duration=Math.min(requested,cursor-start);
    if(duration<=0)continue;
    const speed=normalizeClipSpeed(clip.speed??1),sourceDuration=sourceDurationForTimelineClip(clip,duration);
    const asset=getAccessibleAsset(db,job.owner_id,String(clip.assetId),true);
    if(!asset||!asset.media_type.startsWith("audio/"))throw Object.assign(new Error("Audio tracks require accessible audio-only source assets."),{code:"UNSUPPORTED_AUDIO_SOURCE"});
    const file=join(mediaRoot,asset.storage_path),sourceStart=safeSeconds(Number(clip.sourceRange?.start?.value)/Number(clip.sourceRange?.start?.rate));
    args.push("-ss",sourceStart.toFixed(6),"-t",sourceDuration.toFixed(6),"-i",file);
    const delay=Math.max(0,Math.round(start*1000)),label="a"+audioIndex++,gain=Math.pow(10,Math.max(-60,Math.min(24,Number(clip.gainDb)||0))/20);
    let tempo=buildAtempoFilter(speed);
    if(clip.speedCurve!==undefined){
      const commands=buildTimelineRubberbandCommands(clip,duration,fps),commandPath=join(outputDir,outputId+"-audio-speed-"+label+".cmd");
      await writeFile(commandPath,commands??"","utf8");captionTempPaths.push(commandPath);
      tempo="aresample=48000,asetnsamples=n=96:p=0,asendcmd=f=\'"+escapeFilterPath(commandPath)+"\',rubberband@rb=tempo="+speedCurveNumber(clip.speedCurve[0].speed)+",apad=whole_dur="+duration.toFixed(6)+",atrim=duration="+duration.toFixed(6);
    }
    audioFilters.push(`[${inputIndex}:a]atrim=duration=${sourceDuration.toFixed(6)},asetpts=PTS-STARTPTS${tempo?","+tempo:""},volume=${gain.toFixed(6)},adelay=${delay}|${delay},apad=whole_dur=${cursor.toFixed(6)},atrim=duration=${cursor.toFixed(6)},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[${label}]`);
    inputIndex++;
  }
  let currentVideo="[vbase]",overlayIndex=0,captionIndex=0;
  for(const clip of overlayClips){
    const start=safeSeconds(Number(clip.timelineStart.value)/Number(clip.timelineStart.rate));
    if(start>=cursor)continue;
    const duration=Math.min(safeSeconds(Number(clip.duration.value)/Number(clip.duration.rate)),cursor-start);
    if(duration<=0)continue;
    const asset=getAccessibleAsset(db,job.owner_id,String(clip.assetId),true);
    if(!asset||(!asset.media_type.startsWith("image/")&&!asset.media_type.startsWith("video/")))throw Object.assign(new Error("Overlay tracks require accessible still-image or video assets."),{code:"UNSUPPORTED_OVERLAY_SOURCE"});
    const metadata=clip.metadata||{},overlayWidth=Math.max(16,Math.min(width,Math.round(Number(metadata.width)||width*0.24))),overlayHeight=Math.max(16,Math.min(height,Math.round(Number(metadata.height)||height*0.24)));
    const rawX=Number(metadata.x),rawY=Number(metadata.y),x=Math.max(0,Math.min(width-overlayWidth,Number.isFinite(rawX)?Math.round(rawX):width-overlayWidth-24)),y=Math.max(0,Math.min(height-overlayHeight,Number.isFinite(rawY)?Math.round(rawY):24));
    const opacity=Math.max(0,Math.min(1,Number(metadata.opacity??1)));
    const file=join(mediaRoot,asset.storage_path),isVideo=asset.media_type.startsWith("video/");
    if(isVideo){
      const sourceStart=safeSeconds(Number(clip.sourceRange?.start?.value)/Number(clip.sourceRange?.start?.rate)),sourceDuration=Math.min(sourceDurationForTimelineClip(clip,duration),duration);
      args.push("-ss",sourceStart.toFixed(6),"-t",sourceDuration.toFixed(6),"-i",file);
    }else args.push("-loop","1","-t",(start+duration).toFixed(6),"-i",file);
    const imageLabel="overlay-image-"+overlayIndex,videoLabel="overlay-video-"+overlayIndex++,motion=buildTimelineMotionFilters({x,y,width:overlayWidth,height:overlayHeight,opacity,rotation:Number(metadata.rotation)||0,...metadata},duration,width,height);
    if(!motion)throw Object.assign(new Error("Overlay transform settings could not be compiled."),{code:"INVALID_MOTION_KEYFRAMES"});
    if(isVideo){
      const sourceDuration=Math.min(sourceDurationForTimelineClip(clip,duration),duration);
      videoEffects.push(`[${inputIndex}:v]trim=duration=${sourceDuration.toFixed(6)},setpts=PTS-STARTPTS,fps=${fpsNum}/${fpsDen},${motion.filters.join(",")},setpts=PTS-STARTPTS+${start.toFixed(6)}/TB[${imageLabel}]`);
      videoEffects.push(`${currentVideo}[${imageLabel}]${motion.overlay}:enable='between(t,${start.toFixed(6)},${(start+duration).toFixed(6)})'[${videoLabel}]`);
    }else{
      videoEffects.push(`[${inputIndex}:v]${motion.filters.join(",")}[${imageLabel}]`);
      videoEffects.push(`${currentVideo}[${imageLabel}]${motion.overlay}:enable='between(t,${start.toFixed(6)},${(start+duration).toFixed(6)})'[${videoLabel}]`);
    }
    currentVideo=`[${videoLabel}]`;inputIndex++;
  }
  for(const clip of captionClips){
    const start=safeSeconds(Number(clip.timelineStart.value)/Number(clip.timelineStart.rate));
    if(start>=cursor)continue;
    const duration=Math.min(safeSeconds(Number(clip.duration.value)/Number(clip.duration.rate)),cursor-start);
    if(duration<=0)continue;
    const asset=getAccessibleAsset(db,job.owner_id,String(clip.assetId),true);
    const extension=extname(asset?.original_name||"").toLowerCase();
    if(!asset||!["text/plain","text/vtt"].includes(asset.media_type)||![".srt",".vtt"].includes(extension))throw Object.assign(new Error("Caption tracks require accessible SRT or VTT text assets."),{code:"UNSUPPORTED_CAPTION_SOURCE"});
    const captionPath=join(mediaRoot,asset.storage_path),captionContent=await readFile(captionPath,"utf8");
    if(Buffer.byteLength(captionContent,"utf8")>2*1024*1024)throw Object.assign(new Error("Caption source exceeds the 2 MB limit."),{code:"CAPTION_LIMIT_EXCEEDED"});
    const adjusted=buildSrt(captionContent,clip);
    if(!adjusted)continue;
    const tempPath=join(outputDir,outputId+"-captions-"+captionIndex+".srt");
    await writeFile(tempPath,adjusted,"utf8");captionTempPaths.push(tempPath);
    const videoLabel="caption-video-"+captionIndex++,style=captionStyle(clip.metadata||{}),escaped=escapeFilterPath(tempPath);
    videoEffects.push(`${currentVideo}subtitles=filename='${escaped}':force_style='${style}'[${videoLabel}]`);
    currentVideo=`[${videoLabel}]`;
  }
  const concatGraph=segments.map(item=>`[${item.label}]`).join("")+`concat=n=${segments.length}:v=1:a=0[vbase]`;
  const videoGraph=segments.map(item=>item.filter).join(";")+";"+concatGraph+(videoEffects.length?";"+videoEffects.join(";"):"");
  const audioGraph=audioFilters.length?audioFilters.join(";")+";"+audioFilters.map((_,i)=>`[a${i}]`).join("")+`amix=inputs=${audioFilters.length}:duration=longest:dropout_transition=0,alimiter=limit=0.95[aout]`:"";
  const filterGraph=[videoGraph,audioGraph].filter(Boolean).join(";");
  args.push("-filter_complex_threads","1","-filter_complex",filterGraph,"-map",currentVideo);
  if(audioFilters.length)args.push("-map","[aout]","-c:a","aac","-b:a","192k");else args.push("-an");
  args.push("-c:v","libx264","-preset","veryfast","-crf","20","-pix_fmt","yuv420p","-movflags","+faststart","-r",`${fpsNum}/${fpsDen}`,outputPath);
  const cancelled=()=>db.prepare("SELECT status FROM jobs WHERE id=?").get(job.id)?.status==="cancelled";
  try {
    await run("ffmpeg",args,60*60*1000,job.id,activeProcesses,cancelled,16000,onResourceMeasurement);
  } catch(error) {
    await unlink(outputPath).catch(()=>{});
    throw error;
  } finally {
    await Promise.all(captionTempPaths.map(path=>unlink(path).catch(()=>{})));
  }
  if(cancelled()){
    await unlink(outputPath).catch(()=>{});
    throw Object.assign(new Error("Job cancelled."),{code:"JOB_CANCELLED"});
  }
  onProgress(92);
  const timelineSourceIds=[...new Set(activeTracks.filter(track=>["video","audio","overlay"].includes(track.kind)).flatMap(track=>(track.clips||[]).filter(clip=>clip.enabled!==false&&clip.assetId).map(clip=>String(clip.assetId))))];
  const timelineSources=timelineSourceIds.map(assetId=>{
    const asset=getAccessibleAsset(db,job.owner_id,assetId,true);
    if(!asset)throw Object.assign(new Error("A timeline source asset is no longer accessible."),{code:"SOURCE_ASSET_NOT_FOUND"});
    return{path:join(mediaRoot,asset.storage_path),mediaType:asset.media_type,sha256:asset.sha256};
  });
  const c2paSignal={get aborted(){return cancelled();}};
  let c2paPreservation;
  try{c2paPreservation=await c2paPreserver({sources:timelineSources,outputPath,outputMimeType:"video/mp4",signer:c2paSigner,signerMode:c2paSignerMode,operation:"timeline.render",signal:c2paSignal});}
  catch(error){await unlink(outputPath).catch(()=>{});throw error;}
  const fileStat=await stat(outputPath),hash=createHash("sha256");
  await pipeline(createReadStream(outputPath),new Transform({transform(chunk,enc,cb){hash.update(chunk);cb(null,chunk);}}),new Transform({transform(chunk,enc,cb){cb();}}));
  const outputAsset=addAsset(db,job,"derived/"+outputId+".mp4",String(timeline.name||record.name||"sequence")+"-master.mp4","video/mp4",fileStat.size,hash.digest("hex"),null,{operation:"timeline.render",timelineId:record.id,timelineRevision:record.revision,width,height,frameRate:{numerator:fpsNum,denominator:fpsDen},c2paPreservation});
  return {outputAsset,c2paPreservation,render:{timelineId:record.id,width,height,frameRate:{numerator:fpsNum,denominator:fpsDen},videoClips:clips.length,retimedVideoClips:clips.filter(clip=>clip.speedCurve!==undefined).length,audioClips:audioClips.length,retimedAudioClips:audioClips.filter(clip=>clip.speedCurve!==undefined).length,overlayClips:overlayClips.length,overlayVideoClips:overlayClips.filter(clip=>{const asset=getAccessibleAsset(db,job.owner_id,String(clip.assetId),true);return String(asset?.media_type||"").startsWith("video/");}).length,captionClips:captionClips.length,effectClips:segments.filter(segment=>segment.effectsEnabled).length,durationSeconds:cursor}};
}

export async function executeMediaJob({ db, job, mediaRoot, activeProcesses = new Map(), onProgress = () => {}, onResourceMeasurement=null, c2paPreserver=defaultC2paPreserver, c2paSigner=null, c2paSignerMode="local", aiUpscalerFactory=createRealEsrganAdapter, flashVsrAdapterFactory=createFlashVsrAdapter }) {
  if (!ALLOWED_JOBS.has(job.job_type)) throw Object.assign(new Error("No execution adapter is registered for this job type."), { code:"ENGINE_UNAVAILABLE" });
  if(job.job_type==="timeline.render"){
    if(!executableAvailable("ffmpeg"))throw Object.assign(new Error("FFmpeg is not installed on this worker."),{code:"MEDIA_ENGINE_MISSING"});
    const result=await renderTimelineJob({db,job,mediaRoot,activeProcesses,onProgress,onResourceMeasurement,c2paPreserver,c2paSigner,c2paSignerMode});
    return result;
  }
  if (!executableAvailable("ffmpeg") && job.job_type !== "media.probe" && job.job_type !== "media.ai-upscale") throw Object.assign(new Error("FFmpeg is not installed on this worker."), { code:"MEDIA_ENGINE_MISSING" });
  if (!executableAvailable("ffprobe") && job.job_type !== "media.ai-upscale") throw Object.assign(new Error("FFprobe is not installed on this worker."), { code:"MEDIA_ENGINE_MISSING" });
  const input = parseJson(job.input_json);
  const source = getAccessibleAsset(db, job.owner_id, input.sourceAssetId, true);
  if (!source) throw Object.assign(new Error("Source asset does not exist or is not accessible."), { code:"SOURCE_ASSET_NOT_FOUND" });
  const sourcePath = join(mediaRoot, source.storage_path);
  const id = randomUUID();
  const outputDir = join(mediaRoot, "derived");
  await mkdir(outputDir, { recursive:true });
  const cancelled = () => db.prepare("SELECT status FROM jobs WHERE id=?").get(job.id)?.status === "cancelled";
  const emit = (type, data) => addJobEvent(db, job.id, job.owner_id, type, data);
  emit("media.started", { operation:job.job_type, sourceAssetId:source.id });
  if (job.job_type === "media.video-ai-upscale") {
    if (!source.media_type.startsWith("video/")) throw Object.assign(new Error("AI video super-resolution accepts video sources only."), { code:"UNSUPPORTED_MEDIA_TYPE" });
    const engine=String(input.engine||"realesrgan-framewise");
    const model=String(input.model||"realesrgan-x4plus");
    const scale=Number(input.scale??(engine==="flashvsr-v1.1-tiny-long"?4:2));
    const tile=Number(input.tile??0);
    const outputPath=join(outputDir,id+".mp4");
    const controller=new AbortController();
    const poll=setInterval(()=>{if(cancelled())controller.abort();},500);
    poll.unref?.();
    try{
      const processor=createVideoAiUpscaleProcessor({
        runCommand:(binary,args,options={})=>run(binary,args,options.timeoutMs||30*60*1000,job.id,activeProcesses,()=>cancelled()||options.signal?.aborted,options.maxCaptureBytes||16000,onResourceMeasurement),
        upscalerFactory:options=>aiUpscalerFactory(options),
        temporalUpscalerFactory:engine==="flashvsr-v1.1-tiny-long"?()=>flashVsrAdapterFactory():null,
        maxFrames:300,
        maxDurationSeconds:600,
        maxInputBytes:250*1024*1024,
        maxOutputBytes:2*1024*1024*1024,
        maxTempBytes:8*1024*1024*1024,
        maxOutputPixels:40_000_000
      });
      const result=await processor.process({sourcePath,outputPath,engine,model,scale,tile,expectedSourceSha256:source.sha256,signal:controller.signal,onProgress});
      if(controller.signal.aborted||cancelled())throw Object.assign(new Error("Job cancelled."),{code:"JOB_CANCELLED"});
      let c2paPreservation;
      try{c2paPreservation=await c2paPreserver({sourcePath,outputPath,sourceMimeType:source.media_type,outputMimeType:"video/mp4",expectedSourceSha256:source.sha256,signer:c2paSigner,signerMode:c2paSignerMode,operation:job.job_type,signal:controller.signal});}
      catch(error){await unlink(outputPath).catch(()=>{});throw error;}
      const fileStat=await stat(outputPath);
      const hash=createHash("sha256");
      await pipeline(createReadStream(outputPath),new Transform({transform(chunk,enc,cb){hash.update(chunk);cb(null,chunk);}}),new Transform({transform(chunk,enc,cb){cb();}}));
      const processing={
        engine:result.engine==="flashvsr-v1.1-tiny-long"?"flashvsr-v1.1-tiny-long":"framewise-ai-video-upscale",method:result.frameProcessing,model:result.model,temporalModel:result.temporalModel===true,temporalModelLicense:result.temporalModelLicense||null,scale:result.scale,tile:result.tile,
        sourceSha256:result.sourceSha256,frameCount:result.frameCount,frameRate:result.frameRate,
        inputDimensions:result.inputDimensions,outputDimensions:result.outputDimensions,
        audioHandling:result.audioHandling,subtitleHandling:result.subtitleHandling,
        temporalQuality:result.temporalQuality,temporalConsistency:result.temporalConsistency,
        qualityReviewRequired:true,qualityReviewReasons:result.qualityReviewReasons
      };
      const baseName=source.original_name.replace(/\.[^.]+$/,"")||source.original_name;
      const outputAsset=addAsset(db,job,"derived/"+id+".mp4",baseName+"-ai-upscaled.mp4","video/mp4",fileStat.size,hash.digest("hex"),source.id,{operation:job.job_type,processing,c2paPreservation});
      emit("media.output_created",{assetId:outputAsset.id,sha256:outputAsset.sha256,qualityReviewRequired:true});
      onProgress(100);
      return {outputAsset,processing,c2paPreservation};
    }finally{clearInterval(poll);}
  }
  if (job.job_type === "media.ai-upscale") {
    if (!source.media_type.startsWith("image/")) throw Object.assign(new Error("AI super-resolution currently accepts still images only."), { code:"UNSUPPORTED_MEDIA_TYPE" });
    const format = String(input.format || "png");
    if (!["png","jpg","webp"].includes(format)) throw Object.assign(new Error("Unsupported AI upscale output format."), { code:"INVALID_MEDIA_OPTIONS" });
    const outputPath = join(outputDir,id+"."+format);
    const controller = new AbortController();
    const poll = setInterval(() => { if (cancelled()) controller.abort(); }, 500);
    poll.unref?.();
    try {
      const adapter = aiUpscalerFactory({ timeoutMs:30*60*1000, maxOutputBytes:250*1024*1024 });
      const result = await adapter.execute({
        inputPath:sourcePath, outputPath, model:input.model||"realesrgan-x4plus",
        scale:input.scale??4, tile:input.tile??0, format, signal:controller.signal
      });
      if (controller.signal.aborted || cancelled()) throw Object.assign(new Error("Job cancelled."), { code:"JOB_CANCELLED" });
      let c2paPreservation;
      try{c2paPreservation=await c2paPreserver({sourcePath,outputPath,sourceMimeType:source.media_type,outputMimeType:format==="jpg"?"image/jpeg":"image/"+format,expectedSourceSha256:source.sha256,signer:c2paSigner,signerMode:c2paSignerMode,operation:job.job_type,signal:controller.signal});}
      catch(error){await unlink(outputPath).catch(()=>{});throw error;}
      const fileStat = await stat(outputPath);
      const hash = createHash("sha256");
      await pipeline(createReadStream(outputPath),new Transform({transform(chunk,enc,cb){hash.update(chunk);cb(null,chunk);}}),new Transform({transform(chunk,enc,cb){cb();}}));
      const mime = format==="jpg"?"image/jpeg":"image/"+format;
      const baseName = source.original_name.split(".").slice(0,-1).join(".") || source.original_name;
      const processing = {engine:result.engine,method:result.method,model:result.model,scale:result.scale,tile:result.tile,...(result.tileFallbackUsed?{tileFallbackUsed:true,requestedTile:result.requestedTile,tileAttempts:result.tileAttempts}:{}),...(result.inputDimensions?{inputDimensions:result.inputDimensions}:{}),...(result.outputDimensions?{outputDimensions:result.outputDimensions}:{}),...(typeof result.sourceHasAlpha==="boolean"?{sourceHasAlpha:result.sourceHasAlpha}:{}),...(typeof result.outputHasAlpha==="boolean"?{outputHasAlpha:result.outputHasAlpha}:{}),...(typeof result.alphaPreserved==="boolean"?{alphaPreserved:result.alphaPreserved}:{}),...(Number.isInteger(result.sourceBitDepth)?{sourceBitDepth:result.sourceBitDepth}:{}),...(Number.isInteger(result.outputBitDepth)?{outputBitDepth:result.outputBitDepth}:{})};
      const outputAsset = addAsset(db,job,"derived/"+id+"."+format,baseName+"-ai-upscaled."+format,mime,fileStat.size,hash.digest("hex"),source.id,{operation:job.job_type,processing,c2paPreservation});
      emit("media.output_created",{assetId:outputAsset.id,sha256:outputAsset.sha256});
      onProgress(100);
      return {outputAsset,processing,c2paPreservation};
    } finally { clearInterval(poll); }
  }

  if (job.job_type === "media.probe") {
    const result = await run("ffprobe", ["-v","error","-show_format","-show_streams","-of","json",sourcePath],30*60*1000,job.id,activeProcesses,cancelled,16000,onResourceMeasurement);
    const metadata = JSON.parse(result.stdout || "{}");
    const streams=Array.isArray(metadata.streams)?metadata.streams:[];
    const signalAnalysis={schemaVersion:2,method:"ffmpeg-best-effort-signal-analysis",blackFrames:[],silence:[],freezes:[],sceneChanges:[],temporalLumaSamples:[],audioMetrics:null,audioEnergySamples:[],performed:[],unavailable:[],limitations:["Black-frame and silence detection are heuristic signal checks. They cannot determine whether an intentional pause, fade, or black transition is creatively correct.","Audio clipping and loudness metrics depend on installed FFmpeg filters and are not a substitute for mastering or perceptual review.","Temporal luma and chroma samples are 8 fps global frame-average signals, not motion-compensated or local-region temporal-quality certification."]};
    if(streams.some(stream=>stream.codec_type==="video")){
      const check=await runOptionalSignalCheck(()=>run("ffmpeg",["-hide_banner","-i",sourcePath,"-map","0:v:0","-vf","blackdetect=d=0.1:pix_th=0.10","-an","-f","null","-"],10*60*1000,job.id,activeProcesses,cancelled,2_000_000,onResourceMeasurement),{isCancelled:cancelled});
      if(check.status==="completed"){signalAnalysis.blackFrames=parseBlackFrameEvents(check.result.stderr);signalAnalysis.performed.push("black-frame");}
      else signalAnalysis.unavailable.push({check:"black-frame",reason:check.reason});
      const motion=await runOptionalSignalCheck(()=>run("ffmpeg",["-hide_banner","-i",sourcePath,"-map","0:v:0","-vf","freezedetect=n=-60dB:d=2,select='gt(scene,0.3)',showinfo","-an","-f","null","-"],10*60*1000,job.id,activeProcesses,cancelled,2_000_000,onResourceMeasurement),{isCancelled:cancelled});
      if(motion.status==="completed"){signalAnalysis.freezes=parseFreezeEvents(motion.result.stderr);signalAnalysis.sceneChanges=parseSceneChangeTimes(motion.result.stderr);signalAnalysis.performed.push("freeze-detect","scene-change");}
      else signalAnalysis.unavailable.push({check:"freeze-and-scene-change",reason:motion.reason});
      const temporal=await runOptionalSignalCheck(()=>run("ffmpeg",["-hide_banner","-i",sourcePath,"-map","0:v:0","-vf","fps=8,signalstats,metadata=mode=print","-an","-f","null","-"],10*60*1000,job.id,activeProcesses,cancelled,2_000_000,onResourceMeasurement),{isCancelled:cancelled});
      if(temporal.status==="completed"){signalAnalysis.temporalLumaSamples=parseTemporalLumaSamples(temporal.result.stderr);signalAnalysis.performed.push("temporal-signalstats-8fps");}
      else signalAnalysis.unavailable.push({check:"temporal-luma",reason:temporal.reason});
    }
    if(streams.some(stream=>stream.codec_type==="audio")){
      const check=await runOptionalSignalCheck(()=>run("ffmpeg",["-hide_banner","-i",sourcePath,"-map","0:a:0","-af","silencedetect=n=-50dB:d=0.5,astats=metadata=0:reset=0,ebur128=peak=true","-vn","-f","null","-"],10*60*1000,job.id,activeProcesses,cancelled,2_000_000,onResourceMeasurement),{isCancelled:cancelled});
      if(check.status==="completed"){
        signalAnalysis.silence=parseSilenceEvents(check.result.stderr,Number(metadata.format?.duration)||0);
        signalAnalysis.audioMetrics=parseAudioMetrics(check.result.stderr);signalAnalysis.performed.push("silence","audio-metrics");
      } else signalAnalysis.unavailable.push({check:"audio-signal-and-metrics",reason:check.reason});
      const energy=await runOptionalSignalCheck(()=>run("ffmpeg",["-hide_banner","-i",sourcePath,"-map","0:a:0","-af","aresample=48000,asetnsamples=n=48000:p=1,astats=metadata=1:reset=1,ametadata=print","-vn","-f","null","-"],10*60*1000,job.id,activeProcesses,cancelled,2_000_000,onResourceMeasurement),{isCancelled:cancelled});
      if(energy.status==="completed"){
        signalAnalysis.audioEnergySamples=parseAudioEnergySamples(energy.result.stderr);
        signalAnalysis.performed.push("audio-energy-rms-1s");
      } else signalAnalysis.unavailable.push({check:"audio-energy-rms",reason:energy.reason});
    }
    metadata.signalAnalysis=signalAnalysis;
    const sourceIsVideo=source.media_type.startsWith("video/"),sourceIsAudio=source.media_type.startsWith("audio/");
    if(sourceIsVideo||sourceIsAudio)metadata.qualityReport=buildMediaQualityReport(metadata,{requireVideo:sourceIsVideo,requireAudio:sourceIsAudio});
    return { metadata, outputAsset:null };
  }

  let ext, args, outputName, mime, replacementAudioAsset=null, audioMasterMetrics=null;
  if (job.job_type === "media.thumbnail") {
    if(!source.media_type.startsWith("video/"))throw Object.assign(new Error("Frame extraction requires a video source."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    const seconds = Math.max(0, Math.min(3600, Number(input.seconds ?? 1) || 0));
    ext = "jpg"; outputName = source.original_name.replace(/\.[^.]+$/, "")+"-frame-"+seconds+"s.jpg"; mime = "image/jpeg";
    args = ["-hide_banner","-y","-ss",String(seconds),"-i",sourcePath,"-frames:v","1","-q:v","2",join(outputDir,id+"."+ext)];
  } else if (job.job_type === "media.audio_extract") {
    ext = "mp3"; outputName = source.original_name.replace(/\.[^.]+$/, "")+"-audio.mp3"; mime = "audio/mpeg";
    args = ["-hide_banner","-y","-i",sourcePath,"-vn","-c:a","libmp3lame","-q:a","2",join(outputDir,id+"."+ext)];
  } else if(job.job_type==="media.audio_replace"){
    if(!source.media_type.startsWith("video/"))throw Object.assign(new Error("Soundtrack replacement requires a video source."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    replacementAudioAsset=getAccessibleAsset(db,job.owner_id,String(input.replacementAudioAssetId||""),true);
    if(!replacementAudioAsset||!String(replacementAudioAsset.media_type||"").startsWith("audio/"))throw Object.assign(new Error("Replacement soundtrack must be an accessible private audio asset."),{code:"SOURCE_AUDIO_NOT_FOUND"});
    const replacementPath=join(mediaRoot,replacementAudioAsset.storage_path);
    const replacementStat=await stat(replacementPath);
    if(!replacementStat.isFile()||replacementStat.size!==replacementAudioAsset.byte_size||replacementStat.size<=0)throw Object.assign(new Error("Replacement audio asset is missing or changed since ingest."),{code:"ASSET_CHECKSUM_MISMATCH"});
    const replacementHash=createHash("sha256");
    await pipeline(createReadStream(replacementPath),new Transform({transform(chunk,enc,cb){replacementHash.update(chunk);cb(null,chunk);}}),new Transform({transform(chunk,enc,cb){cb();}}));
    if(replacementHash.digest("hex")!==replacementAudioAsset.sha256)throw Object.assign(new Error("Replacement audio checksum verification failed."),{code:"ASSET_CHECKSUM_MISMATCH"});
    ext="mp4";mime="video/mp4";outputName=(source.original_name.includes(".")?source.original_name.slice(0,source.original_name.lastIndexOf(".")):source.original_name)+"-localized.mp4";
    args=buildMediaOperationArgs({jobType:job.job_type,input:{...input,replacementAudioPath:replacementPath},sourcePath,outputPath:join(outputDir,id+"."+ext)});
  } else if(job.job_type==="media.audio-master"){
    if(!source.media_type.startsWith("audio/"))throw Object.assign(new Error("Audio mastering requires an audio source."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    ext="wav";mime="audio/wav";outputName=(source.original_name.includes(".")?source.original_name.slice(0,source.original_name.lastIndexOf(".")):source.original_name)+"-mastered.wav";
    onProgress(15);
    const analysis=await run("ffmpeg",buildAudioMasterAnalysisArgs({sourcePath,input}),5*60*1000,job.id,activeProcesses,cancelled,16000,onResourceMeasurement);
    if(cancelled())throw Object.assign(new Error("Job cancelled."),{code:"JOB_CANCELLED"});
    audioMasterMetrics=parseAudioMasterMeasurement(analysis.stderr);
    audioMasterMetrics.targets={integratedLufs:Number(input.targetLufs??-16),loudnessRangeLu:Number(input.targetLra??11),truePeakDbtp:Number(input.truePeakDbtp??-1.5)};
    args=buildAudioMasterRenderArgs({sourcePath,outputPath:join(outputDir,id+"."+ext),input,measurement:audioMasterMetrics});
  } else if(job.job_type==="media.audio-clean"){
    if(!source.media_type.startsWith("audio/"))throw Object.assign(new Error("Audio cleanup requires an audio source."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    ext="wav";mime="audio/wav";outputName=(source.original_name.includes(".")?source.original_name.slice(0,source.original_name.lastIndexOf(".")):source.original_name)+"-cleaned.wav";
    args=buildMediaOperationArgs({jobType:job.job_type,input,sourcePath,outputPath:join(outputDir,id+"."+ext)});
  } else if(["media.denoise","media.color","media.resize","media.interpolate","media.upscale"].includes(job.job_type)){
    if(!source.media_type.startsWith("video/"))throw Object.assign(new Error("This enhancement operation currently requires a video source."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    ext="mp4";mime="video/mp4";outputName=(source.original_name.includes(".")?source.original_name.slice(0,source.original_name.lastIndexOf(".")):source.original_name)+"-"+job.job_type.split(".")[1]+".mp4";
    args=buildMediaOperationArgs({jobType:job.job_type,input,sourcePath,outputPath:join(outputDir,id+"."+ext)});
  } else {
    if(job.job_type==="media.proxy"&&!source.media_type.startsWith("video/"))throw Object.assign(new Error("Editing proxies require a video source."),{code:"UNSUPPORTED_MEDIA_TYPE"});
    const container = String(input.container || (job.job_type === "media.proxy" ? "mp4" : "mp4")).toLowerCase();
    if (!CONTAINERS.has(container) || ["mp3","wav"].includes(container) && job.job_type !== "media.transcode") {
      throw Object.assign(new Error("Unsupported output container."), { code:"INVALID_MEDIA_OPTIONS" });
    }
    const videoCodec = String(input.videoCodec || "libx264");
    const audioCodec = String(input.audioCodec || "aac");
    const preset = String(input.preset || "veryfast");
    if (!VIDEO_CODECS.has(videoCodec) || !AUDIO_CODECS.has(audioCodec) || !PRESETS.has(preset)) {
      throw Object.assign(new Error("Unsupported codec or preset."), { code:"INVALID_MEDIA_OPTIONS" });
    }
    ext = container; mime = MIME_BY_EXT[ext] || "application/octet-stream";
    outputName = source.original_name.replace(/\.[^.]+$/, "")+(job.job_type === "media.proxy" ? "-proxy" : "-transcoded")+"."+ext;
    const outputPath = join(outputDir,id+"."+ext);
    if(job.job_type==="media.proxy") args=buildProxyVideoArgs({sourcePath,outputPath,input});
    else {
      args = ["-hide_banner","-y","-i",sourcePath];
      if (["mp3","wav"].includes(ext)) args.push("-vn");
      if (videoCodec !== "copy" && !["mp3","wav"].includes(ext)) args.push("-c:v",videoCodec,"-preset",preset);
      else if (videoCodec === "copy" && !["mp3","wav"].includes(ext)) args.push("-c:v","copy");
      if (["mp3","wav"].includes(ext)) args.push("-c:a",ext==="mp3"?"libmp3lame":"pcm_s16le");
      else if (audioCodec !== "copy") args.push("-c:a",audioCodec);
      else args.push("-c:a","copy");
      args.push(outputPath);
    }
  }
  const outputPath = join(outputDir,id+"."+ext);
  onProgress(35);
  await run("ffmpeg", args,30*60*1000,job.id,activeProcesses,cancelled,16000,onResourceMeasurement);
  onProgress(85);
  if (cancelled()) { await unlink(outputPath).catch(()=>{}); throw Object.assign(new Error("Job cancelled."), { code:"JOB_CANCELLED" }); }
  
  const probeResult=await run("ffprobe",["-v","error","-show_format","-show_streams","-of","json",outputPath],60000,job.id,activeProcesses,cancelled,16000,onResourceMeasurement);
  let outputMetadata;
  try { outputMetadata=JSON.parse(probeResult.stdout||"{}"); }
  catch { throw Object.assign(new Error("Media output metadata could not be parsed."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"}); }
  const validation=validateMediaOutputProbe(outputMetadata,mime);
  if(job.job_type==="media.audio-master"){
    const mastered=Array.isArray(outputMetadata.streams)?outputMetadata.streams.find(stream=>stream.codec_type==="audio"):null;
    if(!mastered||mastered.codec_name!=="pcm_s24le"||Number(mastered.sample_rate)!==48000){await unlink(outputPath).catch(()=>{});throw Object.assign(new Error("Audio master must be verified as 48 kHz 24-bit PCM before publication."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"});}
  }
  if(job.job_type==="media.audio_replace"){
    const streams=Array.isArray(outputMetadata.streams)?outputMetadata.streams:[];
    if(!streams.some(stream=>stream.codec_type==="video")||!streams.some(stream=>stream.codec_type==="audio")){await unlink(outputPath).catch(()=>{});throw Object.assign(new Error("Localized video output must contain both the preserved picture stream and the replacement audio stream."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"});}
  }
  let c2paPreservation;
  try{c2paPreservation=await c2paPreserver({sourcePath,outputPath,sourceMimeType:source.media_type,outputMimeType:mime,expectedSourceSha256:source.sha256,signer:c2paSigner,signerMode:c2paSignerMode,operation:job.job_type,signal:{get aborted(){return cancelled();}}});}
  catch(error){await unlink(outputPath).catch(()=>{});throw error;}
  const fileStat = await stat(outputPath);
  if(fileStat.size<=0)throw Object.assign(new Error("Media output is empty."),{code:"MEDIA_OUTPUT_VALIDATION_FAILED"});
  const hash = createHash("sha256");
  await pipeline(createReadStream(outputPath), new Transform({ transform(chunk, enc, cb) { hash.update(chunk); cb(null, chunk); } }), new Transform({ transform(chunk, enc, cb) { cb(); } }));
  const provenance=buildMediaProcessingProvenance({jobType:job.job_type,input,sourceAsset:source});
  const outputAsset = addAsset(db, job, "derived/"+id+"."+ext, outputName, mime, fileStat.size, hash.digest("hex"), source.id, { operation:job.job_type, ...(job.job_type==="media.audio_replace"?{replacementAudioAssetId:replacementAudioAsset?.id,replacementAudioSha256:replacementAudioAsset?.sha256,videoStreamCopied:true,audioStreamReencoded:"aac"}:{}), ...(audioMasterMetrics?{audioMastering:{standard:"EBU R128",method:"two-pass loudnorm",measurement:audioMasterMetrics,output:{codec:"pcm_s24le",sampleRateHz:48000}}}:{}), ...(provenance?{processing:provenance}:{}), c2paPreservation });
  emit("media.output_created", { assetId:outputAsset.id, sha256:outputAsset.sha256 });
  return { outputAsset, validation, c2paPreservation };
}
