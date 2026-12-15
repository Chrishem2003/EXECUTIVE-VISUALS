import test from "node:test";
import assert from "node:assert/strict";
import {createProviderSubscriptionBilling,getProviderSubscriptionBillingReadiness} from "../provider-subscription-billing.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const paymentId="22222222-2222-4222-8222-222222222222";
const subscriptionId="33333333-3333-4333-8333-333333333333";
const payment={
  id:paymentId,owner_id:owner,provider:"paddle",provider_transaction_id:"txn-1",
  tx_ref:"EVP-order-1",amount_minor:5000,currency:"USD",status:"pending",
  metadata:{payment_purpose:"subscription_purchase",subscription_id:subscriptionId,plan_code:"creator",provider_price_id:"pri_01creator123"}
};
const env={
  PADDLE_PESAPAL_BILLING_ENABLED:"true",PADDLE_API_KEY:"paddle-key",PADDLE_WEBHOOK_SECRET:"paddle-secret",
  PADDLE_RETURN_URL:"https://app.example/billing/return",PADDLE_API_BASE_URL:"https://sandbox-api.paddle.com",
  PESAPAL_CONSUMER_KEY:"pesapal-key",PESAPAL_CONSUMER_SECRET:"pesapal-secret",
  PESAPAL_IPN_ID:"ipn-1",PESAPAL_CALLBACK_URL:"https://app.example/api/billing/return",
  PESAPAL_API_BASE_URL:"https://cybqa.pesapal.com/pesapalv3",
  SUPABASE_URL:"https://project.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"service-role"
};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
const empty=(status=204)=>new Response(null,{status});

test("provider billing readiness enables Paddle and Pesapal independently with server database access",()=>{
  const both=getProviderSubscriptionBillingReadiness(env);
  assert.equal(both.ready,true);
  assert.equal(both.paddle.enabled,true);
  assert.equal(both.pesapal.enabled,true);
  const paddleOnly=getProviderSubscriptionBillingReadiness({...env,
    PESAPAL_CONSUMER_KEY:"",PESAPAL_CONSUMER_SECRET:"",PESAPAL_IPN_ID:"",PESAPAL_CALLBACK_URL:""});
  assert.equal(paddleOnly.ready,true);
  assert.equal(paddleOnly.paddle.enabled,true);
  assert.equal(paddleOnly.pesapal.enabled,false);
  const pesapalOnly=getProviderSubscriptionBillingReadiness({...env,
    PADDLE_API_KEY:"",PADDLE_WEBHOOK_SECRET:"",PADDLE_RETURN_URL:""});
  assert.equal(pesapalOnly.ready,true);
  assert.equal(pesapalOnly.paddle.enabled,false);
  assert.equal(pesapalOnly.pesapal.enabled,true);
  assert.equal(getProviderSubscriptionBillingReadiness({...env,SUPABASE_SERVICE_ROLE_KEY:""}).ready,false);
  assert.equal(getProviderSubscriptionBillingReadiness({...env,SUPABASE_SERVICE_ROLE_KEY:"",SUPABASE_SECRET_KEY:"sb_secret_test_placeholder"}).ready,true);
  assert.equal(getProviderSubscriptionBillingReadiness({...env,SUPABASE_SERVICE_ROLE_KEY:"",SUPABASE_SECRET_KEY:"sb_secret_server_test"}).ready,true);
  assert.equal(getProviderSubscriptionBillingReadiness({...env,SUPABASE_SERVICE_ROLE_KEY:"",SUPABASE_SECRET_KEY:""}).ready,false);
  assert.equal(getProviderSubscriptionBillingReadiness({...env,PADDLE_PESAPAL_BILLING_ENABLED:"false"}).ready,false);
  const paddleCallbackBlocked=getProviderSubscriptionBillingReadiness({...env,PADDLE_RETURN_URL:"http://insecure.example/return"});
  assert.equal(paddleCallbackBlocked.paddle.enabled,false);
  assert.equal(paddleCallbackBlocked.pesapal.enabled,true);
  const pesapalCallbackBlocked=getProviderSubscriptionBillingReadiness({...env,PESAPAL_CALLBACK_URL:"http://insecure.example/ipn"});
  assert.equal(pesapalCallbackBlocked.pesapal.enabled,false);
  assert.equal(pesapalCallbackBlocked.paddle.enabled,true);
  const paddleLiveBlocked=getProviderSubscriptionBillingReadiness({...env,PADDLE_API_BASE_URL:"https://api.paddle.com",PADDLE_ALLOW_LIVE:"false"});
  assert.equal(paddleLiveBlocked.paddle.enabled,false);
  assert.equal(paddleLiveBlocked.pesapal.enabled,true);
  const pesapalLiveBlocked=getProviderSubscriptionBillingReadiness({...env,PESAPAL_API_BASE_URL:"https://pay.pesapal.com/v3",PESAPAL_ALLOW_LIVE:"false"});
  assert.equal(pesapalLiveBlocked.pesapal.enabled,false);
  assert.equal(pesapalLiveBlocked.paddle.enabled,true);
  const none=getProviderSubscriptionBillingReadiness({...env,PADDLE_API_KEY:"",PADDLE_WEBHOOK_SECRET:"",PADDLE_RETURN_URL:"",
    PESAPAL_CONSUMER_KEY:"",PESAPAL_CONSUMER_SECRET:"",PESAPAL_IPN_ID:"",PESAPAL_CALLBACK_URL:""});
  assert.equal(none.ready,false);
});

