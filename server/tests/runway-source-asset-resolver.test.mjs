import test from "node:test";
import assert from "node:assert/strict";
import { createRunwaySourceAssetResolver } from "../runway-source-asset-resolver.mjs";

const OWNER = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const ASSET = "33333333-3333-4333-8333-333333333333";
const bytes = Buffer.alloc(1024, 7);

function fixture({ projectId = PROJECT, mediaType = "video/mp4", signedUrl = "https://storage.example.com/storage/v1/object/sign/private/a?token=x", fetchImpl, execFileImpl } = {}) {
  const asset = {
    id: ASSET, ownerId: OWNER, projectId, name: "source.mp4", mediaType,
    size: bytes.length, storageBucket: "executive-visuals-media",
    objectPath: PROJECT + "/" + ASSET + "/original.mp4"
  };
  const calls = [];
  const assets = {
    async get(args) { calls.push(["get", args]); return asset; },
    async createSignedUrl(args) { calls.push(["sign", args]); return { asset, url: signedUrl }; }
  };
  return {
    calls,
    resolver: createRunwaySourceAssetResolver({
      assets, supabaseUrl: "https://storage.example.com",
      fetchImpl: fetchImpl || (async () => new Response(bytes, {
        status: 200, headers: { "content-type": mediaType, "content-length": String(bytes.length) }
      })),
      execFileImpl: execFileImpl || ((_path, _args, _options, callback) => callback(null, JSON.stringify({
        format: { duration: "11.2" },
        streams: [{ codec_type: "video", width: 1920, height: 1080, nb_read_frames: "336", avg_frame_rate: "30/1", r_frame_rate: "30/1", color_transfer: "bt709", color_primaries: "bt709", color_space: "bt709" }]
      })))
    })
  };
}

test("Runway source preparation reads only authorized project-scoped private assets", async () => {
  const { resolver, calls } = fixture();
  const result = await resolver.prepare({ operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET }, {
    job: { owner_id: OWNER }
  });
  assert.equal(result.sourceVideo.buffer.length, bytes.length);
  assert.equal(result.sourceVideo.mimeType, "video/mp4");
  assert.equal(calls[0][1].ownerId, OWNER);
  assert.equal(calls[1][1].ownerId, OWNER);
  assert.equal(calls[1][1].expiresIn, 300);
});

