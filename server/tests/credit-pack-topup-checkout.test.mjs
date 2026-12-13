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
   {product_code:"inactive-pack",name:"Inactive",description:"",product_type:"credit_pack",amount_minor:"10000",currency:"UGX",credit_units:"3000"}
  ]);
 };
 const billing=createProviderSubscriptionBilling({...env,providers:providers(),fetchImpl});
 const result=await billing.handle({method:"GET",path:"/api/billing/products",ownerId:owner});
 assert.equal(result.status,200);
 assert.equal(result.body.products.length,2);
 assert.equal(result.body.products[0].amount_minor,15000);
 assert.equal(result.body.products[0].credit_units,5000);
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

test("successful credit-pack reservation replay does not create another checkout",async()=>{
 const fetchImpl=async(url)=>{throw new Error("A completed reservation replay must not access the database again: "+url);};
 const p=providers();
 const billing=createProviderSubscriptionBilling({...env,providers:p,fetchImpl});
 const original=await billing.handle({method:"POST",path:"/api/billing/credits/topup-checkout",ownerId:owner,
  idempotencyKey:"credit-pack-checkout-260-0002",
  body:{provider:"pesapal",productCode:"creator-pack-01",email:"buyer@example.com",firstName:"Test",lastName:"Buyer",phone:"+256700000000"}});
 // Replace only the reservation RPC response by a fetch implementation for the completed replay.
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
 assert.equal(original.status,502);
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
