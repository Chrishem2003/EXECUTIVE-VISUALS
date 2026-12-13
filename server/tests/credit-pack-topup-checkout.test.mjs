import test from "node:test";
import assert from "node:assert/strict";
import {createProviderSubscriptionBilling} from "../provider-subscription-billing.mjs";

const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
const owner="11111111-1111-4111-8111-111111111111";
const paymentId="22222222-2222-4222-8222-222222222222";
const reserved={paymentId,txRef:"EVC-batch260-credit-pack",amountMinor:15000,currency:"UGX",creditUnits:5000,status:"pending",idempotentReplay:false};
const env={
  supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",
  paddleReturnUrl:"https://executive-visuals.example/billing/return",
  pesapalCallbackUrl:"https://executive-visuals.example/billing/return",
  pesapalNotificationId:"ipn-test"
};

function providers({verifiedTrackingId="track-260"}={}){
 return {
  paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
  pesapal:{
   createCheckout:async input=>({provider:"pesapal",trackingId:"track-260",merchantReference:input.reference,
    checkoutUrl:"https://pay.pesapal.com/order/track-260",status:"pending"}),
   handleNotification:async(query,expected)=>({provider:"pesapal",trackingId:verifiedTrackingId,
    merchantReference:reserved.txRef,amount:15000,currency:"UGX",confirmationCode:"confirm-260",paymentMethod:"MTN"})
  }
 };
}

test("active server-priced credit packs are listed without exposing inactive products",async()=>{
 const fetchImpl=async(url)=>{
  const target=new URL(url);
  assert.ok(target.pathname.endsWith("/billing_products"));
  assert.match(target.search,/active=eq.true/);
  return json([
   {product_code:"creator-pack-01",name:"Creator Pack",description:"5000 credits",product_type:"credit_pack",amount_minor:"15000",currency:"UGX",credit_units:"5000"},
   {product_code:"oversized-pack",name:"Oversized",description:"",product_type:"credit_pack",amount_minor:"1000000000001",currency:"UGX",credit_units:"5000"}
  ]);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handle({method:"GET",path:"/api/billing/products",ownerId:owner});
 assert.equal(result.status,200);
 assert.equal(result.body.products.length,1);
 assert.equal(result.body.products[0].amount_minor,15000);
 assert.equal(result.body.products[0].credit_units,5000);
});

test("credit-pack catalogue administration is restricted to platform administrators",async()=>{
 let databaseCalls=0;
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async()=>{databaseCalls++;return json([]);}});
 const result=await billing.handle({method:"GET",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:false});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"ADMIN_REQUIRED");
 assert.equal(databaseCalls,0);
});

test("owner can create an inactive UGX credit pack and explicitly publish it",async()=>{
 const calls=[];
 let product={product_code:"studio-pack-01",name:"Studio Pack",description:"Test pack",
  product_type:"credit_pack",amount_minor:25000,currency:"UGX",credit_units:10000,active:false};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(method==="POST"&&target.pathname.endsWith("/billing_products")){
   product={...JSON.parse(options.body),created_at:"2026-12-13T00:00:00Z",updated_at:"2026-12-13T00:00:00Z"};
   return json([product],201);
  }
  if(method==="PATCH"&&target.pathname.endsWith("/billing_products")){
   product={...product,...JSON.parse(options.body)};
   return json([product]);
  }
  throw new Error("Unexpected catalogue request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const created=await billing.handle({method:"POST",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true,
  body:{productCode:"studio-pack-01",name:"Studio Pack",description:"Test pack",amountMinor:25000,creditUnits:10000,active:true}});
 assert.equal(created.status,201);
 assert.equal(created.body.product.active,false,"creation must never publish a pack");
 assert.equal(calls[0].body.active,false);
 const unconfirmed=await billing.handle({method:"PATCH",path:"/api/admin/billing/credit-packs/studio-pack-01",ownerId:owner,isAdmin:true,
  body:{active:true}});
 assert.equal(unconfirmed.status,400);
 assert.equal(unconfirmed.body.error.code,"CREDIT_PACK_PUBLISH_CONFIRMATION_REQUIRED");
 const published=await billing.handle({method:"PATCH",path:"/api/admin/billing/credit-packs/studio-pack-01",ownerId:owner,isAdmin:true,
  body:{active:true,confirmPublish:true}});
 assert.equal(published.status,200);
 assert.equal(published.body.product.active,true);
 assert.equal(calls.length,2,"unconfirmed publication must not reach the database");
 assert.equal(calls[1].method,"PATCH");
 assert.equal(calls[1].body.active,true);
});

