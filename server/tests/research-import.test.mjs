import test from "node:test";
import assert from "node:assert/strict";
import { extractProductPageProfile, extractResearchContent, resolvePublicHttpsUrl } from "../research-import.mjs";

test("extracts article title, author, date and readable body while stripping scripts and navigation",()=>{
 const html='<html><head><title>Wetland &amp; Water Report</title><meta name="author" content="Research Office"><meta property="article:published_time" content="2026-10-20"></head><body><nav>Navigation should disappear</nav><script>secret()</script><article><h1>Wetland observations</h1><p>'+("Field observations document vegetation change and seasonal water variation. ").repeat(3)+'</p></article></body></html>';
 const result=extractResearchContent(html);
 assert.equal(result.title,"Wetland & Water Report");
 assert.equal(result.author,"Research Office");
 assert.equal(result.publishedAt,"2026-10-20");
 assert.match(result.text,/Wetland observations/);
 assert.doesNotMatch(result.text,/Navigation should disappear|secret\(\)/);
});

test("extracts plain text and decodes common HTML entities",()=>{
 const result=extractResearchContent(("A &amp; B report describes field observations and measured environmental changes. ").repeat(3),"text/plain");
 assert.equal(result.title,"Imported research source");
 assert.match(result.text,/A & B report/);
});

test("rejects insecure schemes, local hosts, private IPs and nonstandard ports",async()=>{
 for(const url of ["http://example.org","file:///etc/passwd","https://localhost/report","https://127.0.0.1/report","https://10.0.0.5/report","https://192.168.1.2/report","https://example.org:8443/report","https://user:pass@example.org/report"]){
  await assert.rejects(resolvePublicHttpsUrl(url),error=>["INVALID_RESEARCH_URL","UNSAFE_RESEARCH_URL"].includes(error.code));
 }
});

test("rejects pages without enough readable text",()=>{
 assert.throws(()=>extractResearchContent("<html><script>short</script></html>"),error=>error.code==="RESEARCH_TEXT_EMPTY");
});

test("extracts a structured product profile from JSON-LD without promoting page copy to approved claims",()=>{
 const html=`<html><head><meta property="og:title" content="Northstar Bottle"><meta property="og:description" content="A reusable bottle for everyday hydration."><meta property="og:image" content="/images/hero.webp"></head><body><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Northstar Insulated Bottle","description":"Reusable bottle with double-wall construction.","sku":"NS-500","brand":{"@type":"Brand","name":"Northstar"},"image":["https://shop.example.test/hero.webp","http://insecure.example.test/photo.jpg"],"offers":{"@type":"Offer","price":"24.95","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script></body></html>`;
 const profile=extractProductPageProfile(html,"text/html","https://shop.example.test/products/northstar");
 assert.equal(profile.name,"Northstar Insulated Bottle");
 assert.equal(profile.brand,"Northstar");
 assert.equal(profile.description,"Reusable bottle with double-wall construction.");
 assert.equal(profile.sku,"NS-500");
 assert.equal(profile.price,24.95);
 assert.equal(profile.currency,"USD");
 assert.deepEqual(profile.images,["https://shop.example.test/hero.webp"]);
 assert.equal(profile.reviewRequired,true);
 assert.deepEqual(profile.approvedClaims,[]);
 assert.equal(profile.rightsReviewRequired,true);
});
test("uses Open Graph fallback when JSON-LD product data is absent",()=>{
 const profile=extractProductPageProfile('<html><head><meta property="og:title" content="Atlas App"><meta property="og:description" content="A planning tool for independent teams."><meta property="og:image" content="https://cdn.example.test/app.webp"></head></html>',"text/html","https://example.test/product");
 assert.equal(profile.name,"Atlas App");
 assert.equal(profile.description,"A planning tool for independent teams.");
 assert.deepEqual(profile.images,["https://cdn.example.test/app.webp"]);
 assert.equal(profile.price,null);
});
test("rejects product pages with no usable product identity or description",()=>{
 assert.throws(()=>extractProductPageProfile("<html><body><p>Welcome</p></body></html>","text/html","https://example.test/"),error=>error.code==="PRODUCT_PROFILE_EMPTY");
});
test("product extraction rejects plain-text and binary content types",()=>{
 assert.throws(()=>extractProductPageProfile("name: item","text/plain","https://example.test/"),error=>error.code==="UNSUPPORTED_PRODUCT_CONTENT");
});

test("product source references redact tokenized query parameters and skip signed image URLs",()=>{
 const html='<html><head><meta property="og:title" content="Safe Product"><meta property="og:description" content="A useful product description for the campaign."><meta property="og:image" content="https://cdn.example.test/image.webp?signature=secret"></head></html>';
 const profile=extractProductPageProfile(html,"text/html","https://shop.example.test/products/item?variant=blue&access_token=secret#details");
 assert.equal(profile.sourceUrl,"https://shop.example.test/products/item?variant=blue");
 assert.deepEqual(profile.images,[]);
});

test("finds nested schema.org product types expressed as full vocabulary URLs",()=>{
 const html='<html><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","mainEntity":{"@type":"https://schema.org/Product","name":"Nested Product","description":"A nested product description with enough detail."}}</script></html>';
 const profile=extractProductPageProfile(html,"text/html","https://shop.example.test/nested");
 assert.equal(profile.name,"Nested Product");
 assert.match(profile.description,/nested product description/);
});
