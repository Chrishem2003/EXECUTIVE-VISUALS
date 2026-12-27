import {isIP} from "node:net";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKER=/^[A-Za-z0-9._:-]{1,128}$/;
const ERROR_CODE=/^[A-Z0-9_]{1,100}$/;
const MAX_RESPONSE_BYTES=256*1024;

function fail(message,code){return Object.assign(new Error(message),{code});}
function boundedInteger(value,label,min,max){const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error(label+" is outside its supported bounds.");return n;}
function supabaseOrigin(value){
 let url;
 try{url=new URL(value);}catch{throw new Error("Credit grant relay requires an absolute Supabase URL.");}
 const host=url.hostname.toLowerCase().replace(/^\[|\]$/g,"");
 const local=host==="localhost"||host.endsWith(".localhost")||host.endsWith(".local")||
  host.endsWith(".internal")||host.endsWith(".home.arpa")||!host.includes(".");
 if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||url.pathname!=="/"||
    isIP(host)!==0||local||url.port&&url.port!=="443")
  throw new Error("Credit grant relay requires a public HTTPS Supabase origin without credentials, nonstandard ports, query or fragment.");
 return url.origin;
}

/**
 * Mirrors verified Supabase credit-pack grants into the isolated Neon execution
 * wallet. Supabase's transactional outbox is authoritative; Neon grants use the
 * same immutable idempotency key, so a lost acknowledgement is safe to retry.
 */
