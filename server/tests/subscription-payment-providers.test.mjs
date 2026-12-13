import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {createPaddleSubscriptionProvider,createPesapalSubscriptionProvider,createSubscriptionPaymentProviders} from "../subscription-payment-providers.mjs";

const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
const owner="11111111-1111-4111-8111-111111111111";
const now=()=>Date.parse("2026-11-14T10:00:00Z");

test("Paddle checkout uses a server-mapped price and returns hosted checkout only",async()=>{
  let request;
  const provider=createPaddleSubscriptionProvider({
    apiKey:"sandbox-key",webhookSecret:"webhook-secret",priceIds:{creator:"pri_01creator123"},
    now,fetchImpl:async(url,options)=>{request={url:String(url),options,body:JSON.parse(options.body)};return json({data:{id:"txn_123",status:"draft",checkout:{url:"https://checkout.paddle.com/txn_123"}}});}
  });
  const result=await provider.createCheckout({planCode:"creator",ownerId:owner,email:"buyer@example.com",returnUrl:"https://executive-visuals.onrender.com/billing/return",paymentId:"payment-123",reference:"EVS-order-123"});
  assert.equal(result.checkoutUrl,"https://checkout.paddle.com/txn_123");
  assert.equal(result.transactionId,"txn_123");
  assert.equal(request.url,"https://sandbox-api.paddle.com/transactions");
  assert.equal(request.options.headers.authorization,"Bearer sandbox-key");
  assert.deepEqual(request.body.items,[{price_id:"pri_01creator123",quantity:1}]);
  assert.deepEqual(request.body.custom_data,{owner_id:owner,plan_code:"creator",payment_id:"payment-123",reference:"EVS-order-123",product:"executive_visuals"});
});

test("Paddle checkout rejects client-controlled price IDs and invalid return URLs",async()=>{
  const provider=createPaddleSubscriptionProvider({apiKey:"x",priceIds:{creator:"pri_valid"},fetchImpl:async()=>{throw new Error("must not call");}});
  await assert.rejects(()=>provider.createCheckout({planCode:"missing",ownerId:owner,email:"buyer@example.com"}),{code:"PADDLE_CHECKOUT_INPUT_INVALID"});
  await assert.rejects(()=>provider.createCheckout({planCode:"creator",ownerId:owner,email:"buyer@example.com",returnUrl:"http://attacker.example/"}),{code:"PADDLE_RETURN_URL_INVALID"});
});

test("Paddle checkout verifies server-reserved price amount, currency and billing interval",async()=>{
  const calls=[];
  const provider=createPaddleSubscriptionProvider({
    apiKey:"sandbox-key",priceIds:{creator:"pri_01creator123"},
    fetchImpl:async(url,options)=>{
      calls.push({url:String(url),options});
      if(String(url).endsWith("/prices/pri_01creator123"))return json({data:{
        id:"pri_01creator123",status:"active",unit_price:{amount:"5000",currency_code:"USD"},
        billing_cycle:{interval:"month",frequency:1}
      }});
      if(String(url).endsWith("/transactions"))return json({data:{id:"txn_123",status:"draft",checkout:{url:"https://checkout.paddle.com/txn_123"}}});
      throw new Error("unexpected request "+url);
    }
  });
  const result=await provider.createCheckout({planCode:"creator",ownerId:owner,email:"buyer@example.com",
    paymentId:"payment-123",reference:"EVS-order-123",priceId:"pri_01creator123",
    expectedPrice:{amountMinor:5000,currency:"USD",billingInterval:"monthly"}});
  assert.equal(result.checkoutUrl,"https://checkout.paddle.com/txn_123");
  assert.ok(calls[0].url.endsWith("/prices/pri_01creator123"));
  assert.ok(calls[1].url.endsWith("/transactions"));
});

test("Paddle checkout rejects a provider price that differs from the reserved ledger amount",async()=>{
  let transactionCalled=false;
  const provider=createPaddleSubscriptionProvider({
    apiKey:"sandbox-key",priceIds:{creator:"pri_01creator123"},
    fetchImpl:async(url)=>String(url).endsWith("/prices/pri_01creator123")?json({data:{
      id:"pri_01creator123",status:"active",unit_price:{amount:"6000",currency_code:"USD"},
      billing_cycle:{interval:"month",frequency:1}
    }}):(transactionCalled=true,json({data:{id:"txn",checkout:{url:"https://checkout.example"}}}))
  });
  await assert.rejects(()=>provider.createCheckout({planCode:"creator",ownerId:owner,email:"buyer@example.com",
    priceId:"pri_01creator123",expectedPrice:{amountMinor:5000,currency:"USD",billingInterval:"monthly"}}),
    {code:"PADDLE_PRICE_CONFIGURATION_MISMATCH"});
  assert.equal(transactionCalled,false);
});

