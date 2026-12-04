import test from "node:test";
import assert from "node:assert/strict";
import {buildBrandDirectedVideoPrompt,hasBrandVisualDirection} from "../../src/core/brand-video-prompt.ts";

test("brand direction is opt-in prompt guidance built from a saved visual identity",()=>{
 const kit={name:"Northstar",visualStyle:"Natural light, confident framing",colors:{primary:"#112233",secondary:"#445566",accent:"#AABBCC",background:"#FFFFFF"}};
 assert.equal(hasBrandVisualDirection(kit),true);
 const prompt=buildBrandDirectedVideoPrompt("A founder walks into a bright studio.",kit);
 assert.match(prompt,/A founder walks into a bright studio/);
 assert.match(prompt,/Brand identity: Northstar/);
 assert.match(prompt,/Natural light, confident framing/);
 assert.match(prompt,/Primary #112233, Secondary #445566, Accent #AABBCC, Background #FFFFFF/);
 assert.match(prompt,/Do not invent logos/);
});

test("brand prompt excludes legal copy, prohibited claims and voice-only fields",()=>{
 const prompt=buildBrandDirectedVideoPrompt("Show the product on a table.",{
  name:"Studio",visualStyle:"Minimal editorial",voice:"Funny and casual",
  legalFooter:"Terms apply",prohibitedTerms:["guaranteed results"],
  colors:{primary:"#112233"}
 });
 assert.doesNotMatch(prompt,/Terms apply|guaranteed results|Funny and casual/);
});

test("invalid colors and empty kits never become invented visual constraints",()=>{
 assert.equal(hasBrandVisualDirection({name:"",visualStyle:"",colors:{primary:"not-a-color"}}),false);
 assert.equal(buildBrandDirectedVideoPrompt("A quiet forest.",{name:"",visualStyle:"",colors:{primary:"not-a-color"}}),"A quiet forest.");
});

test("prompt and brand fields are bounded and control characters are normalized",()=>{
 const prompt=buildBrandDirectedVideoPrompt("  A\nquiet forest.  ",{
  name:"Northstar\nCampaign",
  visualStyle:"  " + "cinematic ".repeat(100),
  colors:{accent:"#abcdef"}
 });
 assert.match(prompt,/A quiet forest/);
 assert.match(prompt,/Brand identity: Northstar Campaign/);
 assert.ok(prompt.length<1600);
 assert.throws(()=>buildBrandDirectedVideoPrompt("  ",{name:"Northstar"}),/prompt is required/i);
});


test("brand composition fails clearly instead of exceeding the provider prompt contract",()=>{
 const kit={name:"Northstar",visualStyle:"Premium cinematic",colors:{primary:"#112233"}};
 assert.throws(()=>buildBrandDirectedVideoPrompt("x".repeat(12001),kit),/12,000 characters/i);
 assert.throws(()=>buildBrandDirectedVideoPrompt("x".repeat(11500),kit),/exceeds 12,000 characters/i);
});
