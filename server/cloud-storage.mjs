import { resolveSupabaseServerKey, supabaseServerAuthHeaders } from "./supabase-server-credentials.mjs";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const BUCKET = "executive-visuals-media";
const MIME_TYPES = new Set([
  "image/jpeg","image/png","image/webp","image/gif",
  "video/mp4","video/webm","video/quicktime","video/x-matroska",
  "audio/mpeg","audio/wav","audio/x-wav","audio/mp4","audio/ogg",
  "application/pdf","text/plain","text/vtt","application/json"
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function origin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Cloud storage URL must be a valid absolute URL."); }
  const local = ["localhost","127.0.0.1","::1","[::1]"].includes(url.hostname.toLowerCase());
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash) {
    throw new Error("Cloud storage URL must use HTTPS and must not contain credentials, query parameters or fragments.");
  }
  return url.origin;
}

export function buildCloudAssetObjectPath({ ownerId, projectId = null, assetId, filename }) {
  const owner = String(ownerId || "");
  const project = projectId === null || projectId === undefined || projectId === "" ? null : String(projectId);
  const asset = String(assetId || "");
  const name = String(filename || "");
  if (!UUID.test(owner) || project !== null && !UUID.test(project) || !UUID.test(asset)) {
    throw new Error("Cloud asset path requires valid owner, optional project and asset UUIDs.");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(name) || name === "." || name === "..") {
    throw new Error("Cloud asset filename is invalid.");
  }
  return (project || owner) + "/" + asset + "/" + name;
}

function safeObjectPath(value) {
  if (typeof value !== "string" || value.length > 1024 || value.startsWith("/") || value.includes("\\")) {
    throw new Error("Storage object path is invalid.");
  }
  const parts = value.split("/");
  if (parts.length < 2 || parts.length > 12 || !UUID.test(parts[0]) ||
      parts.some(part => !part || part === "." || part === ".." || !/^[A-Za-z0-9._-]{1,180}$/.test(part))) {
    throw new Error("Storage object path must begin with a user or project UUID and contain safe path segments.");
  }
  return parts.map(encodeURIComponent).join("/");
}