test("Paddle customer portal creates short-lived owner subscription management links",async()=>{
  const customerId="ctm_01abcdefghijklmnopqrstuvwx",subscriptionId="sub_01abcdefghijklmnopqrstuvwx";
  let request;
  const provider=createPaddleSubscriptionProvider({
    apiKey:"sandbox-key",fetchImpl:async(url,options)=>{
      request={url:String(url),options,body:JSON.parse(options.body)};
      return json({data:{urls:{general:{overview:"https://customer-portal.paddle.com/overview?token=abc"},
        subscriptions:[{id:subscriptionId,view_subscription:"https://customer-portal.paddle.com/subscription?token=abc",
          cancel_subscription:"https://customer-portal.paddle.com/cancel?token=abc",
          update_subscription_payment_method:"https://customer-portal.paddle.com/payment?token=abc"}]}}},201);
    }
  });
  const result=await provider.createCustomerPortalSession({customerId,subscriptionId});
  assert.equal(request.url,"https://sandbox-api.paddle.com/customers/"+customerId+"/portal-sessions");
  assert.deepEqual(request.body,{subscription_ids:[subscriptionId]});
  assert.equal(result.portalUrl,"https://customer-portal.paddle.com/subscription?token=abc");
  assert.equal(result.cancelUrl,"https://customer-portal.paddle.com/cancel?token=abc");
});

test("Paddle webhook verifies raw-body HMAC and normalizes subscription activation",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000);
  const raw=Buffer.from(JSON.stringify({event_id:"evt_1",event_type:"subscription.activated",occurred_at:"2026-11-14T10:00:00Z",data:{
    id:"sub_1",customer_id:"ctm_1",status:"active",custom_data:{owner_id:owner,plan_code:"creator"},
    current_billing_period:{starts_at:"2026-11-14T00:00:00Z",ends_at:"2026-12-14T00:00:00Z"}
  }}));
  const signature=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
  const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,priceIds:{},now,fetchImpl:async()=>json({})});
  const event=provider.verifyWebhook(raw,"ts="+timestamp+";h1="+signature);
  assert.equal(event.provider,"paddle");
  assert.equal(event.eventId,"evt_1");
  assert.equal(event.ownerId,owner);
  assert.equal(event.providerSubscriptionId,"sub_1");
  assert.equal(event.status,"active");
  assert.equal(event.periodEnd,"2026-12-14T00:00:00Z");
});

test("Paddle transaction normalization uses the reserved subtotal, not tax-inclusive total",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000);
  const event={event_id:"evt_01abcdefghijklmnopqrstuvwx",event_type:"transaction.completed",occurred_at:"2026-11-14T10:00:00Z",data:{
    id:"txn_01abcdefghijklmnopqrstuvwx",status:"completed",customer_id:"ctm_01abcdefghijklmnopqrstuvwx",
    subscription_id:"sub_01abcdefghijklmnopqrstuvwx",currency_code:"USD",origin:"web",
    custom_data:{owner_id:owner,plan_code:"creator",payment_id:"payment-123",reference:"EVS-order-123"},
    items:[{price:{id:"pri_01creator123"}}],
    details:{totals:{subtotal:"5000",discount:"0",tax:"500",grand_total:"5500"},
      line_items:[{price_id:"pri_01creator123"}]}
  }};
  const raw=Buffer.from(JSON.stringify(event));
  const signature=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
  const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,now,fetchImpl:async()=>json({})});
  const normalized=provider.verifyWebhook(raw,"ts="+timestamp+";h1="+signature);
  assert.equal(normalized.amountMinor,5000);
  assert.equal(normalized.totalPaidMinor,5500);
  assert.equal(normalized.discountMinor,0);
  assert.equal(normalized.providerPriceId,"pri_01creator123");
  assert.equal(normalized.origin,"web");
});

