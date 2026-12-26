import test from "node:test";
import assert from "node:assert/strict";
import {buildCampaignTrackingLinks,formatCampaignTrackingLinksCsv} from "../../src/core/campaign-tracking-links.ts";
const pack={campaign:{product:"Northstar Water Bottle"},outputs:[{template:{name:"Instagram Reel 9:16",channel:"Instagram"}},{template:{name:"YouTube Short",channel:"YouTube"}}]};
test("creates one distinct UTM link per delivery channel",()=>{const links=buildCampaignTrackingLinks({pack,destinationUrl:"https://brand.example/products/bottle"});assert.equal(links.length,2);const first=new URL(links[0].url);assert.equal(first.searchParams.get("utm_source"),"instagram");assert.equal(first.searchParams.get("utm_medium"),"paid_social");assert.equal(first.searchParams.get("utm_campaign"),"northstar_water_bottle");assert.equal(first.searchParams.get("utm_content"),"instagram_reel_9_16");assert.equal(new URL(links[1].url).searchParams.get("utm_source"),"youtube");});
test("preserves destination query and fragment while replacing stale UTM parameters",()=>{const links=buildCampaignTrackingLinks({pack,destinationUrl:"https://brand.example/shop?ref=homepage&utm_source=old#details",medium:"creator-partnership",campaignName:"Winter Launch"});const url=new URL(links[0].url);assert.equal(url.searchParams.get("ref"),"homepage");assert.equal(url.searchParams.get("utm_source"),"instagram");assert.equal(url.searchParams.get("utm_medium"),"creator_partnership");assert.equal(url.searchParams.get("utm_campaign"),"winter_launch");assert.equal(url.hash,"#details");});
test("supports optional stable campaign IDs",()=>{const links=buildCampaignTrackingLinks({pack,destinationUrl:"https://brand.example",campaignId:"launch-2026-01"});assert.equal(new URL(links[0].url).searchParams.get("utm_id"),"launch-2026-01");});
test("requires HTTPS destinations",()=>{assert.throws(()=>buildCampaignTrackingLinks({pack,destinationUrl:"http://brand.example"}),/HTTPS/);});
test("rejects embedded credentials and local-only hosts",()=>{assert.throws(()=>buildCampaignTrackingLinks({pack,destinationUrl:"https://user:pass@brand.example"}),/credentials/);assert.throws(()=>buildCampaignTrackingLinks({pack,destinationUrl:"https://localhost:3000"}),/public HTTPS/);});
test("rejects missing or malformed campaign deliverables",()=>{assert.throws(()=>buildCampaignTrackingLinks({pack:{campaign:{product:"Bottle"},outputs:[]},destinationUrl:"https://brand.example"}),/between 1 and 40/);assert.throws(()=>buildCampaignTrackingLinks({pack:{campaign:{product:"Bottle"},outputs:[{template:{name:"",channel:"Instagram"}}]},destinationUrl:"https://brand.example"}),/channel and template/);});
test("normalizes accented names and medium",()=>{const links=buildCampaignTrackingLinks({pack,destinationUrl:"https://brand.example",campaignName:"Été & Café 2026",medium:"Paid Social"});assert.equal(new URL(links[0].url).searchParams.get("utm_campaign"),"ete_cafe_2026");assert.equal(new URL(links[0].url).searchParams.get("utm_medium"),"paid_social");});
test("exports escaped CSV and prevents spreadsheet formula injection",()=>{const csv=formatCampaignTrackingLinksCsv([{channel:"=1+1",template:'Reel, "A"',url:"https://brand.example/?utm_source=instagram"}]);assert.ok(csv.includes('"\'=1+1"'));assert.ok(csv.includes('"Reel, ""A"""'));assert.ok(csv.endsWith("\r\n"));});
test("rejects unsafe CSV link collections",()=>{assert.throws(()=>formatCampaignTrackingLinksCsv([]),/Valid campaign tracking links/);assert.throws(()=>formatCampaignTrackingLinksCsv([{channel:"x",template:"x",url:"javascript:alert(1)"}]),/Valid campaign tracking links/);});
test("rejects IP literals, private local suffixes and single-label tracking destinations",()=>{
 for(const destinationUrl of ["https://127.0.0.1/reel","https://[::1]/reel","https://192.168.1.10/reel","https://studio.internal/reel","https://preview.localhost/reel","https://printer/reel"]){
  assert.throws(()=>buildCampaignTrackingLinks({pack,destinationUrl}),/public HTTPS landing-page URL/);
 }
});

test("rejects channel and template identities that collide after UTM normalization",()=>{
 const duplicatePack={campaign:pack.campaign,outputs:[
  {template:{name:"Instagram-Reel",channel:"Instagram"}},
  {template:{name:"Instagram Reel",channel:"Instagram"}}
 ]};
 assert.throws(()=>buildCampaignTrackingLinks({pack:duplicatePack,destinationUrl:"https://brand.example"}),/unique after tracking normalization/);
});

test("CSV export validates public destinations and duplicate identities",()=>{
 assert.throws(()=>formatCampaignTrackingLinksCsv([{channel:"Instagram",template:"Reel",url:"https://localhost/reel"}]),/public HTTPS/);
 assert.throws(()=>formatCampaignTrackingLinksCsv([
  {channel:"Instagram",template:"Reel",url:"https://brand.example/a"},
  {channel:"Instagram",template:"Reel",url:"https://brand.example/b"}
 ]),/duplicate channel\/template/);
});

test("CSV export bounds channel and template metadata",()=>{
 assert.throws(()=>formatCampaignTrackingLinksCsv([{channel:"I".repeat(101),template:"Reel",url:"https://brand.example/reel"}]),/public HTTPS/);
 assert.throws(()=>formatCampaignTrackingLinksCsv([{channel:"Instagram",template:"R".repeat(121),url:"https://brand.example/reel"}]),/public HTTPS/);
});
