import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createCloudMediaExecutor, buildCloudMediaOutputPlan, aiUpscaleMediaType } from "../cloud-media-executor.mjs";

const noC2paPreservation=async()=>({status:"not_present",preserved:false});

test("cloud soundtrack replacement materializes both private assets and publishes a lease-fenced video derivative",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-audio-replace-"));
 const previousFfmpeg=process.env.FFMPEG_PATH,previousFfprobe=process.env.FFPROBE_PATH;
 const source=join(directory,"source.mp4"),audio=join(directory,"replacement.mp3"),argsLog=join(directory,"ffmpeg-args.txt");
 await writeFile(source,"source-video");await writeFile(audio,"replacement-audio");
 const ffmpeg=await executable(directory,"ffmpeg",String.raw`if [ "$1" = "-version" ]; then exit 0; fi
printf '%s\n' "$@" > "${argsLog}"
for last do :; done
printf 'localized-video' > "$last"`);
 const ffprobe=await executable(directory,"ffprobe",String.raw`if [ "$1" = "-version" ]; then exit 0; fi
case "$*" in
 *source.mp4*) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264"}],"format":{"duration":"12.5"}}' ;;
 *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080},{"codec_type":"audio","codec_name":"aac","sample_rate":"48000"}],"format":{"duration":"12.5"}}' ;;
esac`);
 process.env.FFMPEG_PATH=ffmpeg;process.env.FFPROBE_PATH=ffprobe;
 const cleanup=[],materialized=[],published=[];
 try{
  const execute=createCloudMediaExecutor({ffmpeg,ffprobe,tempRoot:directory,c2paPreserver:noC2paPreservation,mediaIO:{
   async materialize({ownerId,assetId}){
    assert.equal(ownerId,"leased-owner");materialized.push(assetId);
    const isVideo=assetId==="video-asset";
    return{path:isVideo?source:audio,asset:{id:assetId,name:isVideo?"camera.mp4":"dub.mp3",mediaType:isVideo?"video/mp4":"audio/mpeg",sha256:(isVideo?"a":"b").repeat(64)},async cleanup(){cleanup.push(assetId);}};
   },
   async publish(args){published.push(args);await args.assertLease();return{id:"localized-derivative",name:args.filename,mediaType:args.mediaType};}
  }});
  let leaseChecks=0;
  const result=await execute({job:{id:"audio-replace-job",owner_id:"leased-owner",project_id:"project-7",lease_owner:"worker-2",lease_token:"11111111-1111-4111-8111-111111111111",job_type:"media.audio_replace",input:{sourceAssetId:"video-asset",replacementAudioAssetId:"audio-asset"}},assertLease:async()=>{leaseChecks++;return true;},onProgress(){}});
  assert.deepEqual(materialized,["video-asset","audio-asset"]);
  assert.deepEqual(cleanup,["audio-asset","video-asset"]);
  assert.equal(published.length,1);
  assert.equal(published[0].ownerId,"leased-owner");
  assert.equal(published[0].projectId,"project-7");
  assert.equal(published[0].filename,"camera-soundtrack-replaced.mp4");
  assert.equal(published[0].mediaType,"video/mp4");
  assert.equal(published[0].derivativeOf,"video-asset");
  assert.equal(published[0].publicationKey,"audio-replace-job:output:v1");
  assert.equal(published[0].metadata.processing.method,"video-stream-copy-aac-audio-replacement");
  assert.equal(published[0].metadata.processing.replacementAudioAssetId,"audio-asset");
  assert.equal(published[0].metadata.processing.replacementAudioSha256,"b".repeat(64));
  assert.equal(published[0].metadata.processing.outputAudioCodec,"aac");
  assert.equal(published[0].leaseContext.jobId,"audio-replace-job");
  assert.equal(published[0].leaseContext.workerId,"worker-2");
  assert.equal(published[0].leaseContext.leaseToken,"11111111-1111-4111-8111-111111111111");
  assert.ok(leaseChecks>=1);
  assert.equal(result.outputAsset.id,"localized-derivative");
  const ffmpegArgs=await readFile(argsLog,"utf8");
  assert.ok(ffmpegArgs.includes("-map\n0:v:0"));
  assert.ok(ffmpegArgs.includes("-map\n1:a:0"));
  assert.ok(ffmpegArgs.includes("-af\napad"));
  assert.ok(ffmpegArgs.includes("-c:v\ncopy"));
  assert.ok(ffmpegArgs.includes("-c:a\naac"));
 }finally{
  if(previousFfmpeg===undefined)delete process.env.FFMPEG_PATH;else process.env.FFMPEG_PATH=previousFfmpeg;
  if(previousFfprobe===undefined)delete process.env.FFPROBE_PATH;else process.env.FFPROBE_PATH=previousFfprobe;
  await rm(directory,{recursive:true,force:true});
 }
});

test("cloud soundtrack replacement rejects non-audio replacement assets and cleans both private downloads",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-audio-replace-invalid-"));
 const source=join(directory,"source.mp4"),wrong=join(directory,"wrong.mp4");
 await writeFile(source,"source-video");await writeFile(wrong,"not-audio");
 const cleaned=[];
 const execute=createCloudMediaExecutor({tempRoot:directory,c2paPreserver:noC2paPreservation,mediaIO:{
  async materialize({assetId}){const isVideo=assetId==="video";return{path:isVideo?source:wrong,asset:{id:assetId,name:"asset.mp4",mediaType:"video/mp4",sha256:"c".repeat(64)},async cleanup(){cleaned.push(assetId);}};},
  async publish(){throw new Error("Invalid replacement audio must never publish.");}
 }});
 try{
  await assert.rejects(execute({job:{id:"invalid-audio-job",owner_id:"owner",job_type:"media.audio_replace",input:{sourceAssetId:"video",replacementAudioAssetId:"wrong"}}}),error=>error.code==="UNSUPPORTED_MEDIA_TYPE");
  assert.deepEqual(cleaned,["wrong","video"]);
 }finally{await rm(directory,{recursive:true,force:true});}
});