export function createCloudStorage({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  maxBytes = 250 * 1024 * 1024
} = {}) {
  if (!url || !serviceRoleKey) throw new Error("Cloud storage requires SUPABASE_URL and a server-side SUPABASE_SECRET_KEY (or legacy service-role key).");
  if (typeof fetchImpl !== "function") throw new Error("Cloud storage requires a fetch implementation.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new Error("Cloud storage timeout must be between 1000 and 120000 milliseconds.");
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024 * 1024) throw new Error("Cloud storage size limit is invalid.");
  const base = origin(url);

  async function request(path, { method="GET", headers={}, body=null } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(base + path, {
        method,
        headers: {
          ...supabaseServerAuthHeaders(serviceRoleKey),
          ...headers
        },
        ...(body === null ? {} : { body }),
        signal: controller.signal
      });
      const raw = await response.text();
      let parsed = null;
      if (raw) {
        try { parsed = JSON.parse(raw); }
        catch { if (response.ok) throw new Error("Cloud storage returned a non-JSON response."); }
      }
      if (!response.ok) {
        const message = typeof parsed?.message === "string"
          ? parsed.message.replaceAll(serviceRoleKey, "[redacted]").slice(0, 300)
          : "Cloud storage request failed.";
        const error = new Error(message);
        error.code = "CLOUD_STORAGE_HTTP_" + response.status;
        error.status = response.status;
        throw error;
      }
      return parsed;
    } catch (error) {
      if (error?.name === "AbortError") {
        const timeout = new Error("Cloud storage request timed out.");
        timeout.code = "CLOUD_STORAGE_TIMEOUT";
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    async upload(objectPath, bytes, contentType) {
      const path = safeObjectPath(objectPath);
      if (!MIME_TYPES.has(contentType)) throw new Error("Unsupported cloud media content type.");
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maxBytes) {
        throw new Error("Cloud media bytes are empty or exceed the configured size limit.");
      }
      await request("/storage/v1/object/" + BUCKET + "/" + path, {
        method:"POST",
        headers:{"content-type":contentType,"cache-control":"max-age=3600","x-upsert":"false"},
        body:bytes
      });
      return { bucket:BUCKET, path:objectPath, size:bytes.byteLength, contentType };
    },
    async uploadFile(objectPath,filePath,contentType,{upsert=false,signal:externalSignal}={}) {
      const path=safeObjectPath(objectPath);
      if(!MIME_TYPES.has(contentType))throw new Error("Unsupported cloud media content type.");
      const info=await stat(filePath);
      if(!info.isFile()||info.size<1||info.size>maxBytes)throw new Error("Cloud media file is empty or exceeds the configured size limit.");
      const digest=createHash("sha256");let size=0;
      const meter=new Transform({transform(chunk,encoding,callback){size+=chunk.length;if(size>maxBytes){callback(Object.assign(new Error("Cloud media file exceeds the configured size limit."),{code:"CLOUD_STORAGE_TOO_LARGE"}));return;}digest.update(chunk);callback(null,chunk);}});
      if(externalSignal?.aborted)throw Object.assign(new Error("Cloud media upload was cancelled before it started."),{code:"CLOUD_STORAGE_UPLOAD_ABORTED"});
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
      const abortFromCaller=()=>controller.abort(externalSignal?.reason);
      externalSignal?.addEventListener("abort",abortFromCaller,{once:true});
      if(externalSignal?.aborted)abortFromCaller();
      const source=createReadStream(filePath);source.on("error",error=>meter.destroy(error));
      const streamDone=pipeline(source,meter);
      try{
        const response=await fetchImpl(base+"/storage/v1/object/"+BUCKET+"/"+path,{
          method:"POST",
          headers:{...supabaseServerAuthHeaders(serviceRoleKey),"content-type":contentType,"content-length":String(info.size),"cache-control":"max-age=3600","x-upsert":upsert?"true":"false"},
          body:meter,duplex:"half",signal:controller.signal
        });
        await streamDone;
        const raw=await response.text();let parsed=null;
        if(raw){try{parsed=JSON.parse(raw);}catch{if(response.ok)throw new Error("Cloud storage returned a non-JSON response.");}}
        if(!response.ok){const message=typeof parsed?.message==="string"?parsed.message.replaceAll(serviceRoleKey,"[redacted]").slice(0,300):"Cloud storage request failed.";const error=new Error(message);error.code="CLOUD_STORAGE_HTTP_"+response.status;error.status=response.status;throw error;}
        if(size!==info.size)throw new Error("Cloud media file changed while it was uploaded.");
        const after=await stat(filePath);
        if(after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw new Error("Cloud media file changed while it was uploaded.");
        return{bucket:BUCKET,path,size,contentType,sha256:digest.digest("hex")};
      }catch(error){
        controller.abort();source.destroy();meter.destroy();
        await streamDone.catch(()=>{});
        if(externalSignal?.aborted){const cancelled=new Error("Cloud media upload was cancelled because its worker lease or execution was lost.");cancelled.code="CLOUD_STORAGE_UPLOAD_ABORTED";throw cancelled;}
        if(error?.name==="AbortError"){const timeout=new Error("Cloud storage request timed out.");timeout.code="CLOUD_STORAGE_TIMEOUT";throw timeout;}
        throw error;
      }finally{externalSignal?.removeEventListener("abort",abortFromCaller);clearTimeout(timer);}
    },
    async verifyObject(objectPath,{expectedSize,expectedSha256,contentType,signal:externalSignal=null}={}) {
      const path=safeObjectPath(objectPath);
      if(!Number.isSafeInteger(expectedSize)||expectedSize<1||expectedSize>maxBytes)throw new Error("Cloud object verification size is invalid.");
      if(!/^[a-f0-9]{64}$/i.test(String(expectedSha256||"")))throw new Error("Cloud object verification SHA-256 is invalid.");
      if(!MIME_TYPES.has(contentType))throw new Error("Cloud object verification content type is invalid.");
      if(externalSignal?.aborted)throw Object.assign(new Error("Cloud object verification was cancelled."),{code:"CLOUD_STORAGE_VERIFY_ABORTED"});
      const signedResult=await request("/storage/v1/object/sign/"+BUCKET+"/"+path,{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({expiresIn:300})
      });
      if(typeof signedResult?.signedURL!=="string"||!signedResult.signedURL)throw new Error("Cloud storage did not return a verification URL.");
      const signedPath=signedResult.signedURL.startsWith("/object/")?"/storage/v1"+signedResult.signedURL:signedResult.signedURL;
      const signed=new URL(signedPath,base);
      if(signed.origin!==base||signed.pathname!=="/storage/v1/object/sign/"+BUCKET+"/"+path)throw new Error("Cloud storage returned an unsafe verification URL.");
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
      const abortFromCaller=()=>controller.abort(externalSignal?.reason);
      externalSignal?.addEventListener("abort",abortFromCaller,{once:true});
      if(externalSignal?.aborted)abortFromCaller();
      let response;
      try{
        response=await fetchImpl(signed,{method:"GET",redirect:"error",signal:controller.signal});
        if(!response.ok||!response.body)throw Object.assign(new Error("Cloud object read-back failed."),{code:"CLOUD_STORAGE_OBJECT_VERIFICATION_FAILED"});
        const observedType=String(response.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
        const declared=Number(response.headers.get("content-length")||0);
        if(observedType!==contentType)throw Object.assign(new Error("Cloud object read-back content type did not match."),{code:"CLOUD_STORAGE_OBJECT_CONTENT_TYPE_MISMATCH"});
        if(declared&&declared!==expectedSize)throw Object.assign(new Error("Cloud object read-back size did not match."),{code:"CLOUD_STORAGE_OBJECT_SIZE_MISMATCH"});
        const reader=response.body.getReader(),digest=createHash("sha256");let size=0;
        try{
          while(true){
            const part=await reader.read();if(part.done)break;
            size+=part.value.byteLength;
            if(size>expectedSize){await reader.cancel().catch(()=>{});throw Object.assign(new Error("Cloud object exceeded its expected read-back size."),{code:"CLOUD_STORAGE_OBJECT_SIZE_MISMATCH"});}
            digest.update(part.value);
          }
        }finally{reader.releaseLock();}
        const sha256=digest.digest("hex");
        if(size!==expectedSize)throw Object.assign(new Error("Cloud object read-back size did not match."),{code:"CLOUD_STORAGE_OBJECT_SIZE_MISMATCH"});
        if(sha256!==String(expectedSha256).toLowerCase())throw Object.assign(new Error("Cloud object read-back SHA-256 did not match."),{code:"CLOUD_STORAGE_OBJECT_SHA256_MISMATCH"});
        return{bucket:BUCKET,path:objectPath,size,sha256,contentType:observedType};
      }catch(error){
        if(externalSignal?.aborted)throw Object.assign(new Error("Cloud object verification was cancelled."),{code:"CLOUD_STORAGE_VERIFY_ABORTED"});
        if(error?.name==="AbortError")throw Object.assign(new Error("Cloud object verification timed out."),{code:"CLOUD_STORAGE_TIMEOUT"});
        throw error;
      }finally{externalSignal?.removeEventListener("abort",abortFromCaller);clearTimeout(timer);}
    },
    async listObjects({prefix,limit=100,cursor=null}={}) {
      const prefixParts=typeof prefix==="string"?prefix.split("/") : [];
      if(prefixParts.length!==3||prefixParts[2]!==""||!UUID.test(prefixParts[0])||!UUID.test(prefixParts[1])) {
        throw new Error("Storage listing requires an exact owner-or-project and asset UUID prefix.");
      }
      if(!Number.isInteger(limit)||limit<1||limit>1000||cursor!==null&&(typeof cursor!=="string"||!cursor||cursor.length>4096)) {
        throw new Error("Storage listing pagination is invalid.");
      }
      const body={prefix,limit,with_delimiter:false,sortBy:{column:"name",order:"asc"}};
      if(cursor!==null)body.cursor=cursor;
      const result=await request("/storage/v1/object/list-v2/"+BUCKET,{
        method:"POST",
        headers:{"content-type":"application/json"},
        body:JSON.stringify(body)
      });
      if(!result||!Array.isArray(result.objects)||typeof result.hasNext!=="boolean"||result.hasNext&&typeof result.nextCursor!=="string")throw new Error("Cloud storage returned an invalid cursor listing.");
      return {
        objects:result.objects.filter(item=>item&&typeof item.name==="string"&&item.id!==null).map(item=>({
          name:item.name,
          createdAt:item.created_at||item.createdAt||item.createdAtTime||null,
          updatedAt:item.updated_at||item.updatedAt||null,
          metadata:item.metadata&&typeof item.metadata==="object"?item.metadata:{}
        })),
        hasNext:result.hasNext,
        nextCursor:result.hasNext?result.nextCursor:null
      };
    },
    async createSignedUrl(objectPath, expiresIn = 300) {
      const path = safeObjectPath(objectPath);
      if (!Number.isInteger(expiresIn) || expiresIn < 30 || expiresIn > 3600) throw new Error("Signed URL expiry must be between 30 and 3600 seconds.");
      const result = await request("/storage/v1/object/sign/" + BUCKET + "/" + path, {
        method:"POST",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({expiresIn})
      });
      if (typeof result?.signedURL !== "string" || !result.signedURL) throw new Error("Cloud storage did not return a signed URL.");
      const signedPath = result.signedURL.startsWith("/object/")
        ? "/storage/v1" + result.signedURL
        : result.signedURL;
      const signed = new URL(signedPath, base);
      if (signed.origin !== base || signed.pathname !== "/storage/v1/object/sign/" + BUCKET + "/" + path) {
        throw new Error("Cloud storage returned an unsafe signed URL.");
      }
      return signed.toString();
    },
    async remove(objectPath) {
      const path = safeObjectPath(objectPath);
      await request("/storage/v1/object/" + BUCKET, {
        method:"DELETE",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({prefixes:[objectPath]})
      });
      return true;
    }
  });
}