test("Runway source preparation rejects cross-project asset references", async () => {
  const { resolver } = fixture();
  await assert.rejects(
    () => resolver.prepare({ operation: "video-to-video", projectId: "44444444-4444-4444-8444-444444444444", sourceVideoAssetId: ASSET }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
  );
});

test("Runway source preparation rejects untrusted signed URL origins before fetching", async () => {
  let fetched = false;
  const { resolver } = fixture({
    signedUrl: "https://attacker.example/storage/v1/object/sign/private/a",
    fetchImpl: async () => { fetched = true; return new Response(bytes); }
  });
  await assert.rejects(
    () => resolver.prepare({ operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
  );
  assert.equal(fetched, false);
});

test("Runway source preparation validates content type and byte length against asset metadata", async () => {
  const { resolver } = fixture({
    fetchImpl: async () => new Response(bytes, {
      status: 200, headers: { "content-type": "video/webm", "content-length": String(bytes.length) }
    })
  });
  await assert.rejects(
    () => resolver.prepare({ operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_INTEGRITY_FAILED"
  );
});

test("Runway metadata resolver probes the private source and returns authoritative duration, frame count and dynamic range", async () => {
  const { resolver } = fixture();
  const result = await resolver.resolveMetadata({ ownerId: OWNER, projectId: PROJECT, assetId: ASSET });
  assert.equal(result.ownerId, OWNER);
  assert.equal(result.projectId, PROJECT);
  assert.equal(result.durationSeconds, 11.2);
  assert.equal(result.frameCount, 336);
  assert.equal(result.frameRate, 30);
  assert.equal(result.width, 1920);
  assert.equal(result.height, 1080);
  assert.equal(result.sourceWidth, 1920);
  assert.equal(result.sourceHeight, 1080);
  assert.equal(result.sourceDynamicRange, "sdr");
});

test("Runway source resolver rejects image assets for video source operations", async () => {
  const { resolver } = fixture({ mediaType: "image/png" });
  await assert.rejects(
    () => resolver.resolveMetadata({ ownerId: OWNER, projectId: PROJECT, assetId: ASSET }),
    error => error.code === "VIDEO_INPUT_ASSET_TYPE_INVALID"
  );
});


test("Runway video edits resolve ordered keyframe images from the same private project", async () => {
  const imageOne = "44444444-4444-4444-8444-444444444444";
  const imageTwo = "55555555-5555-4555-8555-555555555555";
  const imageBytes = Buffer.alloc(2048, 9);
  const assetById = new Map([
    [ASSET, { id: ASSET, ownerId: OWNER, projectId: PROJECT, name: "source.mp4", mediaType: "video/mp4", size: bytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + ASSET + "/original.mp4" }],
    [imageOne, { id: imageOne, ownerId: OWNER, projectId: PROJECT, name: "frame-one.png", mediaType: "image/png", size: imageBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + imageOne + "/original.png" }],
    [imageTwo, { id: imageTwo, ownerId: OWNER, projectId: PROJECT, name: "frame-two.png", mediaType: "image/png", size: imageBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + imageTwo + "/original.png" }]
  ]);
  const assets = {
    async get({ assetId }) { return assetById.get(assetId); },
    async createSignedUrl({ assetId }) {
      return { asset: assetById.get(assetId), url: "https://storage.example.com/storage/v1/object/sign/private/" + assetId + "?token=valid" };
    }
  };
  const resolver = createRunwaySourceAssetResolver({
    assets, supabaseUrl: "https://storage.example.com",
    fetchImpl: async url => {
      const image = String(url).includes(imageOne) || String(url).includes(imageTwo);
      return new Response(image ? imageBytes : bytes, {
        status: 200, headers: { "content-type": image ? "image/png" : "video/mp4", "content-length": String(image ? imageBytes.length : bytes.length) }
      });
    }
  });
  const result = await resolver.prepare({
    operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET,
    keyframes: [{ assetId: imageOne, at: 1.25 }, { assetId: imageTwo, at: 8.5 }]
  }, { job: { owner_id: OWNER } });
  assert.equal(result.keyframes.length, 2);
  assert.deepEqual(result.keyframes.map(frame => frame.at), [1.25, 8.5]);
  assert.deepEqual(result.keyframes.map(frame => frame.mimeType), ["image/png", "image/png"]);
  assert.equal(result.keyframes[0].buffer.length, imageBytes.length);
});

test("Runway Veo image-to-video resolves both private first and last frame assets", async () => {
  const firstId = "77777777-7777-4777-8777-777777777777";
  const lastId = "88888888-8888-4888-8888-888888888888";
  const imageBytes = Buffer.alloc(2048, 9);
  const byId = new Map([
    [firstId, { id: firstId, ownerId: OWNER, projectId: PROJECT, name: "first.png", mediaType: "image/png", size: imageBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + firstId + "/original.png" }],
    [lastId, { id: lastId, ownerId: OWNER, projectId: PROJECT, name: "last.png", mediaType: "image/png", size: imageBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + lastId + "/original.png" }]
  ]);
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); return byId.get(assetId); },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(expiresIn, 300);
        return { asset: byId.get(assetId), url: "https://storage.example.com/storage/v1/object/sign/private/" + assetId + "?token=private" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => new Response(imageBytes, {
      status: 200, headers: { "content-type": "image/png", "content-length": String(imageBytes.length) }
    })
  });
  const prepared = await resolver.prepare({
    operation: "image-to-video", projectId: PROJECT,
    startFrameAssetId: firstId, endFrameAssetId: lastId
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.firstFrame.filename, "first.png");
  assert.equal(prepared.lastFrame.filename, "last.png");
  assert.equal(prepared.firstFrame.mimeType, "image/png");
  assert.equal(prepared.lastFrame.mimeType, "image/png");
  assert.equal(prepared.firstFrame.buffer.length, imageBytes.length);
  assert.equal(prepared.lastFrame.buffer.length, imageBytes.length);
});

test("Runway image interpolation rejects last-frame-only and duplicate-frame requests", async () => {
  const { resolver } = fixture({ mediaType: "image/png" });
  await assert.rejects(
    () => resolver.prepare({ operation: "image-to-video", endFrameAssetId: ASSET, projectId: PROJECT }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED"
  );
  await assert.rejects(
    () => resolver.prepare({ operation: "image-to-video", startFrameAssetId: ASSET, endFrameAssetId: ASSET, projectId: PROJECT }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_KEYFRAMES_INVALID"
  );
});

test("Runway Model Router references are converted only from owner/project-scoped private image and video assets", async () => {
  const imageId = "44444444-4444-4444-8444-444444444444";
  const videoId = "55555555-5555-4555-8555-555555555555";
  const byId = new Map([
    [imageId, { id: imageId, projectId: PROJECT, name: "ref.png", mediaType: "image/png", size: 1024, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + imageId + "/original.png" }],
    [videoId, { id: videoId, projectId: PROJECT, name: "ref.mp4", mediaType: "video/mp4", size: 1024, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + videoId + "/original.mp4" }]
  ]);
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); return byId.get(assetId); },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(expiresIn, 300);
        return { asset: byId.get(assetId), url: "https://storage.example.com/storage/v1/object/sign/private/" + assetId + "?token=private" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async url => new Response(bytes, { status: 200, headers: { "content-type": String(url).includes(videoId) ? "video/mp4" : "image/png", "content-length": String(bytes.length) } })
  });
  const prepared = await resolver.prepare({
    provider: "runway", model: "model-router", operation: "text-to-video",
    projectId: PROJECT, referenceImageAssetIds: [imageId], referenceVideoAssetIds: [videoId]
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.referenceImages[0].uri, "https://storage.example.com/storage/v1/object/sign/private/" + imageId + "?token=private");
  assert.equal(prepared.referenceImages[0].role, "reference");
  assert.equal(prepared.referenceVideos[0].uri, "https://storage.example.com/storage/v1/object/sign/private/" + videoId + "?token=private");
  assert.equal(prepared.referenceVideos[0].role, "reference");
});

test("Runway Model Router resolves exactly one owner/project-scoped private reference audio asset", async () => {
  const audioId = "66666666-6666-4666-8666-666666666666";
  const audioBytes = Buffer.from("validated-audio-reference");
  const asset = { id: audioId, projectId: PROJECT, name: "voice.mp3", mediaType: "audio/mpeg", size: audioBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + audioId + "/original.mp3" };
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); assert.equal(assetId, audioId); return asset; },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(assetId, audioId); assert.equal(expiresIn, 300);
        return { asset, url: "https://storage.example.com/storage/v1/object/sign/private/" + audioId + "?token=audio" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => new Response(audioBytes, { status: 200, headers: { "content-type": "audio/mpeg", "content-length": String(audioBytes.length) } })
  });
  const prepared = await resolver.prepare({
    provider: "runway", model: "model-router", operation: "text-to-video",
    projectId: PROJECT, audioMode: "reference", referenceAudioAssetIds: [audioId]
  }, { job: { owner_id: OWNER } });
  assert.deepEqual(prepared.referenceAudio, [{
    uri: "https://storage.example.com/storage/v1/object/sign/private/" + audioId + "?token=audio"
  }]);
});