test("credit-pack catalogue rejects unsafe price and credit quantities before database writes",async()=>{
 let calls=0;
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async()=>{calls++;return json([]);}});
 const result=await billing.handle({method:"POST",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true,
  body:{productCode:"bad-pack-01",name:"Bad Pack",description:"",amountMinor:1000000000001,creditUnits:5000}});
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"CREDIT_PACK_AMOUNT_INVALID");
 assert.equal(calls,0);
});

test("admin catalogue can list inactive and active products without publishing changes",async()=>{
 const products=[{product_code:"draft-pack-01",name:"Draft Pack",amount_minor:10000,currency:"UGX",credit_units:1000,active:false}];
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async(url,options)=>{
  assert.equal(options.method,"GET");
  assert.equal(new URL(url).searchParams.has("active"),false,"admin list must include inactive products");
  return json(products);
 }});
 const result=await billing.handle({method:"GET",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true});
 assert.equal(result.status,200);
 assert.equal(result.body.products[0].active,false);
});

test("Pesapal credit-pack checkout reserves server price and reuses the same hosted checkout on replay",async()=>{
 const calls=[];let payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:null,
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 let checkoutCalls=0;
 const p=providers();
 p.pesapal.createCheckout=async input=>{checkoutCalls++;assert.equal(input.amount,15000);assert.equal(input.currency,"UGX");
  assert.equal(input.reference,reserved.txRef);return {provider:"pesapal",trackingId:"track-260",
   merchantReference:reserved.txRef,checkoutUrl:"https://pay.pesapal.com/order/track-260",status:"pending"};};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))return json(reserved);
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/payment_transactions")&&method==="PATCH"){
   payment={...payment,provider_transaction_id:"track-260",metadata:{...payment.metadata,
    provider_checkout_id:"track-260",provider_checkout_url:"https://pay.pesapal.com/order/track-260"}};
   return new Response(null,{status:204});
  }
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl});
 const request={method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0001",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}};
 const result=await billing.handle(request);
 assert.equal(result.status,202);
 assert.equal(result.body.checkout.checkoutUrl,"https://pay.pesapal.com/order/track-260");
 assert.equal(result.body.checkout.creditUnits,5000);
 assert.equal(checkoutCalls,1);
 const replay=await billing.handle(request);
 assert.equal(replay.status,200);
 assert.equal(replay.body.checkout.idempotentReplay,true);
 assert.equal(checkoutCalls,1);
});

test("in-flight credit-pack reservation replay never creates a duplicate Pesapal order",async()=>{
 const p=providers();let checkoutCalls=0;
 p.pesapal.createCheckout=async()=>{checkoutCalls++;throw new Error("A duplicate provider order must not be attempted");};
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:null,
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))
   return json({...reserved,idempotentReplay:true});
  if(target.pathname.endsWith("/payment_transactions"))return json([payment]);
  throw new Error("Unexpected database request "+url);
 }});
 const result=await billing.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-inflight-0001",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_CHECKOUT_IN_PROGRESS");
 assert.equal(checkoutCalls,0,"a replay without a persisted checkout must not create another provider order");
});

test("successful credit-pack reservation replay does not create another checkout",async()=>{
 const p=providers();
 const completedBilling=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))
   return json({...reserved,status:"successful",idempotentReplay:true});
  throw new Error("Unexpected database request "+url);
 }});
 const completed=await completedBilling.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0002",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(completed.status,200);
 assert.equal(completed.body.checkout.status,"successful");
 assert.equal(completed.body.checkout.checkoutUrl,null);
});