test("single-provider composition rejects an unavailable checkout provider without touching the payment ledger",async()=>{
  let databaseCalls=0;
  const billing=createProviderSubscriptionBilling({
    supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,providers:{
      paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({}),createCustomerPortalSession:async()=>({})}
    },
    fetchImpl:async()=>{databaseCalls++;throw new Error("Unavailable provider must be rejected before database access.");}
  });
  const result=await billing.handle({method:"POST",path:"/api/billing/subscription/provider-checkout",
    ownerId:owner,idempotencyKey:"provider-key-0001",
    body:{provider:"pesapal",planCode:"creator",email:"buyer@example.com",firstName:"Buyer",lastName:"Test",phone:"256771234567"}});
  assert.equal(result.status,503);
  assert.equal(result.body.error.code,"SUBSCRIPTION_PROVIDER_UNAVAILABLE");
  assert.equal(databaseCalls,0);
});

test("runtime composition excludes providers missing their own callback requirements",async()=>{
  const fetchImpl=async()=>{throw new Error("Unavailable provider must be rejected before database access.");};
  const pesapalOnly=createProviderSubscriptionBilling({
    env:{...env,PADDLE_RETURN_URL:""},fetchImpl
  });
  const paddleUnavailable=await pesapalOnly.handle({method:"POST",path:"/api/billing/subscription/provider-checkout",
    ownerId:owner,idempotencyKey:"paddle-unavailable-001",
    body:{provider:"paddle",planCode:"creator",email:"buyer@example.com"}});
  assert.equal(paddleUnavailable.status,503);
  assert.equal(paddleUnavailable.body.error.code,"SUBSCRIPTION_PROVIDER_UNAVAILABLE");
  const paddleOnly=createProviderSubscriptionBilling({
    env:{...env,PESAPAL_IPN_ID:""},fetchImpl
  });
  const pesapalUnavailable=await paddleOnly.handle({method:"POST",path:"/api/billing/subscription/provider-checkout",
    ownerId:owner,idempotencyKey:"pesapal-unavailable-01",
    body:{provider:"pesapal",planCode:"creator",email:"buyer@example.com",firstName:"Buyer",lastName:"Test",phone:"256771234567"}});
  assert.equal(pesapalUnavailable.status,503);
  assert.equal(pesapalUnavailable.body.error.code,"SUBSCRIPTION_PROVIDER_UNAVAILABLE");
});

test("modern Supabase secret keys authenticate REST requests through apikey without a JWT bearer header",async()=>{
  const headersSeen=[];
  const billing=createProviderSubscriptionBilling({
    env:{...env,SUPABASE_SERVICE_ROLE_KEY:"",SUPABASE_SECRET_KEY:"sb_secret_server_test"},
    providers:{paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({}),createCustomerPortalSession:async()=>({})}},
    fetchImpl:async(url,options)=>{headersSeen.push(options.headers);return json([]);}
  });
  const result=await billing.handle({method:"POST",path:"/api/billing/subscription/provider-portal",
    ownerId:owner,body:{subscriptionId}});
  assert.equal(result.status,404);
  assert.equal(headersSeen.length,1);
  assert.equal(headersSeen[0].apikey,"sb_secret_server_test");
  assert.equal(headersSeen[0].authorization,undefined);
});