test("Runway Model Router rejects reference audio mode without a private audio asset", async () => {
  const resolver = createRunwaySourceAssetResolver({
    assets: { async get() { throw new Error("must not resolve"); }, async createSignedUrl() { throw new Error("must not sign"); } },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => { throw new Error("must not download"); }
  });
  await assert.rejects(
    resolver.prepare({
      provider: "runway", model: "model-router", projectId: PROJECT,
      audioMode: "reference", referenceAudioAssetIds: []
    }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
  );
});

test("Runway Model Router resolves a private source video with source role", async () => {
  const { resolver } = fixture();
  const prepared = await resolver.prepare({
    provider: "runway", model: "model-router", operation: "video-to-video",
    projectId: PROJECT, sourceVideoAssetId: ASSET, prompt: "Restyle the source clip"
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.referenceVideos.length, 1);
  assert.equal(prepared.referenceVideos[0].role, "source");
  assert.match(prepared.referenceVideos[0].uri, /^https:\/\/storage\.example\.com\//);
});



test("Runway source resolver enforces the stored byte ceiling while streaming responses without Content-Length", async () => {
  const oversized = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.alloc(bytes.length, 1));
      controller.enqueue(Buffer.from([2]));
      controller.close();
    }
  }), { status: 200, headers: { "content-type": "video/mp4" } });
  const { resolver } = fixture({ fetchImpl: async () => oversized });
  await assert.rejects(
    () => resolver.prepare({
      operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET
    }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_INTEGRITY_FAILED"
  );
});

test("Runway source resolver accepts chunked private assets when streamed bytes match the stored size", async () => {
  const chunked = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 128));
      controller.enqueue(bytes.subarray(128, 700));
      controller.enqueue(bytes.subarray(700));
      controller.close();
    }
  }), { status: 200, headers: { "content-type": "video/mp4" } });
  const { resolver } = fixture({ fetchImpl: async () => chunked });
  const result = await resolver.prepare({
    operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET
  }, { job: { owner_id: OWNER } });
  assert.equal(result.sourceVideo.buffer.length, bytes.length);
  assert.deepEqual(result.sourceVideo.buffer, bytes);
});


