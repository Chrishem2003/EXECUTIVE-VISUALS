export type CampaignTrackingOutput={template:{name:string;channel:string}};
export type CampaignTrackingPack={campaign:{product:string};outputs:CampaignTrackingOutput[];createdAt?:string};
export type CampaignTrackingLink={channel:string;template:string;url:string};
export type CampaignTrackingInput={pack:CampaignTrackingPack;destinationUrl:string;medium?:string;campaignName?:string;campaignId?:string};
const slug=(value:string)=>value.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,100)||"campaign";
const clean=(value:unknown,max=120)=>typeof value==="string"?value.trim().slice(0,max):"";
const fail=(message:string)=>Object.assign(new Error(message),{code:"CAMPAIGN_TRACKING_INVALID"});
const csvCell=(value:string)=>{const safe=/^[=+\-@\t\r]/.test(value)?"'"+value:value;return '"'+safe.replace(/"/g,'""')+'"';};
const publicHttpsUrl=(value:unknown):URL|null=>{
 if(typeof value!=="string"||!value.trim()||value.length>2048)return null;
 try{
  const url=new URL(value);
  const hostname=url.hostname.toLowerCase().replace(/\.$/,"");
  const ipLiteral=hostname.startsWith("[")||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
  const localHost=hostname==="localhost"||hostname.endsWith(".localhost")||hostname.endsWith(".local")||
   hostname.endsWith(".internal")||hostname.endsWith(".home.arpa");
  if(url.protocol!=="https:"||url.username||url.password||!hostname.includes(".")||ipLiteral||localHost)return null;
  return url;
 }catch{return null;}
};
const identity=(channel:string,template:string)=>JSON.stringify([slug(channel),slug(template)]);
/** Builds measurement-ready UTM URLs only; it does not collect traffic or conversion events. */
export function buildCampaignTrackingLinks(input:CampaignTrackingInput):CampaignTrackingLink[]{
 if(!input||!input.pack||!input.pack.campaign||!Array.isArray(input.pack.outputs))throw fail("A compiled campaign delivery pack is required.");
 if(input.pack.outputs.length<1||input.pack.outputs.length>40)throw fail("Campaign must contain between 1 and 40 channel outputs.");
 const destination=publicHttpsUrl(clean(input.destinationUrl,2049));
 if(!destination)throw fail("Enter a public HTTPS landing-page URL without credentials, IP literals or local-only hosts.");
 const medium=slug(clean(input.medium,80)||"paid_social"),campaign=slug(clean(input.campaignName,180)||clean(input.pack.campaign.product,180)),campaignId=clean(input.campaignId,100);
 const seen=new Set<string>();
 const outputs=input.pack.outputs.map(output=>{
  const channel=clean(output?.template?.channel,100),template=clean(output?.template?.name,120);
  if(!channel||!template)throw fail("Every channel output must include a channel and template name.");
  const key=identity(channel,template);
  if(seen.has(key))throw fail("Every channel/template pair must be unique after tracking normalization.");
  seen.add(key);
  return {channel,template};
 });
 return outputs.map(({channel,template})=>{
  const url=new URL(destination.toString());url.searchParams.set("utm_source",slug(channel));url.searchParams.set("utm_medium",medium);url.searchParams.set("utm_campaign",campaign);url.searchParams.set("utm_content",slug(template));if(campaignId)url.searchParams.set("utm_id",campaignId);
  return {channel,template,url:url.toString()};
 });
}
export function formatCampaignTrackingLinksCsv(links:CampaignTrackingLink[]):string{
 if(!Array.isArray(links)||links.length<1||links.length>40)throw fail("Valid campaign tracking links are required for CSV export.");
 const seen=new Set<string>();
 for(const item of links){
  if(!item||typeof item.channel!=="string"||item.channel.length>100||!clean(item.channel,100)||typeof item.template!=="string"||item.template.length>120||!clean(item.template,120)||!publicHttpsUrl(item.url))throw fail("Valid public HTTPS campaign tracking links are required for CSV export.");
  const key=identity(item.channel,item.template);
  if(seen.has(key))throw fail("CSV export cannot contain duplicate channel/template identities.");
  seen.add(key);
 }
 return ["channel,template,tracking_url",...links.map(item=>[item.channel,item.template,item.url].map(value=>csvCell(String(value))).join(","))].join("\r\n")+"\r\n";
}