test("Paddle adjustment webhook normalizes refund and chargeback evidence without treating it as a payment",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000);
  const event={event_id:"evt_01adjustmentabcdefghijkl",event_type:"adjustment.created",occurred_at:"2026-11-14T10:00:00Z",data:{
    id:"adj_01adjustmentabcdefghijkl",action:"chargeback",status:"pending_approval",type:"partial",
    reason:"customer dispute",created_at:"2026-11-14T09:59:00Z",updated_at:"2026-11-14T10:01:00Z",credit_applied_to_balance:false,
    customer_id:"ctm_01customerabcdefghijklmnop",transaction_id:"txn_01transactionabcdefghijkl",subscription_id:"sub_01subscriptionabcdefghijk",
    currency_code:"USD",totals:{total:"5000",subtotal:"4500",tax:"500",fee:"100",retained_fee:"20",earnings:"4400",currency_code:"USD"},
    payout_totals:{total:"5000",subtotal:"4500",tax:"500",fee:"100",retained_fee:"20",earnings:"4400",currency_code:"USD",
      chargeback_fee:{amount:"150",original:{amount:"150",currency_code:"USD"}}},
    tax_rates_used:[{tax_rate:"0.1111",totals:{subtotal:"4500",tax:"500",total:"5000"}}],
    items:[{id:"adjitm_01adjustmentabcdefghijkl",item_id:"txnitm_01transactionabcdefghijkl",type:"partial",amount:"5000",
      totals:{subtotal:"4500",tax:"500",total:"5000"},proration:{rate:"0.5",billing_period:{starts_at:"2026-11-01T00:00:00Z",ends_at:"2026-12-01T00:00:00Z"}}}]
  }};
  const raw=Buffer.from(JSON.stringify(event));
  const signature=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
  const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,now,fetchImpl:async()=>json({})});
  const normalized=provider.verifyWebhook(raw,"ts="+timestamp+";h1="+signature);
  assert.equal(normalized.ignored,false);
  assert.equal(normalized.eventType,"adjustment.created");
  assert.equal(normalized.adjustmentId,event.data.id);
  assert.equal(normalized.adjustmentAction,"chargeback");
  assert.equal(normalized.adjustmentStatus,"pending_approval");
  assert.equal(normalized.providerTransactionId,event.data.transaction_id);
  assert.equal(normalized.providerSubscriptionId,event.data.subscription_id);
  assert.equal(normalized.adjustmentAmount,"5000");
  assert.equal(normalized.adjustmentSubtotal,"4500");
  assert.equal(normalized.adjustmentTax,"500");
  assert.equal(normalized.adjustmentFee,"100");
  assert.equal(normalized.adjustmentEarnings,"4400");
  assert.equal(normalized.adjustmentRetainedFee,"20");
  assert.equal(normalized.adjustmentTotalsCurrency,"USD");
  assert.equal(normalized.adjustmentPayoutTotals.earnings,"4400");
  assert.equal(normalized.adjustmentChargebackFee.originalCurrency,"USD");
  assert.equal(normalized.adjustmentTaxRates[0].rate,"0.1111");
  assert.equal(normalized.adjustmentCreatedAt,"2026-11-14T09:59:00Z");
  assert.equal(normalized.adjustmentCustomerId,"ctm_01customerabcdefghijklmnop");
  assert.equal(normalized.adjustmentItems[0].proration.rate,"0.5");
  assert.equal(normalized.adjustmentType,"partial");
  assert.equal(normalized.adjustmentReason,"customer dispute");
  assert.equal(normalized.adjustmentCreditAppliedToBalance,false);
  assert.equal(normalized.adjustmentItems[0].transactionItemId,"txnitm_01transactionabcdefghijkl");
  assert.equal(normalized.adjustmentItems[0].total,"5000");
  assert.equal(normalized.adjustmentCurrency,"USD");
});

test("Paddle adjustment.updated normalizes approved refunds and chargeback reversals as adjustment evidence",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000);
  for(const [action,status] of [["refund","approved"],["chargeback_reverse","reversed"],["chargeback_warning_reverse","reversed"],["credit_reverse","reversed"]]){
    const event={event_id:"evt_01adjustmentupdatedabcdefghijkl",event_type:"adjustment.updated",occurred_at:"2026-11-14T11:00:00Z",data:{
      id:"adj_01adjustmentupdatedabcdefgh",action,status,transaction_id:"txn_01transactionabcdefghijkl",
      subscription_id:"sub_01subscriptionabcdefghijk",currency_code:"USD",totals:{total:"2500"}
    }};
    const raw=Buffer.from(JSON.stringify(event));
    const signature=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
    const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,now,fetchImpl:async()=>json({})});
    const normalized=provider.verifyWebhook(raw,"ts="+timestamp+";h1="+signature);
    assert.equal(normalized.eventType,"adjustment.updated");
    assert.equal(normalized.adjustmentAction,action);
    assert.equal(normalized.adjustmentStatus,status);
    assert.equal(normalized.adjustmentCreditAppliedToBalance,null);
    assert.equal(normalized.adjustmentTaxRates,null);
    assert.equal(normalized.adjustmentId,event.data.id);
    assert.equal(normalized.providerTransactionId,event.data.transaction_id);
    assert.equal(normalized.adjustmentAmount,"2500");
  }
});