test("Runway source resolver normalizes failures raised after private download headers", async () => {
  const interrupted = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 100));
      controller.error(new Error("simulated storage stream interruption"));
    }
  }), { status: 200, headers: { "content-type": "video/mp4" } });
  const { resolver } = fixture({ fetchImpl: async () => interrupted });
  await assert.rejects(
    () => resolver.prepare({
      operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET
    }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_DOWNLOAD_FAILED"
  );
});

test("Seedance and Kling video edits receive ffprobe metadata while legacy source operations remain probe-independent",async()=>{
 const seedance=fixture();
 const prepared=await seedance.resolver.prepare({provider:"runway",model:"seedance2_5",operation:"video-to-video",projectId:PROJECT,sourceVideoAssetId:ASSET},{job:{owner_id:OWNER}});
 assert.equal(prepared.sourceMetadata.width,1920);
 assert.equal(prepared.sourceMetadata.height,1080);
 assert.equal(prepared.sourceMetadata.durationSeconds,11.2);
 const legacy=fixture({execFileImpl:()=>{throw new Error("legacy Aleph2 path must not probe");}});
 const old=await legacy.resolver.prepare({provider:"runway",model:"aleph2",operation:"video-to-video",projectId:PROJECT,sourceVideoAssetId:ASSET},{job:{owner_id:OWNER}});
 assert.equal("sourceMetadata" in old,false);
});


test("Seedance 2.5 resolves up to 30 private image and 10 private audio references for text-to-video", async () => {
  const imageId = "44444444-4444-4444-8444-444444444444";
  const audioId = "55555555-5555-4555-8555-555555555555";
  const imageBytes = Buffer.alloc(1024, 8);
  const audioBytes = Buffer.alloc(1024, 9);
  const byId = new Map([
    [imageId, { id: imageId, projectId: PROJECT, name: "character.png", mediaType: "image/png", size: imageBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + imageId + "/original.png" }],
    [audioId, { id: audioId, projectId: PROJECT, name: "ambience.wav", mediaType: "audio/wav", size: audioBytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + audioId + "/original.wav" }]
  ]);
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); return byId.get(assetId); },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(expiresIn, 300);
        return { asset: byId.get(assetId), url: "https://storage.example.com/storage/v1/object/sign/private/" + assetId + "?token=private" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async url => {
      const isAudio = String(url).includes(audioId);
      const body = isAudio ? audioBytes : imageBytes;
      return new Response(body, { status: 200, headers: {
        "content-type": isAudio ? "audio/wav" : "image/png",
        "content-length": String(body.length)
      }});
    },
    execFileImpl: (_path, _args, _options, callback) => callback(null, JSON.stringify({ format: { duration: "12.5" } }))
  });
  const prepared = await resolver.prepare({
    provider: "runway", model: "seedance2_5", operation: "text-to-video",
    projectId: PROJECT, prompt: "A product campaign with consistent identity",
    referenceImageAssetIds: [imageId], referenceAudioAssetIds: [audioId]
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.referenceImages.length, 1);
  assert.equal(prepared.referenceImages[0].filename, "character.png");
  assert.equal(prepared.referenceImages[0].mimeType, "image/png");
  assert.equal(prepared.referenceAudio.length, 1);
  assert.equal(prepared.referenceAudio[0].filename, "ambience.wav");
  assert.equal(prepared.referenceAudio[0].mimeType, "audio/wav");
});