test("Pesapal IPN verifies reference, tracking ID, amount and currency before credit finalization",async()=>{
 const calls=[];
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))return json({status:"successful",creditUnits:5000,creditGrantInserted:true});
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handlePesapalIpn({OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-260",OrderMerchantReference:reserved.txRef});
 assert.equal(result.status,200);
 assert.equal(result.body.result.paymentPurpose,"credit_pack_purchase");
 const finalize=calls.find(call=>call.path.endsWith("/rpc/finalize_credit_pack_purchase"));
 assert.ok(finalize);
 assert.equal(finalize.body.p_provider_transaction_id,"track-260");
 assert.deepEqual(finalize.body.p_provider_payload,{status:"succeeded",amount_minor:15000,currency:"UGX",
  reference:reserved.txRef,confirmation_code:"confirm-260",payment_method:"MTN"});
});

test("Pesapal IPN tracking mismatch is rejected before any credit grant",async()=>{
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const calls=[];
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;calls.push(target.pathname);
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))throw new Error("Mismatch must never finalize.");
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers({verifiedTrackingId:"different-track"}),fetchImpl});
 const result=await billing.handlePesapalIpn({OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-260",OrderMerchantReference:reserved.txRef});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_PAYMENT_MISMATCH");
 assert.equal(calls.some(path=>path.endsWith("/rpc/finalize_credit_pack_purchase")),false);
});
import test from "node:test";
import assert from "node:assert/strict";
import {createProviderSubscriptionBilling} from "../provider-subscription-billing.mjs";

const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
const owner="11111111-1111-4111-8111-111111111111";
const paymentId="22222222-2222-4222-8222-222222222222";
const reserved={paymentId,txRef:"EVC-batch260-credit-pack",amountMinor:15000,currency:"UGX",creditUnits:5000,status:"pending",idempotentReplay:false};
const env={
  supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",
  paddleReturnUrl:"https://executive-visuals.example/billing/return",
  pesapalCallbackUrl:"https://executive-visuals.example/billing/return",
  pesapalNotificationId:"ipn-test"
};

function providers({verifiedTrackingId="track-260"}={}){
 return {
  paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
  pesapal:{
   createCheckout:async input=>({provider:"pesapal",trackingId:"track-260",merchantReference:input.reference,
    checkoutUrl:"https://pay.pesapal.com/order/track-260",status:"pending"}),
   handleNotification:async(query,expected)=>({provider:"pesapal",trackingId:verifiedTrackingId,
    merchantReference:reserved.txRef,amount:15000,currency:"UGX",confirmationCode:"confirm-260",paymentMethod:"MTN"})
  }
 };
}

test("active server-priced credit packs are listed without exposing inactive products",async()=>{
 const fetchImpl=async(url)=>{
  const target=new URL(url);
  assert.ok(target.pathname.endsWith("/billing_products"));
  assert.match(target.search,/active=eq.true/);
  return json([
   {product_code:"creator-pack-01",name:"Creator Pack",description:"5000 credits",product_type:"credit_pack",amount_minor:"15000",currency:"UGX",credit_units:"5000"},
   {product_code:"oversized-pack",name:"Oversized",description:"",product_type:"credit_pack",amount_minor:"1000000000001",currency:"UGX",credit_units:"5000"}
  ]);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handle({method:"GET",path:"/api/billing/products",ownerId:owner});
 assert.equal(result.status,200);
 assert.equal(result.body.products.length,1);
 assert.equal(result.body.products[0].amount_minor,15000);
 assert.equal(result.body.products[0].credit_units,5000);
});

test("credit-pack catalogue administration is restricted to platform administrators",async()=>{
 let databaseCalls=0;
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async()=>{databaseCalls++;return json([]);}});
 const result=await billing.handle({method:"GET",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:false});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"ADMIN_REQUIRED");
 assert.equal(databaseCalls,0);
});

