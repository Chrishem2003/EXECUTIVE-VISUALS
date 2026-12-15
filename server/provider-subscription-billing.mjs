import {createHash,randomUUID} from "node:crypto";
import {createSubscriptionPaymentProviders} from "./subscription-payment-providers.mjs";
import {createUnifiedSubscriptionBilling} from "./unified-subscription-billing.mjs";
import {resolveSupabaseServerKey,supabaseServerAuthHeaders} from "./supabase-server-credentials.mjs";

const jsonResponse=(status,body)=>({status,body});
const hash=value=>createHash("sha256").update(String(value)).digest("hex");
const text=value=>String(value??"").trim();
const validEmail=value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

async function readBoundedDatabaseResponseText(response,maxBytes=1024*1024){
  const declared=Number(response.headers?.get?.("content-length"));
  if(Number.isFinite(declared)&&declared>maxBytes){
    await response.body?.cancel?.().catch(()=>{});
    throw Object.assign(new Error("Subscription database response exceeded the 1 MiB limit."),{code:"SUBSCRIPTION_DATABASE_RESPONSE_TOO_LARGE",status:502});
  }
  if(!response.body?.getReader){
    const raw=await response.text();
    if(Buffer.byteLength(raw)>maxBytes)throw Object.assign(new Error("Subscription database response exceeded the 1 MiB limit."),{code:"SUBSCRIPTION_DATABASE_RESPONSE_TOO_LARGE",status:502});
    return raw;
  }
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes){
        await reader.cancel().catch(()=>{});
        throw Object.assign(new Error("Subscription database response exceeded the 1 MiB limit."),{code:"SUBSCRIPTION_DATABASE_RESPONSE_TOO_LARGE",status:502});
      }
      chunks.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  return Buffer.concat(chunks,size).toString("utf8");
}

export function getProviderSubscriptionBillingReadiness(env=process.env){
  const paddleBase=env.PADDLE_API_BASE_URL||"https://sandbox-api.paddle.com";
  const pesapalBase=env.PESAPAL_API_BASE_URL||"https://cybqa.pesapal.com/pesapalv3";
  const paddleLive=paddleBase==="https://api.paddle.com";
  const pesapalLive=pesapalBase==="https://pay.pesapal.com/v3";
  const paddleHostValid=paddleBase==="https://sandbox-api.paddle.com"||paddleLive;
  const pesapalHostValid=pesapalBase==="https://cybqa.pesapal.com/pesapalv3"||pesapalLive;
  const secureCallback=value=>{try{return new URL(String(value||"")).protocol==="https:";}catch{return false;}};
  const paddle=Boolean(paddleHostValid&&env.PADDLE_API_KEY&&env.PADDLE_WEBHOOK_SECRET&&secureCallback(env.PADDLE_RETURN_URL)&&(!paddleLive||env.PADDLE_ALLOW_LIVE==="true"));
  const pesapal=Boolean(pesapalHostValid&&env.PESAPAL_CONSUMER_KEY&&env.PESAPAL_CONSUMER_SECRET&&env.PESAPAL_IPN_ID&&secureCallback(env.PESAPAL_CALLBACK_URL)&&(!pesapalLive||env.PESAPAL_ALLOW_LIVE==="true"));
  const databaseConfigured=Boolean(env.SUPABASE_URL&&resolveSupabaseServerKey(env));
  const enabled=env.PADDLE_PESAPAL_BILLING_ENABLED==="true";
  const paddleEnabled=enabled&&paddle&&databaseConfigured;
  const pesapalEnabled=enabled&&pesapal&&databaseConfigured;
  return {
    enabled,
    paddle:{configured:paddle,enabled:paddleEnabled,environment:paddleLive?"live":"sandbox"},
    pesapal:{configured:pesapal,enabled:pesapalEnabled,environment:pesapalLive?"live":"sandbox"},
    databaseConfigured,
    ready:enabled&&databaseConfigured&&(paddle||pesapal)
  };
}