test("Paddle webhook rejects tampered and stale signatures",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000),raw=Buffer.from('{"event_id":"evt","event_type":"subscription.activated","data":{}}');
  const valid=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
  const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,now,fetchImpl:async()=>json({})});
  assert.throws(()=>provider.verifyWebhook(Buffer.from(raw.toString()+" "), "ts="+timestamp+";h1="+valid),{code:"PADDLE_WEBHOOK_SIGNATURE_INVALID"});
  assert.throws(()=>provider.verifyWebhook(raw,"ts="+(timestamp-6)+";h1="+valid),{code:"PADDLE_WEBHOOK_SIGNATURE_INVALID"});
});


test("Paddle webhook rejects future-dated signatures even inside the replay tolerance",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000)+1,raw=Buffer.from('{"event_id":"evt-future","event_type":"subscription.activated","data":{}}');
  const signature=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
  const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,now,fetchImpl:async()=>json({})});
  assert.throws(()=>provider.verifyWebhook(raw,"ts="+timestamp+";h1="+signature),{code:"PADDLE_WEBHOOK_SIGNATURE_INVALID"});
});

test("Paddle webhook accepts any valid h1 during endpoint secret rotation",()=>{
  const secret="paddle-secret",timestamp=Math.floor(now()/1000),raw=Buffer.from('{"event_id":"evt-rotation","event_type":"subscription.activated","data":{}}');
  const valid=createHmac("sha256",secret).update(String(timestamp)+":").update(raw).digest("hex");
  const provider=createPaddleSubscriptionProvider({apiKey:"x",webhookSecret:secret,now,fetchImpl:async()=>json({})});
  const event=provider.verifyWebhook(raw,"ts="+timestamp+";h1="+"0".repeat(64)+";h1="+valid);
  assert.equal(event.eventId,"evt-rotation");
});

test("Paddle live API is fail-closed without explicit opt-in",()=>{
  assert.throws(()=>createPaddleSubscriptionProvider({apiKey:"x",baseUrl:"https://api.paddle.com",allowLive:false}),{code:"PADDLE_LIVE_DISABLED"});
});

test("Pesapal authenticates, registers IPN and creates a hosted recurring card order",async()=>{
  const calls=[];
  const provider=createPesapalSubscriptionProvider({
    consumerKey:"key",consumerSecret:"secret",now,
    fetchImpl:async(url,options)=>{
      calls.push({url:String(url),options,body:options.body?JSON.parse(options.body):null});
      if(String(url).endsWith("/api/Auth/RequestToken"))return json({token:"pesapal-token"});
      if(String(url).endsWith("/api/URLSetup/RegisterIPN"))return json({ipn_id:"ipn-1",url:"https://app.example/api/webhooks/pesapal"});
      if(String(url).endsWith("/api/Transactions/SubmitOrderRequest"))return json({order_tracking_id:"track-1",redirect_url:"https://pay.pesapal.com/order/1"});
      throw new Error("unexpected request "+url);
    }
  });
  const ipn=await provider.registerIpn("https://app.example/api/webhooks/pesapal");
  assert.equal(ipn.notificationId,"ipn-1");
  const checkout=await provider.createCheckout({
    reference:"EVS-order-1",description:"Executive Visuals Creator",amount:25000,currency:"UGX",
    email:"buyer@example.com",firstName:"Test",lastName:"Buyer",phone:"256771234567",
    callbackUrl:"https://app.example/billing/return",notificationId:ipn.notificationId,
    subscriptionDetails:{startDate:"14-11-2026",endDate:"14-11-2027",frequency:"MONTHLY"}
  });
  assert.equal(checkout.trackingId,"track-1");
  const order=calls.find(x=>x.url.endsWith("/api/Transactions/SubmitOrderRequest"));
  assert.equal(order.options.headers.authorization,"Bearer pesapal-token");
  assert.deepEqual(order.body.subscription_details,{start_date:"14-11-2026",end_date:"14-11-2027",frequency:"MONTHLY"});
  assert.equal(order.body.currency,"UGX");
  assert.equal("account_number" in order.body,false);
  assert.equal(calls.filter(x=>x.url.endsWith("/api/Auth/RequestToken")).length,1);
});