export function createGenerationCreditGrantOutboxRelay({
  supabaseUrl,serviceRoleKey,neonFinancials,fetchImpl=globalThis.fetch,
  workerId,leaseSeconds=90,timeoutMs=10000
}={}){
 const base=supabaseOrigin(supabaseUrl);
 if(typeof serviceRoleKey!=="string"||serviceRoleKey.length<16||serviceRoleKey.length>4096||/[\r\n]/.test(serviceRoleKey))
  throw new Error("Credit grant relay requires a bounded server-side Supabase credential.");
 if(typeof fetchImpl!=="function")throw new Error("Credit grant relay requires fetch.");
 if(typeof neonFinancials?.grantCredits!=="function")throw new Error("Credit grant relay requires the isolated Neon financial ledger.");
 if(typeof workerId!=="string"||!WORKER.test(workerId))throw new Error("Credit grant relay worker identity is invalid.");
 boundedInteger(leaseSeconds,"Credit grant lease duration",30,900);
 boundedInteger(timeoutMs,"Credit grant request timeout",1000,30000);

 async function rpc(name,args){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl(base+"/rest/v1/rpc/"+name,{
    method:"POST",
    headers:{apikey:serviceRoleKey,authorization:"Bearer "+serviceRoleKey,"content-type":"application/json",accept:"application/json"},
    body:JSON.stringify(args),signal:controller.signal,redirect:"error"
   });
   let raw="";
   if(response.body&&typeof response.body.getReader==="function"){
    const reader=response.body.getReader(),chunks=[];
    let bytes=0;
    while(true){
     const part=await reader.read();
     if(part.done)break;
     bytes+=part.value.byteLength;
     if(bytes>MAX_RESPONSE_BYTES){
      try{await reader.cancel();}catch{}
      throw fail("Credit grant outbox response exceeded its size limit.","CREDIT_GRANT_OUTBOX_RESPONSE_INVALID");
     }
     chunks.push(part.value);
    }
    const joined=new Uint8Array(bytes);
    let offset=0;
    for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength;}
    raw=new TextDecoder().decode(joined);
   }else{
    raw=await response.text();
    if(typeof raw!=="string"||Buffer.byteLength(raw,"utf8")>MAX_RESPONSE_BYTES)
     throw fail("Credit grant outbox response exceeded its size limit.","CREDIT_GRANT_OUTBOX_RESPONSE_INVALID");
   }
   // Failed HTTP responses are deliberately not parsed: PostgREST error bodies
   // can be non-JSON and may contain internal database details. Keep the public
   // error stable and generic while still enforcing the response-size limit.
   if(!response.ok)throw fail("Credit grant outbox database operation failed.","CREDIT_GRANT_OUTBOX_DATABASE_ERROR");
   let payload=null;
   if(raw){try{payload=JSON.parse(raw);}catch{throw fail("Credit grant outbox returned invalid JSON.","CREDIT_GRANT_OUTBOX_RESPONSE_INVALID");}}
   return payload;
  }catch(error){
   if(error?.name==="AbortError")throw fail("Credit grant outbox request timed out; retry with the same immutable idempotency key.","CREDIT_GRANT_OUTBOX_TIMEOUT");
   throw error;
  }finally{clearTimeout(timer);}
 }

 async function drain({limit=20}={}){
  boundedInteger(limit,"Credit grant batch size",1,100);
  const claimed=await rpc("claim_generation_credit_grants_v1",{
   p_worker_id:workerId,p_limit:limit,p_lease_seconds:leaseSeconds
  });
  if(!Array.isArray(claimed)||claimed.length>limit)
   throw fail("Credit grant claim returned an invalid batch.","CREDIT_GRANT_OUTBOX_INVALID_RECEIPT");
  const summary={claimed:claimed.length,delivered:0,retried:0,failed:0};
  for(const row of claimed){
   const id=String(row?.id||""),ownerId=String(row?.owner_id||""),paymentId=String(row?.payment_transaction_id||"");
   const units=Number(row?.credit_units),key=String(row?.idempotency_key||""),lease=String(row?.lease_token||"");
   if(!UUID.test(id)||!UUID.test(ownerId)||!UUID.test(paymentId)||!UUID.test(lease)||
      !Number.isSafeInteger(units)||units<1||units>1_000_000_000||
      key!=="credit-pack-neon-wallet:"+paymentId){
    if(UUID.test(id)&&UUID.test(lease)){
     try{
      const retried=await rpc("retry_generation_credit_grant_v1",{
       p_outbox_id:id,p_worker_id:workerId,p_lease_token:lease,p_error_code:"CREDIT_GRANT_OUTBOX_INVALID_ROW"
      });
      if(retried?.retried===true)summary.retried++;else summary.failed++;
     }catch{summary.failed++;}
    }else summary.failed++;
    continue;
   }
   try{
    const grant=await neonFinancials.grantCredits({
     ownerId,amount:units,idempotencyKey:key,
     evidence:{source:"verified_pesapal_credit_pack",paymentTransactionId:paymentId,outboxId:id}
    });
    if(!grant||!UUID.test(String(grant.ledgerId||""))||
       !Number.isSafeInteger(Number(grant.balance))||Number(grant.balance)<0)
     throw fail("Neon credit grant returned an invalid receipt.","CREDIT_GRANT_NEON_RECEIPT_INVALID");
    const completed=await rpc("complete_generation_credit_grant_v1",{
     p_outbox_id:id,p_worker_id:workerId,p_lease_token:lease,
     p_neon_ledger_id:grant.ledgerId,p_neon_balance:grant.balance
    });
    if(completed?.completed!==true)throw fail("Credit grant outbox completion was not confirmed.","CREDIT_GRANT_OUTBOX_ACK_UNCONFIRMED");
    summary.delivered++;
   }catch(error){
    try{
     const code=ERROR_CODE.test(String(error?.code||""))?String(error.code):"CREDIT_GRANT_SYNC_RETRY";
     const retried=await rpc("retry_generation_credit_grant_v1",{
      p_outbox_id:id,p_worker_id:workerId,p_lease_token:lease,p_error_code:code
     });
     if(retried?.retried===true)summary.retried++;else summary.failed++;
    }catch{summary.failed++;}
   }
  }
  return Object.freeze(summary);
 }
 return Object.freeze({drain});
}