test("owner can create an inactive UGX credit pack and explicitly publish it",async()=>{
 const calls=[];
 let product={product_code:"studio-pack-01",name:"Studio Pack",description:"Test pack",
  product_type:"credit_pack",amount_minor:25000,currency:"UGX",credit_units:10000,active:false};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(method==="POST"&&target.pathname.endsWith("/billing_products")){
   product={...JSON.parse(options.body),created_at:"2026-12-13T00:00:00Z",updated_at:"2026-12-13T00:00:00Z"};
   return json([product],201);
  }
  if(method==="PATCH"&&target.pathname.endsWith("/billing_products")){
   product={...product,...JSON.parse(options.body)};
   return json([product]);
  }
  throw new Error("Unexpected catalogue request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const created=await billing.handle({method:"POST",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true,
  body:{productCode:"studio-pack-01",name:"Studio Pack",description:"Test pack",amountMinor:25000,creditUnits:10000,active:true}});
 assert.equal(created.status,201);
 assert.equal(created.body.product.active,false,"creation must never publish a pack");
 assert.equal(calls[0].body.active,false);
 const unconfirmed=await billing.handle({method:"PATCH",path:"/api/admin/billing/credit-packs/studio-pack-01",ownerId:owner,isAdmin:true,
  body:{active:true}});
 assert.equal(unconfirmed.status,400);
 assert.equal(unconfirmed.body.error.code,"CREDIT_PACK_PUBLISH_CONFIRMATION_REQUIRED");
 const published=await billing.handle({method:"PATCH",path:"/api/admin/billing/credit-packs/studio-pack-01",ownerId:owner,isAdmin:true,
  body:{active:true,confirmPublish:true}});
 assert.equal(published.status,200);
 assert.equal(published.body.product.active,true);
 assert.equal(calls.length,2,"unconfirmed publication must not reach the database");
 assert.equal(calls[1].method,"PATCH");
 assert.equal(calls[1].body.active,true);
});

test("credit-pack catalogue rejects unsafe price and credit quantities before database writes",async()=>{
 let calls=0;
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async()=>{calls++;return json([]);}});
 const result=await billing.handle({method:"POST",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true,
  body:{productCode:"bad-pack-01",name:"Bad Pack",description:"",amountMinor:1000000000001,creditUnits:5000}});
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"CREDIT_PACK_AMOUNT_INVALID");
 assert.equal(calls,0);
});

test("admin catalogue can list inactive and active products without publishing changes",async()=>{
 const products=[{product_code:"draft-pack-01",name:"Draft Pack",amount_minor:10000,currency:"UGX",credit_units:1000,active:false}];
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async(url,options)=>{
  assert.equal(options.method,"GET");
  assert.equal(new URL(url).searchParams.has("active"),false,"admin list must include inactive products");
  return json(products);
 }});
 const result=await billing.handle({method:"GET",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true});
 assert.equal(result.status,200);
 assert.equal(result.body.products[0].active,false);
});

test("Pesapal credit-pack checkout reserves server price and reuses the same hosted checkout on replay",async()=>{
 const calls=[];let payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:null,
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 let checkoutCalls=0;
 const p=providers();
 p.pesapal.createCheckout=async input=>{checkoutCalls++;assert.equal(input.amount,15000);assert.equal(input.currency,"UGX");
  assert.equal(input.reference,reserved.txRef);return {provider:"pesapal",trackingId:"track-260",
   merchantReference:reserved.txRef,checkoutUrl:"https://pay.pesapal.com/order/track-260",status:"pending"};};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))return json(reserved);
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/payment_transactions")&&method==="PATCH"){
   payment={...payment,provider_transaction_id:"track-260",metadata:{...payment.metadata,
    provider_checkout_id:"track-260",provider_checkout_url:"https://pay.pesapal.com/order/track-260"}};
   return new Response(null,{status:204});
  }
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl});
 const request={method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0001",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}};
 const result=await billing.handle(request);
 assert.equal(result.status,202);
 assert.equal(result.body.checkout.checkoutUrl,"https://pay.pesapal.com/order/track-260");
 assert.equal(result.body.checkout.creditUnits,5000);
 assert.equal(checkoutCalls,1);
 const replay=await billing.handle(request);
 assert.equal(replay.status,200);
 assert.equal(replay.body.checkout.idempotentReplay,true);
 assert.equal(checkoutCalls,1);
});

