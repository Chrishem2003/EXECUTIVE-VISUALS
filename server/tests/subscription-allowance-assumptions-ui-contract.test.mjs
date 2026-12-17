import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appPath=new URL("../../src/platform/app.ts",import.meta.url);
const apiPath=new URL("../financial-intelligence-api.mjs",import.meta.url);

test("invoice-backed allowance results display the exact server-returned scenario assumptions",async()=>{
 const [app,api]=await Promise.all([readFile(appPath,"utf8"),readFile(apiPath,"utf8")]);
 assert.match(api,/assumptions:\{periodMonth,targetGrossMarginBps:body\.targetGrossMarginBps,paymentFeeBps:body\.paymentFeeBps/);
 assert.match(api,/paymentFeeVatBps:body\.paymentFeeVatBps\?\?0/);
 assert.match(app,/const assumptions=result\?\.assumptions\|\|\{\}/);
 assert.match(app,/VAT on payment fee '\+bpsLabel\(assumptions\.paymentFeeVatBps\)/);
 assert.match(app,/Applied scenario assumptions/);
 assert.match(app,/fixed payment fee/);
 assert.match(app,/infrastructure reserve/);
});