test("Seedance text-to-video resolves private reference video bytes and applies the 2-to-under-4-second billing pad", async () => {
  const videoId = "77777777-7777-4777-8777-777777777777";
  const videoBytes = Buffer.alloc(1024, 4);
  const asset = { id: videoId, projectId: PROJECT, name: "motion.mp4", mediaType: "video/mp4",
    size: videoBytes.length, storageBucket: "executive-visuals-media",
    objectPath: PROJECT + "/" + videoId + "/original.mp4" };
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); assert.equal(assetId, videoId); return asset; },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(assetId, videoId); assert.equal(expiresIn, 300);
        return { asset, url: "https://storage.example.com/storage/v1/object/sign/private/" + videoId + "?token=private" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => new Response(videoBytes, { status: 200, headers: {
      "content-type": "video/mp4", "content-length": String(videoBytes.length)
    }}),
    execFileImpl: (_path, _args, _options, callback) => callback(null, JSON.stringify({
      format: { duration: "3.1" },
      streams: [{ codec_type: "video", width: 1920, height: 1080, nb_read_frames: "93", avg_frame_rate: "30/1", r_frame_rate: "30/1", color_transfer: "bt709" }]
    }))
  });
  const prepared = await resolver.prepare({
    provider: "runway", model: "seedance2_5", operation: "text-to-video",
    projectId: PROJECT, prompt: "A reference-driven scene", referenceVideoAssetIds: [videoId]
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.referenceVideos.length, 1);
  assert.equal(prepared.referenceVideos[0].filename, "motion.mp4");
  assert.equal(prepared.referenceVideos[0].durationSeconds, 3.1);
  assert.equal(prepared.referenceVideos[0].billableDurationSeconds, 4.25);
  assert.equal(prepared.referenceVideoSeconds, 4.25);
  const quote = await resolver.resolveReferenceVideoMetadata({ ownerId: OWNER, projectId: PROJECT, assetIds: [videoId] });
  assert.equal(quote.totalBillableDurationSeconds, 4.25);
  assert.equal(quote.videos[0].assetId, videoId);
});

test("Seedance reference video metadata enforces the combined billable 30-second ceiling", async () => {
  const ids = ["77777777-7777-4777-8777-777777777777", "88888888-8888-4888-8888-888888888888"];
  const byId = new Map(ids.map(id => [id, { id, projectId: PROJECT, name: "motion.mp4", mediaType: "video/mp4",
    size: bytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + id + "/original.mp4" }]));
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); return byId.get(assetId); },
      async createSignedUrl({ ownerId, assetId, expiresIn }) { assert.equal(ownerId, OWNER); assert.equal(expiresIn, 300); return { asset: byId.get(assetId), url: "https://storage.example.com/storage/v1/object/sign/private/" + assetId + "?token=x" }; }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => new Response(bytes, { status: 200, headers: { "content-type": "video/mp4", "content-length": String(bytes.length) } }),
    execFileImpl: (_path, _args, _options, callback) => callback(null, JSON.stringify({
      format: { duration: "16.0" },
      streams: [{ codec_type: "video", width: 1920, height: 1080, nb_read_frames: "480", avg_frame_rate: "30/1", r_frame_rate: "30/1" }]
    }))
  });
  await assert.rejects(
    () => resolver.resolveReferenceVideoMetadata({ ownerId: OWNER, projectId: PROJECT, assetIds: ids }),
    error => error.code === "VIDEO_INPUT_ASSET_PROBE_INVALID"
  );
});


test("Seedance image-to-video resolves private image references separately from keyframes", async () => {
  const imageId = "66666666-6666-4666-8666-666666666666";
  const imageBytes = Buffer.alloc(1024, 6);
  const asset = { id: imageId, projectId: PROJECT, name: "subject.png", mediaType: "image/png",
    size: imageBytes.length, storageBucket: "executive-visuals-media",
    objectPath: PROJECT + "/" + imageId + "/original.png" };
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); assert.equal(assetId, imageId); return asset; },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(assetId, imageId); assert.equal(expiresIn, 300);
        return { asset, url: "https://storage.example.com/storage/v1/object/sign/private/" + imageId + "?token=private" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => new Response(imageBytes, { status: 200, headers: {
      "content-type": "image/png", "content-length": String(imageBytes.length)
    }})
  });
  const prepared = await resolver.prepare({
    provider: "runway", model: "seedance2_5", operation: "image-to-video",
    projectId: PROJECT, referenceImageAssetIds: [imageId], prompt: "Animate the subject"
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.imageReferenceMode, true);
  assert.equal(prepared.referenceImages.length, 1);
  assert.equal(prepared.referenceImages[0].filename, "subject.png");
  assert.equal(prepared.firstFrame, undefined);
});