test("in-flight credit-pack reservation replay never creates a duplicate Pesapal order",async()=>{
 const p=providers();let checkoutCalls=0;
 p.pesapal.createCheckout=async()=>{checkoutCalls++;throw new Error("A duplicate provider order must not be attempted");};
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:null,
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))
   return json({...reserved,idempotentReplay:true});
  if(target.pathname.endsWith("/payment_transactions"))return json([payment]);
  throw new Error("Unexpected database request "+url);
 }});
 const result=await billing.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-inflight-0001",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_CHECKOUT_IN_PROGRESS");
 assert.equal(checkoutCalls,0,"a replay without a persisted checkout must not create another provider order");
});

test("successful credit-pack reservation replay does not create another checkout",async()=>{
 const p=providers();
 const completedBilling=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))
   return json({...reserved,status:"successful",idempotentReplay:true});
  throw new Error("Unexpected database request "+url);
 }});
 const completed=await completedBilling.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0002",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(completed.status,200);
 assert.equal(completed.body.checkout.status,"successful");
 assert.equal(completed.body.checkout.checkoutUrl,null);
});

test("Pesapal IPN verifies reference, tracking ID, amount and currency before credit finalization",async()=>{
 const calls=[];
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))return json({status:"successful",creditUnits:5000,creditGrantInserted:true});
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handlePesapalIpn({OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-260",OrderMerchantReference:reserved.txRef});
 assert.equal(result.status,200);
 assert.equal(result.body.result.paymentPurpose,"credit_pack_purchase");
 const finalize=calls.find(call=>call.path.endsWith("/rpc/finalize_credit_pack_purchase"));
 assert.ok(finalize);
 assert.equal(finalize.body.p_provider_transaction_id,"track-260");
 assert.deepEqual(finalize.body.p_provider_payload,{status:"succeeded",amount_minor:15000,currency:"UGX",
  reference:reserved.txRef,confirmation_code:"confirm-260",payment_method:"MTN"});
});

test("Pesapal IPN tracking mismatch is rejected before any credit grant",async()=>{
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const calls=[];
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;calls.push(target.pathname);
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))throw new Error("Mismatch must never finalize.");
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers({verifiedTrackingId:"different-track"}),fetchImpl});
 const result=await billing.handlePesapalIpn({OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-260",OrderMerchantReference:reserved.txRef});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_PAYMENT_MISMATCH");
 assert.equal(calls.some(path=>path.endsWith("/rpc/finalize_credit_pack_purchase")),false);
});
import test from "node:test";
import assert from "node:assert/strict";
import {createProviderSubscriptionBilling} from "../provider-subscription-billing.mjs";

const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
const owner="11111111-1111-4111-8111-111111111111";
const paymentId="22222222-2222-4222-8222-222222222222";
const reserved={paymentId,txRef:"EVC-batch260-credit-pack",amountMinor:15000,currency:"UGX",creditUnits:5000,status:"pending",idempotentReplay:false};
const env={
  supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",
  paddleReturnUrl:"https://executive-visuals.example/billing/return",
  pesapalCallbackUrl:"https://executive-visuals.example/billing/return",
  pesapalNotificationId:"ipn-test"
};

function providers({verifiedTrackingId="track-260"}={}){
 return {
  paddle:{createCheckout:async()=>({}),verifyWebhook:()=>({})},
  pesapal:{
   createCheckout:async input=>({provider:"pesapal",trackingId:"track-260",merchantReference:input.reference,
    checkoutUrl:"https://pay.pesapal.com/order/track-260",status:"pending"}),
   handleNotification:async(query,expected)=>({provider:"pesapal",trackingId:verifiedTrackingId,
    merchantReference:reserved.txRef,amount:15000,currency:"UGX",confirmationCode:"confirm-260",paymentMethod:"MTN"})
  }
 };
}