test("Pesapal recurring IPN is not trusted until transaction status is fetched and matched",async()=>{
  const calls=[];
  const provider=createPesapalSubscriptionProvider({
    consumerKey:"key",consumerSecret:"secret",now,
    fetchImpl:async(url,options)=>{
      calls.push(String(url));
      if(String(url).endsWith("/api/Auth/RequestToken"))return json({token:"token"});
      if(String(url).includes("/api/Transactions/GetTransactionStatus"))return json({
        merchant_reference:"EVS-order-2",status_code:1,payment_status_description:"Completed",
        amount:25000,currency:"UGX",payment_method:"Visa",confirmation_code:"confirmed",
        subscription_transaction_info:{account_reference:"EVS-order-2",correlation_id:"recurring-123"}
      });
      throw new Error("unexpected request "+url);
    }
  });
  const event=await provider.handleNotification({
    OrderNotificationType:"RECURRING",OrderTrackingId:"track-2",OrderMerchantReference:"EVS-order-2"
  },{expectedAmount:25000,expectedCurrency:"UGX"});
  assert.equal(event.eventType,"recurring.payment.completed");
  assert.equal(event.recurring.correlationId,"recurring-123");
  assert.ok(calls.some(url=>url.includes("GetTransactionStatus")));
});

test("Pesapal rejects mismatched amount, currency and merchant reference",async()=>{
  const provider=createPesapalSubscriptionProvider({
    consumerKey:"key",consumerSecret:"secret",now,
    fetchImpl:async(url)=>String(url).endsWith("/api/Auth/RequestToken")?json({token:"token"}):json({
      merchant_reference:"other-order",status_code:1,payment_status_description:"Completed",amount:10,currency:"USD"
    })
  });
  await assert.rejects(()=>provider.verifyNotification({trackingId:"track",merchantReference:"expected-order",expectedAmount:25000,expectedCurrency:"UGX"}),{code:"PESAPAL_PAYMENT_NOT_VERIFIED"});
});

test("Pesapal live API is fail-closed without explicit opt-in",()=>{
  assert.throws(()=>createPesapalSubscriptionProvider({consumerKey:"x",consumerSecret:"y",baseUrl:"https://pay.pesapal.com/v3",allowLive:false}),{code:"PESAPAL_LIVE_DISABLED"});
});

test("provider registry exposes one normalized Paddle and Pesapal contract",()=>{
  const providers=createSubscriptionPaymentProviders({
    paddle:{apiKey:"p",webhookSecret:"s",priceIds:{},fetchImpl:async()=>json({})},
    pesapal:{consumerKey:"k",consumerSecret:"s",fetchImpl:async()=>json({})}
  });
  assert.equal(providers.paddle.name,"paddle");
  assert.equal(providers.pesapal.name,"pesapal");
  assert.equal(providers.paddle.environment,"sandbox");
  assert.equal(providers.pesapal.environment,"sandbox");
});

test("provider registry constructs a single configured provider without requiring the other provider credentials",()=>{
  const paddleOnly=createSubscriptionPaymentProviders({
    enablePesapal:false,
    paddle:{apiKey:"paddle-key",webhookSecret:"paddle-secret",priceIds:{},fetchImpl:async()=>json({})}
  });
  assert.equal(paddleOnly.paddle.name,"paddle");
  assert.equal(paddleOnly.pesapal,undefined);
  const pesapalOnly=createSubscriptionPaymentProviders({
    enablePaddle:false,
    pesapal:{consumerKey:"pesapal-key",consumerSecret:"pesapal-secret",fetchImpl:async()=>json({})}
  });
  assert.equal(pesapalOnly.pesapal.name,"pesapal");
  assert.equal(pesapalOnly.paddle,undefined);
});

test("Paddle provider response bodies are streamed with a strict 1 MiB cap",async()=>{
  let canceled=false;
  const body=new ReadableStream({
    pull(controller){controller.enqueue(new Uint8Array(1024*1024+1));},
    cancel(){canceled=true;}
  });
  const provider=createPaddleSubscriptionProvider({
    apiKey:"sandbox-key",priceIds:{creator:"pri_01creator123"},
    fetchImpl:async()=>new Response(body,{status:200})
  });
  await assert.rejects(()=>provider.createCheckout({
    planCode:"creator",ownerId:owner,email:"buyer@example.com",
    expectedPrice:{amountMinor:5000,currency:"USD",billingInterval:"monthly"}
  }),{code:"PAYMENT_PROVIDER_RESPONSE_TOO_LARGE"});
  assert.equal(canceled,true);
});