function pngHeader(width,height){
  const bytes=Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes,0);
  bytes.writeUInt32BE(13,8);
  bytes.write("IHDR",12,"ascii");
  bytes.writeUInt32BE(width,16);
  bytes.writeUInt32BE(height,20);
  return bytes;
}

function pngChunk(type,data){
  const name=Buffer.from(type),body=Buffer.concat([name,data]);let crc=0xffffffff;
  for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const length=Buffer.alloc(4);length.writeUInt32BE(data.length);
  const checksum=Buffer.alloc(4);checksum.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([length,body,checksum]);
}
function pngBytes(width,height,pixel=0){
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
  const stride=1+width*4,rows=Buffer.alloc(height*stride);
  for(let y=0;y<height;y++)rows.fill(pixel,y*stride+1,(y+1)*stride);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(rows)),pngChunk('IEND',Buffer.alloc(0))]);
}

async function executable(directory, name, body) {
  const path = join(directory, name);
  await writeFile(path, "#!/bin/sh\n" + body + "\n", "utf8");
  await chmod(path, 0o755);
  return path;
}

test("cloud worker performs two-pass EBU R128 mastering and publishes loudness evidence",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-audio-master-"));
 const source=join(directory,"source.wav");await writeFile(source,"source-audio");
 const ffmpeg=await executable(directory,"ffmpeg",String.raw`if [ "$1" = "-version" ]; then exit 0; fi
case "$*" in
 *print_format=json*) printf '%s' '{"input_i":"-20.0","input_tp":"-3.0","input_lra":"4.0","input_thresh":"-30.0","target_offset":"0.0"}' >&2; exit 0 ;;
 *) for last do :; done; printf 'mastered-audio' > "$last"; exit 0 ;;
esac`);
 const ffprobe=await executable(directory,"ffprobe",String.raw`if [ "$1" = "-version" ]; then exit 0; fi
printf '%s' '{"streams":[{"codec_type":"audio","codec_name":"pcm_s24le","sample_rate":"48000"}],"format":{"duration":"1.0"}}'`);
 let published=null,cleaned=false;
 try{
  const execute=createCloudMediaExecutor({ffmpeg,ffprobe,tempRoot:directory,c2paPreserver:noC2paPreservation,mediaIO:{
   async materialize(args){assert.deepEqual(args,{ownerId:"verified-owner",assetId:"audio-source"});return{path:source,asset:{id:"audio-source",name:"dialogue.wav",mediaType:"audio/wav",sha256:"b".repeat(64)},async cleanup(){cleaned=true;}};},
   async publish(args){published=args;return{id:"audio-master-derivative",name:args.filename,mediaType:args.mediaType,derivativeOf:args.derivativeOf};}
  }});
  const result=await execute({job:{id:"audio-master-job",owner_id:"verified-owner",project_id:"project-1",job_type:"media.audio-master",lease_owner:"worker-1",lease_token:"11111111-1111-4111-8111-111111111111",input:{sourceAssetId:"audio-source",targetLufs:-16,targetLra:11,truePeakDbtp:-1.5}},onProgress(){}});
  assert.equal(published.filename,"dialogue-mastered.wav");
  assert.equal(published.mediaType,"audio/wav");
  assert.equal(published.derivativeOf,"audio-source");
  assert.equal(published.metadata.audioMastering.standard,"EBU R128");
  assert.equal(published.metadata.audioMastering.method,"two-pass loudnorm");
  assert.equal(published.metadata.audioMastering.measurement.integratedLufs,-20);
  assert.equal(published.metadata.audioMastering.output.codec,"pcm_s24le");
  assert.equal(published.metadata.audioMastering.output.sampleRateHz,48000);
  assert.equal(published.publicationKey,"audio-master-job:output:v1");
  assert.equal(result.outputAsset.id,"audio-master-derivative");
  assert.equal(cleaned,true);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test("cloud media probe uses the leased owner and cleans up its materialized source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-executor-test-"));
  const previous = process.env.FFPROBE_PATH;
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "fixture");
  const ffprobe = await executable(directory, "ffprobe", String.raw`printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv420p","width":640,"height":360}],"format":{"duration":"1.25"}}'`);
  process.env.FFPROBE_PATH = ffprobe;
  const ffmpeg = await executable(directory, "ffmpeg", String.raw`if [ "$1" = "-version" ]; then exit 0; fi; case "$*" in *signalstats*) printf "%s\n" "frame: 1 pts: 1 pts_time: 0.250" "lavfi.signalstats.YAVG=80" "lavfi.signalstats.SATAVG=60" "lavfi.signalstats.UAVG=110" "lavfi.signalstats.VAVG=130" "lavfi.signalstats.YMIN=10" "lavfi.signalstats.YMAX=180" "frame: 2 pts: 2 pts_time: 0.750" "lavfi.signalstats.YAVG=82" "lavfi.signalstats.SATAVG=62" "lavfi.signalstats.UAVG=111" "lavfi.signalstats.VAVG=129" "lavfi.signalstats.YMIN=12" "lavfi.signalstats.YMAX=182" >&2 ;; *) printf "%s\n" "[Parsed_showinfo] n: 1 pts_time: 0.500" "[Parsed_showinfo] n: 2 pts_time: 1.000" "[freezedetect] freeze_start: 0.500" "[freezedetect] freeze_end: 1.000 | freeze_duration: 0.500" >&2 ;; esac`);
  process.env.FFMPEG_PATH = ffmpeg;
  let materializedArgs, cleaned = false;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize(args) {
          materializedArgs = args;
          return {
            path: source,
            asset: { id: "asset-1", name: "clip.mp4", mediaType: "video/mp4", sha256: "a".repeat(64) },
            async cleanup() { cleaned = true; }
          };
        },
        async publish() { throw new Error("Probe jobs must not publish derivatives."); }
      }
    });
    const result = await execute({
      job: { id: "job-1", owner_id: "verified-owner", project_id: "project-1", job_type: "media.probe", input: { sourceAssetId: "asset-1" } },
      onProgress() {}
    });
    assert.deepEqual(materializedArgs, { ownerId: "verified-owner", assetId: "asset-1" });
    assert.equal(result.metadata.format.duration, "1.25");
    assert.deepEqual(result.metadata.signalAnalysis.sceneChanges,[0.5,1]);
    assert.deepEqual(result.metadata.signalAnalysis.freezes,[{startSeconds:0.5,endSeconds:1,durationSeconds:0.5}]);
    assert.equal(result.metadata.qualityReport.schemaVersion,2);
    assert.equal(result.metadata.signalAnalysis.temporalLumaSamples.length,2);
    assert.equal(result.metadata.qualityReport.signalAnalysis.sceneIntelligence.visualContinuity.signatureCount,2);
    assert.equal(result.metadata.qualityReport.status,"review","sub-HD cloud video should be flagged for delivery review");
    assert.ok(result.metadata.qualityReport.findings.some(item=>item.code==="BELOW_HD"));
    assert.equal(result.sourceAssetId, "asset-1");
    assert.equal(cleaned, true);
  } finally {
    if (previous === undefined) delete process.env.FFPROBE_PATH;
    else process.env.FFPROBE_PATH = previous;
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = previousFfmpeg;
    await rm(directory, { recursive: true, force: true });
  }
});