test("active server-priced credit packs are listed without exposing inactive products",async()=>{
 const fetchImpl=async(url)=>{
  const target=new URL(url);
  assert.ok(target.pathname.endsWith("/billing_products"));
  assert.match(target.search,/active=eq.true/);
  return json([
   {product_code:"creator-pack-01",name:"Creator Pack",description:"5000 credits",product_type:"credit_pack",amount_minor:"15000",currency:"UGX",credit_units:"5000"},
   {product_code:"oversized-pack",name:"Oversized",description:"",product_type:"credit_pack",amount_minor:"1000000000001",currency:"UGX",credit_units:"5000"}
  ]);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handle({method:"GET",path:"/api/billing/products",ownerId:owner});
 assert.equal(result.status,200);
 assert.equal(result.body.products.length,1);
 assert.equal(result.body.products[0].amount_minor,15000);
 assert.equal(result.body.products[0].credit_units,5000);
});

test("credit-pack catalogue administration is restricted to platform administrators",async()=>{
 let databaseCalls=0;
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async()=>{databaseCalls++;return json([]);}});
 const result=await billing.handle({method:"GET",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:false});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"ADMIN_REQUIRED");
 assert.equal(databaseCalls,0);
});

test("owner can create an inactive UGX credit pack and explicitly publish it",async()=>{
 const calls=[];
 let product={product_code:"studio-pack-01",name:"Studio Pack",description:"Test pack",
  product_type:"credit_pack",amount_minor:25000,currency:"UGX",credit_units:10000,active:false};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(method==="POST"&&target.pathname.endsWith("/billing_products")){
   product={...JSON.parse(options.body),created_at:"2026-12-13T00:00:00Z",updated_at:"2026-12-13T00:00:00Z"};
   return json([product],201);
  }
  if(method==="PATCH"&&target.pathname.endsWith("/billing_products")){
   product={...product,...JSON.parse(options.body)};
   return json([product]);
  }
  throw new Error("Unexpected catalogue request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const created=await billing.handle({method:"POST",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true,
  body:{productCode:"studio-pack-01",name:"Studio Pack",description:"Test pack",amountMinor:25000,creditUnits:10000,active:true}});
 assert.equal(created.status,201);
 assert.equal(created.body.product.active,false,"creation must never publish a pack");
 assert.equal(calls[0].body.active,false);
 const unconfirmed=await billing.handle({method:"PATCH",path:"/api/admin/billing/credit-packs/studio-pack-01",ownerId:owner,isAdmin:true,
  body:{active:true}});
 assert.equal(unconfirmed.status,400);
 assert.equal(unconfirmed.body.error.code,"CREDIT_PACK_PUBLISH_CONFIRMATION_REQUIRED");
 const published=await billing.handle({method:"PATCH",path:"/api/admin/billing/credit-packs/studio-pack-01",ownerId:owner,isAdmin:true,
  body:{active:true,confirmPublish:true}});
 assert.equal(published.status,200);
 assert.equal(published.body.product.active,true);
 assert.equal(calls.length,2,"unconfirmed publication must not reach the database");
 assert.equal(calls[1].method,"PATCH");
 assert.equal(calls[1].body.active,true);
});

test("credit-pack catalogue rejects unsafe price and credit quantities before database writes",async()=>{
 let calls=0;
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async()=>{calls++;return json([]);}});
 const result=await billing.handle({method:"POST",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true,
  body:{productCode:"bad-pack-01",name:"Bad Pack",description:"",amountMinor:1000000000001,creditUnits:5000}});
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"CREDIT_PACK_AMOUNT_INVALID");
 assert.equal(calls,0);
});