test("Paddle customer portal route checks subscription ownership before creating a portal session",async()=>{
  const calls=[];
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({}),
      createCustomerPortalSession:async input=>{calls.push(input);return {portalUrl:"https://customer-portal.paddle.com/subscription?token=abc"};}},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push([options.method,target.pathname,target.search]);
    if(target.pathname.endsWith("/customer_subscriptions"))return json([{
      id:subscriptionId,provider:"paddle",provider_customer_id:"ctm_01abcdefghijklmnopqrstuvwx",
      provider_subscription_id:"sub_01abcdefghijklmnopqrstuvwx"
    }]);
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handle({method:"POST",path:"/api/billing/subscription/provider-portal",
    ownerId:owner,body:{subscriptionId}});
  assert.equal(result.status,200);
  assert.equal(result.body.portal.portalUrl,"https://customer-portal.paddle.com/subscription?token=abc");
  assert.deepEqual(calls.find(x=>x.customerId),{
    customerId:"ctm_01abcdefghijklmnopqrstuvwx",subscriptionId:"sub_01abcdefghijklmnopqrstuvwx"
  });
});

test("authenticated provider checkout reserves ledger price and persists hosted checkout before returning",async()=>{
  const calls=[];
  const providers={
    paddle:{createCheckout:async input=>{calls.push(["paddle",input]);return {provider:"paddle",transactionId:"txn-1",checkoutUrl:"https://checkout.paddle.com/txn-1"};},verifyWebhook:()=>({})},
    pesapal:{createCheckout:async()=>{throw new Error("unexpected");},handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push([options.method,target.pathname,target.search]);
    if(target.pathname.endsWith("/rpc/reserve_subscription_purchase_for_provider"))return json({
      paymentId,subscriptionId,txRef:"EVP-order-1",amountMinor:5000,amountMajor:50,currency:"USD",
      provider:"paddle",providerPriceId:"pri_01creator123",billingInterval:"monthly",status:"pending",idempotentReplay:false
    });
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="GET")return json([payment]);
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="PATCH")return empty();
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handle({
    method:"POST",path:"/api/billing/subscription/provider-checkout",ownerId:owner,
    idempotencyKey:"checkout-key-0001",body:{provider:"paddle",planCode:"creator",email:"buyer@example.com"}
  });
  assert.equal(result.status,202);
  assert.equal(result.body.checkout.checkoutUrl,"https://checkout.paddle.com/txn-1");
  assert.equal(calls.find(x=>x[0]==="paddle")[1].priceId,"pri_01creator123");
  assert.equal(calls.find(x=>x[0]==="paddle")[1].paymentId,paymentId);
  assert.ok(calls.some(x=>x[0]==="PATCH"&&x[1].endsWith("/payment_transactions")));
});

test("authenticated Pesapal manual renewal reserves the active subscription and persists its checkout",async()=>{
  const calls=[];
  const pesapalPayment={...payment,provider:"pesapal",provider_transaction_id:null,tx_ref:"EVR-order-1",currency:"UGX",
    amount_minor:50000,metadata:{...payment.metadata,payment_purpose:"subscription_renewal"}};
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
    pesapal:{createCheckout:async input=>{calls.push(["checkout",input]);return {provider:"pesapal",trackingId:"track-renewal",checkoutUrl:"https://pay.pesapal.com/order/renewal"};},
      handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push([options.method,target.pathname]);
    if(target.pathname.endsWith("/rpc/reserve_pesapal_subscription_renewal"))return json({
      paymentId,subscriptionId,txRef:"EVR-order-1",amountMinor:50000,amountMajor:50000,currency:"UGX",status:"pending",idempotentReplay:false
    });
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="GET")return json([pesapalPayment]);
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="PATCH")return empty();
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handle({method:"POST",path:"/api/billing/subscription/provider-renewal-checkout",
    ownerId:owner,idempotencyKey:"pesapal-renewal-0001",
    body:{subscriptionId,firstName:"Test",lastName:"Buyer",email:"buyer@example.com",phone:"256771234567"}});
  assert.equal(result.status,202);
  assert.equal(result.body.checkout.provider,"pesapal");
  assert.equal(result.body.checkout.checkoutUrl,"https://pay.pesapal.com/order/renewal");
  const order=calls.find(x=>x[0]==="checkout")[1];
  assert.equal(order.amount,50000);
  assert.equal(order.currency,"UGX");
  assert.equal(order.accountNumber,undefined);
});