test("cloud probe preserves ffprobe metadata when optional scene analysis is unavailable",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-probe-optional-"));
 const previousProbe=process.env.FFPROBE_PATH,previousFfmpeg=process.env.FFMPEG_PATH;
 const source=join(directory,"source.mp4");await writeFile(source,"fixture");
 const ffprobe=await executable(directory,"ffprobe",String.raw`printf '%s' '{"streams":[{"codec_type":"video"}],"format":{"duration":"2.0"}}'`);
 const ffmpeg=await executable(directory,"ffmpeg",String.raw`if [ "$1" = "-version" ]; then exit 0; fi
exit 1`);
 process.env.FFPROBE_PATH=ffprobe;process.env.FFMPEG_PATH=ffmpeg;
 try{
  const execute=createCloudMediaExecutor({c2paPreserver:noC2paPreservation,tempRoot:directory,mediaIO:{
   async materialize(){return{path:source,asset:{id:"asset-optional",name:"clip.mp4",mediaType:"video/mp4",sha256:"a".repeat(64)},async cleanup(){}};},
   async publish(){throw new Error("Probe jobs must not publish derivatives.");}
  }});
  const result=await execute({job:{id:"job-optional",owner_id:"owner",job_type:"media.probe",input:{sourceAssetId:"asset-optional"}},onProgress(){}});
  assert.equal(result.metadata.format.duration,"2.0");
  assert.deepEqual(result.metadata.signalAnalysis.sceneChanges,[]);
  assert.equal(result.metadata.signalAnalysis.unavailable[0].check,"scene-change");
  assert.equal(result.metadata.qualityReport.status,"needs-attention","missing video dimensions must not be presented as a clean pass");
  assert.ok(result.metadata.qualityReport.findings.some(item=>item.code==="INVALID_VIDEO_DIMENSIONS"));
 }finally{
  if(previousProbe===undefined)delete process.env.FFPROBE_PATH;else process.env.FFPROBE_PATH=previousProbe;
  if(previousFfmpeg===undefined)delete process.env.FFMPEG_PATH;else process.env.FFMPEG_PATH=previousFfmpeg;
  await rm(directory,{recursive:true,force:true});
 }
});

test("cloud media enhancement publishes a checksummed derivative using the claimed job identity", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-executor-test-"));
  const previous = process.env.FFMPEG_PATH;
  const previousProbe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media");
  const ffmpeg = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "rendered-media" > "$last"');
  const ffprobe = await executable(directory, "ffprobe", String.raw`printf '%s' '{"streams":[{"codec_type":"video","width":640,"height":360}],"format":{"duration":"1.0"}}'`);
  process.env.FFMPEG_PATH = ffmpeg;
  process.env.FFPROBE_PATH = ffprobe;
  let published, publishedContent, cleaned = false;
  const c2paCalls=[];
  const c2paPreserver=async args=>{c2paCalls.push(args);return{status:"preserved",preserved:true,ingredientCount:1,outputSha256:"c".repeat(64)};};
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver,
      tempRoot: directory,
      mediaIO: {
        async materialize({ ownerId, assetId }) {
          assert.equal(ownerId, "verified-owner");
          assert.equal(assetId, "asset-source");
          return {
            path: source,
            asset: { id: "asset-source", name: "scene.mp4", mediaType: "video/mp4", sha256: "b".repeat(64) },
            async cleanup() { cleaned = true; }
          };
        },
        async publish(args) {
          published = args;
          publishedContent = await readFile(args.path, "utf8");
          return { id: "asset-output", name: args.filename, mediaType: args.mediaType };
        }
      }
    });
    const result = await execute({
      job: {
        id: "job-2", owner_id: "verified-owner", project_id: "project-2",
        job_type: "media.color",
        input: { sourceAssetId: "asset-source", brightness: 0.1, contrast: 1, saturation: 1 }
      },
      onProgress() {}
    });
    assert.equal(published.ownerId, "verified-owner");
    assert.equal(published.projectId, "project-2");
    assert.equal(published.derivativeOf, "asset-source");
    assert.equal(published.publicationKey, "job-2:output:v1");
    assert.equal(published.mediaType, "video/mp4");
    assert.equal(published.metadata.c2paPreservation.status,"preserved");
    assert.equal(result.c2paPreservation.status,"preserved");
    assert.equal(c2paCalls.length,1);
    assert.equal(c2paCalls[0].sourceMimeType,"video/mp4");
    assert.equal(c2paCalls[0].outputMimeType,"video/mp4");
    assert.equal(c2paCalls[0].expectedSourceSha256,"b".repeat(64));
    assert.equal(result.outputAsset.id, "asset-output");
    assert.equal(result.sha256.length, 64);
    assert.equal(result.byteSize, Buffer.byteLength("rendered-media"));
    assert.equal(cleaned, true);
    assert.equal(publishedContent, "rendered-media");
  } finally {
    if (previous === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = previous;
    if (previousProbe === undefined) delete process.env.FFPROBE_PATH;
    else process.env.FFPROBE_PATH = previousProbe;
    await rm(directory, { recursive: true, force: true });
  }
});