test("admin catalogue can list inactive and active products without publishing changes",async()=>{
 const products=[{product_code:"draft-pack-01",name:"Draft Pack",amount_minor:10000,currency:"UGX",credit_units:1000,active:false}];
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl:async(url,options)=>{
  assert.equal(options.method,"GET");
  assert.equal(new URL(url).searchParams.has("active"),false,"admin list must include inactive products");
  return json(products);
 }});
 const result=await billing.handle({method:"GET",path:"/api/admin/billing/credit-packs",ownerId:owner,isAdmin:true});
 assert.equal(result.status,200);
 assert.equal(result.body.products[0].active,false);
});

test("Pesapal credit-pack checkout reserves server price and reuses the same hosted checkout on replay",async()=>{
 const calls=[];let payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:null,
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 let checkoutCalls=0;
 const p=providers();
 p.pesapal.createCheckout=async input=>{checkoutCalls++;assert.equal(input.amount,15000);assert.equal(input.currency,"UGX");
  assert.equal(input.reference,reserved.txRef);return {provider:"pesapal",trackingId:"track-260",
   merchantReference:reserved.txRef,checkoutUrl:"https://pay.pesapal.com/order/track-260",status:"pending"};};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))return json(reserved);
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/payment_transactions")&&method==="PATCH"){
   payment={...payment,provider_transaction_id:"track-260",metadata:{...payment.metadata,
    provider_checkout_id:"track-260",provider_checkout_url:"https://pay.pesapal.com/order/track-260"}};
   return new Response(null,{status:204});
  }
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl});
 const request={method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0001",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}};
 const result=await billing.handle(request);
 assert.equal(result.status,202);
 assert.equal(result.body.checkout.checkoutUrl,"https://pay.pesapal.com/order/track-260");
 assert.equal(result.body.checkout.creditUnits,5000);
 assert.equal(checkoutCalls,1);
 const replay=await billing.handle(request);
 assert.equal(replay.status,200);
 assert.equal(replay.body.checkout.idempotentReplay,true);
 assert.equal(checkoutCalls,1);
});

test("in-flight credit-pack reservation replay never creates a duplicate Pesapal order",async()=>{
 const p=providers();let checkoutCalls=0;
 p.pesapal.createCheckout=async()=>{checkoutCalls++;throw new Error("A duplicate provider order must not be attempted");};
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:null,
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))
   return json({...reserved,idempotentReplay:true});
  if(target.pathname.endsWith("/payment_transactions"))return json([payment]);
  throw new Error("Unexpected database request "+url);
 }});
 const result=await billing.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-inflight-0001",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_CHECKOUT_IN_PROGRESS");
 assert.equal(checkoutCalls,0,"a replay without a persisted checkout must not create another provider order");
});


test("a fresh browser key reuses the owner's existing pending Pesapal checkout instead of creating a second charge",async()=>{
 let checkoutCalls=0;const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000,
   provider_checkout_url:"https://pay.pesapal.com/order/track-260"}};
 const p=providers();p.pesapal.createCheckout=async()=>{checkoutCalls++;throw new Error("must reuse existing checkout");};
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))return json({...reserved,idempotentReplay:true,
   productCode:"creator-pack-01",customerEmail:"buyer@example.com",pendingConflict:false});
  if(target.pathname.endsWith("/payment_transactions"))return json([payment]);
  throw new Error("Unexpected request "+target.pathname);
 }});
 const result=await billing.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-new-browser-key-270",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(result.status,200);
 assert.equal(result.body.checkout.idempotentReplay,true);
 assert.equal(result.body.checkout.checkoutUrl,"https://pay.pesapal.com/order/track-260");
 assert.equal(checkoutCalls,0);
});

test("a different credit pack cannot start while another pack purchase is pending",async()=>{
 let providerCalls=0,databaseReads=0;
 const p=providers();p.pesapal.createCheckout=async()=>{providerCalls++;throw new Error("must not create a second order");};
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  databaseReads++;const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))return json({...reserved,idempotentReplay:true,
   productCode:"creator-pack-01",customerEmail:"buyer@example.com",pendingConflict:true});
  throw new Error("Pending conflict should stop before payment lookup: "+target.pathname);
 }});
 const result=await billing.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-different-key-270",
  body:{provider:"pesapal",productCode:"studio-pack-02",email:"buyer@example.com",
   firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_PAYMENT_ALREADY_PENDING");
 assert.equal(databaseReads,1);
 assert.equal(providerCalls,0);
});