test("Paddle refund and chargeback adjustments are durably quarantined without changing subscription entitlements",async()=>{
  for(const adjustmentAction of ["refund","chargeback","chargeback_warning"]){
    const calls=[];
    const providers={
      paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({
        provider:"paddle",eventId:"evt-adjustment-"+adjustmentAction,eventType:"adjustment.created",
        providerTransactionId:"txn-original",providerSubscriptionId:"sub_01abcdefghijklmnopqrstuvwxyz",
        adjustmentId:"adj-"+adjustmentAction,adjustmentAction,adjustmentStatus:"pending_approval",
        adjustmentType:"partial",adjustmentReason:"customer request",adjustmentCreatedAt:"2026-11-14T09:59:00Z",
        adjustmentUpdatedAt:"2026-11-14T10:01:00Z",adjustmentCustomerId:"ctm-1",
        adjustmentCreditAppliedToBalance:false,adjustmentAmount:"5000",adjustmentSubtotal:"4500",
        adjustmentTax:"500",adjustmentFee:"100",adjustmentRetainedFee:"20",adjustmentEarnings:"4400",
        adjustmentTotalsCurrency:"USD",adjustmentCurrency:"USD",
        adjustmentPayoutTotals:{total:"5000",earnings:"4400",currency:"USD"},
        adjustmentChargebackFee:{amount:"150",originalAmount:"150",originalCurrency:"USD"},
        adjustmentTaxRates:adjustmentAction==="chargeback"?null:[{rate:"0.1111",subtotal:"4500",tax:"500",total:"5000"}],
        adjustmentItems:[{id:"adjitm-1",transactionItemId:"txnitm-1",type:"partial",amount:"5000",total:"5000",
          proration:{rate:"0.5",startsAt:"2026-11-01T00:00:00Z",endsAt:"2026-12-01T00:00:00Z"}}],
        occurredAt:"2026-11-14T10:00:00Z"
      })},
      pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
    };
    const fetchImpl=async(url,options)=>{
      const target=new URL(url);calls.push({method:options.method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
      if(target.pathname.endsWith("/rpc/claim_payment_webhook_event"))return json({claimed:true,processingStatus:"processing",attempt:1});
      if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(201);
      if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="PATCH")return empty();
      throw new Error("Adjustment reconciliation must not invoke payment/subscription settlement: "+target.pathname);
    };
    const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
      paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
    const result=await billing.handlePaddleWebhook({rawBody:Buffer.from("{}"),signature:"signed"});
    assert.equal(result.status,200);
    assert.equal(result.body.applied,false);
    assert.equal(result.body.needsReview,true);
    assert.equal(result.body.adjustment.action,adjustmentAction);
    assert.equal(result.body.adjustment.type,"partial");
    assert.equal(result.body.adjustment.reason,"customer request");
    assert.equal(result.body.adjustment.subtotal,"4500");
    assert.equal(result.body.adjustment.items[0].transactionItemId,"txnitm-1");
    assert.equal(calls.filter(call=>call.method==="POST"&&call.path.endsWith("/payment_webhook_events")).length,1);
    const stored=calls.find(call=>call.method==="POST"&&call.path.endsWith("/payment_webhook_events")).body.payload;
    assert.equal(stored.adjustmentId,"adj-"+adjustmentAction);
    assert.equal(stored.adjustmentItems[0].total,"5000");
    assert.equal(stored.adjustmentPayoutTotals.earnings,"4400");
    assert.equal(stored.adjustmentChargebackFee.originalCurrency,"USD");
    if(adjustmentAction==="chargeback")assert.equal(stored.adjustmentTaxRates,null);
    else assert.equal(stored.adjustmentTaxRates[0].rate,"0.1111");
    assert.equal(stored.adjustmentItems[0].proration.rate,"0.5");
    assert.equal(result.body.adjustment.retainedFee,"20");
    if(adjustmentAction==="chargeback")assert.equal(result.body.adjustment.taxRates,null);
    else assert.equal(result.body.adjustment.taxRates[0].rate,"0.1111");
    assert.equal(calls.filter(call=>call.method==="PATCH").length,2);
    assert.equal(calls.at(-1).body.processing_status,"needs_review");
    assert.ok(calls.every(call=>call.path.endsWith("/payment_webhook_events")||call.path.endsWith("/rpc/claim_payment_webhook_event")));
  }
});