test("cloud media executor rejects timeline jobs until timeline persistence is cloud-backed", async () => {
  let materialized = false;
  const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
    mediaIO: {
      async materialize() { materialized = true; throw new Error("Should not materialize."); },
      async publish() {}
    }
  });
  await assert.rejects(
    execute({ job: { id: "job-3", owner_id: "owner", job_type: "timeline.render", input_json: "{}" } }),
    error => error.code === "CLOUD_MEDIA_OPERATION_UNSUPPORTED"
  );
  assert.equal(materialized, false);
});

test("cloud media executor rejects source IDs missing from the leased job input", async () => {
  const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
    mediaIO: { async materialize() { throw new Error("Should not materialize."); }, async publish() {} }
  });
  await assert.rejects(
    execute({ job: { id: "job-4", owner_id: "owner", job_type: "media.probe", input_json: "{}" } }),
    error => error.code === "SOURCE_ASSET_NOT_FOUND"
  );
});

test("cloud upscale verifies requested dimensions before publishing and records its classical method", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media");
  const ffmpeg = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "upscaled-media" > "$last"');
  const ffprobe = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv420p","width":642,"height":360},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; esac`);
  process.env.FFMPEG_PATH = ffmpeg;
  process.env.FFPROBE_PATH = ffprobe;
  let published;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() {
          return { path: source, asset: { id: "asset-up", name: "scene.mp4", mediaType: "video/mp4", sha256: "c".repeat(64) }, async cleanup() {} };
        },
        async publish(args) { published = args; return { id: "asset-upscaled", name: args.filename }; }
      }
    });
    const result = await execute({
      job: { id: "job-up", owner_id: "owner-up", job_type: "media.upscale", input: { sourceAssetId: "asset-up", width: 641, height: 359, algorithm: "spline36", sharpness: 0.5 } },
      onProgress() {}
    });
    assert.equal(result.processing.method, "classical-resampling");
    assert.equal(result.processing.algorithm, "spline36");
    assert.equal(result.processing.targetWidth, 642);
    assert.equal(result.processing.targetHeight, 360);
    assert.equal(result.processing.sourceDurationSeconds, 1.25);
    assert.equal(result.processing.outputDurationSeconds, 1.25);
    assert.equal(result.processing.durationDeltaSeconds, 0);
    assert.equal(result.processing.sourceAudioStreamCount, 1);
    assert.equal(result.processing.outputAudioStreamCount, 1);
    assert.equal(result.processing.audioPreserved, true);
    assert.equal(result.processing.outputVideo.codec_name, "h264");
    assert.equal(result.processing.outputVideo.pix_fmt, "yuv420p");
    assert.equal(result.processing.outputVideo.width, 642);
    assert.equal(result.processing.outputVideo.height, 360);
    assert.equal(published.metadata.processing.sharpness, 0.5);
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});