test("credit top-up UI retains the same idempotency key for an identical retry",async()=>{
 const {readFile}=await import("node:fs/promises");
 const {fileURLToPath}=await import("node:url");
 const {dirname,resolve}=await import("node:path");
 const source=await readFile(resolve(dirname(fileURLToPath(import.meta.url)),"../../src/platform/app.ts"),"utf8");
 assert.match(source,/topupAttemptKey:string\|null/);
 assert.match(source,/topupAttemptFingerprint:string\|null/);
 assert.match(source,/billingState\.topupAttemptFingerprint===fingerprint\?billingState\.topupAttemptKey:crypto\.randomUUID\(\)/);
 assert.match(source,/"idempotency-key":idempotencyKey/);
 assert.match(source,/billingState\.topupSubmitting\|\|!f\.reportValidity\(\)/);
});

test("successful credit-pack reservation replay does not create another checkout",async()=>{
 const p=providers();
 const completedBilling=createProviderSubscriptionBilling({...env,providers:p,fetchImpl:async(url)=>{
  const target=new URL(url);
  if(target.pathname.endsWith("/rpc/reserve_credit_pack_purchase"))
   return json({...reserved,status:"successful",idempotentReplay:true});
  throw new Error("Unexpected database request "+url);
 }});
 const completed=await completedBilling.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0002",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 assert.equal(completed.status,200);
 assert.equal(completed.body.checkout.status,"successful");
 assert.equal(completed.body.checkout.checkoutUrl,null);
});

test("Pesapal IPN verifies reference, tracking ID, amount and currency before credit finalization",async()=>{
 const calls=[];
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;
  calls.push({method,path:target.pathname,body:options.body?JSON.parse(options.body):null});
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))return json({status:"successful",creditUnits:5000,creditGrantInserted:true});
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handlePesapalIpn({OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-260",OrderMerchantReference:reserved.txRef});
 assert.equal(result.status,200);
 assert.equal(result.body.result.paymentPurpose,"credit_pack_purchase");
 const finalize=calls.find(call=>call.path.endsWith("/rpc/finalize_credit_pack_purchase"));
 assert.ok(finalize);
 assert.equal(finalize.body.p_provider_transaction_id,"track-260");
 assert.deepEqual(finalize.body.p_provider_payload,{status:"succeeded",amount_minor:15000,currency:"UGX",
  reference:reserved.txRef,confirmation_code:"confirm-260",payment_method:"MTN"});
});

test("Pesapal IPN tracking mismatch is rejected before any credit grant",async()=>{
 const payment={id:paymentId,owner_id:owner,provider:"pesapal",provider_transaction_id:"track-260",
  tx_ref:reserved.txRef,amount_minor:15000,currency:"UGX",status:"pending",
  metadata:{payment_purpose:"credit_pack_purchase",product_code:"creator-pack-01",credit_units:5000}};
 const calls=[];
 const fetchImpl=async(url,options)=>{
  const target=new URL(url),method=options.method;calls.push(target.pathname);
  if(target.pathname.endsWith("/payment_transactions")&&method==="GET")return json([payment]);
  if(target.pathname.endsWith("/rpc/finalize_credit_pack_purchase"))throw new Error("Mismatch must never finalize.");
  throw new Error("Unexpected database request "+method+" "+target.pathname);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers({verifiedTrackingId:"different-track"}),fetchImpl});
 const result=await billing.handlePesapalIpn({OrderNotificationType:"IPNCHANGE",OrderTrackingId:"track-260",OrderMerchantReference:reserved.txRef});
 assert.equal(result.status,409);
 assert.equal(result.body.error.code,"CREDIT_PACK_PAYMENT_MISMATCH");
 assert.equal(calls.some(path=>path.endsWith("/rpc/finalize_credit_pack_purchase")),false);
});