test("verified Paddle transaction webhook settles only the matching reserved ledger payment",async()=>{
  const calls=[];
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({
      provider:"paddle",eventId:"evt-1",eventType:"transaction.completed",ownerId:owner,planCode:"creator",
      paymentId,reference:"EVP-order-1",providerTransactionId:"txn-1",providerCustomerId:"ctm-1",
      providerSubscriptionId:"sub_01abcdefghijklmnopqrstuvwxyz",providerPriceId:"pri_01creator123",origin:"web",amountMinor:5000,totalPaidMinor:5500,discountMinor:0,currency:"USD",occurredAt:"2026-11-14T10:00:00Z"
    })},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push([options.method,target.pathname]);
    if(target.pathname.endsWith("/rpc/claim_payment_webhook_event"))return json({claimed:true,processingStatus:"processing",attempt:1});
      if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(201);
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="PATCH")return empty();
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="GET")return json([]);
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="GET")return json([payment]);
    if(target.pathname.endsWith("/rpc/finalize_subscription_purchase_for_provider"))return json({status:"active",subscriptionId});
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handlePaddleWebhook({rawBody:Buffer.from("{}"),signature:"signed"});
  assert.equal(result.status,200);
  assert.equal(result.body.applied,true);
  assert.ok(calls.some(x=>typeof x[1]==="string"&&x[1].endsWith("/rpc/finalize_subscription_purchase_for_provider")));
});

test("verified Pesapal renewal IPN extends the existing subscription through the renewal finalizer",async()=>{
  const calls=[];
  const renewalPayment={...payment,provider:"pesapal",provider_transaction_id:"track-renewal",
    tx_ref:"EVR-order-1",amount_minor:50000,currency:"UGX",
    metadata:{...payment.metadata,payment_purpose:"subscription_renewal"}};
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({
      provider:"pesapal",eventId:"track-renewal",eventType:"payment.completed",
      merchantReference:"EVR-order-1",trackingId:"track-renewal",amount:50000,currency:"UGX"
    })}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push([options.method,target.pathname]);
    if(target.pathname.endsWith("/rpc/claim_payment_webhook_event"))return json({claimed:true,processingStatus:"processing",attempt:1});
      if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(201);
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="PATCH")return empty();
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="GET")return json([renewalPayment]);
    if(target.pathname.endsWith("/rpc/finalize_subscription_renewal_for_provider"))return json({status:"active",subscriptionId});
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handlePesapalIpn({
    OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-renewal",OrderMerchantReference:"EVR-order-1"
  });
  assert.equal(result.status,200);
  assert.ok(calls.some(x=>x[1].endsWith("/rpc/finalize_subscription_renewal_for_provider")));
});

test("Pesapal IPN verifies the pending UGX order before invoking the atomic subscription finalizer",async()=>{
  const calls=[];
  const pesapalPayment={...payment,provider:"pesapal",provider_transaction_id:"track-1",tx_ref:"EVP-pesapal-1",amount_minor:50000,currency:"UGX"};
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
    pesapal:{createCheckout:async()=>({}),handleNotification:async(query,expected)=>{
      calls.push(["verify",query,expected]);
      return {provider:"pesapal",eventId:"track-1",eventType:"payment.completed",merchantReference:"EVP-pesapal-1",
        trackingId:"track-1",amount:50000,currency:"UGX",paymentMethod:"Visa"};
    }}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push([options.method,target.pathname,target.search]);
    if(target.pathname.endsWith("/rpc/claim_payment_webhook_event"))return json({claimed:true,processingStatus:"processing",attempt:1});
      if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(201);
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="PATCH")return empty();
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="GET")return json([pesapalPayment]);
    if(target.pathname.endsWith("/rpc/finalize_subscription_purchase_for_provider"))return json({status:"active",subscriptionId});
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handlePesapalIpn({
    OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-1",OrderMerchantReference:"EVP-pesapal-1"
  });
  assert.equal(result.status,200);
  assert.equal(result.body.status,200);
  assert.equal(calls.find(x=>x[0]==="verify")[2].expectedAmount,50000);
  assert.ok(calls.some(x=>typeof x[1]==="string"&&x[1].endsWith("/rpc/finalize_subscription_purchase_for_provider")));
});