test("cloud upscale refuses to publish when FFprobe dimensions differ from the request", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-reject-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media");
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "bad-size" > "$last"');
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv420p","width":320,"height":180},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; esac`);
  let publishCount = 0;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "asset-reject", name: "scene.mp4", mediaType: "video/mp4", sha256: "d".repeat(64) }, async cleanup() {} }; },
        async publish() { publishCount++; }
      }
    });
    await assert.rejects(
      execute({ job: { id: "job-reject", owner_id: "owner", job_type: "media.upscale", input: { sourceAssetId: "asset-reject", width: 640, height: 360 } }, onProgress() {} }),
      error => error.code === "MEDIA_OUTPUT_VALIDATION_FAILED"
    );
    assert.equal(publishCount, 0, "invalid derivative must never be published");
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud upscale refuses to publish when FFprobe uses an incompatible output codec", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-codec-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media");
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "bad-codec" > "$last"');
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"mpeg4","pix_fmt":"yuv420p","width":640,"height":360},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; esac`);
  let publishCount = 0;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "asset-codec", name: "scene.mp4", mediaType: "video/mp4", sha256: "b".repeat(64) }, async cleanup() {} }; },
        async publish() { publishCount++; }
      }
    });
    await assert.rejects(
      execute({ job: { id: "job-codec", owner_id: "owner", job_type: "media.upscale", input: { sourceAssetId: "asset-codec", width: 640, height: 360 } }, onProgress() {} }),
      error => error.code === "MEDIA_OUTPUT_VALIDATION_FAILED"
    );
    assert.equal(publishCount, 0, "codec-incompatible derivative must never be published");
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud upscale refuses to publish when the source audio stream is lost", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-audio-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media");
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "upscaled-media" > "$last"');
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv420p","width":640,"height":360}],"format":{"duration":"1.25"}}';; esac`);
  let publishCount = 0;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "asset-audio", name: "scene.mp4", mediaType: "video/mp4", sha256: "e".repeat(64) }, async cleanup() {} }; },
        async publish() { publishCount++; }
      }
    });
    await assert.rejects(
      execute({ job: { id: "job-audio", owner_id: "owner", job_type: "media.upscale", input: { sourceAssetId: "asset-audio", width: 640, height: 360 } }, onProgress() {} }),
      error => error.code === "MEDIA_OUTPUT_VALIDATION_FAILED"
    );
    assert.equal(publishCount, 0, "audio-deficient derivative must never be published");
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud upscale refuses to publish when the output duration drifts from source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-duration-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media-duration");
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "upscaled-media" > "$last"');
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv420p","width":640,"height":360},{"codec_type":"audio"}],"format":{"duration":"2.5"}}';; esac`);
  let publishCount = 0;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "asset-duration", name: "scene.mp4", mediaType: "video/mp4", sha256: "f".repeat(64) }, async cleanup() {} }; },
        async publish() { publishCount++; }
      }
    });
    await assert.rejects(
      execute({ job: { id: "job-duration", owner_id: "owner", job_type: "media.upscale", input: { sourceAssetId: "asset-duration", width: 640, height: 360 } }, onProgress() {} }),
      error => error.code === "MEDIA_OUTPUT_VALIDATION_FAILED"
    );
    assert.equal(publishCount, 0, "duration-drift derivative must never be published");
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud upscale refuses to publish an unsupported video codec", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-codec-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media-codec");
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "upscaled-media" > "$last"');
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"mpeg4","pix_fmt":"yuv420p","width":640,"height":360},{"codec_type":"audio"}],"format":{"duration":"2.5"}}';; esac`);
  let publishCount = 0;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "asset-codec", name: "scene.mp4", mediaType: "video/mp4", sha256: "a".repeat(64) }, async cleanup() {} }; },
        async publish() { publishCount++; }
      }
    });
    await assert.rejects(
      execute({ job: { id: "job-codec", owner_id: "owner", job_type: "media.upscale", input: { sourceAssetId: "asset-codec", width: 640, height: 360 } }, onProgress() {} }),
      error => error.code === "MEDIA_OUTPUT_VALIDATION_FAILED"
    );
    assert.equal(publishCount, 0, "unsupported-codec derivative must never be published");
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud upscale refuses to publish an incompatible pixel format", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-upscale-pixfmt-test-"));
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-media-pixfmt");
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", 'for last do :; done\nprintf "upscaled-media" > "$last"');
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", String.raw`for last do :; done
case "$last" in */source.mp4) printf '%s' '{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],"format":{"duration":"1.25"}}';; *) printf '%s' '{"streams":[{"codec_type":"video","codec_name":"h264","pix_fmt":"yuv444p","width":640,"height":360},{"codec_type":"audio"}],"format":{"duration":"2.5"}}';; esac`);
  let publishCount = 0;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "asset-pixfmt", name: "scene.mp4", mediaType: "video/mp4", sha256: "b".repeat(64) }, async cleanup() {} }; },
        async publish() { publishCount++; }
      }
    });
    await assert.rejects(
      execute({ job: { id: "job-pixfmt", owner_id: "owner", job_type: "media.upscale", input: { sourceAssetId: "asset-pixfmt", width: 640, height: 360 } }, onProgress() {} }),
      error => error.code === "MEDIA_OUTPUT_VALIDATION_FAILED"
    );
    assert.equal(publishCount, 0, "incompatible-pixel-format derivative must never be published");
  } finally {
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud AI upscale publishes a separate image derivative with engine provenance", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-ai-upscale-test-"));
  const previousBinary = process.env.REALESRGAN_NCNN_PATH;
  const previousModels = process.env.REALESRGAN_MODEL_DIR;
  const previousEnabled = process.env.AI_UPSCALE_ENABLED;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const source = join(directory, "source.png");
  const model = "realesrgan-x4plus";
  const generatedOutput = join(directory, "valid-output.png");
  await writeFile(generatedOutput, pngBytes(40,40));
  const binary = await executable(directory, "realesrgan-ncnn-vulkan", `while [ "$1" != "" ]; do if [ "$1" = "-o" ]; then shift; cp ${JSON.stringify(generatedOutput)} "$1"; fi; shift; done`);
  await writeFile(source, pngHeader(10,10));
  await writeFile(join(directory, model + ".param"), "model");
  await writeFile(join(directory, model + ".bin"), "weights");
  process.env.REALESRGAN_NCNN_PATH = binary;
  process.env.REALESRGAN_MODEL_DIR = directory;
  process.env.AI_UPSCALE_ENABLED = "true";
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", "exit 0");
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", "for last do :; done\ncase \"$last\" in *source.png) echo '{\"streams\":[{\"width\":10,\"height\":10}]}' ;; *) echo '{\"streams\":[{\"width\":40,\"height\":40}]}' ;; esac");
  let published;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() {
          return { path: source, asset: { id: "image-source", name: "portrait.png", mediaType: "image/png", sha256: "d".repeat(64) }, async cleanup() {} };
        },
        async publish(args) {
          published = args;
          return { id: "image-ai-output", name: args.filename, mediaType: args.mediaType };
        }
      }
    });
    const result = await execute({
      job: { id: "job-ai-up", owner_id: "owner-ai", project_id: "project-ai", job_type: "media.ai-upscale",
        input: { sourceAssetId: "image-source", model, scale: 4, tile: 128, format: "png" } },
      onProgress() {}
    });
    assert.equal(result.processing.method, "ai-super-resolution");
    assert.equal(result.processing.engine, "realesrgan-ncnn-vulkan");
    assert.equal(result.processing.model, model);
    assert.equal(result.processing.scale, 4);
    assert.equal(result.processing.dimensionsVerified, true);
    assert.equal(result.processing.outputWidth, 40);
    assert.equal(result.processing.outputHeight, 40);
    assert.equal(published.derivativeOf, "image-source");
    assert.equal(published.mediaType, "image/png");
    assert.equal(published.metadata.processing.method, "ai-super-resolution");
  } finally {
    if (previousBinary === undefined) delete process.env.REALESRGAN_NCNN_PATH; else process.env.REALESRGAN_NCNN_PATH = previousBinary;
    if (previousModels === undefined) delete process.env.REALESRGAN_MODEL_DIR; else process.env.REALESRGAN_MODEL_DIR = previousModels;
    if (previousEnabled === undefined) delete process.env.AI_UPSCALE_ENABLED; else process.env.AI_UPSCALE_ENABLED = previousEnabled;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    await rm(directory, { recursive: true, force: true });
  }
});


test("cloud AI upscale returns a specific dimension-mismatch error and blocks publication", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-ai-upscale-mismatch-"));
  const previousBinary = process.env.REALESRGAN_NCNN_PATH;
  const previousModels = process.env.REALESRGAN_MODEL_DIR;
  const previousEnabled = process.env.AI_UPSCALE_ENABLED;
  const previousFfprobe = process.env.FFPROBE_PATH;
  const previousFfmpeg = process.env.FFMPEG_PATH;
  const source = join(directory, "source.png");
  const model = "realesrgan-x4plus";
  const generatedOutput = join(directory, "wrong-dimensions.png");
  await writeFile(generatedOutput, pngBytes(39,40));
  const binary = await executable(directory, "realesrgan-ncnn-vulkan", `while [ "$1" != "" ]; do if [ "$1" = "-o" ]; then shift; cp ${JSON.stringify(generatedOutput)} "$1"; fi; shift; done`);
  await writeFile(source, pngHeader(10,10));
  await writeFile(join(directory, model + ".param"), "model");
  await writeFile(join(directory, model + ".bin"), "weights");
  process.env.REALESRGAN_NCNN_PATH = binary;
  process.env.REALESRGAN_MODEL_DIR = directory;
  process.env.AI_UPSCALE_ENABLED = "true";
  process.env.FFMPEG_PATH = await executable(directory, "ffmpeg", "exit 0");
  process.env.FFPROBE_PATH = await executable(directory, "ffprobe", "case \"$last\" in *source.png) echo '{\"streams\":[{\"width\":10,\"height\":10}]}' ;; *) echo '{\"streams\":[{\"width\":39,\"height\":40}]}' ;; esac");
  let published;
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() {
          return { path: source, asset: { id: "image-source", name: "portrait.png", mediaType: "image/png", sha256: "d".repeat(64) }, async cleanup() {} };
        },
        async publish(args) {
          published = args;
          return { id: "image-ai-output", name: args.filename, mediaType: args.mediaType };
        }
      }
    });
    await assert.rejects(execute({
      job: { id: "job-ai-up-mismatch", owner_id: "owner-ai", project_id: "project-ai", job_type: "media.ai-upscale",
        input: { sourceAssetId: "image-source", model, scale: 4, tile: 128, format: "png" } },
      onProgress() {}
    }), error => error.code === "AI_UPSCALE_OUTPUT_DIMENSIONS_MISMATCH");
    assert.equal(published, undefined, "dimension-mismatched derivative must never be published");
  } finally {
    if (previousBinary === undefined) delete process.env.REALESRGAN_NCNN_PATH; else process.env.REALESRGAN_NCNN_PATH = previousBinary;
    if (previousModels === undefined) delete process.env.REALESRGAN_MODEL_DIR; else process.env.REALESRGAN_MODEL_DIR = previousModels;
    if (previousEnabled === undefined) delete process.env.AI_UPSCALE_ENABLED; else process.env.AI_UPSCALE_ENABLED = previousEnabled;
    if (previousFfprobe === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previousFfprobe;
    if (previousFfmpeg === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = previousFfmpeg;
    await rm(directory, { recursive: true, force: true });
  }
});

test("cloud AI upscale rejects video instead of treating frame-by-frame resampling as AI video enhancement", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-ai-video-reject-"));
  const source = join(directory, "source.mp4");
  await writeFile(source, "video-source");
  try {
    const execute = createCloudMediaExecutor({ c2paPreserver: noC2paPreservation,
      tempRoot: directory,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "video-source", name: "clip.mp4", mediaType: "video/mp4", sha256: "e".repeat(64) }, async cleanup() {} }; },
        async publish() { throw new Error("Unsupported video must not publish."); }
      }
    });
    await assert.rejects(execute({
      job: { id: "job-ai-video", owner_id: "owner", job_type: "media.ai-upscale", input: { sourceAssetId: "video-source" } },
      onProgress() {}
    }), error => error.code === "UNSUPPORTED_MEDIA_TYPE");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("cloud media executor fails closed instead of publishing when C2PA lineage preservation is required but unavailable",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-c2pa-required-"));
 const previous=process.env.FFMPEG_PATH,previousProbe=process.env.FFPROBE_PATH;
 const source=join(directory,"source.mp4");await writeFile(source,"source-media");
 const ffmpeg=await executable(directory,"ffmpeg",'for last do :; done\nprintf "rendered-media" > "$last"');
 const ffprobe=await executable(directory,"ffprobe",String.raw`printf '%s' '{"streams":[{"codec_type":"video","width":640,"height":360}],"format":{"duration":"1.0"}}'`);
 process.env.FFMPEG_PATH=ffmpeg;process.env.FFPROBE_PATH=ffprobe;
 let published=false;
 try{
  const execute=createCloudMediaExecutor({
   tempRoot:directory,
   c2paPreserver:async()=>{throw Object.assign(new Error("Signer is not configured"),{code:"C2PA_SIGNER_REQUIRED",status:503});},
   mediaIO:{
    async materialize(){return{path:source,asset:{id:"asset-source",name:"source.mp4",mediaType:"video/mp4",sha256:"d".repeat(64)},async cleanup(){}};},
    async publish(){published=true;return{id:"asset-output"};}
   }
  });
  await assert.rejects(execute({job:{id:"job-c2pa",owner_id:"owner",project_id:"project",job_type:"media.color",input:{sourceAssetId:"asset-source"}},onProgress(){}}),error=>error.code==="C2PA_SIGNER_REQUIRED");
  assert.equal(published,false,"derivative must not be published when C2PA preservation fails");
 }finally{
  if(previous===undefined)delete process.env.FFMPEG_PATH;else process.env.FFMPEG_PATH=previous;
  if(previousProbe===undefined)delete process.env.FFPROBE_PATH;else process.env.FFPROBE_PATH=previousProbe;
  await rm(directory,{recursive:true,force:true});
 }
});


test("cloud media cancellation waits for SIGKILL before reporting completion",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-cancel-escalation-"));
 const source=join(directory,"source.mp4");
 const pidPath=join(directory,"ffprobe.pid");
 await writeFile(source,"fixture");
 const ffprobe=await executable(directory,"ffprobe","if [ \"$1\" = \"-version\" ]; then exit 0; fi; printf '%s' \"$$\" > \""+pidPath+"\"; trap '' TERM; exec sleep 30");
 const previousProbe=process.env.FFPROBE_PATH;
 process.env.FFPROBE_PATH=ffprobe;
 const controller=new AbortController();
 try{
  const execute=createCloudMediaExecutor({
   tempRoot:directory,ffprobe,timeoutMs:10000,
   mediaIO:{async materialize(){return {path:source,asset:{id:"asset-cancel",name:"cancel.mp4",mediaType:"video/mp4"},async cleanup(){}};},async publish(){throw new Error("Cancelled probe must not publish.");}}
  });
  const pending=execute({job:{id:"job-cancel",owner_id:"owner",job_type:"media.probe",input:{sourceAssetId:"asset-cancel"}},signal:controller.signal,onProgress(){}});
  let pidText="";
  for(let attempt=0;attempt<40&&!pidText;attempt++){
   try{pidText=await readFile(pidPath,"utf8");}catch{}
   if(!pidText)await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.ok(pidText,"ffprobe process should have started");
  const pid=Number(pidText.trim());
  assert.ok(Number.isInteger(pid)&&pid>0,"ffprobe PID should be recorded");
  controller.abort();
  await assert.rejects(pending,error=>error.code==="JOB_CANCELLED");
  assert.throws(()=>process.kill(pid,0),error=>error.code==="ESRCH","cancellation must not settle until the child has exited");
 }finally{
  if(previousProbe===undefined)delete process.env.FFPROBE_PATH;else process.env.FFPROBE_PATH=previousProbe;
  await rm(directory,{recursive:true,force:true});
 }
});


test("cloud media execution timeout kills the child before returning",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-timeout-escalation-"));
 const source=join(directory,"source.mp4");
 const pidPath=join(directory,"ffprobe.pid");
 await writeFile(source,"fixture");
 const ffprobe=await executable(directory,"ffprobe","if [ \"$1\" = \"-version\" ]; then exit 0; fi; printf '%s' \"$$\" > \""+pidPath+"\"; exec sleep 30");
 const previousProbe=process.env.FFPROBE_PATH;
 process.env.FFPROBE_PATH=ffprobe;
 try{
  const execute=createCloudMediaExecutor({
   tempRoot:directory,ffprobe,timeoutMs:1000,
   mediaIO:{async materialize(){return {path:source,asset:{id:"asset-timeout",name:"timeout.mp4",mediaType:"video/mp4"},async cleanup(){}};},async publish(){throw new Error("Timed-out probe must not publish.");}}
  });
  const pending=execute({job:{id:"job-timeout",owner_id:"owner",job_type:"media.probe",input:{sourceAssetId:"asset-timeout"}},onProgress(){}});
  let pidText="";
  for(let attempt=0;attempt<40&&!pidText;attempt++){
   try{pidText=await readFile(pidPath,"utf8");}catch{}
   if(!pidText)await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.ok(pidText,"ffprobe process should have started");
  const pid=Number(pidText.trim());
  assert.ok(Number.isInteger(pid)&&pid>0,"ffprobe PID should be recorded");
  await assert.rejects(pending,error=>error.code==="MEDIA_TIMEOUT");
  assert.throws(()=>process.kill(pid,0),error=>error.code==="ESRCH","timeout must not settle until the child has exited");
 }finally{
  if(previousProbe===undefined)delete process.env.FFPROBE_PATH;else process.env.FFPROBE_PATH=previousProbe;
  await rm(directory,{recursive:true,force:true});
 }
});


test("cloud media executor terminates a spawned process when progress reporting throws",async()=>{
 const directory=await mkdtemp(join(tmpdir(),"ev-cloud-progress-failure-"));
 const source=join(directory,"source.mp4");
 await writeFile(source,"fixture");
 const ffprobe=await executable(directory,"ffprobe","if [ \"$1\" = \"-version\" ]; then exit 0; fi; exec sleep 30");
 const previousProbe=process.env.FFPROBE_PATH;
 process.env.FFPROBE_PATH=ffprobe;
 let published=false;
 try{
  const execute=createCloudMediaExecutor({
   tempRoot:directory,ffprobe,timeoutMs:10000,
   mediaIO:{
    async materialize(){return {path:source,asset:{id:"asset-progress",name:"progress.mp4",mediaType:"video/mp4"},async cleanup(){}};},
    async publish(){published=true;throw new Error("Progress failure must not publish.");}
   }
  });
  await assert.rejects(
   execute({job:{id:"job-progress",owner_id:"owner",job_type:"media.probe",input:{sourceAssetId:"asset-progress"}},onProgress(){throw new Error("progress store unavailable");}}),
   /progress store unavailable/
  );
  assert.equal(published,false,"a failed progress update must stop the media operation before publication");
 }finally{
  if(previousProbe===undefined)delete process.env.FFPROBE_PATH;else process.env.FFPROBE_PATH=previousProbe;
  await rm(directory,{recursive:true,force:true});
 }
});


test("cloud proxy output plan honors the bounded 960p preview profile",()=>{
 const plan=buildCloudMediaOutputPlan("media.proxy",{proxyWidth:960,proxyCrf:28,preset:"veryfast"},{name:"scene.mp4"},"/tmp/source.mp4","/tmp/proxy.mp4");
 assert.deepEqual(plan.args.slice(plan.args.indexOf("-vf"),plan.args.indexOf("-vf")+2),["-vf","scale='min(960,iw)':-2"]);
 assert.ok(plan.args.includes("-preset"));
 assert.ok(plan.args.includes("veryfast"));
 assert.ok(plan.args.includes("-crf"));
 assert.ok(plan.args.includes("28"));
 assert.ok(plan.args.includes("-pix_fmt"));
 assert.ok(plan.args.includes("yuv420p"));
 assert.equal(plan.name,"scene-proxy.mp4");
 assert.equal(plan.mediaType,"video/mp4");
});

test("cloud proxy output plan rejects unbounded dimensions and encoder settings",()=>{
 assert.throws(()=>buildCloudMediaOutputPlan("media.proxy",{proxyWidth:99999},{name:"scene.mp4"},"source.mp4","proxy.mp4"),error=>error.code==="INVALID_MEDIA_OPTIONS");
 assert.throws(()=>buildCloudMediaOutputPlan("media.proxy",{proxyCrf:99},{name:"scene.mp4"},"source.mp4","proxy.mp4"),error=>error.code==="INVALID_MEDIA_OPTIONS");
 assert.throws(()=>buildCloudMediaOutputPlan("media.proxy",{preset:"slow"},{name:"scene.mp4"},"source.mp4","proxy.mp4"),error=>error.code==="INVALID_MEDIA_OPTIONS");
});

test("AI upscale output MIME type is canonical and rejects unsupported formats",()=>{
 assert.equal(aiUpscaleMediaType("png"),"image/png");
 assert.equal(aiUpscaleMediaType("jpg"),"image/jpeg");
 assert.equal(aiUpscaleMediaType("webp"),"image/webp");
 for(const format of ["jpeg","gif","svg",""])assert.throws(()=>aiUpscaleMediaType(format),error=>error.code==="INVALID_MEDIA_OPTIONS");
});


test("cloud video AI upscale worker publishes a separate verified video derivative", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-video-ai-upscale-"));
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-video");
  let published = null, leaseChecks = 0, processorInput = null;
  const processor = {
    async process(input) {
      processorInput = input;
      await writeFile(input.outputPath, "enhanced-video-output");
      return {
        path: input.outputPath, byteSize: 21, sourceSha256: "a".repeat(64),
        frameCount: 12, scale: 2, model: "realesrgan-x4plus",
        frameProcessing: "sequential-image-model-inference",
        temporalConsistency: "not-certified", qualityReviewRequired: true
      };
    }
  };
  try {
    const execute = createCloudMediaExecutor({
      tempRoot: directory,
      c2paPreserver: noC2paPreservation,
      videoAiUpscaleProcessor: processor,
      videoAiUpscaleEnabled: true,
      videoAiUpscaleWorkerSelfTestPassed: true,
      mediaIO: {
        async materialize(args) {
          assert.deepEqual(args, { ownerId: "verified-owner", assetId: "video-source" });
          return { path: source, asset: { id: "video-source", name: "scene.mp4", mediaType: "video/mp4", sha256: "a".repeat(64) }, async cleanup() {} };
        },
        async publish(args) {
          published = args;
          return { id: "video-derivative", name: args.filename, mediaType: args.mediaType, derivativeOf: args.derivativeOf };
        }
      }
    });
    const result = await execute({
      job: { id: "video-ai-job", owner_id: "verified-owner", project_id: "project-1", job_type: "media.video-ai-upscale", lease_owner: "worker-1", lease_token: "11111111-1111-4111-8111-111111111111", input: { sourceAssetId: "video-source", model: "realesrgan-x4plus", scale: 2 } },
      assertLease: async () => { leaseChecks++; return true; },
      onProgress() {}
    });
    assert.equal(processorInput.model, "realesrgan-x4plus");
    assert.equal(processorInput.scale, 2);
    assert.equal(processorInput.expectedSourceSha256, "a".repeat(64));
    assert.equal(published.mediaType, "video/mp4");
    assert.equal(published.derivativeOf, "video-source");
    assert.equal(published.filename, "scene-ai-upscaled.mp4");
    assert.equal(published.metadata.operation, "media.video-ai-upscale");
    assert.equal(published.metadata.processing.frameCount, 12);
    assert.equal(published.metadata.processing.temporalConsistency, "not-certified");
    assert.equal("path" in published.metadata.processing, false, "temporary filesystem paths must not enter asset metadata");
    assert.equal(published.publicationKey, "video-ai-job:output:v1");
    assert.equal(published.leaseContext.jobId, "video-ai-job");
    assert.equal(result.outputAsset.id, "video-derivative");
    assert.equal(leaseChecks, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("cloud video AI upscale worker fails closed without explicit worker verification", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-cloud-video-ai-upscale-gate-"));
  const source = join(directory, "source.mp4");
  await writeFile(source, "source-video");
  let published = false, executed = false;
  try {
    const execute = createCloudMediaExecutor({
      tempRoot: directory,
      c2paPreserver: noC2paPreservation,
      videoAiUpscaleProcessor: { async process() { executed = true; throw new Error("must not execute"); } },
      videoAiUpscaleEnabled: true,
      videoAiUpscaleWorkerSelfTestPassed: false,
      mediaIO: {
        async materialize() { return { path: source, asset: { id: "video-source", name: "scene.mp4", mediaType: "video/mp4" }, async cleanup() {} }; },
        async publish() { published = true; throw new Error("must not publish"); }
      }
    });
    await assert.rejects(
      execute({ job: { id: "video-ai-gated", owner_id: "owner", job_type: "media.video-ai-upscale", input: { sourceAssetId: "video-source" } } }),
      error => error.code === "VIDEO_AI_UPSCALE_WORKER_NOT_VERIFIED"
    );
    assert.equal(executed, false);
    assert.equal(published, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