test("Seedance image-to-video resolves distinct private first and last keyframe assets", async () => {
  const ids = ["99999999-9999-4999-8999-999999999991", "99999999-9999-4999-8999-999999999992"];
  const byId = new Map(ids.map((id, index) => [id, {
    id, projectId: PROJECT, name: index ? "last.png" : "first.png", mediaType: "image/png",
    size: bytes.length, storageBucket: "executive-visuals-media", objectPath: PROJECT + "/" + id + "/original.png"
  }]));
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) { assert.equal(ownerId, OWNER); return byId.get(assetId); },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER); assert.equal(expiresIn, 300);
        return { asset: byId.get(assetId), url: "https://storage.example.com/storage/v1/object/sign/private/" + assetId + "?token=x" };
      }
    },
    supabaseUrl: "https://storage.example.com",
    fetchImpl: async () => new Response(bytes, { status: 200, headers: {
      "content-type": "image/png", "content-length": String(bytes.length)
    }})
  });
  const prepared = await resolver.prepare({
    provider: "runway", model: "seedance2_5", operation: "image-to-video",
    projectId: PROJECT, startFrameAssetId: ids[0], endFrameAssetId: ids[1]
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.firstFrame.filename, "first.png");
  assert.equal(prepared.lastFrame.filename, "last.png");
  assert.equal(prepared.imageReferenceMode, undefined);
});


test("Runway source resolver accepts only path-style signed Neon private object URLs", async () => {
  const neonEndpoint = "https://br-staging.storage.c-9.us-east-2.aws.neon.tech";
  const objectUrl = neonEndpoint + "/executive-visuals-media/" + PROJECT + "/" + ASSET + "/original.mp4?X-Amz-Signature=private";
  const asset = {
    id: ASSET, ownerId: OWNER, projectId: PROJECT, name: "source.mp4",
    mediaType: "video/mp4", size: bytes.length,
    storageBucket: "executive-visuals-media",
    objectPath: PROJECT + "/" + ASSET + "/original.mp4"
  };
  let fetched = null;
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get({ ownerId, assetId }) {
        assert.equal(ownerId, OWNER);
        assert.equal(assetId, ASSET);
        return asset;
      },
      async createSignedUrl({ ownerId, assetId, expiresIn }) {
        assert.equal(ownerId, OWNER);
        assert.equal(assetId, ASSET);
        assert.equal(expiresIn, 300);
        return { asset, url: objectUrl };
      }
    },
    storageProvider: "neon",
    neonEndpoint,
    neonBucket: "executive-visuals-media",
    fetchImpl: async url => {
      fetched = new URL(url);
      return new Response(bytes, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": String(bytes.length) }
      });
    },
    execFileImpl: (_path, _args, _options, callback) => callback(null, JSON.stringify({
      format: { duration: "11.2" },
      streams: [{ codec_type: "video", width: 1920, height: 1080 }]
    }))
  });
  const prepared = await resolver.prepare({
    operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET
  }, { job: { owner_id: OWNER } });
  assert.equal(prepared.sourceVideo.buffer.length, bytes.length);
  assert.equal(fetched.origin, neonEndpoint);
  assert.ok(fetched.pathname.startsWith("/executive-visuals-media/" + PROJECT + "/" + ASSET + "/"));
});

test("Runway source resolver rejects Neon URLs outside the configured branch endpoint and bucket", async () => {
  let fetched = false;
  const asset = {
    id: ASSET, ownerId: OWNER, projectId: PROJECT, name: "source.mp4",
    mediaType: "video/mp4", size: bytes.length,
    storageBucket: "executive-visuals-media",
    objectPath: PROJECT + "/" + ASSET + "/original.mp4"
  };
  const resolver = createRunwaySourceAssetResolver({
    assets: {
      async get() { return asset; },
      async createSignedUrl() {
        return { asset, url: "https://attacker.example/executive-visuals-media/" + asset.objectPath };
      }
    },
    storageProvider: "neon",
    neonEndpoint: "https://br-staging.storage.c-9.us-east-2.aws.neon.tech",
    neonBucket: "executive-visuals-media",
    fetchImpl: async () => { fetched = true; return new Response(bytes); }
  });
  await assert.rejects(
    () => resolver.prepare({
      operation: "video-to-video", projectId: PROJECT, sourceVideoAssetId: ASSET
    }, { job: { owner_id: OWNER } }),
    error => error.code === "VIDEO_INPUT_ASSET_RESOLUTION_FAILED"
  );
  assert.equal(fetched, false);
});