test("provider webhook duplicate in a live claim lease is acknowledged without repeating settlement",async()=>{
  const calls=[];
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({
      provider:"paddle",eventId:"evt-concurrent-1",eventType:"transaction.completed",ownerId:owner,
      planCode:"creator",paymentId,reference:"EVP-order-1",providerTransactionId:"txn-1",
      providerSubscriptionId:"sub_01abcdefghijklmnopqrstuvwxyz",providerPriceId:"pri_01creator123",
      origin:"web",amountMinor:5000,totalPaidMinor:5500,discountMinor:0,currency:"USD",
      occurredAt:"2026-11-14T10:00:00Z"
    })},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push({method:options.method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(409);
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="GET")return json([{
      processing_status:"processing",payload_hash:calls.find(x=>x.method==="POST").body.payload_hash
    }]);
    if(target.pathname.endsWith("/rpc/claim_payment_webhook_event"))return json({
      claimed:false,duplicate:true,inProgress:true,processingStatus:"processing",attempt:1
    });
    throw new Error("A live duplicate must not reach settlement: "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,
    pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handlePaddleWebhook({rawBody:Buffer.from("{}"),signature:"signed"});
  assert.equal(result.status,200);
  assert.equal(result.body.duplicate,true);
  assert.equal(result.body.processingStatus,"processing");
  assert.equal(calls.some(x=>x.path.endsWith("/payment_transactions")),false);
});

test("provider webhook with a changed payload hash is rejected before claiming",async()=>{
  const calls=[];
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({provider:"paddle",eventId:"evt-conflict-1",
      eventType:"subscription.updated",providerSubscriptionId:"sub_01abcdefghijklmnopqrstuvwxyz",occurredAt:"2026-11-14T10:00:00Z"})},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push({method:options.method,path:target.pathname});
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(409);
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="GET")return json([{processing_status:"processed",payload_hash:"0".repeat(64)}]);
    throw new Error("Payload conflict must stop before claim or settlement: "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,
    pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handlePaddleWebhook({rawBody:Buffer.from("{}"),signature:"signed"});
  assert.equal(result.status,409);
  assert.equal(result.body.error.code,"PROVIDER_EVENT_ID_PAYLOAD_CONFLICT");
  assert.equal(calls.some(x=>x.path.endsWith("/rpc/claim_payment_webhook_event")),false);
});

test("provider webhook claims a persisted event before any settlement side effect",async()=>{
  const calls=[];
  const providers={
    paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({
      provider:"paddle",eventId:"evt-claim-order-1",eventType:"transaction.completed",ownerId:owner,
      planCode:"creator",paymentId,reference:"EVP-order-1",providerTransactionId:"txn-1",
      providerSubscriptionId:"sub_01abcdefghijklmnopqrstuvwxyz",providerPriceId:"pri_01creator123",
      origin:"web",amountMinor:5000,totalPaidMinor:5500,discountMinor:0,currency:"USD",
      occurredAt:"2026-11-14T10:00:00Z"
    })},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
  };
  const fetchImpl=async(url,options)=>{
    const target=new URL(url);calls.push({method:options.method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="POST")return empty(201);
    if(target.pathname.endsWith("/rpc/claim_payment_webhook_event"))return json({claimed:true,processingStatus:"processing",attempt:1});
    if(target.pathname.endsWith("/payment_transactions")&&options.method==="GET")return json([payment]);
    if(target.pathname.endsWith("/rpc/finalize_subscription_purchase_for_provider"))return json({status:"active",subscriptionId});
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="GET")return json([]);
    if(target.pathname.endsWith("/payment_webhook_events")&&options.method==="PATCH")return empty();
    throw new Error("unexpected database request "+target.pathname);
  };
  const billing=createProviderSubscriptionBilling({supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,
    pesapalNotificationId:env.PESAPAL_IPN_ID,providers,fetchImpl});
  const result=await billing.handlePaddleWebhook({rawBody:Buffer.from("{}"),signature:"signed"});
  assert.equal(result.status,200);
  assert.equal(result.body.applied,true);
  const claimIndex=calls.findIndex(x=>x.path.endsWith("/rpc/claim_payment_webhook_event"));
  const settlementIndex=calls.findIndex(x=>x.path.endsWith("/rpc/finalize_subscription_purchase_for_provider"));
  assert.ok(claimIndex>=0&&settlementIndex>claimIndex);
  const claimBody=calls[claimIndex].body;
  assert.equal(claimBody.p_provider,"paddle");
  assert.match(claimBody.p_event_key,/^[a-f0-9]{64}$/);
  assert.match(claimBody.p_payload_hash,/^[a-f0-9]{64}$/);
});

