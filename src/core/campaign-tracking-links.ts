export type CampaignTrackingOutput={template:{name:string;channel:string}};
export type CampaignTrackingPack={campaign:{product:string};outputs:CampaignTrackingOutput[];createdAt?:string};
export type CampaignTrackingLink={channel:string;template:string;url:string};
export type CampaignTrackingInput={pack:CampaignTrackingPack;destinationUrl:string;medium?:string;campaignName?:string;campaignId?:string};
const slug=(value:string)=>value.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,100)||"campaign";
const clean=(value:unknown,max=120)=>typeof value==="string"?value.trim().slice(0,max):"";
const fail=(message:string)=>Object.assign(new Error(message),{code:"CAMPAIGN_TRACKING_INVALID"});
const csvCell=(value:string)=>{const safe=/^[=+\-@\t\r]/.test(value)?"'"+value:value;return '"'+safe.replace(/"/g,'""')+'"';};
/** Builds measurement-ready UTM URLs only; it does not collect traffic or conversion events. */
export function buildCampaignTrackingLinks(input:CampaignTrackingInput):CampaignTrackingLink[]{
 if(!input||!input.pack||!input.pack.campaign||!Array.isArray(input.pack.outputs))throw fail("A compiled campaign delivery pack is required.");
 if(input.pack.outputs.length<1||input.pack.outputs.length>40)throw fail("Campaign must contain between 1 and 40 channel outputs.");
 let destination:URL;try{destination=new URL(clean(input.destinationUrl,2048));}catch{throw fail("Enter a valid HTTPS landing-page URL.");}
 if(destination.protocol!=="https:"||destination.username||destination.password)throw fail("Tracking destinations must use HTTPS and must not contain embedded credentials.");
 if(!destination.hostname||destination.hostname==="localhost"||destination.hostname.endsWith(".local"))throw fail("Use a public HTTPS landing-page hostname.");
 const medium=slug(clean(input.medium,80)||"paid_social"),campaign=slug(clean(input.campaignName,180)||clean(input.pack.campaign.product,180)),campaignId=clean(input.campaignId,100);
 return input.pack.outputs.map(output=>{
  const channel=clean(output?.template?.channel,100),template=clean(output?.template?.name,120);
  if(!channel||!template)throw fail("Every channel output must include a channel and template name.");
  const url=new URL(destination.toString());url.searchParams.set("utm_source",slug(channel));url.searchParams.set("utm_medium",medium);url.searchParams.set("utm_campaign",campaign);url.searchParams.set("utm_content",slug(template));if(campaignId)url.searchParams.set("utm_id",campaignId);
  return {channel,template,url:url.toString()};
 });
}
export function formatCampaignTrackingLinksCsv(links:CampaignTrackingLink[]):string{
 if(!Array.isArray(links)||links.length<1||links.length>40||links.some(item=>!item||typeof item.url!=="string"||!item.url.startsWith("https://")))throw fail("Valid campaign tracking links are required for CSV export.");
 return ["channel,template,tracking_url",...links.map(item=>[item.channel,item.template,item.url].map(value=>csvCell(String(value))).join(","))].join("\r\n")+"\r\n";
}