test("HappyWan resolves private source, image, video and audio references with 45-second media probes",async()=>{
 const ids={source:"33333333-3333-4333-8333-333333333333",image:"44444444-4444-4444-8444-444444444444",
  video:"55555555-5555-4555-8555-555555555555",audio:"66666666-6666-4666-8666-666666666666"};
 const media={source:"video/mp4",image:"image/png",video:"video/mp4",audio:"audio/mpeg"};
 const records=Object.fromEntries(Object.entries(ids).map(([key,id])=>[id,{
  id,ownerId:OWNER,projectId:PROJECT,name:key+"."+({source:"mp4",image:"png",video:"mp4",audio:"mp3"}[key]),
  mediaType:media[key],size:bytes.length,storageBucket:"executive-visuals-media",objectPath:PROJECT+"/"+id+"/original"
 }]));
 const resolver=createRunwaySourceAssetResolver({
  assets:{
   async get({assetId}){return records[assetId]||null;},
   async createSignedUrl({assetId}){const asset=records[assetId];return{asset,url:"https://storage.example.com/storage/v1/object/sign/private/"+assetId+"?token=x"};}
  },
  supabaseUrl:"https://storage.example.com",
  fetchImpl:async url=>{
   const assetId=new URL(url).pathname.split("/").pop();
   const asset=records[assetId];
   return new Response(bytes,{status:200,headers:{"content-type":asset.mediaType,"content-length":String(bytes.length)}});
  },
  execFileImpl:(_path,args,_options,callback)=>{
   if(args.includes("format=duration"))callback(null,JSON.stringify({format:{duration:"20"}}));
   else callback(null,JSON.stringify({format:{duration:"40"},streams:[{codec_type:"video",width:1920,height:1080,nb_read_frames:"1200",avg_frame_rate:"30/1",r_frame_rate:"30/1"}]}));
  }
 });
 const prepared=await resolver.prepare({provider:"runway",model:"happywan",operation:"video-to-video",projectId:PROJECT,
  sourceVideoAssetId:ids.source,sourceDurationSeconds:40,mode:"reference",durationSeconds:5,
  referenceAssetIds:[ids.image],referenceVideoAssetIds:[ids.video],referenceAudioAssetIds:[ids.audio],
  referenceVideoSeconds:40,referenceAudioSeconds:20},{job:{owner_id:OWNER}});
 assert.equal(prepared.sourceMetadata.durationSeconds,40);
 assert.equal(prepared.sourceVideo.mimeType,"video/mp4");
 assert.equal(prepared.referenceImages.length,1);
 assert.equal(prepared.referenceVideos[0].durationSeconds,40);
 assert.equal(prepared.referenceAudio[0].durationSeconds,20);
 assert.equal(prepared.referenceVideoSeconds,40);
 assert.equal(prepared.referenceAudioSeconds,20);
 const quoteMetadata=await resolver.resolveHappyWanReferenceMetadata({ownerId:OWNER,projectId:PROJECT,
  sourceVideoAssetId:ids.source,referenceVideoAssetIds:[ids.video],referenceAudioAssetIds:[ids.audio]});
 assert.equal(quoteMetadata.sourceMetadata.durationSeconds,40);
 assert.equal(quoteMetadata.referenceVideoSeconds,40);
 assert.equal(quoteMetadata.referenceAudioSeconds,20);
});
test("HappyWan image-to-video combines a first frame with typed references in reference mode",async()=>{
 const imageId="44444444-4444-4444-8444-444444444444";
 const videoId="55555555-5555-4555-8555-555555555555";
 const audioId="66666666-6666-4666-8666-666666666666";
 const records={
  [imageId]:{id:imageId,ownerId:OWNER,projectId:PROJECT,name:"first.png",mediaType:"image/png",size:bytes.length,storageBucket:"executive-visuals-media",objectPath:PROJECT+"/"+imageId+"/original"},
  [videoId]:{id:videoId,ownerId:OWNER,projectId:PROJECT,name:"motion.mp4",mediaType:"video/mp4",size:bytes.length,storageBucket:"executive-visuals-media",objectPath:PROJECT+"/"+videoId+"/original"},
  [audioId]:{id:audioId,ownerId:OWNER,projectId:PROJECT,name:"voice.mp3",mediaType:"audio/mpeg",size:bytes.length,storageBucket:"executive-visuals-media",objectPath:PROJECT+"/"+audioId+"/original"}
 };
 const resolver=createRunwaySourceAssetResolver({assets:{
  async get({assetId}){return records[assetId]||null;},
  async createSignedUrl({assetId}){const asset=records[assetId];return{asset,url:"https://storage.example.com/storage/v1/object/sign/private/"+assetId+"?token=x"};}
 },supabaseUrl:"https://storage.example.com",fetchImpl:async url=>{const id=new URL(url).pathname.split("/").pop();return new Response(bytes,{status:200,headers:{"content-type":records[id].mediaType,"content-length":String(bytes.length)}});},
 execFileImpl:(_path,args,_options,callback)=>args.includes("format=duration")?callback(null,JSON.stringify({format:{duration:"20"}})):callback(null,JSON.stringify({format:{duration:"40"},streams:[{codec_type:"video",width:1920,height:1080,nb_read_frames:"1200",avg_frame_rate:"30/1",r_frame_rate:"30/1"}]}))});
 const prepared=await resolver.prepare({provider:"runway",model:"happywan",operation:"image-to-video",projectId:PROJECT,
  startFrameAssetId:imageId,referenceVideoAssetIds:[videoId],referenceAudioAssetIds:[audioId],referenceVideoSeconds:40,referenceAudioSeconds:20},
  {job:{owner_id:OWNER}});
 assert.equal(prepared.imageReferenceMode,true);
 assert.equal(prepared.referenceImages.length,1);
 assert.equal(prepared.referenceVideos[0].durationSeconds,40);
 assert.equal(prepared.referenceAudio[0].durationSeconds,20);
 assert.equal(prepared.firstFrame,undefined);
});
test("HappyWan rejects source clips and reference media beyond the 45-second input limits",async()=>{
 const source=fixture({execFileImpl:(_path,_args,_options,callback)=>callback(null,JSON.stringify({
  format:{duration:"46"},streams:[{codec_type:"video",width:1920,height:1080,nb_read_frames:"1380",avg_frame_rate:"30/1",r_frame_rate:"30/1"}]
 }))});
 await assert.rejects(()=>source.resolver.resolveMetadata({ownerId:OWNER,projectId:PROJECT,assetId:ASSET,maxDurationSeconds:45}),
  error=>error.code==="VIDEO_INPUT_ASSET_PROBE_INVALID");
});