test("subscription database response bodies are streamed with a strict 1 MiB cap",async()=>{
  let canceled=false,providerCalled=false;
  const body=new ReadableStream({
    pull(controller){controller.enqueue(new Uint8Array(1024*1024+1));},
    cancel(){canceled=true;}
  });
  const providers={
    paddle:{createCheckout:async()=>{providerCalled=true;return {};},verifyWebhook:()=>({})},
    pesapal:{createCheckout:async()=>({}),handleNotification:async()=>({})}
  };
  const billing=createProviderSubscriptionBilling({
    supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
    paddleReturnUrl:env.PADDLE_RETURN_URL,pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,
    pesapalNotificationId:env.PESAPAL_IPN_ID,providers,
    fetchImpl:async()=>new Response(body,{status:200})
  });
  const result=await billing.handle({
    method:"POST",path:"/api/billing/subscription/provider-checkout",ownerId:owner,
    idempotencyKey:"bounded-response-key",body:{provider:"paddle",planCode:"creator",email:"buyer@example.com"}
  });
  assert.equal(result.status,502);
  assert.equal(result.body.error.code,"SUBSCRIPTION_DATABASE_RESPONSE_TOO_LARGE");
  assert.equal(canceled,true);
  assert.equal(providerCalled,false);
});


test("verified Pesapal credit-pack IPN invokes the durable Neon wallet outbox relay after payment finalization",async()=>{
 const calls=[];let syncInput=null;
 const creditPayment={...payment,provider:"pesapal",provider_transaction_id:null,tx_ref:"EVP-credit-pack-268",
  amount_minor:18000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack",credit_units:6000}};
 const providers={
  paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
  pesapal:{createCheckout:async()=>({}),handleNotification:async(_query,expected)=>{
   assert.equal(expected.expectedAmount,18000);assert.equal(expected.expectedCurrency,"UGX");
   return{merchantReference:creditPayment.tx_ref,trackingId:"pesapal-transaction-268",
    amount:18000,currency:"UGX",paymentMethod:"Mobile Money"};
  }}
 };
 const fetchImpl=async(url,options)=>{
  const target=new URL(url);calls.push({path:target.pathname,method:options.method,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/payment_transactions"))return json([creditPayment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))return json({
   paymentId:paymentId,status:"successful",creditUnits:6000,creditGrantInserted:true,idempotentReplay:false
  });
  throw new Error("Unexpected credit-pack database request: "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({
  supabaseUrl:env.SUPABASE_URL,serviceRoleKey:env.SUPABASE_SERVICE_ROLE_KEY,
  paddleReturnUrl:"https://example.test/billing/return",
  pesapalCallbackUrl:env.PESAPAL_CALLBACK_URL,pesapalNotificationId:env.PESAPAL_IPN_ID,
  providers,fetchImpl,
  onCreditPackPurchaseSettled:async input=>{syncInput=input;return{status:"synced",claimed:1,delivered:1,retried:0,failed:0};}
 });
 const result=await billing.handlePesapalIpn({
  OrderNotificationType:"IPNCHANGE",OrderTrackingId:"pesapal-transaction-268",
  OrderMerchantReference:creditPayment.tx_ref
 });
 assert.equal(result.status,200);
 assert.equal(result.body.result.generationWalletSync.status,"synced");
 assert.deepEqual(syncInput,{paymentId:paymentId,ownerId:owner});
 assert.ok(calls.some(x=>x.path.endsWith("/rpc/finalize_credit_pack_purchase")));
});