export function createProviderSubscriptionBilling({
  env=process.env,
  supabaseUrl=env.SUPABASE_URL,
  serviceRoleKey=resolveSupabaseServerKey(env),
  paddleReturnUrl=env.PADDLE_RETURN_URL,
  pesapalCallbackUrl=env.PESAPAL_CALLBACK_URL,
  pesapalNotificationId=env.PESAPAL_IPN_ID,
  providers:providedProviders,
  fetchImpl=globalThis.fetch,
  now=()=>Date.now(),
  onCreditPackPurchaseSettled=async()=>({status:"pending",reason:"wallet_sync_not_configured"})
}={}){
  if(!supabaseUrl||!serviceRoleKey)throw new Error("Provider subscription billing requires server-side Supabase credentials.");
  if(typeof fetchImpl!=="function")throw new Error("Provider subscription billing requires fetch.");
  const origin=new URL(supabaseUrl).origin;
  const readiness=getProviderSubscriptionBillingReadiness(env);
  const providers=providedProviders||createSubscriptionPaymentProviders({
    enablePaddle:readiness.paddle.enabled,enablePesapal:readiness.pesapal.enabled,
    paddle:{apiKey:env.PADDLE_API_KEY,webhookSecret:env.PADDLE_WEBHOOK_SECRET,
      baseUrl:env.PADDLE_API_BASE_URL,allowLive:env.PADDLE_ALLOW_LIVE==="true"},
    pesapal:{consumerKey:env.PESAPAL_CONSUMER_KEY,consumerSecret:env.PESAPAL_CONSUMER_SECRET,
      baseUrl:env.PESAPAL_API_BASE_URL,allowLive:env.PESAPAL_ALLOW_LIVE==="true"}
  });
  if(!providers||(!providers.paddle&&!providers.pesapal))throw new Error("At least one configured subscription payment provider is required.");
  if(providers.paddle&&(!paddleReturnUrl||new URL(paddleReturnUrl).protocol!=="https:"))throw new Error("PADDLE_RETURN_URL must be HTTPS.");
  if(providers.pesapal&&(!pesapalCallbackUrl||new URL(pesapalCallbackUrl).protocol!=="https:"||!pesapalNotificationId))throw new Error("Pesapal callback URL and registered IPN ID are required.");

  async function dbRequest(path,{method="GET",body=null,prefer="return=representation",allowConflict=false}={}){
    const headers={
      ...supabaseServerAuthHeaders(serviceRoleKey),
      "accept-profile":"executive_visuals","content-profile":"executive_visuals",
      accept:"application/json",prefer
    };
    if(body!==null)headers["content-type"]="application/json";
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const result=await fetchImpl(origin+"/rest/v1/"+path,{
        method,headers,...(body===null?{}:{body:JSON.stringify(body)}),
        signal:controller.signal,redirect:"error"
      });
      const raw=await readBoundedDatabaseResponseText(result);
      let data=null;
      if(raw){try{data=JSON.parse(raw);}catch{throw Object.assign(new Error("Subscription database returned invalid JSON."),{code:"SUBSCRIPTION_DATABASE_INVALID_JSON",status:502});}}
      if(!result.ok){
        if(allowConflict&&result.status===409)return {data:null,status:409};
        throw Object.assign(new Error("Subscription database request failed (HTTP "+result.status+")."),{code:"SUBSCRIPTION_DATABASE_ERROR",status:502});
      }
      return {data,status:result.status};
    }catch(error){
      if(error?.name==="AbortError")throw Object.assign(new Error("Subscription database request timed out."),{code:"SUBSCRIPTION_DATABASE_TIMEOUT",status:504});
      throw error;
    }finally{clearTimeout(timer);}
  }

  async function rpc(name,body){
    const result=await dbRequest("rpc/"+name,{method:"POST",body,prefer:"return=representation"});
    return result.data;
  }

  async function getPayment(paymentId,ownerId){
    const result=await dbRequest("payment_transactions?select=id,owner_id,provider,provider_transaction_id,tx_ref,amount_minor,currency,status,metadata&id=eq."+encodeURIComponent(paymentId)+"&owner_id=eq."+encodeURIComponent(ownerId)+"&limit=1");
    return Array.isArray(result.data)?result.data[0]||null:null;
  }

  async function listActiveCreditPacks(){
    const result=await dbRequest("billing_products?select=product_code,name,description,product_type,amount_minor,currency,credit_units&active=eq.true&order=amount_minor.asc&limit=50");
    return (Array.isArray(result.data)?result.data:[]).filter(item=>
      typeof item.product_code==="string"&&typeof item.name==="string"&&
      Number.isSafeInteger(Number(item.amount_minor))&&Number(item.amount_minor)>0&&Number(item.amount_minor)<=1_000_000_000_000&&
      item.currency==="UGX"&&Number.isSafeInteger(Number(item.credit_units))&&Number(item.credit_units)>0&&Number(item.credit_units)<=1_000_000_000
    ).map(item=>({...item,amount_minor:Number(item.amount_minor),credit_units:Number(item.credit_units)}));
  }

  const creditPackFields="product_code,name,description,product_type,amount_minor,currency,credit_units,active,created_at,updated_at";

  async function listAdminCreditPacks(){
    const result=await dbRequest("billing_products?select="+creditPackFields+"&order=created_at.desc&limit=100");
    return (Array.isArray(result.data)?result.data:[]);
  }

  function validateCreditPackDraft(input,{requireAll=false}={}){
    const productCode=text(input.productCode??input.product_code).toLowerCase();
    const name=text(input.name);
    const description=String(input.description??"").trim();
    const amountMinor=Number(input.amountMinor??input.amount_minor);
    const creditUnits=Number(input.creditUnits??input.credit_units);
    if((requireAll||input.productCode!==undefined||input.product_code!==undefined)&&
       !/^[a-z0-9][a-z0-9_-]{2,59}$/.test(productCode))
      throw Object.assign(new Error("Use a valid lowercase product code."),{code:"CREDIT_PACK_PRODUCT_CODE_INVALID",status:400});
    if((requireAll||input.name!==undefined)&& (name.length<3||name.length>120))
      throw Object.assign(new Error("Product name must contain 3 to 120 characters."),{code:"CREDIT_PACK_NAME_INVALID",status:400});
    if(input.description!==undefined&&description.length>500)
      throw Object.assign(new Error("Product description must be 500 characters or fewer."),{code:"CREDIT_PACK_DESCRIPTION_INVALID",status:400});
    if((requireAll||input.amountMinor!==undefined||input.amount_minor!==undefined)&&
       (!Number.isSafeInteger(amountMinor)||amountMinor<=0||amountMinor>1_000_000_000_000))
      throw Object.assign(new Error("UGX price must be a positive integer amount in minor units within the supported ceiling."),{code:"CREDIT_PACK_AMOUNT_INVALID",status:400});
    if((requireAll||input.creditUnits!==undefined||input.credit_units!==undefined)&&
       (!Number.isSafeInteger(creditUnits)||creditUnits<=0||creditUnits>1_000_000_000))
      throw Object.assign(new Error("Credit units must be a positive integer within the supported ceiling."),{code:"CREDIT_PACK_CREDITS_INVALID",status:400});
    return {productCode,name,description,amountMinor,creditUnits};
  }

  async function createAdminCreditPack(input){
    const draft=validateCreditPackDraft(input,{requireAll:true});
    const result=await dbRequest("billing_products?select="+creditPackFields,{
      method:"POST",body:{product_code:draft.productCode,name:draft.name,description:draft.description,
        product_type:"credit_pack",amount_minor:draft.amountMinor,currency:"UGX",
        credit_units:draft.creditUnits,active:false}
    });
    const row=Array.isArray(result.data)?result.data[0]||null:null;
    if(!row)throw Object.assign(new Error("Credit pack was not created."),{code:"CREDIT_PACK_CREATE_EMPTY",status:502});
    return row;
  }

  async function updateAdminCreditPack(productCode,input){
    if(!/^[a-z0-9][a-z0-9_-]{2,59}$/.test(productCode))
      throw Object.assign(new Error("Credit-pack product code is invalid."),{code:"CREDIT_PACK_PRODUCT_CODE_INVALID",status:400});
    if(typeof input.active!=="boolean")
      throw Object.assign(new Error("Set active to true or false to explicitly publish or disable this pack."),{code:"CREDIT_PACK_ACTIVE_STATE_REQUIRED",status:400});
    if(input.active===true&&input.confirmPublish!==true)
      throw Object.assign(new Error("Explicit publication confirmation is required before making a credit pack visible to customers."),{code:"CREDIT_PACK_PUBLISH_CONFIRMATION_REQUIRED",status:400});
    const draft=validateCreditPackDraft(input);
    const update={active:input.active,updated_at:new Date(now()).toISOString()};
    if(input.name!==undefined)update.name=draft.name;
    if(input.description!==undefined)update.description=draft.description;
    if(input.amountMinor!==undefined||input.amount_minor!==undefined)update.amount_minor=draft.amountMinor;
    if(input.creditUnits!==undefined||input.credit_units!==undefined)update.credit_units=draft.creditUnits;
    const result=await dbRequest("billing_products?select="+creditPackFields+"&product_code=eq."+encodeURIComponent(productCode),{
      method:"PATCH",body:update
    });
    const row=Array.isArray(result.data)?result.data[0]||null:null;
    if(!row)throw Object.assign(new Error("Credit pack was not found."),{code:"CREDIT_PACK_NOT_FOUND",status:404});
    return row;
  }

  async function reserveCreditPackCheckout({ownerId,productCode,email,idempotencyKey}){
    const result=await rpc("reserve_credit_pack_purchase",{
      p_owner_id:ownerId,p_product_code:productCode,p_provider:"pesapal",
      p_customer_email:email,p_idempotency_key:idempotencyKey,
      p_tx_ref:"EVC"+randomUUID().replaceAll("-","")
    });
    if(!result||typeof result!=="object")throw Object.assign(new Error("Credit-pack reservation returned no payment."),{code:"CREDIT_PACK_RESERVATION_EMPTY",status:502});
    return result;
  }

  async function attachCreditPackCheckout({ownerId,paymentId,providerCheckout}){
    const payment=await getPayment(paymentId,ownerId);
    if(!payment||payment.provider!=="pesapal"||payment.status!=="pending"||payment.metadata?.payment_purpose!=="credit_pack_purchase")
      throw Object.assign(new Error("Pending credit-pack payment could not be matched."),{code:"CREDIT_PACK_PAYMENT_NOT_PENDING",status:409});
    if(!providerCheckout?.trackingId||!providerCheckout?.checkoutUrl||!/^https:\/\//.test(String(providerCheckout.checkoutUrl)))
      throw Object.assign(new Error("Pesapal did not return a hosted checkout identifier and HTTPS URL."),{code:"CREDIT_PACK_CHECKOUT_RESPONSE_INVALID",status:502});
    await dbRequest("payment_transactions?id=eq."+encodeURIComponent(paymentId)+"&owner_id=eq."+encodeURIComponent(ownerId),{
      method:"PATCH",body:{
        provider_transaction_id:String(providerCheckout.trackingId),
        metadata:{...payment.metadata,provider_checkout_id:String(providerCheckout.trackingId),
          provider_checkout_url:String(providerCheckout.checkoutUrl),
          provider_checkout_status:String(providerCheckout.status||"pending"),
          provider_checkout_created_at:new Date(now()).toISOString()},
        updated_at:new Date(now()).toISOString()
      },prefer:"return=minimal"
    });
    return true;
  }

  async function findCreditPackPayment({merchantReference}){
    const result=await dbRequest("payment_transactions?select=id,owner_id,provider_transaction_id,tx_ref,amount_minor,currency,status,metadata&provider=eq.pesapal&tx_ref=eq."+encodeURIComponent(merchantReference)+"&limit=1");
    const payment=Array.isArray(result.data)?result.data[0]||null:null;
    if(!payment||payment.metadata?.payment_purpose!=="credit_pack_purchase")return null;
    return payment;
  }

  async function finalizeCreditPackPayment({payment,verified}){
    return rpc("finalize_credit_pack_purchase",{
      p_payment_id:payment.id,
      p_provider_transaction_id:String(verified.trackingId),
      p_provider_payload:{
        status:"succeeded",amount_minor:Number(verified.amount),
        currency:String(verified.currency).toUpperCase(),
        reference:String(verified.merchantReference),
        confirmation_code:verified.confirmationCode||null,
        payment_method:verified.paymentMethod||null
      },
      p_verified_at:new Date(now()).toISOString()
    });
  }

  const repository={
    async reserveCheckout({provider,ownerId,planCode,email,idempotencyKey}){
      const result=await rpc("reserve_subscription_purchase_for_provider",{
        p_owner_id:ownerId,p_plan_code:planCode,p_customer_email:email,p_provider:provider,
        p_idempotency_key:idempotencyKey,p_tx_ref:"EVP"+randomUUID().replaceAll("-","")
      });
      if(!result||typeof result!=="object")return null;
      return {...result,reference:result.txRef};
    },
    async reserveRenewalCheckout({ownerId,subscriptionId,idempotencyKey}){
      const result=await rpc("reserve_pesapal_subscription_renewal",{
        p_owner_id:ownerId,p_subscription_id:subscriptionId,p_idempotency_key:idempotencyKey,
        p_tx_ref:"EVR"+randomUUID().replaceAll("-","")
      });
      if(!result||typeof result!=="object")return null;
      return {...result,reference:result.txRef};
    },
    async getCheckout({paymentId,ownerId}){
      const payment=await getPayment(paymentId,ownerId);
      if(!payment)return null;
      return {
        paymentId:payment.id,reference:payment.tx_ref,status:payment.status,
        provider:payment.provider,providerTransactionId:payment.provider_transaction_id,
        checkoutUrl:payment.metadata?.provider_checkout_url||null,
        idempotentReplay:true
      };
    },
    async attachProviderCheckout({ownerId,paymentId,provider,providerCheckout}){
      const payment=await getPayment(paymentId,ownerId);
      if(!payment||payment.provider!==provider||payment.status!=="pending")throw Object.assign(new Error("Pending subscription payment could not be matched."),{code:"SUBSCRIPTION_PAYMENT_NOT_PENDING",status:409});
      const providerTransactionId=provider==="paddle"?providerCheckout.transactionId:providerCheckout.trackingId;
      if(!providerTransactionId)throw Object.assign(new Error("Provider checkout did not return a transaction identifier."),{code:"PROVIDER_CHECKOUT_ID_MISSING",status:502});
      await dbRequest("payment_transactions?id=eq."+encodeURIComponent(paymentId)+"&owner_id=eq."+encodeURIComponent(ownerId),{
        method:"PATCH",body:{
          provider_transaction_id:String(providerTransactionId),
          metadata:{...payment.metadata,provider_checkout_id:String(providerTransactionId),
            provider_checkout_url:String(providerCheckout.checkoutUrl),provider_checkout_status:String(providerCheckout.status||"pending"),
            provider_checkout_created_at:new Date(now()).toISOString()},
          updated_at:new Date(now()).toISOString()
        },prefer:"return=minimal"
      });
      return true;
    },
    async markCheckoutUncertain({ownerId,paymentId,provider,providerCheckout,errorCode}){
      const payment=await getPayment(paymentId,ownerId);
      if(!payment||payment.provider!==provider)return false;
      const providerTransactionId=provider==="paddle"?providerCheckout?.transactionId:providerCheckout?.trackingId;
      await dbRequest("payment_transactions?id=eq."+encodeURIComponent(paymentId)+"&owner_id=eq."+encodeURIComponent(ownerId),{
        method:"PATCH",body:{
          ...(providerTransactionId?{provider_transaction_id:String(providerTransactionId)}:{}),
          metadata:{...payment.metadata,checkout_result_uncertain:true,checkout_error_code:errorCode,
            ...(providerCheckout?.checkoutUrl?{provider_checkout_url:String(providerCheckout.checkoutUrl)}:{}),
            ...(providerTransactionId?{provider_checkout_id:String(providerTransactionId)}:{}),
            checkout_uncertain_at:new Date(now()).toISOString()},
          updated_at:new Date(now()).toISOString()
        },prefer:"return=minimal"
      });
      return true;
    },
    async findPendingPesapalPayment({merchantReference}){
      const result=await dbRequest("payment_transactions?select=id,owner_id,provider_transaction_id,tx_ref,amount_minor,currency,status,metadata&provider=eq.pesapal&status=eq.pending&tx_ref=eq."+encodeURIComponent(merchantReference)+"&limit=1");
      const payment=Array.isArray(result.data)?result.data[0]:null;
      if(!payment)return null;
      const subscriptionId=String(payment.metadata?.subscription_id||"");
      if(!subscriptionId)return null;
      return {
        paymentId:payment.id,ownerId:payment.owner_id,subscriptionId,
        providerTransactionId:payment.provider_transaction_id,reference:payment.tx_ref,
        amountMinor:Number(payment.amount_minor),
        amountMajor:payment.currency==="UGX"?Number(payment.amount_minor):Number(payment.amount_minor)/100,
        currency:payment.currency
      };
    },
    async applyProviderEvent({provider,event,paymentId,subscriptionId,ownerId}){
      const eventId=text(event?.eventId);
      if(!eventId)throw Object.assign(new Error("Verified provider event has no stable event ID."),{code:"PROVIDER_EVENT_ID_MISSING",status:422});
      const eventKey=hash(provider+":"+eventId);
      const payload={provider,eventId,eventType:event.eventType,ownerId:event.ownerId||ownerId||null,
        paymentId:event.paymentId||paymentId||null,reference:event.reference||event.merchantReference||null,
        providerTransactionId:event.providerTransactionId||event.trackingId||null,
        providerSubscriptionId:event.providerSubscriptionId||null,
        currency:event.currency||null,amountMinor:event.amountMinor??null,totalPaidMinor:event.totalPaidMinor??null,
        status:event.status||null,periodStart:event.periodStart||null,periodEnd:event.periodEnd||null,
        cancelAtPeriodEnd:event.cancelAtPeriodEnd===true,origin:event.origin||null,providerPriceId:event.providerPriceId||null,
        occurredAt:event.occurredAt||null,adjustmentId:event.adjustmentId||null,
        adjustmentAction:event.adjustmentAction||null,adjustmentStatus:event.adjustmentStatus||null,
        adjustmentType:event.adjustmentType||null,adjustmentReason:event.adjustmentReason||null,
        adjustmentCreatedAt:event.adjustmentCreatedAt||null,adjustmentUpdatedAt:event.adjustmentUpdatedAt||null,
        adjustmentCustomerId:event.adjustmentCustomerId||null,
        adjustmentCreditAppliedToBalance:event.adjustmentCreditAppliedToBalance===null||event.adjustmentCreditAppliedToBalance===undefined?null:event.adjustmentCreditAppliedToBalance===true,
        adjustmentAmount:event.adjustmentAmount||null,adjustmentSubtotal:event.adjustmentSubtotal||null,
        adjustmentTax:event.adjustmentTax||null,adjustmentFee:event.adjustmentFee||null,
        adjustmentRetainedFee:event.adjustmentRetainedFee||null,adjustmentEarnings:event.adjustmentEarnings||null,
        adjustmentTotalsCurrency:event.adjustmentTotalsCurrency||null,adjustmentCurrency:event.adjustmentCurrency||null,
        adjustmentPayoutTotals:event.adjustmentPayoutTotals||null,
        adjustmentChargebackFee:event.adjustmentChargebackFee||null,
        adjustmentTaxRates:event.adjustmentTaxRates===null||event.adjustmentTaxRates===undefined?null:Array.isArray(event.adjustmentTaxRates)?event.adjustmentTaxRates:[],
        adjustmentItems:Array.isArray(event.adjustmentItems)?event.adjustmentItems:[]};
      const payloadHash=hash(JSON.stringify(payload));
      const inserted=await dbRequest("payment_webhook_events",{
        method:"POST",body:{provider,event_key:eventKey,event_type:String(event.eventType||"unknown"),
          payload_hash:payloadHash,signature_verified:true,processing_status:"received",payload},
        prefer:"return=minimal",allowConflict:true
      });
      if(inserted.status===409){
        const prior=await dbRequest("payment_webhook_events?select=processing_status,payload_hash&provider=eq."+provider+"&event_key=eq."+eventKey+"&limit=1");
        const priorRow=Array.isArray(prior.data)?prior.data[0]:null;
        if(!priorRow)throw Object.assign(new Error("Conflicting provider event could not be loaded for reconciliation."),{code:"PROVIDER_EVENT_REPLAY_UNRESOLVED",status:503});
        if(priorRow.payload_hash!==payloadHash)
          throw Object.assign(new Error("A provider event ID was replayed with different event content."),{code:"PROVIDER_EVENT_ID_PAYLOAD_CONFLICT",status:409});
      }
      // PostgreSQL row-locks each event claim. A live lease acknowledges a duplicate
      // without allowing a second subscription or payment settlement.
      const claim=await rpc("claim_payment_webhook_event",{
        p_provider:provider,p_event_key:eventKey,p_payload_hash:payloadHash,p_lease_seconds:300
      });
      if(!claim?.claimed){
        const state=String(claim?.processingStatus||"unknown");
        return {duplicate:true,processingStatus:state,inProgress:claim?.inProgress===true};
      }
      const updateEvent=async(body)=>dbRequest("payment_webhook_events?provider=eq."+provider+"&event_key=eq."+eventKey,{
        method:"PATCH",body:{
          ...body,
          ...(body.processing_status&&body.processing_status!=="processing"?{processing_started_at:null}:{})
        },prefer:"return=minimal"
      });
      await updateEvent({processing_status:"processing",error_message:null});
      try{
        if(provider==="paddle"&&String(event.eventType||"").startsWith("subscription.")){
          if(!event.providerSubscriptionId){
            await updateEvent({processing_status:"needs_review",error_message:"Paddle subscription lifecycle event has no subscription ID.",processed_at:new Date(now()).toISOString()});
            return {applied:false,needsReview:true};
          }
          const lifecycle=await rpc("apply_paddle_subscription_lifecycle",{
            p_provider_subscription_id:event.providerSubscriptionId,p_event_type:event.eventType,
            p_period_start:event.periodStart,p_period_end:event.periodEnd,
            p_cancel_at_period_end:event.cancelAtPeriodEnd===true,
            p_event_data:{event_id:event.eventId,event_type:event.eventType,status:event.status,
              customer_id:event.providerCustomerId||null,occurred_at:event.occurredAt||null}
          });
          if(lifecycle?.needsReview){
            await updateEvent({processing_status:"needs_review",error_message:"Paddle subscription ID is not mapped to an internal subscription yet.",processed_at:new Date(now()).toISOString()});
            return {applied:false,needsReview:true};
          }
          await updateEvent({processing_status:"processed",processed_at:new Date(now()).toISOString()});
          return {applied:true,lifecycle};
        }
        if(provider==="paddle"&&String(event.eventType||"").startsWith("adjustment.")){
          const action=String(event.adjustmentAction||"unknown").toLowerCase();
          const status=String(event.adjustmentStatus||"unknown").toLowerCase();
          const reason=action==="chargeback"||action==="chargeback_warning"
            ?"Paddle chargeback or dispute adjustment requires financial review; subscription entitlements were not changed."
            :action==="refund"
              ?"Paddle refund adjustment requires approval/status reconciliation; subscription entitlements were not changed."
              :"Paddle credit or adjustment event requires financial review; subscription entitlements were not changed.";
          await updateEvent({processing_status:"needs_review",error_message:(reason+" Action="+action+"; status="+status+".").slice(0,500),processed_at:new Date(now()).toISOString()});
          return {applied:false,needsReview:true,adjustment:{
            id:event.adjustmentId||null,transactionId:event.providerTransactionId||null,
            subscriptionId:event.providerSubscriptionId||null,action,status,type:event.adjustmentType||null,
            reason:event.adjustmentReason||null,createdAt:event.adjustmentCreatedAt||null,
            updatedAt:event.adjustmentUpdatedAt||null,customerId:event.adjustmentCustomerId||null,
            creditAppliedToBalance:event.adjustmentCreditAppliedToBalance===null||event.adjustmentCreditAppliedToBalance===undefined?null:event.adjustmentCreditAppliedToBalance===true,
            amount:event.adjustmentAmount||null,subtotal:event.adjustmentSubtotal||null,
            tax:event.adjustmentTax||null,fee:event.adjustmentFee||null,
            retainedFee:event.adjustmentRetainedFee||null,earnings:event.adjustmentEarnings||null,
            currency:event.adjustmentCurrency||null,totalsCurrency:event.adjustmentTotalsCurrency||null,
            payoutTotals:event.adjustmentPayoutTotals||null,chargebackFee:event.adjustmentChargebackFee||null,
            taxRates:event.adjustmentTaxRates===null||event.adjustmentTaxRates===undefined?null:Array.isArray(event.adjustmentTaxRates)?event.adjustmentTaxRates:[],
            items:Array.isArray(event.adjustmentItems)?event.adjustmentItems:[]}};
        }
        if(provider==="paddle"&&event.eventType!=="transaction.completed"){
          await updateEvent({processing_status:"needs_review",error_message:"Verified Paddle event awaits a supported transaction lifecycle action.",processed_at:new Date(now()).toISOString()});
          return {applied:false,needsReview:true};
        }

        let settled,verifiedAt=event.occurredAt&&Number.isFinite(Date.parse(event.occurredAt))?event.occurredAt:new Date(now()).toISOString();
        if(provider==="paddle"){
          if(!event.providerTransactionId||!event.providerSubscriptionId||!Number.isSafeInteger(event.amountMinor)||
             event.discountMinor!==0||!event.currency||!event.providerPriceId)
            throw Object.assign(new Error("Paddle completed transaction is missing its subscription, price or verified subtotal."),{code:"PADDLE_EVENT_LEDGER_MISMATCH",status:409});

          let payment=null;
          if(event.paymentId&&event.ownerId)payment=await getPayment(event.paymentId,event.ownerId);
          if(!payment&&event.reference){
            const found=await dbRequest("payment_transactions?select=id,owner_id,provider_transaction_id,tx_ref,amount_minor,currency,status,metadata&provider=eq.paddle&tx_ref=eq."+encodeURIComponent(event.reference)+"&limit=1");
            payment=Array.isArray(found.data)?found.data[0]||null:null;
          }
          if(payment&&payment.provider==="paddle"&&payment.status==="pending"){
            if(payment.tx_ref!==event.reference||payment.provider_transaction_id!==event.providerTransactionId||
               payment.currency!==event.currency||Number(payment.amount_minor)!==event.amountMinor||
               payment.metadata?.provider_price_id!==event.providerPriceId)
              throw Object.assign(new Error("Paddle initial transaction does not match the reserved provider price and payment."),{code:"PADDLE_EVENT_LEDGER_MISMATCH",status:409});
            settled=await rpc("finalize_subscription_purchase_for_provider",{
              p_payment_id:payment.id,p_provider_transaction_id:event.providerTransactionId,
              p_provider_payload:{status:"succeeded",amount_minor:event.amountMinor,total_paid_minor:event.totalPaidMinor,
                discount_minor:event.discountMinor,currency:event.currency,reference:payment.tx_ref,
                provider_subscription_id:event.providerSubscriptionId,provider_customer_id:event.providerCustomerId||null,
                provider_price_id:event.providerPriceId},
              p_verified_at:verifiedAt
            });
          }else{
            if(event.origin!=="subscription_recurring")
              throw Object.assign(new Error("Paddle transaction does not match a pending initial purchase or recurring renewal."),{code:"PADDLE_EVENT_LEDGER_MISMATCH",status:409});
            const subscriptionResult=await dbRequest("customer_subscriptions?select=id,owner_id,plan_code,provider_price_id,status&provider=eq.paddle&provider_subscription_id=eq."+encodeURIComponent(event.providerSubscriptionId)+"&limit=1");
            const subscription=Array.isArray(subscriptionResult.data)?subscriptionResult.data[0]||null:null;
            if(!subscription||subscription.provider_price_id!==event.providerPriceId||
               (event.ownerId&&subscription.owner_id!==event.ownerId))
              throw Object.assign(new Error("Paddle renewal does not match an active internal subscription and price."),{code:"PADDLE_RENEWAL_SUBSCRIPTION_MISMATCH",status:409});
            const renewal=await rpc("reserve_paddle_subscription_renewal",{
              p_owner_id:subscription.owner_id,p_provider_subscription_id:event.providerSubscriptionId,
              p_provider_transaction_id:event.providerTransactionId,
              p_idempotency_key:"paddle-renewal-"+event.eventId,
              p_tx_ref:"EVR"+hash(event.eventId).slice(0,36)
            });
            settled=await rpc("finalize_paddle_subscription_renewal",{
              p_payment_id:renewal.paymentId,p_provider_transaction_id:event.providerTransactionId,
              p_provider_payload:{status:"succeeded",amount_minor:event.amountMinor,total_paid_minor:event.totalPaidMinor,
                discount_minor:event.discountMinor,currency:event.currency,reference:renewal.txRef,
                provider_subscription_id:event.providerSubscriptionId,provider_customer_id:event.providerCustomerId||null,
                provider_price_id:event.providerPriceId},
              p_verified_at:verifiedAt
            });
          }
        }else{
          const reference=text(event.merchantReference);
          const result=await dbRequest("payment_transactions?select=id,owner_id,provider_transaction_id,tx_ref,amount_minor,currency,status,metadata&provider=eq.pesapal&status=eq.pending&tx_ref=eq."+encodeURIComponent(reference)+"&limit=1");
          const payment=Array.isArray(result.data)?result.data[0]||null:null;
          if(!payment||payment.owner_id!==ownerId||payment.provider_transaction_id!==event.trackingId||payment.tx_ref!==reference)
            throw Object.assign(new Error("Pesapal transaction does not match a pending reserved payment."),{code:"PESAPAL_EVENT_LEDGER_MISMATCH",status:409});
          if(payment.currency!=="UGX"||event.currency!=="UGX"||!Number.isSafeInteger(Number(event.amount))||Number(event.amount)!==Number(payment.amount_minor))
            throw Object.assign(new Error("Pesapal amount or currency does not match the reserved payment."),{code:"PESAPAL_EVENT_AMOUNT_MISMATCH",status:409});
          const finalizer=payment.metadata?.payment_purpose==="subscription_renewal"
            ?"finalize_subscription_renewal_for_provider":"finalize_subscription_purchase_for_provider";
          settled=await rpc(finalizer,{
            p_payment_id:payment.id,p_provider_transaction_id:event.trackingId,
            p_provider_payload:{status:"succeeded",amount_minor:Number(event.amount),currency:event.currency,
              reference,provider_subscription_id:event.recurring?.correlationId||null,provider_customer_id:null},
            p_verified_at:verifiedAt
          });
        }
        if(provider==="paddle"&&event.providerSubscriptionId){
          const deferred=await dbRequest("payment_webhook_events?select=event_key,event_type,payload&provider=eq.paddle&processing_status=eq.needs_review&limit=100");
          const deferredEvents=(Array.isArray(deferred.data)?deferred.data:[])
            .filter(row=>row.payload?.providerSubscriptionId===event.providerSubscriptionId&&String(row.event_type||"").startsWith("subscription."))
            .sort((a,b)=>String(a.payload?.occurredAt||"").localeCompare(String(b.payload?.occurredAt||"")));
          for(const row of deferredEvents){
            const prior=row.payload||{};
            const lifecycle=await rpc("apply_paddle_subscription_lifecycle",{
              p_provider_subscription_id:event.providerSubscriptionId,p_event_type:row.event_type,
              p_period_start:prior.periodStart||null,p_period_end:prior.periodEnd||null,
              p_cancel_at_period_end:prior.cancelAtPeriodEnd===true,
              p_event_data:{event_id:prior.eventId,event_type:row.event_type,status:prior.status,occurred_at:prior.occurredAt||null}
            });
            if(lifecycle?.applied)await dbRequest("payment_webhook_events?provider=eq.paddle&event_key=eq."+row.event_key,{
              method:"PATCH",body:{processing_status:"processed",processed_at:new Date(now()).toISOString(),error_message:null},prefer:"return=minimal"
            });
          }
        }
        await updateEvent({processing_status:"processed",processed_at:new Date(now()).toISOString()});
        return {applied:true,settlement:settled};
      }catch(error){
        await updateEvent({processing_status:"failed",error_message:String(error?.code||"PROVIDER_EVENT_PROCESSING_FAILED").slice(0,160)}).catch(()=>{});
        throw error;
      }
    }
  };

  const service=createUnifiedSubscriptionBilling({providers,repository});

  async function handle({method,path,ownerId,body={},idempotencyKey="",isAdmin=false}={}){
    if(path==="/api/admin/billing/credit-packs"||path.startsWith("/api/admin/billing/credit-packs/")){
      if(!ownerId)return jsonResponse(401,{error:{code:"AUTHENTICATION_REQUIRED",message:"Sign in to manage credit packs."}});
      if(!isAdmin)return jsonResponse(403,{error:{code:"ADMIN_REQUIRED",message:"An allowlisted platform administrator is required to manage credit packs."}});
      try{
        if(path==="/api/admin/billing/credit-packs"&&method==="GET")
          return jsonResponse(200,{products:await listAdminCreditPacks()});
        if(path==="/api/admin/billing/credit-packs"&&method==="POST")
          return jsonResponse(201,{product:await createAdminCreditPack(body)});
        const match=path.match(/^\/api\/admin\/billing\/credit-packs\/([^/]+)$/);
        if(match&&method==="PATCH"){
          const productCode=decodeURIComponent(match[1]);
          return jsonResponse(200,{product:await updateAdminCreditPack(productCode,body)});
        }
        return jsonResponse(405,{error:{code:"CREDIT_PACK_ADMIN_METHOD_NOT_ALLOWED",message:"Use GET or POST on the catalogue, or PATCH a product code."}});
      }catch(error){
        return jsonResponse(Number(error?.status)||502,{error:{code:error?.code||"CREDIT_PACK_ADMIN_OPERATION_FAILED",message:error?.message||"Credit-pack catalogue operation failed."}});
      }
    }
    if(path==="/api/billing/products"&&method==="GET"){
      if(!ownerId)return jsonResponse(401,{error:{code:"AUTHENTICATION_REQUIRED",message:"Sign in to view available credit packs."}});
      try{return jsonResponse(200,{products:await listActiveCreditPacks()});}
      catch(error){return jsonResponse(Number(error?.status)||502,{error:{code:error?.code||"CREDIT_PACK_CATALOGUE_UNAVAILABLE",message:"Credit packs are temporarily unavailable."}});}
    }
    if(path==="/api/billing/credits/topup-checkout"&&method==="POST"){
      const provider=text(body.provider||"pesapal").toLowerCase();
      const productCode=text(body.productCode).toLowerCase();
      const email=text(body.email).toLowerCase();
      const key=text(idempotencyKey);
      if(!ownerId||provider!=="pesapal"||!/^[a-z0-9][a-z0-9_-]{2,59}$/.test(productCode)||!validEmail(email)||
         key.length<8||key.length>180||!text(body.firstName)||!text(body.lastName)||!text(body.phone))
        return jsonResponse(400,{error:{code:"CREDIT_PACK_CHECKOUT_INPUT_INVALID",message:"Provide an active credit pack, valid email, name, phone and idempotency key. Pesapal is the enabled checkout provider for this flow."}});
      try{
        const reserved=await reserveCreditPackCheckout({ownerId,productCode,email,idempotencyKey:key});
        if(reserved.pendingConflict===true||
           (reserved.productCode&&String(reserved.productCode)!==productCode)||
           (reserved.customerEmail&&String(reserved.customerEmail).toLowerCase()!==email)){
          return jsonResponse(409,{error:{code:"CREDIT_PACK_PAYMENT_ALREADY_PENDING",
            message:"Another prepaid credit-pack payment is still pending for this account. Resume or reconcile that payment before starting a different purchase."}});
        }
        if(reserved.status==="successful"){
          return jsonResponse(200,{checkout:{...reserved,provider:"pesapal",checkoutUrl:null,idempotentReplay:true}});
        }
        const paymentId=String(reserved.paymentId||"");
        if(!paymentId||reserved.status!=="pending")throw Object.assign(new Error("Credit-pack reservation is not pending."),{code:"CREDIT_PACK_RESERVATION_NOT_PENDING",status:409});
        const existing=await getPayment(paymentId,ownerId);
        if(existing?.metadata?.credit_pack_applied===true&&existing.status==="successful"){
          return jsonResponse(200,{checkout:{paymentId,provider:"pesapal",reference:reserved.txRef,status:"successful",checkoutUrl:null,idempotentReplay:true}});
        }
        if(existing?.metadata?.provider_checkout_url&&existing.provider_transaction_id){
          return jsonResponse(200,{checkout:{
            paymentId,provider:"pesapal",reference:reserved.txRef,
            amountMinor:Number(reserved.amountMinor),currency:reserved.currency,
            creditUnits:Number(reserved.creditUnits),status:"pending",
            checkoutUrl:String(existing.metadata.provider_checkout_url),idempotentReplay:true
          }});
        }
        // The reservation RPC serializes idempotency per owner. If this is a replay
        // but the first request has not persisted its Pesapal checkout, another
        // provider order may already be in flight. Never create a second order for
        // the same merchant reference; require reconciliation of the first attempt.
        if(reserved.idempotentReplay===true){
          return jsonResponse(409,{error:{code:"CREDIT_PACK_CHECKOUT_IN_PROGRESS",
            message:"An earlier request reserved this idempotency key but has not confirmed a hosted checkout. To avoid duplicate Pesapal orders, wait for the original request or reconcile its provider status before retrying."}});
        }
        const checkout=await providers.pesapal.createCheckout({
          reference:String(reserved.txRef),description:"Executive Visuals prepaid credit pack "+productCode,
          amount:Number(reserved.amountMinor),currency:String(reserved.currency||"UGX"),
          email,firstName:text(body.firstName).slice(0,80),lastName:text(body.lastName).slice(0,80),
          phone:text(body.phone),countryCode:"UG",callbackUrl:pesapalCallbackUrl,
          notificationId:pesapalNotificationId
        });
        await attachCreditPackCheckout({ownerId,paymentId,providerCheckout:checkout});
        return jsonResponse(202,{checkout:{
          paymentId,provider:"pesapal",reference:reserved.txRef,
          amountMinor:Number(reserved.amountMinor),currency:reserved.currency,
          creditUnits:Number(reserved.creditUnits),status:"pending",
          checkoutUrl:checkout.checkoutUrl,idempotentReplay:false
        }});
      }catch(error){
        return jsonResponse(Number(error?.status)||502,{error:{code:error?.code||"CREDIT_PACK_CHECKOUT_FAILED",message:error?.message||"Credit-pack checkout could not be created."}});
      }
    }
    if(path==="/api/billing/subscription/provider-checkout"&&method==="POST"){
      const provider=text(body.provider).toLowerCase();
      const planCode=text(body.planCode).toLowerCase();
      const email=text(body.email).toLowerCase();
      const key=text(idempotencyKey);
      if(!ownerId||!["paddle","pesapal"].includes(provider)||!planCode||!validEmail(email)||key.length<8||key.length>180)
        return jsonResponse(400,{error:{code:"PROVIDER_SUBSCRIPTION_CHECKOUT_INPUT_INVALID",message:"Provide a provider, plan, valid email and idempotency key."}});
      if(!providers[provider])return jsonResponse(503,{error:{code:"SUBSCRIPTION_PROVIDER_UNAVAILABLE",message:"The selected payment provider is not configured in this environment."}});
      if(provider==="pesapal"&&(!text(body.firstName)||!text(body.lastName)||!text(body.phone)))
        return jsonResponse(400,{error:{code:"PESAPAL_BILLING_DETAILS_REQUIRED",message:"Pesapal checkout requires the customer's name and phone number."}});
      try{
        const result=await service.createCheckout({
          provider,ownerId,planCode,email,idempotencyKey:key,returnUrl:paddleReturnUrl,
          pesapalOrder:provider==="pesapal"?{
            description:"Executive Visuals "+planCode+" subscription",
            firstName:text(body.firstName).slice(0,80),lastName:text(body.lastName).slice(0,80),
            phone:text(body.phone),countryCode:"UG",callbackUrl:pesapalCallbackUrl,notificationId:pesapalNotificationId
          }:undefined
        });
        return jsonResponse(result.idempotentReplay?200:202,{checkout:result});
      }catch(error){
        return jsonResponse(Number(error?.status)||502,{error:{code:error?.code||"PROVIDER_SUBSCRIPTION_CHECKOUT_FAILED",message:error?.message||"Provider checkout failed."}});
      }
    }
    if(path==="/api/billing/subscription/provider-portal"&&method==="POST"){
      const subscriptionId=text(body.subscriptionId);
      if(!ownerId||!subscriptionId)return jsonResponse(400,{error:{code:"PADDLE_PORTAL_INPUT_INVALID",message:"A subscription ID is required."}});
      if(!providers.paddle)return jsonResponse(503,{error:{code:"SUBSCRIPTION_PROVIDER_UNAVAILABLE",message:"Paddle subscription management is not configured."}});
      try{
        const result=await dbRequest("customer_subscriptions?select=id,provider,provider_customer_id,provider_subscription_id&owner_id=eq."+encodeURIComponent(ownerId)+"&id=eq."+encodeURIComponent(subscriptionId)+"&limit=1");
        const subscription=Array.isArray(result.data)?result.data[0]||null:null;
        if(!subscription)return jsonResponse(404,{error:{code:"SUBSCRIPTION_NOT_FOUND",message:"Subscription not found."}});
        if(subscription.provider!=="paddle"||!subscription.provider_customer_id||!subscription.provider_subscription_id)
          return jsonResponse(409,{error:{code:"PADDLE_PORTAL_NOT_AVAILABLE",message:"This subscription does not have a verified Paddle customer and subscription mapping."}});
        const portal=await providers.paddle.createCustomerPortalSession({
          customerId:subscription.provider_customer_id,subscriptionId:subscription.provider_subscription_id
        });
        return jsonResponse(200,{portal});
      }catch(error){
        return jsonResponse(Number(error?.status)||502,{error:{code:error?.code||"PADDLE_PORTAL_FAILED",message:error?.message||"Paddle customer portal could not be opened."}});
      }
    }
    if(path==="/api/billing/subscription/provider-renewal-checkout"&&method==="POST"){
      const subscriptionId=text(body.subscriptionId),email=text(body.email).toLowerCase(),key=text(idempotencyKey);
      if(!providers.pesapal)return jsonResponse(503,{error:{code:"SUBSCRIPTION_PROVIDER_UNAVAILABLE",message:"Pesapal subscription renewals are not configured."}});
      if(!ownerId||!subscriptionId||!validEmail(email)||key.length<8||key.length>180||
         !text(body.firstName)||!text(body.lastName)||!text(body.phone))
        return jsonResponse(400,{error:{code:"PESAPAL_RENEWAL_INPUT_INVALID",message:"Provide your subscription, name, email, phone and idempotency key."}});
      try{
        const result=await service.createRenewalCheckout({
          provider:"pesapal",ownerId,subscriptionId,email,idempotencyKey:key,
          pesapalOrder:{
            description:"Executive Visuals subscription renewal",
            firstName:text(body.firstName).slice(0,80),lastName:text(body.lastName).slice(0,80),
            phone:text(body.phone),countryCode:"UG",callbackUrl:pesapalCallbackUrl,notificationId:pesapalNotificationId
          }
        });
        return jsonResponse(result.idempotentReplay?200:202,{checkout:result});
      }catch(error){
        return jsonResponse(Number(error?.status)||502,{error:{code:error?.code||"PESAPAL_RENEWAL_FAILED",message:error?.message||"Pesapal renewal checkout failed."}});
      }
    }
    return jsonResponse(404,{error:{code:"PROVIDER_SUBSCRIPTION_ROUTE_NOT_FOUND",message:"Provider subscription route not found."}});
  }

  async function handlePaddleWebhook({rawBody,signature}={}){
    if(!providers.paddle)return jsonResponse(503,{error:{code:"SUBSCRIPTION_PROVIDER_UNAVAILABLE",message:"Paddle webhook verification is not configured."}});
    try{
      const result=await service.handlePaddleWebhook({rawBody,signature});
      return jsonResponse(200,result);
    }catch(error){
      return jsonResponse(Number(error?.status)||400,{error:{code:error?.code||"PADDLE_WEBHOOK_FAILED",message:error?.message||"Paddle webhook could not be processed."}});
    }
  }

  async function handlePesapalIpn(query={}){
    if(!providers.pesapal)return jsonResponse(503,{error:{code:"SUBSCRIPTION_PROVIDER_UNAVAILABLE",message:"Pesapal notification verification is not configured."}});
    try{
      const merchantReference=text(query.OrderMerchantReference);
      const creditPayment=merchantReference?await findCreditPackPayment({merchantReference}):null;
      if(creditPayment){
        if(creditPayment.status==="successful"&&creditPayment.metadata?.credit_pack_applied===true){
          return jsonResponse(200,{orderNotificationType:text(query.OrderNotificationType),
            orderTrackingId:text(query.OrderTrackingId),orderMerchantReference:merchantReference,
            status:200,result:{paymentPurpose:"credit_pack_purchase",applied:false,idempotentReplay:true}});
        }
        if(creditPayment.status!=="pending")throw Object.assign(new Error("Credit-pack payment is not pending."),{code:"CREDIT_PACK_PAYMENT_NOT_PENDING",status:409});
        const verified=await providers.pesapal.handleNotification(query,{
          expectedAmount:Number(creditPayment.amount_minor),expectedCurrency:creditPayment.currency
        });
        if(String(verified.merchantReference)!==creditPayment.tx_ref||
           String(verified.trackingId)!==String(query.OrderTrackingId)||
           Number(verified.amount)!==Number(creditPayment.amount_minor)||
           String(verified.currency).toUpperCase()!==creditPayment.currency||
           (creditPayment.provider_transaction_id&&creditPayment.provider_transaction_id!==String(verified.trackingId)))
          throw Object.assign(new Error("Verified Pesapal payment does not match the reserved credit pack."),{code:"CREDIT_PACK_PAYMENT_MISMATCH",status:409});
        const result=await finalizeCreditPackPayment({payment:creditPayment,verified});
        let generationWalletSync={status:"pending",reason:"wallet_sync_not_configured"};
        try{
          const sync=await onCreditPackPurchaseSettled({paymentId:creditPayment.id,ownerId:creditPayment.owner_id});
          if(sync&&typeof sync==="object"&&!Array.isArray(sync))generationWalletSync=sync;
        }catch{generationWalletSync={status:"pending",reason:"wallet_sync_retry_scheduled"};}
        return jsonResponse(200,{orderNotificationType:text(query.OrderNotificationType),
          orderTrackingId:text(query.OrderTrackingId),orderMerchantReference:merchantReference,
          status:200,result:{paymentPurpose:"credit_pack_purchase",...result,generationWalletSync}});
      }
      const result=await service.handlePesapalNotification(query);
      return jsonResponse(200,{
        orderNotificationType:text(query.OrderNotificationType),
        orderTrackingId:text(query.OrderTrackingId),
        orderMerchantReference:text(query.OrderMerchantReference),
        status:200,result
      });
    }catch(error){
      const status=Number(error?.status)||500;
      return jsonResponse(status,{
        orderNotificationType:text(query.OrderNotificationType),
        orderTrackingId:text(query.OrderTrackingId),
        orderMerchantReference:text(query.OrderMerchantReference),
        status,error:{code:error?.code||"PESAPAL_IPN_FAILED"}
      });
    }
  }

  return Object.freeze({handle,handlePaddleWebhook,handlePesapalIpn});
}