test("HappyWan rejects non-numeric and stale quoted source/reference duration evidence",async()=>{
 const ids={
  source:"33333333-3333-4333-8333-333333333333",
  video:"55555555-5555-4555-8555-555555555555",
  audio:"66666666-6666-4666-8666-666666666666"
 };
 const records=Object.fromEntries(Object.entries(ids).map(([key,id])=>[id,{
  id,ownerId:OWNER,projectId:PROJECT,name:key+"."+({source:"mp4",video:"mp4",audio:"mp3"}[key]),
  mediaType:key==="audio"?"audio/mpeg":"video/mp4",size:bytes.length,
  storageBucket:"executive-visuals-media",objectPath:PROJECT+"/"+id+"/original"
 }]));
 const cases=[
  ["sourceDurationSeconds",undefined],
  ["sourceDurationSeconds","not-a-number"],
  ["sourceDurationSeconds",39.8],
  ["referenceVideoSeconds",undefined],
  ["referenceVideoSeconds","not-a-number"],
  ["referenceVideoSeconds",39.8],
  ["referenceAudioSeconds",undefined],
  ["referenceAudioSeconds","not-a-number"],
  ["referenceAudioSeconds",19.8]
 ];
 for(const [field,value] of cases){
  const resolver=createRunwaySourceAssetResolver({assets:{
   async get({assetId}){return records[assetId]||null;},
   async createSignedUrl({assetId}){const asset=records[assetId];return{asset,url:"https://storage.example.com/storage/v1/object/sign/private/"+assetId+"?token=x"};}
  },supabaseUrl:"https://storage.example.com",
  fetchImpl:async url=>{const id=new URL(url).pathname.split("/").pop();return new Response(bytes,{status:200,headers:{
   "content-type":records[id].mediaType,"content-length":String(bytes.length)
  }});},
  execFileImpl:(_path,args,_options,callback)=>args.includes("format=duration")
   ?callback(null,JSON.stringify({format:{duration:"20"}}))
   :callback(null,JSON.stringify({format:{duration:"40"},streams:[{codec_type:"video",width:1920,height:1080,nb_read_frames:"1200",avg_frame_rate:"30/1",r_frame_rate:"30/1"}]}))
  });
  await assert.rejects(()=>resolver.prepare({provider:"runway",model:"happywan",operation:"video-to-video",projectId:PROJECT,
   sourceVideoAssetId:ids.source,sourceDurationSeconds:40,mode:"reference",durationSeconds:5,
   referenceVideoAssetIds:[ids.video],referenceAudioAssetIds:[ids.audio],
   referenceVideoSeconds:40,referenceAudioSeconds:20,[field]:value
  },{job:{owner_id:OWNER}}),error=>error.code==="VIDEO_INPUT_ASSET_PROBE_INVALID");
 }
});
