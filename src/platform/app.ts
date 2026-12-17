import "./style.css";
import { computeSeasonOtioSnapshotChecksum } from "../core/season-otio-snapshot-integrity.ts";
import type { GovernanceAssessment } from "./financial-governance";
import { initNavigation } from "./navigation";
import { isAdminOperationsAllowed, initializeAdminOperationsCapability } from "./admin-operations-capability";
import { CAPABILITY_ATLAS, type CapabilityDefinition } from "../core/capability-atlas";
import { apiRequest, ApiError } from "../core/api";
import { createAgencyBillingPanel } from "./agency-billing-panel";
import { createCreditPricingPanel } from "./credit-pricing-panel";
import { runCloudUploadQueue, validateCloudUploadFiles, type CloudUploadItem } from "./cloud-upload-queue";
import { uploadCloudAssetResumable } from "./b2-multipart-upload";
import { CLOUD_JOB_POLL_INTERVAL_MS, cloudJobStatusPath, hasCloudJobFinished, isCloudJobTerminal, shouldPollCloudJobs } from "./cloud-job-polling";
import { createGeneratedVideoClip } from "../core/timeline";
import { planWorkflowExecution, validateWorkflow, type WorkflowGraph } from "../core/workflow";
import { compileCreativeIntent, formatCreativeIntent, compileCreativeStoryboard, resolveCreativeDurationSeconds, type CreativeIntentPlan, type CreativeStoryboard } from "../core/creative-intent";
import { buildCampaignDeliveryPack, formatCampaignDeliveryPackMarkdown } from "../core/campaign-delivery-pack.mjs";
import { buildBrandDirectedVideoPrompt, hasBrandVisualDirection } from "../core/brand-video-prompt.ts";
import type { CampaignPerformanceImport } from "../core/campaign-performance-import.ts";
import { buildCampaignExperimentPlan, DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS, type CampaignExperimentThresholds } from "../core/campaign-experiment-plan.ts";
import { buildCampaignPerformanceLearning } from "../core/campaign-performance-learning.ts";
import { normalizeAgencyEngagements, summarizeAgencyEngagement, summarizeAgencyPortfolio } from "../core/agency-engagements.mjs";
import { buildAgencyActionPlan, formatAgencyActionPlanCsv } from "../core/agency-action-plan.mjs";
import { type CampaignVariantMatrix } from "../core/campaign-variant-matrix";
import { resolveCampaignObjectivePlaybook, type CampaignObjective } from "../core/campaign-objective-playbook.ts";
import { listCampaignCreativeRecipes, resolveCampaignCreativeRecipe, type CampaignCreativeRecipeId } from "../core/campaign-creative-recipes.ts";
import { buildCampaignVariantDelivery } from "../core/campaign-variant-delivery";
import { auditCampaignCopy, type CampaignCopyAudit } from "../core/campaign-copy-compliance";
import { auditProductClaimEvidence, type ProductClaimEvidenceReport } from "../core/product-claim-evidence";
import { buildCampaignLaunchReadiness } from "../core/campaign-launch-readiness.mjs";
import { buildCampaignTrackingLinks, formatCampaignTrackingLinksCsv, type CampaignTrackingLink } from "../core/campaign-tracking-links";
import { auditCinematicShotDesign } from "../core/cinematic-shot-design";
import { auditSeriesContinuity, type SeriesContinuityAudit } from "../core/series-continuity-audit";
import { buildSeriesProductionPreflight } from "../core/series-production-preflight";
import { auditStoryBibleReferenceAssets } from "../core/series-production";
import { auditSeriesShotReadiness, type SeriesShotReadinessAudit } from "../core/series-shot-readiness-audit";
import { buildSeriesSeasonProductionPack } from "../core/series-season-production-pack";
import { buildSeasonEditAssembly } from "../core/season-edit-assembly";
import { buildSeasonOpenTimelineIO } from "../core/season-open-timeline-io";
import { reconcileSeasonOpenTimelineIO } from "../core/season-open-timeline-reconciliation";
import { buildSeasonOtioConformPlan } from "../core/season-otio-conform-plan";
import { createStoryboardTimeline } from "../core/storyboard-timeline";
import { getVideoWorkflowOperationOptions } from "../core/video-workflow-operations.mjs";
import { buildModelStoryboardGenerationShots } from "../core/model-storyboard-generation";
import { buildSeriesProductionPlan, buildEpisodeTimelineDocument, buildEpisodeShotPackage, buildSeriesPlanFromStoryboard, matchGeneratedStoryboardAssets, upsertStoryBibleEntry, setSeriesStoryBibleGlobalRules, setEpisodeDirectionOverrides, setEpisodeStoryBibleBindings, updateEpisodeShotDirection, type SeriesProductionPlan, type SeriesEpisode } from "../core/series-production";
import { renderRuntimeWorkspace, renderAssetLibrary, renderAiUpscaleReadiness, renderEngineStatus, renderRuntimeOverview, renderImageModelOptions, renderImageModelNote, renderReferenceImageOptions, renderVideoModelOptions, renderVideoResolutionOptions, renderVideoAspectRatioOptions, renderVideoDurationOptions, renderVideoModelNote, selectedVideoModel, loadCreativeDraft, getCurrentProjectId, canEditCurrentProject, initRuntime } from "./runtime";

let financialGovernanceModule: typeof import("./financial-governance") | null = null;
let financialGovernanceLoading = false;
let financialGovernanceLoadError = false;

type TimelineWorkspaceModule=typeof import("./timeline-workspace");
type WorkflowWorkspaceModule=typeof import("./workflow-workspace");
type KnowledgeWorkspaceModule=typeof import("./knowledge-workspace");
type D1StagingWorkspaceModule=typeof import("./d1-staging-workspace");
type VectorWorkspaceModule=typeof import("./vector-workspace");
let timelineWorkspace:TimelineWorkspaceModule|null=null,timelineWorkspaceLoad:Promise<void>|null=null,timelineWorkspaceError="";
let workflowWorkspace:WorkflowWorkspaceModule|null=null,workflowWorkspaceLoad:Promise<void>|null=null,workflowWorkspaceError="";
let knowledgeWorkspace:KnowledgeWorkspaceModule|null=null,knowledgeWorkspaceLoad:Promise<void>|null=null,knowledgeWorkspaceError="";
let d1StagingWorkspace:D1StagingWorkspaceModule|null=null,d1StagingWorkspaceLoad:Promise<void>|null=null,d1StagingWorkspaceError="";
let vectorWorkspace:VectorWorkspaceModule|null=null,vectorWorkspaceLoad:Promise<void>|null=null,vectorWorkspaceError="";
function ensureTimelineWorkspace():Promise<void>{
 if(timelineWorkspace)return Promise.resolve();
 if(!timelineWorkspaceLoad)timelineWorkspaceLoad=import("./timeline-workspace").then(module=>{timelineWorkspace=module;module.initTimelineWorkspace();}).catch(error=>{timelineWorkspaceError=error instanceof Error?error.message:"Timeline editor failed to load.";});
 return timelineWorkspaceLoad;
}
function renderTimelineWorkspacePanel():string{
 if(timelineWorkspace)return timelineWorkspace.renderTimelineWorkspace();
 if(!timelineWorkspaceLoad)void ensureTimelineWorkspace().then(()=>{if(state.tab==="video")render();});
 return timelineWorkspaceError?'<div class="notice error">Timeline editor unavailable: '+esc(timelineWorkspaceError)+'</div>':'<div class="panel loading-state" role="status">Loading the timeline editor…</div>';
}
async function createCloudTimelineFromDocument(projectId:string,document:unknown):Promise<void>{
 await ensureTimelineWorkspace();
 if(!timelineWorkspace)throw new Error(timelineWorkspaceError||"Timeline editor failed to load.");
 await timelineWorkspace.createCloudTimelineFromDocument(projectId,document as never);
}
function ensureWorkflowWorkspace():Promise<void>{
 if(workflowWorkspace)return Promise.resolve();
 if(!workflowWorkspaceLoad)workflowWorkspaceLoad=import("./workflow-workspace").then(module=>{workflowWorkspace=module;module.initWorkflowWorkspace();}).catch(error=>{workflowWorkspaceError=error instanceof Error?error.message:"Workflow canvas failed to load.";});
 return workflowWorkspaceLoad;
}
function renderWorkflowWorkspacePanel():string{
 if(workflowWorkspace)return workflowWorkspace.renderWorkflowWorkspace();
 if(!workflowWorkspaceLoad)void ensureWorkflowWorkspace().then(()=>{if(state.tab==="canvas")render();});
 return workflowWorkspaceError?'<div class="notice error">Workflow canvas unavailable: '+esc(workflowWorkspaceError)+'</div>':'<div class="panel loading-state" role="status">Loading the workflow canvas…</div>';
}
async function refreshWorkflowWorkspace(message:string):Promise<void>{
 await ensureWorkflowWorkspace();
 if(!workflowWorkspace)throw new Error(workflowWorkspaceError||"Workflow canvas failed to load.");
 await workflowWorkspace.refreshWorkflowWorkspace(message);
}
function ensureKnowledgeWorkspace():Promise<void>{
 if(knowledgeWorkspace)return Promise.resolve();
 if(!knowledgeWorkspaceLoad)knowledgeWorkspaceLoad=import("./knowledge-workspace").then(module=>{knowledgeWorkspace=module;module.initKnowledgeWorkspace();}).catch(error=>{knowledgeWorkspaceError=error instanceof Error?error.message:"Research workspace failed to load.";});
 return knowledgeWorkspaceLoad;
}
function renderKnowledgeWorkspacePanel():string{
 if(knowledgeWorkspace)return knowledgeWorkspace.renderKnowledgeWorkspace();
 if(!knowledgeWorkspaceLoad)void ensureKnowledgeWorkspace().then(()=>{if(state.tab==="knowledge")render();});
 return knowledgeWorkspaceError?'<div class="notice error">Research workspace unavailable: '+esc(knowledgeWorkspaceError)+'</div>':'<div class="panel loading-state" role="status">Loading research and knowledge…</div>';
}
function ensureVectorWorkspace():Promise<void>{
 if(vectorWorkspace)return Promise.resolve();
 if(!vectorWorkspaceLoad)vectorWorkspaceLoad=import("./vector-workspace").then(module=>{vectorWorkspace=module;module.initVectorWorkspace();}).catch(error=>{vectorWorkspaceError=error instanceof Error?error.message:"Vector Studio failed to load.";});
 return vectorWorkspaceLoad;
}
function renderVectorWorkspacePanel():string{
 if(vectorWorkspace)return vectorWorkspace.renderVectorWorkspace();
 if(!vectorWorkspaceLoad)void ensureVectorWorkspace().then(()=>{if(state.tab==="vector")render();});
 return vectorWorkspaceError?'<div class="notice error">Vector Studio unavailable: '+esc(vectorWorkspaceError)+'</div>':'<div class="panel loading-state" role="status">Loading Vector Studio…</div>';
}
function ensureD1StagingWorkspace():Promise<void>{
 if(d1StagingWorkspace)return Promise.resolve();
 if(!d1StagingWorkspaceLoad)d1StagingWorkspaceLoad=import("./d1-staging-workspace").then(module=>{d1StagingWorkspace=module;module.initD1StagingWorkspace(render);}).catch(error=>{d1StagingWorkspaceError=error instanceof Error?error.message:"Cloud staging workspace failed to load.";});
 return d1StagingWorkspaceLoad;
}
function renderD1StagingWorkspacePanel():string{
 if(d1StagingWorkspace)return d1StagingWorkspace.renderD1StagingWorkspace();
 if(!d1StagingWorkspaceLoad)void ensureD1StagingWorkspace().then(()=>{if(state.tab==="cloud")render();});
 return d1StagingWorkspaceError?'<div class="notice error">Cloud staging workspace unavailable: '+esc(d1StagingWorkspaceError)+'</div>':'<div class="panel loading-state" role="status">Loading cloud staging tools…</div>';
}
type AdminOperationsModule=typeof import("./admin-operations-workspace");
let adminOperations:AdminOperationsModule|null=null,adminOperationsLoad:Promise<void>|null=null,adminOperationsError="";
function ensureAdminOperationsWorkspace():Promise<void>{
 if(adminOperations)return Promise.resolve();
 if(!adminOperationsLoad)adminOperationsLoad=import("./admin-operations-workspace").then(module=>{adminOperations=module;module.initAdminOperationsWorkspace();}).catch(error=>{adminOperationsError=error instanceof Error?error.message:"Administrator workspace failed to load.";});
 return adminOperationsLoad;
}
function renderAdminOperationsWorkspacePanel():string{
 if(adminOperations)return adminOperations.renderAdminOperationsWorkspace();
 if(!adminOperationsLoad)void ensureAdminOperationsWorkspace().then(()=>{if(state.tab==="admin")render();});
 return adminOperationsError?'<div class="notice error">Administrator workspace unavailable: '+esc(adminOperationsError)+'</div>':'<div class="panel loading-state" role="status">Loading restricted operations workspace…</div>';
}
async function loadAdminOperationsWorkspace():Promise<void>{
 await ensureAdminOperationsWorkspace();
 if(!adminOperations)throw new Error(adminOperationsError||"Administrator workspace failed to load.");
 await adminOperations.loadAdminOperationsWorkspace();
}
type Tab="home"|"explore"|"cloud"|"knowledge"|"series"|"director"|"canvas"|"characters"|"cinema"|"images"|"video"|"voice"|"vector"|"enhance"|"campaigns"|"library"|"engines"|"provenance"|"settings"|"capabilities"|"runtime"|"readiness"|"billing"|"finance"|"admin";
type Shot={id:string;scene:string;action:string;camera:string;lens:string;movement:string;lighting:string;duration:number;framing?:string;angle?:string;cameraBody?:string;focalLength?:string;aperture?:string;colorGrade?:string};
type Character={id:string;name:string;description:string;voice:string;consent:{kind:"fictional"|"authorized"|"not-granted";scopes:string[];evidenceReference:string;expiresAt:string}};
type Asset={id:string;name:string;type:string;size:number};
type Task={id:string;name:string;category:string;status:"planned"|"needs-engine";created:string;detail:string};
type ModelCreativeBriefInput={title:string;brief:string;audience:string;channel:string;style:string;duration:string;desiredFeeling:string;differentiator:string;proof:string;callToAction:string;visualSignature:string;soundSignature:string;constraints:string};
type ModelCreativeDirection={schemaVersion:1;source:"model";model:string;title:string;creativePromise:string;audienceContract:string;strategicThesis:string;emotionalJourney:string[];hookAngles:string[];visualGrammar:string[];soundIdentity:string[];storyBeats:string[];productionPillars:string[];distributionCuts:string[];proofAndTrustChecks:string[];assumptions:string[];openQuestions:string[];riskFlags:string[];creativeRoutes:Array<{name:string;angle:string;tradeoff:string}>;generatedAt:string;inputHash:string};
type ModelStoryboardShot={id:string;number:number;shotType:string;framing:string;angle:string;movement:string;lens:string;cameraBody?:string;aperture?:string;cameraHeight?:string;focusTarget?:string;depthOfField?:string;composition?:string;movementPath?:string;colorGrade?:string;action:string;dialogue:string;narration:string;visualPrompt:string;motionPrompt:string;negativePrompt:string;lighting:string;soundCue:string;continuityIn:string;continuityOut:string;proofReference:string;transitionOut:string;durationSeconds:number;characterRefs:Array<{name:string;characterId:string|null;role:string;action:string;continuityNotes:string}>};
type ModelStoryboardScene={id:string;number:number;title:string;slugline:string;purpose:string;storyBeat:string;location:string;timeOfDay:string;durationSeconds:number;shots:ModelStoryboardShot[]};
type ModelStoryboardCharacterSuggestion={id:string;fictional:true;name:string;role:string;description:string;appearance:string;wardrobe:string;voiceDirection:string;continuityRules:string[];addedCharacterId?:string};
type ModelStoryboard={id:string;schemaVersion:1;source:"model";model:string;generatedAt:string;inputHash:string;title:string;logline:string;targetDurationSeconds:number;durationSeconds:number;aspectRatio:string;frameRate:number;globalContinuityRules:string[];characterSuggestions:ModelStoryboardCharacterSuggestion[];scenes:ModelStoryboardScene[]};
type Project={id:string;name:string;brief:string;audience:string;style:string;created:string;apiProjectId?:string;creativeDirectionArtifactId?:string;creativeDirectionRevision?:number;storyboardArtifactId?:string;storyboardRevision?:number;creativeDNA?:CreativeIntentPlan;storyboard?:CreativeStoryboard;creativeBriefInput?:ModelCreativeBriefInput;modelCreativeDirection?:ModelCreativeDirection;modelStoryboard?:ModelStoryboard};
type CreativeProjectArtifact={id:string;projectId:string;createdBy:string;type:"creative_direction"|"storyboard";revision:number;inputHash:string;contentHash:string;input:Record<string,unknown>;content:unknown;model:string|null;usage:Record<string,unknown>;createdAt:string};
type CloudCreativeProduction={version?:number;project?:Project&{duration?:string};blueprint?:string;creativeDNA?:CreativeIntentPlan;storyboard?:CreativeStoryboard|null;seriesPlans?:SeriesProductionPlan[];activeSeriesId?:string};
type BrandKit={name:string;tagline:string;voice:string;visualStyle:string;colors:{primary:string;secondary:string;accent:string;background:string;text:string};typography:{heading:string;body:string};logoAssetIds:string[];prohibitedTerms:string[];legalFooter:string;updatedAt:string};
type SavedBrandKitPreset={id:string;name:string;brandKit:BrandKit;createdAt:string;updatedAt:string};
type CampaignTemplate={id:string;name:string;channel:string;aspectRatio:string;width:number;height:number;maxDurationSeconds:number;safeArea:{top:number;right:number;bottom:number;left:number};subtitleSafeArea:boolean;enabled:boolean};
type CampaignPerformanceSnapshot={schemaVersion:1;capturedAt:string;report:CampaignPerformanceImport;experimentThresholds:CampaignExperimentThresholds};
type CampaignDeliveryPackWithPerformance=ReturnType<typeof buildCampaignDeliveryPack>&{performanceSnapshot?:CampaignPerformanceSnapshot};
type CampaignDeliveryRevision={id:string;projectId:string;createdBy:string;revision:number;inputHash:string;contentHash:string;input:Record<string,unknown>;pack:CampaignDeliveryPackWithPerformance;createdAt:string};
type AgencyDeliverable={id:string;name:string;channel:string;dueDate:string;status:"planned"|"in-progress"|"in-review"|"approved"|"delivered";revisionAllowance:number;revisionsUsed:number};
type AgencyEngagement={id:string;clientName:string;engagementName:string;contactEmail:string;currency:string;quotedFee:number;productionBudget:number;actualCosts:number;paidToDate:number;dueDate:string;stage:"lead"|"proposal"|"active"|"in-review"|"delivered"|"closed"|"on-hold";invoiceStatus:"not-issued"|"draft"|"sent"|"part-paid"|"paid"|"overdue";scope:string;deliverables:AgencyDeliverable[];createdAt:string;updatedAt:string};
type TransformationReadiness={status:"ready"|"blocked";canSubmit:boolean;gates:Array<{key:string;label:string;detail:string;ready:boolean}>;missing:Array<{key:string;label:string}>};
type TransformationDraft={id:string;projectId:string;sourceAssetId:string;sourceName:string;operation:string;targetDescription:string;prompt:string;durationSeconds:number;referenceAssetIds:string[];preserve:string[];rightsConfirmed:true;subjectConsentConfirmed:boolean;createdAt:string;status?:"draft"|"approved"|"queued"|"running"|"succeeded"|"failed"|"cancelled";execution:{mode:"draft";submitted:false;requiresApproval:true}};
const KEY="executive-visuals:unified:v1";
const tabs:{id:Tab;label:string;group:string;icon:string}[]=[
{id:"home",label:"Overview",group:"Workspace",icon:"⌂"},{id:"explore",label:"Explore",group:"Explore",icon:"✧"},{id:"cloud",label:"Cloud projects",group:"Workspace",icon:"☁"},{id:"knowledge",label:"Research & knowledge",group:"Workspace",icon:"⌕"},{id:"series",label:"Series producer",group:"Plan & direct",icon:"▦"},{id:"director",label:"AI Director",group:"Plan & direct",icon:"✳"},{id:"canvas",label:"Workflow canvas",group:"Plan & direct",icon:"⌘"},{id:"characters",label:"Characters & voices",group:"Plan & direct",icon:"◉"},{id:"cinema",label:"Cinematic studio",group:"Create",icon:"▣"},{id:"images",label:"Image studio",group:"Create",icon:"▧"},{id:"video",label:"Video editor",group:"Create",icon:"▷"},{id:"voice",label:"Voice & localization",group:"Create",icon:"♫"},{id:"vector",label:"Vector Studio",group:"Create",icon:"✦"},{id:"enhance",label:"Enhancement lab",group:"Refine",icon:"✧"},{id:"campaigns",label:"Campaign factory",group:"Refine",icon:"◇"},{id:"library",label:"Asset library",group:"Manage",icon:"▤"},{id:"engines",label:"Creative engines",group:"Manage",icon:"⛭"},{id:"settings",label:"Project settings",group:"Manage",icon:"⚙"},{id:"capabilities",label:"Capability atlas",group:"Manage",icon:"◈"},{id:"provenance",label:"Trust & provenance",group:"Manage",icon:"◇"},{id:"runtime",label:"Runtime console",group:"Manage",icon:"◉"},{id:"readiness",label:"Release readiness",group:"Manage",icon:"✓"},
{id:"billing",label:"Billing & plan",group:"Manage",icon:"＄"},{id:"finance",label:"Financial command centre",group:"Manage",icon:"▥"},{id:"admin",label:"Administrator",group:"Manage",icon:"⚑"}];
const baseGraph=["Creative brief","Character reference","Image generation","Video generation","Edit & captions","Enhancement","Export"];
const state={seriesPlans:[] as SeriesProductionPlan[],activeSeriesId:"",projects:[] as Project[],tasks:[] as Task[],shots:[] as Shot[],characters:[] as Character[],assets:[] as Asset[],graph:baseGraph.slice(),tab:"home" as Tab,activeProject:"",prompt:"",plan:"",script:"",variants:[] as string[],campaignDeliveryPack:null as ReturnType<typeof buildCampaignDeliveryPack>|null,campaignPackRecord:null as CampaignDeliveryRevision|null,campaignPackHistory:[] as CampaignDeliveryRevision[],campaignPackHistoryProjectId:"",campaignPackHistoryLoading:false,campaignPackSaving:false,campaignPackMessage:"",agencyEngagements:[] as AgencyEngagement[],brandKit:{name:"",tagline:"",voice:"",visualStyle:"",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"},typography:{heading:"",body:""},logoAssetIds:[],prohibitedTerms:[],legalFooter:"",updatedAt:""} as BrandKit,savedBrandKits:[] as SavedBrandKitPreset[],activeBrandKitPresetId:"",campaignTemplates:[{id:"tpl-vertical",name:"Vertical short-form",channel:"TikTok / Reels / Shorts",aspectRatio:"9:16",width:1080,height:1920,maxDurationSeconds:60,safeArea:{top:12,right:8,bottom:18,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-youtube",name:"YouTube landscape",channel:"YouTube",aspectRatio:"16:9",width:1920,height:1080,maxDurationSeconds:900,safeArea:{top:5,right:5,bottom:8,left:5},subtitleSafeArea:true,enabled:true},{id:"tpl-square",name:"Square social",channel:"Instagram / Facebook",aspectRatio:"1:1",width:1080,height:1080,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:12,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-feed",name:"Portrait feed",channel:"Instagram / Facebook",aspectRatio:"4:5",width:1080,height:1350,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:14,left:8},subtitleSafeArea:true,enabled:true}] as CampaignTemplate[],workflowPreview:"",apiProjectId:"",cloudProjects:[] as Array<{id:string;name:string;description?:string;revision:number;settings?:Record<string,unknown>&{creativeProduction?:CloudCreativeProduction}}>,cloudAssets:[] as Array<{id:string;name:string;mediaType:string;size:number;sha256:string;createdAt:string}>,cloudUploadItems:[] as CloudUploadItem<File>[],cloudStorageUsage:null as {usedBytes:number;assetCount:number;limitBytes:number;remainingBytes:number}|null,cloudTimelines:[] as Array<{id:string;name:string;revision:number;updatedAt:string}>,cloudProjectId:"",cloudProjectLinks:{} as Record<string,{id:string;revision:number}>,cloudMessage:"",cloudLoading:false,googleGeminiFilesEnabled:false,directorAiBusy:false,directorAiMessage:"",storyboardAiBusy:false,storyboardAiMessage:"",cloudMediaReady:null as boolean|null,videoApproval:null as {id:string;projectId:string;localProjectId:string;status:string;backend?:"cloud"|"neon-postgres";submitted:boolean;jobCount:number;jobIds:string[];jobStatuses:Array<{jobId:string;shotIndex:number;status:string;progress:number}>;statusSummary:string;timelineCreated?:boolean;storyboardSource?:"creative"|"model";approvedModelStoryboard?:ModelStoryboard}|null,transformationDrafts:[] as TransformationDraft[],corePostgresPilotEnabled:false,corePostgresOtioEnabled:false,corePostgresPilotProjects:[] as Array<{id:string;name:string;description:string;revision:number;updatedAt:string}>,corePostgresPilotMembers:[] as Array<{projectId:string;memberId:string;role:"owner"|"editor"|"reviewer"|"viewer";invitedBy:string;createdAt:string}>,corePostgresPilotTimelines:[] as Array<{id:string;name:string;revision:number;updatedAt:string}>,corePostgresPilotSelectedId:"",corePostgresPilotDocument:null as Record<string,unknown>|null,corePostgresPilotRevision:0,corePostgresPilotMessage:"",corePostgresPilotBusy:false,corePostgresSeriesMessage:"",corePostgresSeriesSaving:false,seasonOtioSelectedSeasonId:"",transformationReadiness:null as TransformationReadiness|null};

let seasonOtioReview: {
 seriesId:string;
 seasonId:string;
 projectId:string;
 fileName:string;
 reviewedAt:string;
 sourceRevisionToken:string;
 report:ReturnType<typeof reconcileSeasonOpenTimelineIO>;
 plan:ReturnType<typeof buildSeasonOtioConformPlan>;
 importedTimeline:unknown;
 approvalId?:string;
 approvalIdempotencyKey?:string;
 approvalStatus?:"approved"|"consumed"|"revoked";
 applyIdempotencyKey?:string;
 revision?:{id:string;revision:number;checksum:string};
 revisionHistory?:Array<{id:string;revision:number;parentRevisionId:string|null;checksum:string;createdAt:string}>;
 appliedTimeline?:unknown;
}|null=null;


const agencyBillingPanel=createAgencyBillingPanel(apiRequest,()=>state.cloudMediaReady===true?state.cloudProjectId:"");
agencyBillingPanel.bind();

let googleDriveConnection:{connected:boolean;email:string|null;grantedScopes:string[]}|null=null;
let googleDriveStatusLoaded=false,googleDriveStatusLoading=false,googleDriveStatusError="",googleDriveStatusMessage="";
async function refreshGoogleDriveStatus(){
 if(googleDriveStatusLoading)return;
 googleDriveStatusLoading=true;
 try{googleDriveConnection=await apiRequest<{connected:boolean;email:string|null;grantedScopes:string[]}>("/api/integrations/google-drive/status");googleDriveStatusError="";}
 catch(error){googleDriveConnection=null;googleDriveStatusError=error instanceof Error?error.message:"Google Drive status is unavailable.";}
 finally{googleDriveStatusLoading=false;googleDriveStatusLoaded=true;if(state.tab==="settings")render();}
}
async function loadGooglePicker():Promise<void>{
 const w=window as any;
 if(!w.gapi){
  await new Promise<void>((resolve,reject)=>{
   let script=document.querySelector<HTMLScriptElement>('script[data-google-picker-loader]');
   if(!script){script=document.createElement("script");script.src="https://apis.google.com/js/api.js";script.async=true;script.dataset.googlePickerLoader="true";document.head.append(script);}
   script.addEventListener("load",()=>resolve(),{once:true});
   script.addEventListener("error",()=>reject(new Error("Google Picker could not be loaded.")),{once:true});
  });
 }
 const gapi=(window as any).gapi;
 if(!gapi?.load)throw new Error("Google API loader is unavailable.");
 await new Promise<void>((resolve,reject)=>{try{gapi.load("picker",{callback:resolve,onerror:()=>reject(new Error("Google Picker library could not be loaded.")),timeout:10000,ontimeout:()=>reject(new Error("Google Picker loading timed out."))});}catch{reject(new Error("Google Picker could not be initialized."));}});
}
async function openGoogleDrivePicker(){
 googleDriveStatusMessage="Preparing secure Google Drive picker…";googleDriveStatusError="";render();
 try{
  const config=await apiRequest<{accessToken:string;developerKey:string;appId:string}>("/api/integrations/google-drive/picker-token",{method:"POST"});
  if(!config.accessToken||!config.developerKey||!config.appId)throw new Error("Google Picker configuration is incomplete.");
  await loadGooglePicker();
  const google=(window as any).google;
  if(!google?.picker)throw new Error("Google Picker did not initialize.");
  const view=new google.picker.DocsView(google.picker.ViewId.DOCS);
  view.setIncludeFolders(false);
  view.setMimeTypes("image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/x-matroska,audio/mpeg,audio/wav,audio/mp4,audio/ogg,application/pdf,text/plain,text/vtt");
  const picker=new google.picker.PickerBuilder()
   .setAppId(config.appId).setDeveloperKey(config.developerKey).setOAuthToken(config.accessToken)
   .setOrigin(window.location.protocol+"//"+window.location.host)
   .setTitle("Select a private media file")
   .addView(view)
   .setCallback(async(data:any)=>{
    if(data.action===google.picker.Action.CANCEL){googleDriveStatusMessage="File selection cancelled.";render();return;}
    if(data.action!==google.picker.Action.PICKED)return;
    const selected=data.docs?.[0];
    if(!selected?.id){googleDriveStatusError="Google Picker did not return a file ID.";render();return;}
    googleDriveStatusMessage="Importing "+(selected.name||"selected file")+" into private project storage…";render();
    try{
     const result=await apiRequest<{asset:{name:string}}>("/api/integrations/google-drive/import",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({fileId:selected.id,projectId:state.cloudProjectId||null})});
     googleDriveStatusMessage="Imported "+result.asset.name+" into private storage.";
     if(state.cloudProjectId)await loadCloudWorkspace();
    }catch(error){googleDriveStatusError=error instanceof Error?error.message:"Google Drive import failed.";googleDriveStatusMessage="";}
    render();
   }).build();
  picker.setVisible(true);
  googleDriveStatusMessage="Choose a Drive file to import into your private asset library.";render();
 }catch(error){googleDriveStatusError=error instanceof Error?error.message:"Google Drive picker could not be opened.";googleDriveStatusMessage="";render();}
}
function googleDriveSettings(){
 const connected=googleDriveConnection?.connected===true;
 const status=googleDriveStatusLoading||!googleDriveStatusLoaded?"Checking connection…":googleDriveStatusError?"Not configured or unavailable":connected?"Connected · "+esc(googleDriveConnection?.email||"Google account"):"Not connected";
 return panel("Google Drive · Private workspace",
  '<div class="integration-status"><div><b>'+status+'</b><p>Connect your Google account to import files you explicitly select into private project storage, or export finished assets to Drive. Access uses the limited drive.file permission.</p></div><span class="status">'+(connected?"Connected":"User-controlled")+'</span></div>'+
  '<div class="action-row"><button class="primary" data-google-drive-action="'+(connected?"disconnect":"connect")+'">'+(connected?"Disconnect Google Drive":"Connect Google Drive →")+'</button>'+(connected?'<button class="secondary" data-google-drive-action="browse">Choose Drive files</button>':'')+'<button class="secondary" data-google-drive-action="refresh">Refresh status</button></div>'+
  (googleDriveStatusMessage?'<p class="muted">'+esc(googleDriveStatusMessage)+'</p>':'')+
  (googleDriveStatusError?'<p class="muted">'+esc(googleDriveStatusError)+'</p>':'')+
  '<p class="muted">Refresh tokens are encrypted server-side. Private media remains in application storage; Drive is used only for explicitly selected imports and exports.</p>');
}

let storyboardPreflightContext:{shots:Array<Record<string,any>>;result:Record<string,any>;projectId:string|null;idempotencyKey:string;lastBudget:string;source:"creative"|"model";storyboardSnapshot?:ModelStoryboard}|null=null;
let creativeArtifactHistory:CreativeProjectArtifact[]=[];
let creativeArtifactHistoryProjectId="";
let campaignProductResearch:{title:string;url:string;author:string;publishedAt:string;text:string;characterCount:number}|null=null;
let campaignProductResearchBusy=false;
let campaignProductResearchProjectId="";
let campaignProductResearchMessage="";
let campaignClaimEvidenceReport:ProductClaimEvidenceReport|null=null;
let campaignClaimEvidenceProjectId="";
type BillingProduct={product_code:string;name:string;description:string|null;product_type:string;amount_minor:number;currency:string;credit_units:number};
type BillingPlan={plan_code:string;name:string;description:string;billing_interval:string;amount_minor:number;currency:string;included_credits:number};
type BillingSubscription={id:string;provider:string|null;plan_code:string;status:string;billing_interval:string;amount_minor:number;currency:string;current_period_start:string;current_period_end:string|null;grace_until:string|null;cancel_at_period_end:boolean;cancelled_at:string|null;scheduled_plan_code:string|null;scheduled_amount_minor:number|null;scheduled_currency:string|null;scheduled_plan_at:string|null};
type BillingProviderSpend={available:boolean;reason?:string;currency?:string;periodStart?:string;periodEnd?:string;monthlyLimitAmount?:number;reservedAmount?:number;settledAmount?:number;committedAmount?:number;remainingAmount?:number;utilizationPercent?:number;sampleActiveAccounts?:number};
type BillingCreditUsage={periodStart:string;periodEnd:string;periodType:"subscription_period"|"calendar_month";subscriptionAmbiguous:boolean;allowance:number|null;allowancePublished:boolean;settledCredits:number;reservedCredits:number;usedCredits:number;usagePercent:number|null;alertsEnabled:boolean;alerts:Array<{threshold:number;level:string;usedCredits:number;allowance:number;usagePercent:number}>;accountingBasis:string};
const billingState:{loading:boolean;error:string;message:string;subscription:BillingSubscription|null;plans:BillingPlan[];products:BillingProduct[];credits:{ledgerBalance:number;reserved:number;available:number}|null;creditHistory:Array<Record<string,unknown>>;creditHistoryHasMore:boolean;creditHistoryLoadingMore:boolean;creditUsage:BillingCreditUsage|null;providerSpend:BillingProviderSpend|null;topupAttemptKey:string|null;topupAttemptFingerprint:string|null;topupSubmitting:boolean;transactions:Array<Record<string,unknown>>;invoices:Array<Record<string,unknown>>;events:Array<Record<string,unknown>>;notifications:Array<Record<string,unknown>>;loyalty:{rewards:Array<Record<string,unknown>>;events:Array<Record<string,unknown>>;creditBalance:number;offer:Record<string,unknown>|null};referrals:{code:string|null;codeStatus:string;referrals:Array<Record<string,unknown>>;rewardsEarned:number;offer:Record<string,unknown>|null};success:{progress:Array<Record<string,unknown>>;milestones:Array<Record<string,unknown>>;points:number;completedCount:number;totalCount:number};providerStatus:{ready:boolean;enabled:boolean;paddle:{configured:boolean;enabled:boolean;environment:string};pesapal:{configured:boolean;enabled:boolean;environment:string}}}={loading:false,error:"",message:"",subscription:null,plans:[],products:[],credits:null,creditHistory:[],creditHistoryHasMore:false,creditHistoryLoadingMore:false,creditUsage:null,providerSpend:null,topupAttemptKey:null,topupAttemptFingerprint:null,topupSubmitting:false,transactions:[],invoices:[],events:[],notifications:[],loyalty:{rewards:[],events:[],creditBalance:0,offer:null},referrals:{code:null,codeStatus:"",referrals:[],rewardsEarned:0,offer:null},success:{progress:[],milestones:[],points:0,completedCount:0,totalCount:0},providerStatus:{ready:false,enabled:false,paddle:{configured:false,enabled:false,environment:"sandbox"},pesapal:{configured:false,enabled:false,environment:"sandbox"}}};
type FinanceDashboard=Record<string,any>;
const financeState:{loading:boolean;error:string;data:FinanceDashboard|null;customer:FinanceDashboard|null;disputes:FinanceDashboard|null;customerSuccess:FinanceDashboard|null;growth:FinanceDashboard|null;forecast:FinanceDashboard|null;revenue:FinanceDashboard|null;revenueMovement:FinanceDashboard|null;cashflowForecast:FinanceDashboard|null;cashflowReconciliation:FinanceDashboard|null;liquidityGuardrails:FinanceDashboard|null;liquidityAlerts:FinanceDashboard|null;liquidityStress:FinanceDashboard|null;profitability:FinanceDashboard|null;subscriptionEconomics:FinanceDashboard|null;lifetimeAcquisition:FinanceDashboard|null;scenarioSnapshots:FinanceDashboard|null;scenarioBaseline:FinanceDashboard|null;executiveBrief:FinanceDashboard|null;lifetimeDiscountBps:number;lifetimeHorizonMonths:number;subscriptionEconomicsPeriod:string;marginAlerts:FinanceDashboard|null;profitabilityTrends:FinanceDashboard|null;sharedCostAllocations:FinanceDashboard|null;workloadEstimate:FinanceDashboard|null;creditPricingScenario:FinanceDashboard|null;invoiceAllowanceSimulation:FinanceDashboard|null;invoiceAllowancePeriod:string;aiUsageReconciliation:{events:Array<Record<string,any>>;summary:Record<string,number>}|null;reconciliationPreview:FinanceDashboard|null;closeReadiness:FinanceDashboard|null;closeWorkflow:FinanceDashboard|null;auditEvents:FinanceDashboard|null;auditVerification:FinanceDashboard|null;remediations:Array<Record<string,any>>;assurance:FinanceDashboard|null;reviewInbox:{actions:Array<Record<string,any>>;counts:Record<string,number>;policy:Record<string,any>};reviewerPerformance:FinanceDashboard|null;remediationLoadError:string;projects:Array<Record<string,any>>;projectMembers:{owner:any;members:Array<Record<string,any>>};remediationProjectId:string}={loading:false,error:"",data:null,customer:null,disputes:null,customerSuccess:null,growth:null,forecast:null,revenue:null,revenueMovement:null,cashflowForecast:null,cashflowReconciliation:null,liquidityGuardrails:null,liquidityAlerts:null,liquidityStress:null,profitability:null,subscriptionEconomics:null,lifetimeAcquisition:null,scenarioSnapshots:null,scenarioBaseline:null,executiveBrief:null,lifetimeDiscountBps:100,lifetimeHorizonMonths:36,subscriptionEconomicsPeriod:new Date().toISOString().slice(0,7)+"-01",marginAlerts:null,profitabilityTrends:null,sharedCostAllocations:null,workloadEstimate:null,creditPricingScenario:null,invoiceAllowanceSimulation:null,invoiceAllowancePeriod:new Date().toISOString().slice(0,7)+"-01",aiUsageReconciliation:null,reconciliationPreview:null,closeReadiness:null,closeWorkflow:null,auditEvents:null,auditVerification:null,remediations:[],assurance:null,reviewInbox:{actions:[],counts:{total:0,awaitingReview:0,overdue:0,dueSoon:0,onTrack:0,completed:0},policy:{dueSoonHours:72}},reviewerPerformance:null,remediationLoadError:"",projects:[],projectMembers:{owner:null,members:[]},remediationProjectId:""};
let financeRefreshTimer:ReturnType<typeof setInterval>|null=null;
let financeRefreshBusy=false;
const creditPricingPanel=createCreditPricingPanel(apiRequest,()=>{if(state.tab==="finance")render();});
creditPricingPanel.bind();
let cloudJobsRefreshTimer:ReturnType<typeof setInterval>|null=null;
let cloudJobsRefreshBusy=false;
const urls=new Map<string,string>();const cloudAssetUrls=new Map<string,string>();const transformationReferenceSelection=new Set<string>();const uid=()=>crypto.randomUUID();const esc=(v:string)=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));const $=<T extends HTMLElement>(s:string)=>document.querySelector<T>(s)!;
function load(){try{const stored=JSON.parse(localStorage.getItem(KEY)||"{}") as Partial<typeof state>;delete stored.transformationDrafts;localStorage.setItem(KEY,JSON.stringify(stored));Object.assign(state,stored);}catch{}state.transformationDrafts=[];state.tab="home";}
function save(){
 const persistedState={...state,transformationDrafts:undefined,directorAiBusy:false,directorAiMessage:"",storyboardAiBusy:false,storyboardAiMessage:""};
 localStorage.setItem(KEY,JSON.stringify({...persistedState,tab:"home"}));
 window.dispatchEvent(new CustomEvent("ev:save-creative-draft",{detail:{
  creativeProjects:state.projects,tasks:state.tasks,shots:state.shots,characters:state.characters,
  prompt:state.prompt,plan:state.plan,script:state.script,variants:state.variants,campaignDeliveryPack:state.campaignDeliveryPack,seriesPlans:state.seriesPlans,brandKit:state.brandKit,brandKits:state.savedBrandKits,activeBrandKitPresetId:state.activeBrandKitPresetId,campaignTemplates:state.campaignTemplates,agencyEngagements:state.agencyEngagements
 }}));
}
async function ensureApiProject(project:Project):Promise<string>{
 if(project.apiProjectId){
  try{
   await apiRequest<{project:{id:string}}>("/api/projects/"+encodeURIComponent(project.apiProjectId));
   return project.apiProjectId;
  }catch(error){
   if(!(error instanceof ApiError)||error.status!==404)throw error;
   project.apiProjectId=undefined;
  }
 }
 const created=await apiRequest<{project:{id:string}}>("/api/projects",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({name:project.name,description:project.brief})
 });
 project.apiProjectId=created.project.id;
 save();
 return created.project.id;
}
async function refreshCreativeArtifactHistory(project:Project,force=false){
 if(!project.apiProjectId){creativeArtifactHistory=[];creativeArtifactHistoryProjectId="";return;}
 if(!force&&creativeArtifactHistoryProjectId===project.apiProjectId)return;
 const result=await apiRequest<{artifacts:CreativeProjectArtifact[]}>(
  "/api/projects/"+encodeURIComponent(project.apiProjectId)+"/creative-artifacts?limit=100"
 );
 creativeArtifactHistory=result.artifacts||[];
 creativeArtifactHistoryProjectId=project.apiProjectId;
}
async function restoreCreativeArtifacts(project:Project){
 if(!project.apiProjectId)return;
 try{
  const result=await apiRequest<{artifacts:Array<{id:string;type:string;revision:number;content:unknown}>}>(
   "/api/projects/"+encodeURIComponent(project.apiProjectId)+"/creative-artifacts?limit=100"
  );
  creativeArtifactHistory=result.artifacts as CreativeProjectArtifact[];
  creativeArtifactHistoryProjectId=project.apiProjectId;
  const direction=result.artifacts.filter(item=>item.type==="creative_direction").sort((a,b)=>b.revision-a.revision)[0];
  const storyboard=result.artifacts.filter(item=>item.type==="storyboard").sort((a,b)=>b.revision-a.revision)[0];
  if(direction){project.modelCreativeDirection=direction.content as ModelCreativeDirection;project.creativeDirectionArtifactId=direction.id;project.creativeDirectionRevision=direction.revision;}
  if(storyboard){project.modelStoryboard=storyboard.content as ModelStoryboard;project.storyboardArtifactId=storyboard.id;project.storyboardRevision=storyboard.revision;}
  if(direction||storyboard)save();
 }catch(error){
  if(error instanceof ApiError&&error.status===404){
   project.apiProjectId=undefined;
   await ensureApiProject(project);
  }else throw error;
 }
}
async function refreshCloudGenerationJobs(showErrors=false){
 const approval=state.videoApproval;
 if(!shouldPollCloudJobs(approval,document.visibilityState==="visible")||cloudJobsRefreshBusy)return;
 cloudJobsRefreshBusy=true;
 try{
  const ids=[...(approval?.jobIds||[])];
  const results=await Promise.all(ids.map(id=>apiRequest<{job:{id:string;status:string;progress:number;error?:unknown;output?:unknown}}>(cloudJobStatusPath(approval?.backend,id))));
  if(state.videoApproval?.id!==approval?.id||ids.some((id,index)=>results[index]?.job?.id!==id))return;
  const previous=ids.map((id,index)=>approval?.jobStatuses?.find(item=>item.jobId===id)||{jobId:id,shotIndex:index,status:"queued",progress:0});
  const next=results.map((result,index)=>({jobId:result.job.id,shotIndex:previous.find(item=>item.jobId===result.job.id)?.shotIndex??index,status:String(result.job.status||"unknown"),progress:Math.max(0,Math.min(100,Number(result.job.progress)||0))}));
  const allTerminal=next.length>0&&next.every(item=>isCloudJobTerminal(item.status));
  const allSucceeded=allTerminal&&next.every(item=>["succeeded","completed"].includes(item.status.toLowerCase()));
  const anyFailed=next.some(item=>item.status.toLowerCase()==="failed");
  const allCancelled=allTerminal&&next.every(item=>["cancelled","canceled"].includes(item.status.toLowerCase()));
  const summary=next.map(item=>"Shot "+(item.shotIndex+1)+": "+item.status+" · "+item.progress+"%").join(" | ");
  state.videoApproval={...approval!,status:allSucceeded?"succeeded":anyFailed?"failed":allCancelled?"cancelled":allTerminal?"completed":"processing",jobStatuses:next,statusSummary:summary};
  save();
  if(hasCloudJobFinished(previous,next))await loadCloudWorkspace();
  if(state.tab==="video"||state.tab==="cloud")render();
 }catch(error){
  if(showErrors){state.videoApproval={...approval!,statusSummary:"Progress refresh failed: "+(error instanceof Error?error.message:"Retry shortly.")};save();render();}
 }finally{cloudJobsRefreshBusy=false;}
}
function startCloudJobsAutoRefresh(){
 if(cloudJobsRefreshTimer)clearInterval(cloudJobsRefreshTimer);
 cloudJobsRefreshTimer=setInterval(()=>{if(shouldPollCloudJobs(state.videoApproval,document.visibilityState==="visible"))void refreshCloudGenerationJobs();},CLOUD_JOB_POLL_INTERVAL_MS);
 document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&shouldPollCloudJobs(state.videoApproval,true))void refreshCloudGenerationJobs();});
}
function task(name:string,category:string,detail:string){state.tasks.unshift({id:uid(),name,category,status:"needs-engine",created:new Date().toISOString(),detail});save();render();}
function header(k:string,t:string,d:string,a:string){return '<div class="page-head"><div><div class="eyebrow">'+k+'</div><h1>'+t+'</h1><p>'+d+'</p></div>'+a+'</div>';}
function panel(t:string,b:string){return '<section class="panel"><h3>'+t+'</h3>'+b+'</section>';}
function options(a:string[]){return a.map(x=>'<option>'+x+'</option>').join("");}
function list(items:Task[]){return items.length?'<div class="task-list">'+items.map(x=>'<div class="task"><div><b>'+esc(x.name)+'</b><small>'+esc(x.category)+' · '+new Date(x.created).toLocaleString()+'</small></div><span class="status">Engine required</span></div>').join("")+'</div>':'<div class="empty">No production tasks yet.</div>';}
function moduleDesc(id:string){const d:Record<string,string>={explore:"Find a production workspace by task, review available tools and check what is ready to run.",cloud:"Create, organise and reopen projects with shared production records and media.",knowledge:"Collect research, source notes and references alongside the production they support.",series:"Organise multi-season productions, episode runtimes, scene plans and continuity bibles.",director:"Briefs, scripts, hooks, storyboards and shot plans.",canvas:"Connect steps into repeatable multi-engine workflows.",characters:"Reusable character bibles, voices and consent.",cinema:"Camera, lens, lighting, movement and continuity.",images:"Prompting, references, variations and image edits.",video:"Timeline, captions, audio, cutdowns and exports.",voice:"Narration, speech, transcription and dubbing.",enhance:"Upscale, restore, retouch, repair and cleanup.",campaigns:"Ads, UGC concepts, channel variants and batches.",library:"Source media, references and derived assets.",engines:"Provider-neutral adapters and capability readiness.",capabilities:"Search the complete capability registry, requirements and readiness.",provenance:"Inspect completed Content Credentials stages, test evidence and remaining release gates.",runtime:"Persistent projects, original media, local processing jobs and audit events.",readiness:"See what is merged, what is still in progress and which infrastructure gates block a complete release.",billing:"Manage subscription plans, mobile-money renewals, payment history and invoices.",finance:"Revenue intelligence, subscription economics, settlement reconciliation, risk queues and protected finance administration."};return d[id]||"Manage production.";}

function onboardingPanel(){
 const steps=[
  {label:"Create your first creative brief",detail:"Define the audience, promise and visual direction.",tab:"director",done:state.projects.length>0},
  {label:"Build a series or episode plan",detail:"Turn an idea into episodes, scenes and shot-ready direction.",tab:"series",done:state.seriesPlans.length>0},
  {label:"Bring in source media",detail:"Add reference images, audio or video before editing.",tab:"library",done:state.assets.length>0}
 ];
 const completed=steps.filter(item=>item.done).length;
 if(completed===steps.length)return "";
 return '<section class="onboarding-panel" aria-labelledby="onboarding-title"><div class="onboarding-heading"><div><div class="eyebrow">YOUR FIRST PRODUCTION · GETTING STARTED</div><h2 id="onboarding-title">Build your first project</h2><p>Three practical steps take you from an idea to an editable production workspace. Complete them in any order.</p></div><div class="onboarding-progress" role="progressbar" aria-label="Getting started progress" aria-valuemin="0" aria-valuemax="'+steps.length+'" aria-valuenow="'+completed+'"><b>'+completed+'/'+steps.length+'</b><small>complete</small></div></div><div class="onboarding-meter"><i style="width:'+(completed/steps.length*100)+'%"></i></div><div class="onboarding-steps">'+steps.map((item,index)=>'<article class="onboarding-step '+(item.done?'is-complete':'')+'"><span class="onboarding-step-number">'+(item.done?'✓':String(index+1).padStart(2,"0"))+'</span><div><b>'+item.label+'</b><p>'+item.detail+'</p></div><button class="'+(item.done?'quiet':'secondary')+'" data-tab="'+item.tab+'" '+(item.done?'disabled aria-label="Completed"':'')+'>'+(item.done?'Completed':'Start step →')+'</button></article>').join("")+'</div></section>';
}
function continuePanel(){
 const briefs=state.projects.slice().sort((a,b)=>b.created.localeCompare(a.created)).slice(0,3);
 const seriesItems=state.seriesPlans.slice(0,3);
 const briefCards=briefs.map(project=>'<article class="continue-card"><div><small>'+esc(project.style)+' · '+(project.creativeDNA?.completenessScore??"—")+'% brief coverage</small><b>'+esc(project.name)+'</b><p>'+esc(project.brief.slice(0,150))+(project.brief.length>150?"…":"")+'</p><span>'+esc(project.audience||"Audience not specified")+'</span></div><button class="secondary" data-resume-project="'+esc(project.id)+'">Continue brief →</button></article>').join("");
 const seriesCards=seriesItems.map(item=>'<article class="continue-card"><div><small>'+esc(item.format)+' · '+item.seasons.reduce((n,season)=>n+season.episodes.length,0)+' episodes</small><b>'+esc(item.title)+'</b><p>'+esc(item.premise.slice(0,150))+(item.premise.length>150?"…":"")+'</p><span>'+item.seasons.length+' season(s) · '+item.defaults.episodeRuntimeSeconds+'s target runtime</span></div><button class="secondary" data-resume-series="'+esc(item.id)+'">Continue series →</button></article>').join("");
 if(!briefCards&&!seriesCards)return "";
 return '<section class="continue-panel"><div class="section-title"><div><div class="eyebrow">YOUR RECENT WORK · BROWSER PLANNING DRAFTS</div><h2>Continue where you left off</h2></div><span class="muted">Local planning workspace</span></div><div class="continue-grid">'+(briefCards||'<div class="empty">No creative briefs yet.</div>')+(seriesCards||'<div class="empty">No series plans yet.</div>')+'</div></section>';
}
function homeFeaturedJourneys(){
 const journeys=[
  {number:"01",stage:"PLAN & DIRECT",title:"Turn an idea into a production",detail:"Shape the brief, audience promise, visual direction and shot-ready storyboard.",tab:"director",action:"Open AI Director",featured:true},
  {number:"02",stage:"CAMPAIGN FACTORY",title:"Build a complete campaign",detail:"Create channel-ready creative variations with reusable brand and format rules.",tab:"campaigns",action:"Open Campaign Factory"},
  {number:"03",stage:"SERIES PRODUCTION",title:"Develop a repeatable series",detail:"Organise seasons, episodes, scenes, characters and continuity in one bible.",tab:"series",action:"Open Series Producer"},
  {number:"04",stage:"WORKFLOW AUTOMATION",title:"Connect a production pipeline",detail:"Compose reusable steps and inspect requirements before any execution.",tab:"canvas",action:"Open Workflow Canvas"}
 ];
 return '<section class="home-journeys" aria-labelledby="home-journeys-title"><div class="home-section-heading"><div><div class="eyebrow">CHOOSE YOUR STARTING POINT</div><h2 id="home-journeys-title">Make something worth remembering.</h2><p>Purpose-built paths for creators, brands and production teams.</p></div><span class="home-section-note">Four ways to get moving</span></div><div class="home-journey-grid">'+journeys.map(item=>'<button class="home-journey '+(item.featured?'is-featured':'')+'" data-tab="'+item.tab+'" aria-label="'+item.action+'"><span class="home-journey-top"><small>'+item.number+' / '+item.stage+'</small><i aria-hidden="true">↗</i></span><b>'+item.title+'</b><p>'+item.detail+'</p><span class="home-journey-action">'+item.action+' <i aria-hidden="true">→</i></span></button>').join("")+'</div><div class="home-production-flow" aria-label="Production stages"><span><i>01</i> Plan</span><b aria-hidden="true">→</b><span><i>02</i> Create</span><b aria-hidden="true">→</b><span><i>03</i> Refine</span><b aria-hidden="true">→</b><span><i>04</i> Deliver</span></div></section>';
}
function home(){return header("EXECUTIVE VISUALS · CREATIVE PRODUCTION","A clearer path from brief to finished work.","Plan a production, develop its visual direction, create and edit media, then prepare deliverables for review.",'<button class="primary" data-tab="director">＋ New production brief</button>')+onboardingPanel()+
'<div class="hero"><div><span class="eyebrow">YOUR PRODUCTION WORKSPACE</span><h2>Make the work.<br><em>Keep every step connected.</em></h2><p>Bring the brief, scenes, source media, edits and final exports together. Start with a project and move through each stage with a clear record of what is ready and what still needs an engine.</p><button class="light" data-tab="cloud">View projects →</button></div><div class="hero-art"><div class="orbit-card"><small>EXECUTIVE VISUALS</small><b>Production, in one place</b><i>PLAN · CREATE · EDIT · DELIVER</i></div></div></div>'+
renderRuntimeOverview()+continuePanel()+homeFeaturedJourneys()+
'<div class="section-title"><div class="eyebrow">EXPLORE THE PLATFORM</div><h2>All workspaces</h2></div><div class="module-grid">'+tabs.filter(t=>!["home","settings"].includes(t.id)).map(t=>'<button class="module" data-tab="'+t.id+'"><i>'+t.icon+'</i><b>'+t.label+'</b><small>'+moduleDesc(t.id)+'</small><span>Open workspace ↗</span></button>').join("")+'</div><div class="section-title"><div class="eyebrow">RECENT ACTIVITY</div><h2>Production tasks</h2></div>'+list(state.tasks.slice(0,5));}
function renderSeriesEpisodeAiButton(episode:SeriesEpisode):string{
 const disabled=episode.aiStatus==="running";
 const label=episode.modelStoryboard?"Regenerate AI episode pack":"Generate AI episode pack";
 return '<button class="primary" data-series-ai-episode="'+esc(episode.id)+'" '+(disabled?'disabled':'')+'>'+label+' ↗</button>';
}
function renderSeriesEpisodeAi(episode:SeriesEpisode):string{
 const direction=episode.modelCreativeDirection as ModelCreativeDirection|undefined;
 const board=episode.modelStoryboard as ModelStoryboard|undefined;
 if(!direction&&!board&&!episode.aiMessage)return "";
 const scenes=board?.scenes.map(scene=>'<article class="episode-ai-scene"><small>SCENE '+String(scene.number).padStart(2,"0")+' · '+scene.durationSeconds+'s · '+scene.shots.length+' SHOTS</small><b>'+esc(scene.title)+'</b><p>'+esc(scene.purpose)+'</p><p class="muted">'+esc(scene.slugline)+' · '+esc(scene.location)+' · '+esc(scene.timeOfDay)+'</p>'+scene.shots.map(shot=>'<div class="episode-ai-shot"><small>'+esc(shot.shotType)+' · '+shot.durationSeconds+'s · '+esc(shot.framing)+' · '+esc(shot.movement)+'</small><p>'+esc(shot.visualPrompt)+'</p>'+(shot.motionPrompt?'<p class="muted">'+esc(shot.motionPrompt)+'</p>':'')+(shot.narration?'<p><b>Narration:</b> '+esc(shot.narration)+'</p>':'')+(shot.dialogue?'<p><b>Dialogue:</b> '+esc(shot.dialogue)+'</p>':'')+'</div>').join('')+'</article>').join('')||"";
 const characters=board?.characterSuggestions.map(item=>'<li><b>'+esc(item.name)+'</b> · '+esc(item.role)+' — '+esc(item.appearance)+'</li>').join('')||"";
 return '<section class="episode-ai-pack">'+(episode.aiMessage?'<p class="notice">'+esc(episode.aiMessage)+'</p>':'')+(direction?'<h4>'+esc(direction.creativePromise)+'</h4><p>'+esc(direction.strategicThesis)+'</p><div class="episode-ai-hooks"><b>Episode hooks</b><ul>'+direction.hookAngles.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul></div>':'')+(board?'<details open><summary>AI episode storyboard · '+board.scenes.length+' scenes · '+board.scenes.reduce((sum,item)=>sum+item.shots.length,0)+' shots · '+board.durationSeconds+' seconds</summary><p>'+esc(board.logline)+'</p><div class="episode-ai-continuity"><b>Continuity rules</b><ul>'+board.globalContinuityRules.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul></div>'+(characters?'<b>Original character suggestions (review before adding to the Story Bible)</b><ul>'+characters+'</ul>':'')+scenes+'</details>':'')+'</section>';
}
function renderStoryBibleReferencePicker(selectedIds:string[]=[]):string{
 const selected=new Set(selectedIds),images=state.cloudAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("image/")),availableIds=new Set(images.map(asset=>asset.id));
 const legacy=selectedIds.filter(id=>!availableIds.has(id));
 const status=state.cloudMediaReady===false?"Private cloud storage is not connected on this runtime. Reference selection is unavailable until the isolated private media service is configured.":!state.cloudProjectId?"Choose a private cloud project in Cloud projects to browse verified image references.":images.length?"Choose approved image references from the selected private project. Only images are accepted; video and audio files are excluded.":"No private project images are available yet. Upload reference images in Cloud projects, then return here.";
 return '<div class="story-bible-reference-picker"><div class="story-bible-reference-heading"><b>Visual reference assets</b><small>'+images.length+' project image(s) available</small></div><p>'+esc(status)+'</p>'+(images.length?'<div class="story-bible-reference-grid">'+images.map(asset=>'<div class="story-bible-reference-option"><label><input type="checkbox" name="referenceAssetIds" value="'+esc(asset.id)+'" '+(selected.has(asset.id)?'checked':'')+'><span class="story-bible-reference-thumb">'+(cloudAssetUrls.has(asset.id)?'<img src="'+esc(cloudAssetUrls.get(asset.id)!)+'" alt="'+esc(asset.name)+'" loading="lazy">':'<span aria-hidden="true">▧</span>')+'</span><span class="story-bible-reference-info"><b>'+esc(asset.name)+'</b><small>'+esc(asset.mediaType)+' · '+(asset.size/1048576).toFixed(2)+' MB</small></span></label><button type="button" class="secondary" data-cloud-asset-link="'+esc(asset.id)+'">'+(cloudAssetUrls.has(asset.id)?"Open preview":"Load preview")+'</button></div>').join('')+'</div>':'')+(legacy.length?'<div class="story-bible-legacy-references"><small>Previously saved references not currently present in this project are retained:</small>'+legacy.map(id=>'<input type="hidden" name="referenceAssetIds" value="'+esc(id)+'"><code>'+esc(id)+'</code>').join('')+'</div>':'')+'</div>';
}

function renderStoryBibleReferenceAudit(plan:SeriesProductionPlan):string{
 const count=new Set((plan.storyBible?.entries||[]).flatMap(entry=>entry.referenceAssetIds)).size;
 if(state.cloudMediaReady!==true||!state.cloudProjectId)return '<div class="story-bible-reference-audit review"><b>Reference integrity · pending</b><p>Private project storage is not available for verification in this runtime. Existing references are retained, but cannot be confirmed against a live project asset catalogue.</p></div>';
 const audit=auditStoryBibleReferenceAssets(plan,state.cloudAssets,state.cloudProjectId||undefined);
 const problems=audit.missingAssetIds.length+audit.nonImageAssetIds.length+audit.crossProjectAssetIds.length;
 const status=problems?"review":"verified";
 const details=problems?'<ul>'+(audit.missingAssetIds.length?'<li>'+audit.missingAssetIds.length+' missing or unavailable reference(s)</li>':'')+(audit.nonImageAssetIds.length?'<li>'+audit.nonImageAssetIds.length+' non-image reference(s)</li>':'')+(audit.crossProjectAssetIds.length?'<li>'+audit.crossProjectAssetIds.length+' cross-project reference(s)</li>':'')+'</ul>':'<p>All saved references resolve to image assets in the selected private project.</p>';
 return '<div class="story-bible-reference-audit '+status+'"><b>Reference integrity · '+(problems?"Review required":"Verified")+'</b><p>'+audit.resolvedReferences+' / '+count+' references resolved.</p>'+details+'</div>';
}
function renderSeriesProductionPreflight(plan:SeriesProductionPlan):string{
 const preflight=buildSeriesProductionPreflight(plan),report=preflight.report;
 const labels:Record<string,string>={sequence:"Sequence structure",source_media:"Source media integrity",shot_capability:"Shot and engine compatibility",continuity:"Story and visual continuity",rights:"Rights and identity permissions",captions:"Captions and localization",audio:"Audio quality and accessibility",delivery:"Delivery specification and export"};
 const rows=report.checks.map(check=>'<article class="series-preflight-check preflight-'+check.status+'"><div class="series-preflight-check-head"><b>'+esc(labels[check.id]||check.id)+'</b><span>'+esc(check.status.replace(/_/g," "))+'</span></div><p>'+esc(check.summary)+'</p>'+(check.findings.length?'<details><summary>'+check.findings.length+' findings</summary><ul>'+check.findings.slice(0,8).map(item=>'<li><b>'+esc(item.code.replace(/_/g," "))+'</b> · '+esc(item.detail)+'</li>').join('')+'</ul></details>':'')+'</article>').join('');
 const decision=report.decision==="blocked"?"Blocked":report.decision==="ready_for_human_approval"?"Ready for human approval":"Review required";
 return '<section class="panel series-production-preflight"><div class="section-title"><div><div class="eyebrow">EXECUTIVE PRODUCTION CONTROL · EVIDENCE GATES</div><h3>Production readiness</h3><p class="muted">Eight evidence-backed gates before production approval. Missing evidence stays unverified.</p></div><span class="status preflight-decision-'+report.decision+'">'+decision+'</span></div><div class="series-preflight-summary"><div><b>'+report.counts.passed+'/'+report.counts.total+'</b><small>GATES PASSED</small></div><div><b>'+report.counts.review+'</b><small>NEED REVIEW</small></div><div><b>'+report.counts.blocked+'</b><small>BLOCKED</small></div><div><b>'+report.counts.notRun+'</b><small>NOT VERIFIED</small></div></div><div class="series-preflight-progress"><span style="width:'+(report.counts.passed/report.counts.total*100)+'%"></span></div><div class="series-preflight-grid">'+rows+'</div><p class="muted">Planning and evidence assessment only. Human approval is not granted; no provider was submitted, no credits reserved, no media rendered and nothing published.</p></section>';
}

function renderSeriesContinuityAudit(plan:SeriesProductionPlan):string{
 const audit:SeriesContinuityAudit=auditSeriesContinuity(plan);
 const issue=(x:SeriesContinuityAudit["issues"][number])=>'<article class="continuity-audit-issue continuity-'+x.severity+'"><div><b>'+esc(x.title)+'</b><small>'+esc(x.code.replace(/_/g," "))+'</small></div><p>'+esc(x.detail)+'</p>'+(x.episodeTitle?'<small>'+esc(x.episodeTitle)+(x.sceneId?' · '+esc(x.sceneId):'')+(x.shotId?' · '+esc(x.shotId):'')+'</small>':'')+'</article>';
 return '<section class="panel series-continuity-audit"><div class="section-title"><div><div class="eyebrow">PRODUCTION QUALITY · CONTINUITY INTELLIGENCE</div><h3>Story-world continuity audit</h3><p class="muted">Structural coverage of story-bible links across scenes and shots, not visual similarity verification.</p></div><span class="status">'+audit.coveragePercent+'% shot coverage</span></div><div class="continuity-audit-metrics"><div><b>'+audit.shotCount+'</b><small>PLANNED SHOTS</small></div><div><b>'+audit.linkedShotCount+'</b><small>LINKED SHOTS</small></div><div><b>'+audit.storyBibleEntryCount+'</b><small>BIBLE RECORDS</small></div><div><b>'+audit.blockerCount+'</b><small>BLOCKERS</small></div></div><div class="continuity-audit-bar"><span style="width:'+audit.coveragePercent+'%"></span></div><div class="continuity-audit-episodes">'+audit.episodes.map(ep=>'<div><span>'+esc(ep.title)+'</span><b>'+ep.coveragePercent+'%</b><small>'+ep.linkedShotCount+'/'+ep.shotCount+' shots linked</small></div>').join('')+'</div><div class="continuity-audit-summary"><span>'+audit.blockerCount+' blockers</span><span>'+audit.warningCount+' warnings</span><span>'+audit.infoCount+' notes</span><strong>'+(audit.productionReviewReady?'Ready for human production review':'Resolve continuity gaps before production review')+'</strong></div>'+(audit.issues.length?'<div class="continuity-audit-issues">'+audit.issues.map(issue).join('')+'</div>':'<p class="muted">No structural issues detected. Visual references and creative choices still require human review.</p>')+'<p class="muted">Planning audit only · no provider calls, generation, credits or publication.</p></section>';
}

function renderSeriesShotReadiness(plan:SeriesProductionPlan):string{
 const audit:SeriesShotReadinessAudit=auditSeriesShotReadiness(plan);
 const issue=(x:SeriesShotReadinessAudit["issues"][number])=>'<article class="shot-readiness-issue readiness-'+x.severity+'"><div><b>'+esc(x.title)+'</b><small>'+esc(x.code.replace(/_/g," "))+'</small></div><p>'+esc(x.detail)+'</p><small>'+esc(x.episodeTitle)+' · '+esc(x.sceneTitle)+(x.shotId?' · '+esc(x.shotId):'')+'</small></article>';
 return '<section class="panel series-shot-readiness"><div class="section-title"><div><div class="eyebrow">CINEMA INTELLIGENCE · PRE-GENERATION QUALITY</div><h3>Shot production readiness</h3><p class="muted">Checks creative direction and continuity references before a team commits to generation.</p></div><span class="status">'+audit.readinessPercent+'% ready</span></div><div class="shot-readiness-metrics"><div><b>'+audit.readyShotCount+'/'+audit.shotCount+'</b><small>READY SHOTS</small></div><div><b>'+audit.blockerCount+'</b><small>BLOCKERS</small></div><div><b>'+audit.warningCount+'</b><small>WARNINGS</small></div><div><b>'+audit.infoCount+'</b><small>IMPROVEMENTS</small></div></div><div class="continuity-audit-bar"><span style="width:'+audit.readinessPercent+'%"></span></div><div class="continuity-audit-episodes">'+audit.episodes.map(ep=>'<div><span>'+esc(ep.episodeTitle)+'</span><b>'+ep.readinessPercent+'%</b><small>'+ep.readyShotCount+'/'+ep.shotCount+' shots production-ready</small></div>').join('')+'</div><div class="continuity-audit-summary"><strong>'+(audit.productionReviewReady?'Ready for human production review':'Resolve blockers and strengthen shot direction')+'</strong></div>'+(audit.issues.length?'<div class="shot-readiness-issues">'+audit.issues.map(issue).join('')+'</div>':'<p class="muted">No shot-direction issues detected. Human creative and visual review is still required.</p>')+'<p class="muted">Planning preflight only · no provider calls, credits, rendering or publication. Exact provider limits are checked at execution.</p></section>';
}
let seriesExportMessage="";
function series(){
 const active=state.seriesPlans.find(item=>item.id===state.activeSeriesId);
 const cards=state.seriesPlans.map(item=>'<article class="project"><small>'+esc(item.format.toUpperCase())+' · '+item.seasons.length+' SEASON(S)</small><b>'+esc(item.title)+'</b><p>'+esc(item.premise)+'</p><span>'+item.seasons.reduce((n,s)=>n+s.episodes.length,0)+' episodes · '+item.defaults.episodeRuntimeSeconds+'s each</span><button class="secondary" data-series-open="'+esc(item.id)+'">Open production</button></article>').join("");
 return header("EPISODIC PRODUCTION SYSTEM","Series producer","Organise productions into seasons, episodes and shot-ready clips. Each episode can receive model-backed creative direction and a validated storyboard; individual generated clips remain within the 30-second production limit.",'<button class="secondary" data-action="export">Export production data</button>')+
 '<div class="two-col"><section class="panel"><div class="eyebrow">01 · SERIES BIBLE</div><h2>Create a series</h2><form id="series-create"><label>Series title</label><input name="title" maxlength="120" required placeholder="Future Makers"><label>Series premise</label><textarea name="premise" rows="3" maxlength="3000" required placeholder="What is this series about, who is it for, and why should viewers return?"></textarea><div class="form-grid"><div><label>Format</label><select name="format"><option value="documentary">Documentary</option><option value="docuseries">Docuseries</option><option value="education">Educational series</option><option value="fiction">Fiction / drama</option><option value="interview">Interview / talk show</option><option value="brand">Brand / campaign series</option><option value="children">Family / children</option><option value="shorts">Short-form episodic</option></select></div><div><label>Genre / subject</label><input name="genre" placeholder="Science, culture, business…"></div></div><div class="form-grid"><div><label>Seasons</label><select name="seasonCount"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></div><div><label>Episodes per season</label><select name="episodesPerSeason"><option>3</option><option>4</option><option selected>6</option><option>8</option><option>10</option><option>12</option></select></div></div><div class="form-grid"><div><label>Episode runtime</label><select name="episodeRuntimeSeconds"><option value="30">30 seconds</option><option value="60">1 minute</option><option value="90">1.5 minutes</option><option value="120">2 minutes</option><option value="180" selected>3 minutes</option><option value="240">4 minutes</option><option value="300">5 minutes</option><option value="600">10 minutes</option><option value="900">15 minutes</option><option value="1200">20 minutes</option><option value="1800">30 minutes · maximum</option></select></div><div><label>Shot / clip target</label><select name="shotLengthSeconds"><option>4</option><option>6</option><option selected>8</option><option>10</option><option>15</option><option>20</option><option>30</option></select></div></div><div class="form-grid"><div><label>Aspect ratio</label><select name="aspectRatio"><option>16:9</option><option>9:16</option><option>1:1</option><option>4:3</option><option>21:9</option></select></div><div><label>Frame rate</label><select name="frameRate"><option value="24">24 fps · cinematic</option><option value="25">25 fps · broadcast</option><option value="30" selected>30 fps · digital</option><option value="50">50 fps</option><option value="60">60 fps</option></select></div></div><div class="form-grid"><div><label>Master resolution</label><select name="resolution"><option>1080p</option><option selected>1440p</option><option>2160p · 4K</option></select></div><div><label>Visual direction</label><select name="visualStyle"><option>Cinematic realism</option><option>Documentary naturalism</option><option>Premium commercial</option><option>Stylised animation</option><option>Editorial / photoreal</option><option>Mixed-media</option></select></div></div><div class="form-grid"><div><label>Language</label><input name="language" value="English" maxlength="40"></div><div><label>Voice approach</label><select name="voiceMode"><option>Natural narration</option><option>Character dialogue</option><option>Presenter-led</option><option>Interview-led</option><option>No voice · visual storytelling</option></select></div></div><div class="form-grid"><div><label>Camera language</label><select name="cameraLanguage"><option>Mixed cinematic coverage</option><option>Locked-off / tripod</option><option>Handheld documentary</option><option>Gimbal / steadicam</option><option>Drone / aerial</option><option>Macro / detail</option><option>Dynamic motion</option></select></div><div><label>Shot composition</label><select name="shotComposition"><option>Mixed shot scale</option><option>Wide establishing</option><option>Medium coverage</option><option>Close-up / emotional</option><option>Vertical mobile-first</option><option>Symmetrical / graphic</option></select></div></div><div class="form-grid"><div><label>Story pacing</label><select name="pacing"><option>Cinematic dramatic</option><option>Measured documentary</option><option>Fast social-first</option><option>Conversational</option><option>High-energy montage</option></select></div><div><label>Color grade</label><select name="colorGrade"><option>Natural / true-to-life</option><option>Warm filmic</option><option>Cool / scientific</option><option>High contrast</option><option>Soft pastel</option><option>Neutral broadcast</option></select></div></div><div class="form-grid"><div><label>Captions</label><select name="captions"><option>Burned-in captions</option><option>Separate subtitle track</option><option>Both</option><option>None</option></select></div><div><label>Music direction</label><select name="music"><option>Adaptive cinematic score</option><option>Documentary atmospheric</option><option>Minimal / restrained</option><option>Energetic / upbeat</option><option>No music</option></select></div></div><label>Continuity / production notes</label><textarea name="continuity" rows="2" maxlength="2000" placeholder="Recurring presenter, wardrobe rules, locations, brand rules, tone…"></textarea><button class="primary wide">＋ Build series, seasons and episode plans</button></form></section><section class="panel"><div class="eyebrow">02 · SERIES LIBRARY</div><h2>Your productions</h2>'+(cards||'<div class="empty">No series yet. Create a series bible to organise your first season.</div>')+'</section></div>'+
 (active?'<section class="panel"><div class="eyebrow">ACTIVE PRODUCTION · '+esc(active.format.toUpperCase())+'</div><h2>'+esc(active.title)+'</h2><p>'+esc(active.premise)+'</p><p>'+active.defaults.episodeRuntimeSeconds+'s per episode · '+esc(active.defaults.aspectRatio)+' · '+active.defaults.frameRate+' fps · '+esc(active.defaults.resolution)+' · '+esc(active.defaults.visualStyle)+' · '+esc(active.defaults.cameraLanguage)+' · '+esc(active.defaults.pacing)+' · '+esc(active.defaults.colorGrade)+'</p><b>Continuity bible</b><p>'+esc(active.continuityNotes||"Add recurring character, wardrobe, location and visual rules before generation.")+'</p><form class="form-grid story-bible-global-rules" data-series-bible-global-rules><label>Global story-world rules<textarea name="globalRules" rows="3" maxlength="4000" placeholder="Rules every episode and shot must preserve: character identity, wardrobe, world geography, brand safety, tone…">'+esc(active.storyBible?.globalRules||"")+'</textarea></label><button class="secondary">Save global rules</button></form><div class="section-title"><div class="eyebrow">STORY-WORLD REGISTRY</div><h3>Characters, places, props and rules</h3></div><form id="series-bible-entry" class="form-grid"><select name="kind"><option value="character">Character / presenter</option><option value="location">Location</option><option value="prop">Prop</option><option value="wardrobe">Wardrobe</option><option value="voice">Voice identity</option><option value="brand-rule">Brand rule</option></select><input name="name" required maxlength="120" placeholder="Record name"><textarea name="description" required maxlength="2000" placeholder="Identity, role, appearance or purpose"></textarea><textarea name="visualRules" maxlength="2000" placeholder="Continuity rules: appearance, behaviour, camera or lighting constraints"></textarea><input name="tags" placeholder="Tags, separated by commas">'+renderStoryBibleReferencePicker()+'<button class="secondary">＋ Add to story bible</button></form><div class="project-grid">'+(active.storyBible?.entries||[]).map(entry=>'<article class="project"><small>'+esc(entry.kind.toUpperCase())+' · '+entry.referenceAssetIds.length+' REFERENCE(S)</small><b>'+esc(entry.name)+'</b><p>'+esc(entry.description)+'</p><span>'+esc(entry.visualRules||entry.tags.join(" · ")) +'</span><details class="story-bible-edit"><summary>Edit continuity record</summary><form class="form-grid" data-series-bible-edit="'+esc(entry.id)+'"><label>Type<select name="kind"><option value="character" '+(entry.kind==="character"?"selected":"")+'>Character / presenter</option><option value="location" '+(entry.kind==="location"?"selected":"")+'>Location</option><option value="prop" '+(entry.kind==="prop"?"selected":"")+'>Prop</option><option value="wardrobe" '+(entry.kind==="wardrobe"?"selected":"")+'>Wardrobe</option><option value="voice" '+(entry.kind==="voice"?"selected":"")+'>Voice identity</option><option value="brand-rule" '+(entry.kind==="brand-rule"?"selected":"")+'>Brand rule</option></select></label><label>Name<input name="name" required maxlength="120" value="'+esc(entry.name)+'"></label><label>Description<textarea name="description" required maxlength="2000" rows="3">'+esc(entry.description)+'</textarea></label><label>Visual rules<textarea name="visualRules" maxlength="2000" rows="3">'+esc(entry.visualRules)+'</textarea></label><label>Tags<input name="tags" value="'+esc(entry.tags.join(", "))+'"></label>'+renderStoryBibleReferencePicker(entry.referenceAssetIds)+'<button class="secondary">Save changes</button></form></details></article>').join("")+'</div>'+renderStoryBibleReferenceAudit(active)+renderSeriesProductionPreflight(active)+renderSeriesContinuityAudit(active)+renderSeriesShotReadiness(active)+active.seasons.map(season=>'<div class="section-title"><div><div class="eyebrow">SEASON '+season.number+'</div><h2>'+esc(season.title)+'</h2></div><button class="secondary" data-series-season-package="'+esc(season.id)+'">Export season production pack ↓</button></div><div class="project-grid">'+season.episodes.map(ep=>'<article class="project"><small>EPISODE '+String(ep.number).padStart(2,"0")+' · '+ep.runtimeSeconds+' SEC · '+ep.scenes.length+' SCENES</small><b>'+esc(ep.title)+'</b><p>'+ep.scenes.map(scene=>'<div class="scene-binding"><span>'+esc(scene.title)+' ('+scene.durationSeconds+'s)</span><form class="form-grid" data-series-scene-bible="'+esc(ep.id)+'" data-scene-id="'+esc(scene.id)+'"><label>Continuity records for this scene<select name="entryIds" multiple size="3">'+(active.storyBible?.entries||[]).map(entry=>'<option value="'+esc(entry.id)+'" '+((scene.storyBibleEntryIds||[]).includes(entry.id)?'selected':'')+'>'+esc(entry.kind.toUpperCase()+' · '+entry.name)+'</option>').join('')+'</select></label><button class="secondary">Save scene references</button></form>'+'<details class="episode-shot-details"><summary>'+scene.shots.length+' shot direction & continuity controls</summary>'+scene.shots.map((shot,index)=>'<form class="form-grid shot-direction" data-series-shot-direction="'+esc(ep.id)+'" data-scene-id="'+esc(scene.id)+'" data-shot-id="'+esc(shot.id)+'"><small>SHOT DIRECTION · '+String(index+1).padStart(2,"0")+'</small><label>Action / prompt<textarea name="prompt" maxlength="2000" rows="2">'+esc(shot.prompt)+'</textarea></label><div class="form-grid"><label>Camera<input name="camera" maxlength="240" value="'+esc(shot.camera||"")+'" placeholder="e.g. slow dolly-in"></label><label>Framing<input name="framing" maxlength="160" value="'+esc(shot.framing||"")+'" placeholder="e.g. medium close-up"></label><label>Movement<input name="movement" maxlength="240" value="'+esc(shot.movement||"")+'" placeholder="e.g. subject crosses frame left to right"></label><label>Lens<input name="lens" maxlength="120" value="'+esc(shot.lens||"")+'" placeholder="e.g. 50mm natural perspective"></label></div><label>Negative prompt<textarea name="negativePrompt" maxlength="1200" rows="2">'+esc(shot.negativePrompt||"")+'</textarea></label><button class="secondary">Save shot direction</button></form><form class="form-grid shot-binding" data-series-shot-bible="'+esc(ep.id)+'" data-scene-id="'+esc(scene.id)+'" data-shot-id="'+esc(shot.id)+'"><small>SHOT '+String(index+1).padStart(2,"0")+' · '+shot.durationSeconds+' SEC</small><label>'+esc(shot.prompt)+'<select name="entryIds" multiple size="2">'+(active.storyBible?.entries||[]).map(entry=>'<option value="'+esc(entry.id)+'" '+((shot.storyBibleEntryIds||[]).includes(entry.id)?'selected':'')+'>'+esc(entry.kind.toUpperCase()+' · '+entry.name)+'</option>').join('')+'</select></label><button class="secondary">Save shot references</button></form>').join('')+'</details></div>').join('')+'</p><span>'+ep.scenes.reduce((n,scene)=>n+scene.shots.length,0)+' planned clips · '+ep.status+'</span><form class="form-grid" data-episode-overrides="'+esc(ep.id)+'"><label>Runtime<select name="episodeRuntimeSeconds"><option value="">Series default</option><option value="30">30 sec</option><option value="60">1 min</option><option value="90">1.5 min</option><option value="120">2 min</option><option value="180">3 min</option><option value="240">4 min</option><option value="300">5 min</option><option value="600">10 min</option><option value="900">15 min</option><option value="1200">20 min</option><option value="1800">30 min</option></select></label><label>Aspect ratio<select name="aspectRatio"><option value="">Series default</option><option>16:9</option><option>9:16</option><option>1:1</option><option>4:3</option><option>3:4</option><option>21:9</option></select></label><label>Visual style<input name="visualStyle" maxlength="80" placeholder="Inherit series visual style"></label><label>Camera language<input name="cameraLanguage" maxlength="100" placeholder="Inherit series camera language"></label><button class="secondary">Save episode overrides</button><button type="button" class="secondary" data-series-reset-overrides="' + esc(ep.id) + '">Reset to series defaults</button></form>'+renderSeriesEpisodeAiButton(ep)+'<button class="secondary" data-series-shot-package="'+esc(ep.id)+'">Download shot package ↓</button><button class="secondary" data-series-timeline="'+esc(ep.id)+'">Create editing timeline ↗</button>'+renderSeriesEpisodeAi(ep)+'</article>').join("")+'</div>').join("")+'<p class="muted">These are editable planning scaffolds, not generated scripts or rendered media. Generation requires a compatible engine and approval.</p>'+(seriesExportMessage?'<div class="notice" role="status">'+esc(seriesExportMessage)+'</div>':'')+'<button class="primary" data-action="publish-series-cloud">Save series to cloud project ↗</button></section>':'');
}

function creativeArtifactHistoryPanel(type:"creative_direction"|"storyboard",project:Project|undefined){
 if(!project?.apiProjectId)return "";
 if(creativeArtifactHistoryProjectId!==project.apiProjectId)return '<section class="project"><small>VERSION HISTORY</small><p class="muted">Loading saved project versions…</p></section>';
 const items=creativeArtifactHistory.filter(item=>item.type===type).sort((a,b)=>b.revision-a.revision);
 const title=type==="creative_direction"?"Creative direction versions":"Storyboard versions";
 if(!items.length)return '<section class="project"><small>VERSION HISTORY</small><b>'+title+'</b><p class="muted">No saved versions yet. Generate and save a project artifact to begin its history.</p></section>';
 return '<section class="project"><div class="section-title"><div><div class="eyebrow">IMMUTABLE PROJECT HISTORY</div><h3>'+title+' · '+items.length+'</h3></div></div>'+items.map(item=>{
  const date=Number.isNaN(Date.parse(item.createdAt))?item.createdAt:new Date(item.createdAt).toLocaleString();
  return '<article class="shot-body"><div class="creative-plan-meta"><span class="status">Revision '+item.revision+'</span><span>'+esc(date)+'</span><span>'+esc(item.model||"Model not recorded")+'</span></div><small>Input '+esc(item.inputHash.slice(0,12))+'… · Output '+esc(item.contentHash.slice(0,12))+'…</small><button class="secondary" data-creative-artifact-restore="'+esc(item.id)+'" data-creative-artifact-type="'+type+'">Restore revision '+item.revision+'</button></article>';
 }).join("")+'</section>';
}
function modelCreativeDirectionPanel(){
 const project=state.projects.find(item=>item.id===state.activeProject),direction=project?.modelCreativeDirection;
 const section=(label:string,items:string[])=>items.length?'<div class="section-title"><div class="eyebrow">'+esc(label)+'</div></div><ul>'+items.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul>':'';
 const routes=direction?.creativeRoutes.map(route=>'<article class="project"><small>'+esc(route.name)+'</small><b>'+esc(route.angle)+'</b><p>'+esc(route.tradeoff)+'</p></article>').join('')||'';
 const body=(state.directorAiBusy?'<p class="muted">The configured text model is analysing the brief. No image or video provider is being called.</p>':'')+(state.directorAiMessage?'<p class="notice">'+esc(state.directorAiMessage)+'</p>':'')+(direction?'<div class="creative-plan-meta"><span class="status">Model-backed proposal</span><span>'+esc(direction.generatedAt)+'</span><span>Input fingerprint '+esc(direction.inputHash.slice(0,12))+'…</span>'+(project?.creativeDirectionRevision?'<span class="status">Saved version '+project.creativeDirectionRevision+'</span>':'')+'</div><h3>'+esc(direction.creativePromise)+'</h3><p>'+esc(direction.strategicThesis)+'</p><p class="muted">'+esc(direction.audienceContract)+'</p><div class="project-grid">'+routes+'</div>'+section("EMOTIONAL JOURNEY",direction.emotionalJourney)+section("HOOK OPTIONS",direction.hookAngles)+section("STORY BEATS",direction.storyBeats)+section("VISUAL GRAMMAR",direction.visualGrammar)+section("SOUND IDENTITY",direction.soundIdentity)+section("PRODUCTION PILLARS",direction.productionPillars)+section("DISTRIBUTION CUTS",direction.distributionCuts)+section("PROOF, RIGHTS & TRUST",direction.proofAndTrustChecks)+section("ASSUMPTIONS",direction.assumptions)+section("OPEN QUESTIONS",direction.openQuestions)+section("RISK FLAGS",direction.riskFlags)+'<small class="muted">Model: '+esc(direction.model)+' · Review and edit this proposal before using it in a storyboard.</small>':'<div class="empty">No model-backed direction yet. Compile the brief, then explicitly request analysis. The deterministic compiler remains available without a model call.</div>');
 return panel("Model-backed creative direction",body+creativeArtifactHistoryPanel("creative_direction",project));
}
function renderCinematicShotDesignAudit(shots:ModelStoryboardShot[]):string{
 const audit=auditCinematicShotDesign(shots);
 const label=audit.status==="complete"?"Camera plan complete":audit.status==="review"?"Camera plan needs review":"Camera direction incomplete";
 return '<section class="cinematic-shot-audit"><div class="cinematic-shot-audit-head"><div><div class="eyebrow">CINEMATIC CAMERA GRAMMAR</div><b>'+label+'</b><small>'+audit.shotCount+' shots · '+audit.overallScore+'% camera-direction coverage</small></div><div class="cinematic-shot-score">'+audit.overallScore+'<small>/100</small></div></div><div class="cinematic-shot-meter"><span style="width:'+audit.overallScore+'%"></span></div><div class="cinematic-shot-coverage">'+audit.fieldCoverage.map(item=>'<span><b>'+item.coverage+'%</b> '+esc(item.label)+'</span>').join('')+'</div>'+(audit.findings.length?'<ul>'+audit.findings.slice(0,8).map(item=>'<li><b>Shot '+item.shotNumber+':</b> '+esc(item.missing.join(', '))+'</li>').join('')+'</ul>':'<p class="muted">Every shot has a declared camera and lighting plan. This is metadata validation, not visual inspection.</p>')+'<small class="muted">Coverage measures declared shot metadata only. It does not inspect generated frames or guarantee model adherence.</small></section>';
}
function modelStoryboardPanel(){
 const project=state.projects.find(item=>item.id===state.activeProject),board=project?.modelStoryboard,direction=project?.modelCreativeDirection;
 const linkedCloudProject=project?.id?state.cloudProjectLinks[project.id]:undefined;
 const savedVersion=project?.storyboardRevision?'<p class="notice">Saved project storyboard version '+project.storyboardRevision+'.</p>':'';
 const scenes=board?.scenes.map((scene,sceneIndex)=>'<article class="project"><small>SCENE '+String(scene.number).padStart(2,"0")+' · '+scene.durationSeconds+' SEC · '+scene.shots.length+' SHOT(S)</small><label>Scene title<input data-model-storyboard-scene-field="title" data-scene-index="'+sceneIndex+'" value="'+esc(scene.title)+'"></label><label>Slugline<input data-model-storyboard-scene-field="slugline" data-scene-index="'+sceneIndex+'" value="'+esc(scene.slugline)+'"></label><label>Scene purpose<textarea data-model-storyboard-scene-field="purpose" data-scene-index="'+sceneIndex+'">'+esc(scene.purpose)+'</textarea></label><details><summary>Review and edit '+scene.shots.length+' shot(s)</summary>'+scene.shots.map((shot,shotIndex)=>'<div class="shot-body"><small>SHOT '+String(shot.number).padStart(3,"0")+' · '+shot.durationSeconds+' SEC · '+esc(shot.shotType.toUpperCase())+'</small><b>'+esc(shot.framing)+' · '+esc(shot.angle)+' · '+esc(shot.movement)+'</b><div class="cinematic-shot-fields"><label>Camera body / format<input data-model-storyboard-shot-field="cameraBody" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.cameraBody||"") +'" placeholder="Large-format cinema camera"></label><label>Lens / focal length<input data-model-storyboard-shot-field="lens" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.lens||"") +'" placeholder="35mm anamorphic"></label><label>Aperture<input data-model-storyboard-shot-field="aperture" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.aperture||"") +'" placeholder="T2.8"></label><label>Camera height<input data-model-storyboard-shot-field="cameraHeight" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.cameraHeight||"") +'" placeholder="Eye level, 1.5m"></label><label>Focus target<input data-model-storyboard-shot-field="focusTarget" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.focusTarget||"") +'" placeholder="Subject eyes / product detail"></label><label>Depth of field<input data-model-storyboard-shot-field="depthOfField" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.depthOfField||"") +'" placeholder="Shallow, controlled falloff"></label><label>Composition<input data-model-storyboard-shot-field="composition" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.composition||"") +'" placeholder="Rule of thirds, negative space"></label><label>Movement path<input data-model-storyboard-shot-field="movementPath" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.movementPath||"") +'" placeholder="Slow dolly in, screen-left to center"></label><label>Lighting setup<input data-model-storyboard-shot-field="lighting" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.lighting||"") +'" placeholder="Soft key, negative fill, rim"></label><label>Color grade<input data-model-storyboard-shot-field="colorGrade" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+esc(shot.colorGrade||"") +'" placeholder="Warm highlights, neutral shadows"></label></div><label>Action<textarea data-model-storyboard-shot-field="action" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'">'+esc(shot.action)+'</textarea></label><label>Still-image prompt<textarea data-model-storyboard-shot-field="visualPrompt" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'">'+esc(shot.visualPrompt)+'</textarea></label><label>Motion prompt<textarea data-model-storyboard-shot-field="motionPrompt" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'">'+esc(shot.motionPrompt)+'</textarea></label><label>Proof reference<textarea data-model-storyboard-shot-field="proofReference" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'">'+esc(shot.proofReference)+'</textarea></label><div class="form-grid"><label>Continuity in<textarea data-model-storyboard-shot-field="continuityIn" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'">'+esc(shot.continuityIn)+'</textarea></label><label>Continuity out<textarea data-model-storyboard-shot-field="continuityOut" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'">'+esc(shot.continuityOut)+'</textarea></label></div><label>Duration (seconds)<input type="number" min="1" max="60" step="1" data-model-storyboard-shot-field="durationSeconds" data-scene-index="'+sceneIndex+'" data-shot-index="'+shotIndex+'" value="'+shot.durationSeconds+'"></label><small class="muted">Transition: '+esc(shot.transitionOut)+' · Sound: '+esc(shot.soundCue)+'</small></div>').join('')+'</details></article>').join('')||'';
 const total=board?.scenes.reduce((sum,scene)=>sum+scene.shots.reduce((n,shot)=>n+shot.durationSeconds,0),0)||0;
 const cameraAudit=board?renderCinematicShotDesignAudit(board.scenes.flatMap(scene=>scene.shots)):"";
 const body=savedVersion+cameraAudit+creativeArtifactHistoryPanel("storyboard",project)+(state.storyboardAiBusy?'<p class="muted">The model is compiling scenes and timed shots. No media provider is being called.</p>':'')+(state.storyboardAiMessage?'<p class="notice">'+esc(state.storyboardAiMessage)+'</p>':'')+(board?'<div class="creative-plan-meta"><span class="status">Model-generated storyboard · editable draft</span><span>'+esc(board.model)+'</span><span>'+esc(board.generatedAt)+'</span><span>'+total+' / '+board.targetDurationSeconds+' sec</span><button class="secondary" data-model-storyboard-export>Export JSON ↓</button><button class="secondary" data-model-storyboard-save-revision '+(project?.storyboardArtifactId&&project?.apiProjectId?'':'disabled title="Generate and save a model storyboard first"')+'>Save edited revision</button><button class="primary" data-model-storyboard-create-timeline '+(linkedCloudProject?.id?'':'disabled title="Save this production to an authorized cloud project first"')+'>Create cloud timeline ↗</button></div>'+(total===board.targetDurationSeconds?'<p class="notice">Shot durations match the target runtime.</p>':'<p class="notice">Review timing: edited shot durations total '+total+' seconds; target is '+board.targetDurationSeconds+' seconds.</p>')+'<p>'+esc(board.logline)+'</p><div class="notice">PLANNING ONLY · Review the creative direction, rights and character references before generation. No provider has been called and no credits have been spent.</div><section class="storyboard-generation-controls"><div class="eyebrow">APPROVED VIDEO GENERATION</div><p class="muted">Run a fresh server-side provider/model/price check, approve an exact budget ceiling, then submit the reviewed shots to the durable cloud queue. Provider execution remains separately gated.</p><label class="rights-confirm"><input type="checkbox" data-model-storyboard-rights> I confirm that the prompts and any referenced material are rights-cleared, and that no unapproved real-person likeness or voice is requested.</label><button class="secondary" data-storyboard-preflight="model" '+(linkedCloudProject?.id?'':'disabled title="Save this production to an authorized cloud project first"')+'>Check generation readiness</button><div class="notice" data-storyboard-preflight-result hidden></div><div class="notice" data-storyboard-approval-controls hidden><b>Approve production budget</b><p>Confirm the verified quote ceiling. This records approval only; it does not submit provider requests or reserve credits.</p><label>Maximum approved budget (<span data-storyboard-budget-currency></span>)</label><input type="number" min="0" step="0.000001" data-storyboard-budget placeholder="Enter budget ceiling"><button class="primary" data-storyboard-approve>Record budget approval</button></div><div class="notice" data-storyboard-approval-result hidden></div><div class="notice" data-storyboard-submit-controls '+(state.videoApproval?.localProjectId===project?.id&&state.videoApproval?.storyboardSource==="model"?'':'hidden')+'><b>Cloud generation queue</b><p>Submit approved shots to the durable cloud queue. This creates jobs only; provider execution occurs in the separately enabled worker.</p><button class="primary" data-storyboard-submit>Submit approved shots to cloud queue</button></div><div class="notice" data-storyboard-submit-result hidden></div><div class="notice" data-storyboard-job-status '+(state.videoApproval?.submitted&&state.videoApproval?.localProjectId===project?.id&&state.videoApproval?.storyboardSource==="model"?'':'hidden')+'>'+esc(state.videoApproval?.statusSummary||'Generation jobs are queued.')+'</div><button class="secondary" data-storyboard-refresh-jobs '+(state.videoApproval?.submitted&&state.videoApproval?.localProjectId===project?.id&&state.videoApproval?.storyboardSource==="model"?'':'hidden')+'>Refresh now · auto-refresh every 5 seconds</button>'+(state.videoApproval?.submitted&&state.videoApproval?.localProjectId===project?.id&&state.videoApproval?.storyboardSource==="model"?'<div class="video-generation-jobs">'+(state.videoApproval.jobStatuses||[]).map(job=>'<div class="video-generation-job"><span>Shot '+(job.shotIndex+1)+' · '+esc(job.status)+' · '+job.progress+'%</span>'+((state.videoApproval?.backend==="neon-postgres"?job.status==="queued":["queued","processing","running"].includes(job.status))?'<button class="secondary" data-storyboard-cancel="'+esc(job.jobId)+'">Cancel job</button>':'')+'</div>').join("")+'</div>':'')+(state.videoApproval?.status==="succeeded"&&state.videoApproval?.localProjectId===project?.id&&state.videoApproval?.storyboardSource==="model"&&!state.videoApproval?.timelineCreated?'<button class="primary" data-storyboard-build-generated-timeline>Build timeline from completed shots ↗</button>':'')+'</section><div class="project-grid">'+scenes+'</div><small class="muted">Input fingerprint '+esc(board.inputHash.slice(0,12))+'… · Review character suggestions, proof references and rights before production.</small>':'<div class="empty">Generate a model-backed Creative Director proposal first. The storyboard compiler will turn its reviewed story beats and visual grammar into editable scenes and timed shots.</div>');
 return panel("Model-backed storyboard compiler",body)+(direction?'<div class="section-title"><button class="primary" data-creative-storyboard-generate '+(state.storyboardAiBusy?'disabled':'')+'>'+(board?'Regenerate model storyboard':'Compile model storyboard')+' ↗</button></div>':'');
}
function projects(){return state.projects.length?'<div class="project-grid">'+state.projects.map(p=>'<article class="project"><small>'+esc(p.style)+' · '+(p.creativeDNA?.completenessScore??"—")+'% brief coverage</small><b>'+esc(p.name)+'</b><p>'+esc(p.brief)+'</p><span>'+esc(p.audience||"Audience not specified")+'</span><button class="secondary" data-resume-project="'+esc(p.id)+'">Open this brief →</button></article>').join("")+'</div>':'<div class="empty">No projects yet. Create a brief to start.</div>';}
function renderCreativeStoryboard(project?:Project){
 const board=project?.storyboard;if(!board)return "";
 const linkedCloudProject=project?.id?state.cloudProjectLinks[project.id]:undefined;
 return '<section class="panel"><div class="section-title"><div><div class="eyebrow">02 · SHOT-READY STORYBOARD</div><h2>'+esc(board.title)+'</h2><p>'+board.durationSeconds+' seconds · '+board.sceneCount+' scenes · '+board.shotCount+' timed shots</p></div><button class="secondary" data-storyboard-export>Export storyboard JSON ↓</button><button class="primary" data-storyboard-create-timeline '+(linkedCloudProject?.id?'':'disabled title="Save this production to an authorized cloud project first"')+'>Create editable cloud timeline ↗</button><button class="primary" data-storyboard-create-series>Open in Series Producer ↗</button><button class="secondary" data-storyboard-preflight >Check generation readiness</button></div><div class="notice">PLANNING ONLY · No provider was called and no credits were spent. Review and edit shot direction in the Series Producer before generation.</div><label class="rights-confirm"><input type="checkbox" data-creative-storyboard-rights> I confirm that the prompts and any referenced material are rights-cleared, and that no unapproved real-person likeness or voice is requested.</label><div class="notice" data-storyboard-preflight-result hidden></div><div class="notice" data-storyboard-approval-controls hidden><b>Approve production budget</b><p>Confirm the verified quote ceiling. This records approval only; it does not submit generation or reserve provider credits.</p><label>Maximum approved budget (<span data-storyboard-budget-currency></span>)</label><input type="number" min="0" step="0.000001" data-storyboard-budget placeholder="Enter budget ceiling"><button class="primary" data-storyboard-approve>Record budget approval</button></div><div class="notice" data-storyboard-approval-result hidden></div><div class="notice" data-storyboard-submit-controls '+(state.videoApproval?.localProjectId===project?.id&&(!state.videoApproval?.storyboardSource||state.videoApproval?.storyboardSource==="creative")?'':'hidden')+'><b>Cloud generation queue</b><p>Submit the approved production to the durable cloud queue. This creates jobs only; paid provider execution remains separately gated on the worker.</p><button class="primary" data-storyboard-submit>Submit approved shots to cloud queue</button></div><div class="notice" data-storyboard-submit-result hidden></div><div class="notice" data-storyboard-job-status '+(state.videoApproval?.submitted&&state.videoApproval?.localProjectId===project?.id&&(!state.videoApproval?.storyboardSource||state.videoApproval?.storyboardSource==="creative")?'':'hidden')+'>'+esc(state.videoApproval?.statusSummary||'Generation jobs are queued.')+'</div><button class="secondary" data-storyboard-refresh-jobs '+(state.videoApproval?.submitted&&state.videoApproval?.localProjectId===project?.id&&(!state.videoApproval?.storyboardSource||state.videoApproval?.storyboardSource==="creative")?'':'hidden')+'>Refresh now · auto-refresh every 5 seconds</button>'+(state.videoApproval?.status==="succeeded"&&state.videoApproval?.projectId===linkedCloudProject?.id&&state.videoApproval?.localProjectId===project?.id&&(!state.videoApproval?.storyboardSource||state.videoApproval?.storyboardSource==="creative")&&!state.videoApproval?.timelineCreated?'<button class="primary" data-storyboard-build-generated-timeline>Build timeline from completed shots ↗</button>':'')+(state.videoApproval?.submitted&&state.videoApproval?.localProjectId===project?.id&&(!state.videoApproval?.storyboardSource||state.videoApproval?.storyboardSource==="creative")?'<div class="video-generation-jobs">'+(state.videoApproval.jobStatuses||[]).map(job=>'<div class="video-generation-job"><span>Shot '+(job.shotIndex+1)+' · '+esc(job.status)+' · '+job.progress+'%</span>'+((state.videoApproval?.backend==="neon-postgres"?job.status==="queued":["queued","processing","running"].includes(job.status))?'<button class="secondary" data-storyboard-cancel="'+esc(job.jobId)+'">Cancel job</button>':'')+'</div>').join("")+'</div>':'')+'<div class="project-grid">'+board.scenes.map(scene=>'<article class="project"><small>SCENE '+String(scene.sequence).padStart(2,"0")+' · '+scene.durationSeconds+' SEC · '+scene.shots.length+' SHOTS</small><b>'+esc(scene.title)+'</b><p>'+esc(scene.purpose)+'</p><details><summary>Review shot directions</summary>'+scene.shots.map(shot=>'<div class="shot-body"><small>SHOT '+String(shot.sequence).padStart(3,"0")+' · '+shot.durationSeconds+' SEC · '+esc(shot.role.toUpperCase())+'</small><b>'+esc(shot.framing)+'</b><p>'+esc(shot.prompt)+'</p><small>'+esc(shot.camera)+' · '+esc(shot.movement)+'</small></div>').join("")+'</details><small>'+esc(scene.proofNote)+'</small></article>').join("")+'</div><p class="muted">Missing inputs: '+(board.missingInputs.length?board.missingInputs.map(esc).join(" · "):"None identified")+'</p></section>';
}
function director(){return header("CREATIVE INTELLIGENCE","AI Director","Turn a concept into a distinctive creative system: audience promise, emotional journey, visual grammar, sound identity, story beats and distribution cuts.",'<button class="secondary" data-action="export">Export project</button>'+(state.activeProject?'<button class="secondary" data-creative-director-generate '+(state.directorAiBusy?'disabled':'')+'>'+(state.projects.find(item=>item.id===state.activeProject)?.modelCreativeDirection?'Regenerate model direction':'Ask AI Director')+' ↗</button><button class="primary" data-action="publish-brief-cloud">Save production to cloud ↗</button>':''))+
'<div class="two-col"><section class="panel"><div class="eyebrow">01 · CREATIVE DNA COMPILER</div><h2>What are we making—and why will it matter?</h2><p class="muted">A stronger brief produces a more recognizable production. Complete the direction fields; the deterministic compiler creates an editable plan without a model call; optional model-backed analysis is a separate, explicit request through the configured text gateway.</p><form id="director"><label>Project title</label><input name="name" maxlength="120" placeholder="The future of clean energy" required><label>Core idea / brief</label><textarea name="brief" rows="4" maxlength="5000" required placeholder="What is happening, who is involved, what changes, and why should anyone care?">'+esc(state.prompt)+'</textarea><div class="form-grid"><div><label>Audience</label><input name="audience" maxlength="180" placeholder="Who should care?"></div><div><label>Primary channel</label><select name="channel"><option>YouTube</option><option>TikTok</option><option>Instagram Reels</option><option>Website / landing page</option><option>Broadcast / cinema</option><option>Multi-channel campaign</option><option>Internal / presentation</option></select></div></div><div class="form-grid"><div><label>Creative style</label><select name="style">'+options(["Cinematic documentary","Premium commercial","Photoreal editorial","Bold social-first","Educational explainer","Stylized animation","Experimental / mixed media","Human-first reportage"])+'</select></div><div><label>Target duration</label><select name="duration">'+options(["15 seconds","30 seconds","60 seconds","90 seconds","3 minutes","5–10 minutes","10–30 minutes"])+'</select></div></div><label>Desired audience feeling</label><input name="desiredFeeling" maxlength="160" placeholder="Wonder, trust, urgency, hope, delight…"><label>What makes this different?</label><textarea name="differentiator" rows="2" maxlength="800" placeholder="The distinctive angle, mechanism, perspective or experience—not just the topic."></textarea><label>Proof, demonstration or source</label><textarea name="proof" rows="2" maxlength="800" placeholder="What can we show or verify that makes the promise credible?"></textarea><label>One audience action</label><input name="callToAction" maxlength="240" placeholder="What should viewers do, feel or understand next?"><div class="form-grid"><div><label>Visual signature</label><textarea name="visualSignature" rows="2" maxlength="500" placeholder="Color, framing, motif, movement or visual metaphor"></textarea></div><div><label>Sound signature</label><textarea name="soundSignature" rows="2" maxlength="500" placeholder="Music character, recurring cue, texture or silence"></textarea></div></div><label>Constraints and rights</label><textarea name="constraints" rows="2" maxlength="800" placeholder="Budget, deadlines, aspect ratios, brand rules, permissions, locations, accessibility…"></textarea><button class="primary wide">Compile Creative DNA →</button></form></section>'+panel("Creative blueprint",state.plan?'<div class="creative-plan-meta"><span class="status">Structured direction</span><span>'+esc(String(state.projects.find(project=>project.id===state.activeProject)?.creativeDNA?.completenessScore??"—"))+'% brief completeness</span></div><pre class="plan">'+esc(state.plan)+'</pre>':'<div class="empty">Your creative promise, hook angles, emotional journey, visual grammar, sound identity, story beats and preflight checks will appear here.</div>')+'</div>'+renderCreativeStoryboard(state.projects.find(project=>project.id===state.activeProject))+modelCreativeDirectionPanel()+modelStoryboardPanel()+'<div class="section-title"><div class="eyebrow">PROJECT RECORD</div><h2>Projects</h2></div>'+projects();}

async function publishSeriesToCloud(){
 const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);if(!series){state.cloudMessage="Create or open a series first.";return;}
 if(state.corePostgresPilotEnabled){
  const projectId=state.corePostgresPilotSelectedId;
  if(!projectId){state.corePostgresPilotMessage="Select or create an isolated PostgreSQL project before saving the authoritative series plan.";render();return false;}
  state.corePostgresSeriesSaving=true;state.corePostgresSeriesMessage="Saving the authoritative series plan to PostgreSQL…";render();
  try{
   const path="/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/series/"+encodeURIComponent(series.id);
   const current=await apiRequest<{plan:SeriesProductionPlan|null;workspaceRevision:number}>(path);
   const saved=await apiRequest<{plan:SeriesProductionPlan;workspaceRevision:number}>(path,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({plan:series,expectedRevision:current.workspaceRevision})});
   state.corePostgresPilotRevision=saved.workspaceRevision;state.corePostgresSeriesMessage="Series plan saved to PostgreSQL at workspace revision "+saved.workspaceRevision+".";
   await loadCorePostgresPilotProjects();return true;
  }catch(error){state.corePostgresSeriesMessage=error instanceof Error?error.message:"Could not save the authoritative series plan to PostgreSQL.";return false;}
  finally{state.corePostgresSeriesSaving=false;render();}
 }
 state.cloudMessage="Saving series bible, seasons and episode plans…";render();
 try{const existing=state.cloudProjects.find(item=>item.id===state.cloudProjectId);const settings={...(existing?.settings||{}),schemaVersion:2,creativeProduction:{...(existing?.settings?.creativeProduction||{}),version:2,seriesPlans:state.seriesPlans,activeSeriesId:series.id}};
 let saved:{id:string;name:string;revision:number};
 if(existing){const result=await apiRequest<{project:{id:string;name:string;revision:number}}>("/api/cloud/projects/"+existing.id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision:existing.revision,name:existing.name,description:existing.description||series.premise,settings})});saved=result.project;}
 else{const result=await apiRequest<{project:{id:string;name:string;revision:number}}>("/api/cloud/projects",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:series.title,description:series.premise,settings})});saved=result.project;}
 state.cloudProjectId=saved.id;state.cloudMessage="Series bible and episode plans saved to the private cloud project.";await loadCloudWorkspace();return true;
 }catch(error){state.cloudMessage=error instanceof Error?error.message:"Could not save the series.";render();return false;}
}

async function createEpisodeTimeline(episodeId:string){
 const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId),episode=series?.seasons.flatMap(season=>season.episodes).find(item=>item.id===episodeId);
 if(!series||!episode){state.cloudMessage="Open a valid series episode first.";render();return;}
 if(!await publishSeriesToCloud())return;
 try{
  const timeline=buildEpisodeTimelineDocument(series,episode,state.cloudProjectId);
  await apiRequest<{timeline:{id:string;name:string;revision:number}}>("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:timeline.name,timeline})});
  state.cloudMessage="Editing timeline created for "+episode.title+". "+timeline.markers.length+" scene and shot markers are ready; add approved media assets to populate tracks.";
  state.tab="cloud";await loadCloudWorkspace();
 }catch(error){state.cloudMessage=error instanceof Error?error.message:"Could not create the episode timeline.";state.tab="cloud";render();}
}

async function loadTransformationPlans(projectId:string){
 if(!projectId){state.transformationDrafts=[];return;}
 const result=await apiRequest<{plans:Array<{id:string;projectId:string;sourceAssetId:string;operation:string;prompt:string;durationSeconds:number;referenceAssetIds:string[];preservation:string[];status:"draft"|"approved"|"queued"|"running"|"succeeded"|"failed"|"cancelled";rightsConfirmed:boolean;subjectConsentConfirmed:boolean;createdAt:string}>}>("/api/cloud/transformations?projectId="+encodeURIComponent(projectId));
 state.transformationDrafts=(result.plans||[]).map(plan=>({
  id:plan.id,projectId:plan.projectId,sourceAssetId:plan.sourceAssetId,
  sourceName:state.cloudAssets.find(asset=>asset.id===plan.sourceAssetId)?.name||"Private source video",
  operation:plan.operation,targetDescription:plan.prompt,prompt:plan.prompt,
  durationSeconds:plan.durationSeconds,referenceAssetIds:plan.referenceAssetIds||[],
  preserve:plan.preservation||[],rightsConfirmed:true,subjectConsentConfirmed:plan.subjectConsentConfirmed,
  createdAt:plan.createdAt,status:plan.status,
  execution:{mode:"draft",submitted:false,requiresApproval:true}
 }));
}
async function loadTransformationReadiness(projectId:string){
 if(!projectId){state.transformationReadiness=null;return;}
 try{
  const result=await apiRequest<{readiness:TransformationReadiness}>("/api/cloud/transformations/readiness?projectId="+encodeURIComponent(projectId));
  state.transformationReadiness=result.readiness;
 }catch{state.transformationReadiness=null;}
}
async function loadCloudWorkspace(){
 state.cloudLoading=true;state.cloudAssets=[];cloudAssetUrls.clear();state.cloudMessage="Checking private cloud storage readiness…";state.cloudMediaReady=null;render();
 try{
  const health=await apiRequest<{cloudMedia?:{enabled:boolean;ready:boolean};corePostgresProjects?:{enabled:boolean;otioEnabled?:boolean}}>("/api/health");
  state.corePostgresPilotEnabled=health.corePostgresProjects?.enabled===true;state.corePostgresOtioEnabled=health.corePostgresProjects?.otioEnabled===true;
  if(state.corePostgresPilotEnabled){
   try{await loadCorePostgresPilotProjects();}
   catch(error){state.corePostgresPilotMessage=error instanceof Error?error.message:"The isolated PostgreSQL pilot is unavailable.";}
  }else{
   state.corePostgresPilotProjects=[];state.corePostgresPilotMembers=[];state.corePostgresPilotTimelines=[];state.corePostgresPilotSelectedId="";state.corePostgresPilotDocument=null;state.corePostgresPilotRevision=0;state.corePostgresPilotMessage="";
  }
  if(state.corePostgresPilotEnabled){
   const document=state.corePostgresPilotDocument as {seriesProductionPlans?:Record<string,SeriesProductionPlan>;activeSeriesId?:string}|undefined;
   const persistedPlans=Object.values(document?.seriesProductionPlans||{}).filter((item):item is SeriesProductionPlan=>Boolean(item&&typeof item==="object"&&typeof item.id==="string"));
   if(persistedPlans.length){
    const merged=new Map(state.seriesPlans.map(item=>[item.id,item]));
    for(const item of persistedPlans)merged.set(item.id,item);
    state.seriesPlans=[...merged.values()];
    const selected=document?.activeSeriesId||persistedPlans[0].id;
    if(persistedPlans.some(item=>item.id===selected))state.activeSeriesId=selected;
   }
  }
  state.cloudMediaReady=health.cloudMedia?.ready===true;
  if(!state.cloudMediaReady){
   state.cloudProjects=[];state.cloudAssets=[];state.cloudStorageUsage=null;state.cloudTimelines=[];state.transformationDrafts=[];state.transformationReadiness=null;state.googleGeminiFilesEnabled=false;void agencyBillingPanel.load("");
   state.cloudMessage="Cloud media is not configured on this server. Production currently uses local SQLite and disk storage. Private cloud uploads stay disabled until a dedicated Supabase project, schema, service credentials and private bucket are verified.";
   return;
  }
  const result=await apiRequest<{projects:Array<{id:string;name:string;description?:string;revision:number;settings?:Record<string,unknown>&{creativeProduction?:CloudCreativeProduction}}>}>("/api/cloud/projects");
  state.cloudProjects=result.projects||[];
  try{const filesStatus=await apiRequest<{enabled:boolean}>("/api/integrations/google-gemini/files/status");state.googleGeminiFilesEnabled=filesStatus.enabled===true;}catch{state.googleGeminiFilesEnabled=false;}
  if(!state.cloudProjectId||!state.cloudProjects.some(p=>p.id===state.cloudProjectId))state.cloudProjectId=state.cloudProjects[0]?.id||"";
  await agencyBillingPanel.load(state.cloudProjectId);
  const selectedCloudProject=state.cloudProjects.find(project=>project.id===state.cloudProjectId);
  const savedProduction=selectedCloudProject?.settings?.creativeProduction;
  const savedBrief=savedProduction?.project;
  if(savedBrief?.id&&savedBrief.name&&savedBrief.brief&&savedProduction?.blueprint){
   const restoredProject:Project={...savedBrief,creativeDNA:savedProduction.creativeDNA,storyboard:savedProduction.storyboard||undefined};
   state.projects=[restoredProject,...state.projects.filter(project=>project.id!==restoredProject.id)];
   state.activeProject=restoredProject.id;state.prompt=restoredProject.brief;state.plan=savedProduction.blueprint;
   state.cloudProjectLinks[restoredProject.id]={id:selectedCloudProject!.id,revision:selectedCloudProject!.revision};
   await restoreCreativeArtifacts(restoredProject);
  }
  const savedSeries=savedProduction?.seriesPlans;
  if(Array.isArray(savedSeries)){state.seriesPlans=savedSeries;state.activeSeriesId=selectedCloudProject?.settings?.creativeProduction?.activeSeriesId||savedSeries[0]?.id||"";}
  const query=state.cloudProjectId?"?projectId="+encodeURIComponent(state.cloudProjectId):"";
  const assets=await apiRequest<{assets:Array<{id:string;name:string;mediaType:string;size:number;sha256:string;createdAt:string}>}>("/api/cloud/assets"+query);
  state.cloudAssets=assets.assets||[];
  try{
   const usage=await apiRequest<{usage:{usedBytes:number;assetCount:number;limitBytes:number;remainingBytes:number}}>("/api/cloud/assets/usage");
   state.cloudStorageUsage=usage.usage;
  }catch{state.cloudStorageUsage=null;}
  await loadTransformationPlans(state.cloudProjectId);
  await loadTransformationReadiness(state.cloudProjectId);
  const timelines=await apiRequest<{timelines:Array<{id:string;name:string;revision:number;updatedAt:string}>}>("/api/cloud/timelines"+query);
  state.cloudTimelines=timelines.timelines||[];state.cloudMessage="Private cloud workspace connected.";
 }catch(error){state.cloudMessage=error instanceof Error?error.message:"Cloud workspace is unavailable. Check Supabase sign-in and cloud API configuration.";state.cloudAssets=[];state.cloudStorageUsage=null;state.transformationDrafts=[];}
 finally{state.cloudLoading=false;render();}
}
async function prepareCloudAssetForGemini(assetId:string){
 const asset=state.cloudAssets.find(item=>item.id===assetId);
 if(!asset||!state.cloudProjectId){state.cloudMessage="Select a project asset before preparing it for Gemini.";render();return;}
 if(!state.googleGeminiFilesEnabled){state.cloudMessage="Gemini Files uploads are disabled by server policy.";render();return;}
 if(!confirm("Upload a verified copy of this private asset to Google's temporary Gemini Files service? The original remains in private Executive Visuals storage. This does not submit a generation job."))return;
 state.cloudMessage="Verifying and preparing "+asset.name+" for Gemini…";render();
 try{
  const result=await apiRequest<{file:{status:string;assetId:string;mediaType:string;expiresAt:string}}>("/api/integrations/google-gemini/files/prepare",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({projectId:state.cloudProjectId,assetId:asset.id,mediaType:asset.mediaType})
  });
  state.cloudMessage="Private asset prepared for Gemini until "+new Date(result.file.expiresAt).toLocaleString()+". The original remains in private storage; no generation job was submitted.";
 }catch(error){state.cloudMessage=error instanceof Error?error.message:"Gemini Files upload failed.";}
 render();
}
function uploadCloudAssetWithProgress(file:File,projectId:string,signal:AbortSignal,onProgress:(uploadedBytes:number,totalBytes:number)=>void):Promise<void>{
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();let settled=false,lastUpdate=0;
  const finish=(error?:Error)=>{if(settled)return;settled=true;signal.removeEventListener("abort",abort);error?reject(error):resolve();};
  const abort=()=>{try{xhr.abort();}catch{}finish(new Error("Upload cancelled."));};
  if(signal.aborted){finish(new Error("Upload cancelled."));return;}
  xhr.open("POST","/api/cloud/assets",true);xhr.withCredentials=true;xhr.timeout=15*60*1000;
  xhr.setRequestHeader("content-type",file.type||"application/octet-stream");
  xhr.setRequestHeader("x-file-name",encodeURIComponent(file.name));
  xhr.setRequestHeader("x-project-id",projectId);
  xhr.upload.onprogress=event=>{
   const total=event.lengthComputable&&event.total>0?event.total:file.size;
   const now=Date.now();
   if(event.loaded>=total||now-lastUpdate>=120){lastUpdate=now;onProgress(Math.min(event.loaded,total),total);}
  };
  xhr.onload=()=>{
   if(xhr.status>=200&&xhr.status<300){onProgress(file.size,file.size);finish();return;}
   let message="Upload failed (HTTP "+xhr.status+").";
   try{const payload=JSON.parse(xhr.responseText||"{}");message=payload?.error?.message||payload?.message||message;}catch{}
   finish(new Error(String(message).slice(0,300)));
  };
  xhr.onerror=()=>finish(new Error("Network error while uploading. Check your connection and retry."));
  xhr.ontimeout=()=>finish(new Error("Upload timed out. Check your connection and retry."));
  xhr.onabort=()=>finish(new Error("Upload cancelled."));
  signal.addEventListener("abort",abort,{once:true});
  xhr.send(file);
 });
}

let cloudUploadAbortController:AbortController|null=null;
let seasonOtioActionBusy=false;
function renderSeasonOtioReview(active:SeriesProductionPlan|undefined):string{
 const review=seasonOtioReview;
 if(!active||!review||review.seriesId!==active.id)return "";
 const report=review.report,plan=review.plan;
 let currentSourceMatches=false;
 try{
  const selectedProjectId=state.corePostgresPilotEnabled?state.corePostgresPilotSelectedId:state.cloudProjectId;
  const currentAssembly=buildSeasonEditAssembly(active,review.seasonId,selectedProjectId||"");
  currentSourceMatches=review.projectId===selectedProjectId&&currentAssembly.sourceRevisionToken===review.sourceRevisionToken;
 }catch{}
 const approvalEligible=plan.eligibleForApproval&&currentSourceMatches;
 const actionLabel=(action:typeof plan.actions[number])=>{
  const subject=action.shotId?" · "+action.shotId:"";
  const delta=action.frameDelta!==undefined?" · "+(action.frameDelta>0?"+":"")+action.frameDelta+" frames":"";
  return action.kind.replaceAll("_"," ")+subject+delta;
 };
 const actions=plan.actions.length
  ?'<ol class="season-otio-action-list">'+plan.actions.slice(0,40).map(action=>'<li>'+esc(actionLabel(action))+'</li>').join("")+'</ol>'
  :'<p class="muted">No editorial changes were detected.</p>';
 const blockers=plan.blockers.length
  ?'<div class="notice error"><b>Approval blockers</b><ul>'+plan.blockers.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul></div>'
  :'<div class="notice"><b>Review checks passed.</b> The plan still requires explicit approval before any conform is applied.</div>';
 const historyPanel=review.revisionHistory===undefined?'<p class="muted">Saved conform history has not been loaded.</p>':review.revisionHistory.length?'<div class="season-otio-revision-history">'+review.revisionHistory.map(item=>'<article class="shot-body"><div class="creative-plan-meta"><span class="status">Revision '+item.revision+'</span><span>'+esc(new Date(item.createdAt).toLocaleString())+'</span></div><small>SHA-256 '+esc(item.checksum.slice(0,16))+'… · '+(item.parentRevisionId?'Parent '+esc(item.parentRevisionId):'Initial revision')+'</small><button type="button" class="secondary" data-series-otio-download-revision="'+esc(item.id)+'">Download revision '+item.revision+' ↓</button></article>').join('')+'</div>':'<p class="muted">No saved conform revisions exist for this season yet.</p>';
 const approvalControls=!state.corePostgresPilotEnabled
  ?'<p class="muted">Durable approval and conform application are available when the isolated PostgreSQL pilot is enabled.</p>'
  :review.revision
   ?'<div class="notice"><b>Persisted revision '+review.revision.revision+'</b> · '+esc(review.revision.id)+' · SHA-256 '+esc(review.revision.checksum.slice(0,16))+'…</div><button type="button" class="secondary" data-series-otio-download-applied>Download persisted OTIO snapshot ↓</button>'
   :review.approvalId
    ?'<div class="notice">Durable approval '+esc(review.approvalId)+' · '+esc(review.approvalStatus||"approved")+'</div>'+(review.approvalStatus==="approved"?(approvalEligible?'<button type="button" class="primary" data-series-otio-apply>Apply approved conform to PostgreSQL</button>':'<p class="muted">This approval cannot be applied because the source plan is stale or the current review is blocked.</p>')+'<button type="button" class="secondary" data-series-otio-revoke>Revoke approval</button>':review.approvalStatus==="revoked"?(approvalEligible?'<button type="button" class="primary" data-series-otio-approve>Request new approval</button>':'<p class="muted">Re-import the current source before requesting a replacement approval.</p>'):'')
    :approvalEligible&&plan.actionCount>0
     ?'<button type="button" class="primary" data-series-otio-approve>Approve conform plan</button>'
     :'<p class="muted">A current, non-empty, unblocked plan is required. Only project owners and editors can approve and apply a conform.</p>';
 return '<section class="panel season-otio-review" aria-live="polite"><div class="eyebrow">OPEN TIMELINE EDITORIAL REVIEW</div><h3>'+esc(review.fileName)+'</h3><p>'+esc(String(report.matchedShotCount))+' / '+esc(String(report.expectedShotCount))+' shots matched · '+esc(String(report.durationChanges.length))+' duration changes · '+esc(String(report.reorderedShots.length))+' ordering changes · '+esc(String(report.missingShotIds.length))+' missing shots</p><div class="status-row"><span class="status">'+(approvalEligible?"Eligible for approval":currentSourceMatches?"Blocked":"Stale review")+'</span><span class="muted">Source revision: '+(currentSourceMatches&&report.sourceRevisionMatches===true?"current":!currentSourceMatches?"changed since review":report.sourceRevisionMatches===false?"stale":"unverified")+'</span><span class="muted">'+plan.actionCount+' action(s)</span></div>'+(currentSourceMatches?blockers:'<div class="notice error"><b>Review is stale.</b> The current season plan or selected project changed after this file was reviewed. Import the edited OTIO again to rebuild the plan.</div>')+'<h4>Editorial actions</h4>'+actions+(plan.actions.length>40?'<p class="muted">Showing the first 40 of '+plan.actions.length+' actions. Export the full review bundle for the complete list.</p>':'')+approvalControls+'<section class="season-otio-history"><div class="section-title"><div><div class="eyebrow">DURABLE REVISION HISTORY</div><h4>Saved conform revisions</h4></div><button type="button" class="secondary" data-series-otio-history-refresh>Refresh history</button></div>'+historyPanel+'</section><button type="button" class="secondary" data-series-otio-review-export>Download full review bundle ↓</button><p class="muted">The imported OTIO remains unchanged. Applying a conform persists an approved, checksummed revision only; it does not import media, submit provider jobs, reserve credits or publish.</p></section>';
}

async function approveSeasonOtioReview(){
 const review=seasonOtioReview;
 if(!review||seasonOtioActionBusy)return;
 if(!state.corePostgresPilotEnabled||state.corePostgresPilotSelectedId!==review.projectId){
  seriesExportMessage="Select the same isolated PostgreSQL project used for this review before requesting approval.";render();return;
 }
 const series=state.seriesPlans.find(item=>item.id===review.seriesId);
 if(!series){seriesExportMessage="The reviewed series is no longer available.";render();return;}
 seasonOtioActionBusy=true;seriesExportMessage="Rechecking the source revision and creating the durable approval…";render();
 try{
  const seriesPath="/api/core-postgres/projects/"+encodeURIComponent(review.projectId)+"/series/"+encodeURIComponent(review.seriesId);
  const authoritative=await apiRequest<{plan:SeriesProductionPlan|null}>(seriesPath);
  if(!authoritative.plan)throw new Error("The authoritative series is no longer available in this PostgreSQL project.");
  const assembly=buildSeasonEditAssembly(authoritative.plan,review.seasonId,review.projectId);
  if(assembly.sourceRevisionToken!==review.sourceRevisionToken)throw new Error("The authoritative PostgreSQL series changed after review. Import the edited OTIO again and rebuild the conform plan.");
  const path="/api/core-postgres/projects/"+encodeURIComponent(review.projectId)+"/season-otio-approvals";
  const result=await apiRequest<{approval:{id:string;status:"approved"|"consumed"|"revoked"};duplicate:boolean}>(path,{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({seriesId:review.seriesId,seasonId:review.seasonId,sourceRevisionToken:review.sourceRevisionToken,plan:review.plan,idempotencyKey:review.approvalIdempotencyKey||(review.approvalIdempotencyKey="otio-approval-"+uid())})
  });
  review.approvalId=result.approval.id;review.approvalStatus=result.approval.status;
  seriesExportMessage="Durable conform approval "+(result.duplicate?"reused":"created")+". Review the approved action set, then explicitly apply it to persist a revision.";
 }catch(error){seriesExportMessage="Could not create conform approval: "+(error instanceof Error?error.message:"The request failed.");}
 finally{seasonOtioActionBusy=false;render();}
}

async function validateSeasonOtioRevisionDetail(
 detail:{revision?:{id?:string;revision?:number;checksum?:string;otioSnapshot?:unknown;approvalId?:string;sourceRevisionToken?:string;parentRevisionId?:string|null;createdAt?:string}},
 expected:{id:string;revision:number;checksum:string}
){
 const revision=detail?.revision,snapshot=revision?.otioSnapshot;
 if(!revision||revision.id!==expected.id||revision.revision!==expected.revision||revision.checksum!==expected.checksum
  ||typeof revision.checksum!=="string"||!/^[a-f0-9]{64}$/i.test(revision.checksum)){
  throw new Error("The saved OTIO revision does not match its immutable history receipt.");
 }
 if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot)
  ||(snapshot as any).OTIO_SCHEMA!=="Timeline.1"
  ||!(snapshot as any).tracks||(snapshot as any).tracks.OTIO_SCHEMA!=="Stack.1"
  ||!Array.isArray((snapshot as any).tracks.children)){
  throw new Error("The saved OTIO revision does not contain a valid Timeline.1 snapshot.");
 }
 const marker=(snapshot as any).metadata?.executive_visuals?.lastConform;
 if(marker?.persisted!==true||marker?.approvalId!==revision.approvalId
  ||marker?.sourceRevisionToken!==revision.sourceRevisionToken){
  throw new Error("The saved OTIO snapshot is missing its durable conform identity marker.");
 }
 const actualChecksum=await computeSeasonOtioSnapshotChecksum(snapshot);
 if(actualChecksum!==revision.checksum)throw new Error("The saved OTIO snapshot failed its SHA-256 integrity check.");
 return revision as {id:string;revision:number;checksum:string;otioSnapshot:unknown;approvalId:string;sourceRevisionToken:string;parentRevisionId:string|null;createdAt:string};
}

async function applySeasonOtioReview(){
 const review=seasonOtioReview;
 if(!review?.approvalId||seasonOtioActionBusy)return;
 if(!state.corePostgresPilotEnabled||state.corePostgresPilotSelectedId!==review.projectId){
  seriesExportMessage="Select the same isolated PostgreSQL project used for this approval.";render();return;
 }
 if(review.approvalStatus!=="approved"){seriesExportMessage="This approval is no longer available for application.";render();return;}
 seasonOtioActionBusy=true;seriesExportMessage="Reloading revision history and applying the approved conform…";render();
 try{
  const base="/api/core-postgres/projects/"+encodeURIComponent(review.projectId)+"/series/"+encodeURIComponent(review.seriesId)+"/seasons/"+encodeURIComponent(review.seasonId)+"/otio-conform";
  const history=await apiRequest<{revisions:Array<{id:string}>}>(base+"/revisions");
  const expectedParentRevisionId=history.revisions[0]?.id??null;
  review.applyIdempotencyKey=review.applyIdempotencyKey||"otio-apply-"+uid();
  const result=await apiRequest<{revision:{id:string;revision:number;checksum:string;otioSnapshot:unknown};duplicate:boolean}>(base+"/apply",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({approvalId:review.approvalId,importedTimeline:review.importedTimeline,expectedParentRevisionId,idempotencyKey:review.applyIdempotencyKey})
  });
  const verifiedRevision=await validateSeasonOtioRevisionDetail({revision:result.revision},{
   id:result.revision.id,revision:result.revision.revision,checksum:result.revision.checksum
  });
  review.revision={id:verifiedRevision.id,revision:verifiedRevision.revision,checksum:verifiedRevision.checksum};
  review.revisionHistory=[{id:verifiedRevision.id,revision:verifiedRevision.revision,parentRevisionId:verifiedRevision.parentRevisionId,checksum:verifiedRevision.checksum,createdAt:verifiedRevision.createdAt},...(review.revisionHistory||[]).filter(item=>item.id!==verifiedRevision.id)].sort((left,right)=>right.revision-left.revision).slice(0,50);
  review.appliedTimeline=verifiedRevision.otioSnapshot;review.approvalStatus="consumed";
  seriesExportMessage="Approved conform persisted as revision "+result.revision.revision+". The original imported OTIO and authoritative series plan were not mutated; no media or provider jobs were submitted.";
 }catch(error){seriesExportMessage="Conform was not applied: "+(error instanceof Error?error.message:"The request failed.");}
 finally{seasonOtioActionBusy=false;render();}
}

async function revokeSeasonOtioReview(){
 const review=seasonOtioReview;
 if(!review?.approvalId||review.approvalStatus!=="approved"||seasonOtioActionBusy)return;
 if(!state.corePostgresPilotEnabled||state.corePostgresPilotSelectedId!==review.projectId){seriesExportMessage="Select the same PostgreSQL project used for this approval.";render();return;}
 seasonOtioActionBusy=true;seriesExportMessage="Revoking the durable conform approval…";render();
 try{
  const path="/api/core-postgres/projects/"+encodeURIComponent(review.projectId)+"/season-otio-approvals/"+encodeURIComponent(review.approvalId)+"/revoke";
  const result=await apiRequest<{approval:{id:string;status:"revoked"}}>(path,{method:"POST"});
  review.approvalStatus=result.approval.status;review.approvalIdempotencyKey=undefined;
  seriesExportMessage="Approval revoked. This conform can no longer be applied; create a fresh review and approval if changes are still required.";
 }catch(error){seriesExportMessage="Could not revoke approval: "+(error instanceof Error?error.message:"The request failed.");}
 finally{seasonOtioActionBusy=false;render();}
}

async function loadSeasonOtioRevisionHistory(){
 const review=seasonOtioReview;
 if(!review||!state.corePostgresPilotEnabled||state.corePostgresPilotSelectedId!==review.projectId||seasonOtioActionBusy)return;
 seasonOtioActionBusy=true;seriesExportMessage="Loading saved PostgreSQL conform revision history…";render();
 try{
  const base="/api/core-postgres/projects/"+encodeURIComponent(review.projectId)+"/series/"+encodeURIComponent(review.seriesId)+"/seasons/"+encodeURIComponent(review.seasonId)+"/otio-conform/revisions";
  const result=await apiRequest<{revisions:Array<{id:string;revision:number;parentRevisionId:string|null;checksum:string;createdAt:string}>}>(base);
  review.revisionHistory=result.revisions;
  seriesExportMessage="Loaded "+result.revisions.length+" saved conform revision(s).";
 }catch(error){seriesExportMessage="Could not load saved conform history: "+(error instanceof Error?error.message:"The request failed.");}
 finally{seasonOtioActionBusy=false;render();}
}

async function downloadSeasonOtioRevision(revisionId:string){
 const review=seasonOtioReview;
 if(!review||!revisionId||seasonOtioActionBusy)return;
 seasonOtioActionBusy=true;seriesExportMessage="Retrieving and verifying the selected immutable OTIO revision…";render();
 try{
  const base="/api/core-postgres/projects/"+encodeURIComponent(review.projectId)+"/series/"+encodeURIComponent(review.seriesId)+"/seasons/"+encodeURIComponent(review.seasonId)+"/otio-conform/revisions/"+encodeURIComponent(revisionId);
  const expected=review.revisionHistory?.find(item=>item.id===revisionId);
  if(!expected)throw new Error("The selected revision is no longer present in the loaded history.");
  const result=await apiRequest<{revision:{id:string;revision:number;otioSnapshot:unknown;checksum:string;approvalId:string;sourceRevisionToken:string;parentRevisionId:string|null;createdAt:string}}>(base);
  const revision=await validateSeasonOtioRevisionDetail(result,expected);
  const blob=new Blob([JSON.stringify(revision.otioSnapshot,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob),link=document.createElement("a");
  link.href=url;link.download=(review.fileName.replace(/\.otio$/i,"")||"season")+"-conformed-r"+revision.revision+".otio";
  link.click();URL.revokeObjectURL(url);seriesExportMessage="Downloaded verified immutable conform revision "+revision.revision+".";
 }catch(error){seriesExportMessage="Could not retrieve the selected revision: "+(error instanceof Error?error.message:"The request failed.");}
 finally{seasonOtioActionBusy=false;render();}
}


function downloadAppliedSeasonOtio(){
 const review=seasonOtioReview;
 if(!review?.appliedTimeline||!review.revision)return;
 const blob=new Blob([JSON.stringify(review.appliedTimeline,null,2)],{type:"application/json"});
 const url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download=(review.fileName.replace(/\.otio$/i,"")||"season")+"-conformed-r"+review.revision.revision+".otio";
 link.click();URL.revokeObjectURL(url);
}

async function loadCorePostgresPilotWorkspace(projectId:string){
 if(!state.corePostgresPilotEnabled||!projectId)return;
 const result=await apiRequest<{workspace:{revision:number;document:Record<string,unknown>}|null}>("/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/workspace");
 if(state.corePostgresPilotSelectedId!==projectId)return;
 state.corePostgresPilotRevision=result.workspace?.revision??0;
 state.corePostgresPilotDocument=result.workspace?.document??{};
 const document=result.workspace?.document as {timelineDocuments?:Record<string,{id:string;name:string;revision:number;updatedAt:string}>}|undefined;
 state.corePostgresPilotTimelines=Object.values(document?.timelineDocuments||{}).filter(item=>item&&typeof item.id==="string").sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));
}

async function loadCorePostgresPilotMembers(projectId:string){
 if(!state.corePostgresPilotEnabled||!projectId)return;
 const result=await apiRequest<{members:Array<{projectId:string;memberId:string;role:"editor"|"reviewer"|"viewer";invitedBy:string;createdAt:string}>}>("/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/members");
 if(state.corePostgresPilotSelectedId===projectId)state.corePostgresPilotMembers=result.members||[];
}

async function loadCorePostgresPilotProjects(){
 const result=await apiRequest<{projects:Array<{id:string;name:string;description:string;revision:number;updatedAt:string}>}>("/api/core-postgres/projects");
 state.corePostgresPilotProjects=result.projects||[];
 if(!state.corePostgresPilotProjects.some(item=>item.id===state.corePostgresPilotSelectedId))state.corePostgresPilotSelectedId=state.corePostgresPilotProjects[0]?.id||"";
 if(state.corePostgresPilotSelectedId){
  await loadCorePostgresPilotWorkspace(state.corePostgresPilotSelectedId);
  await loadCorePostgresPilotMembers(state.corePostgresPilotSelectedId);
 }else{state.corePostgresPilotDocument={};state.corePostgresPilotRevision=0;state.corePostgresPilotMembers=[];state.corePostgresPilotTimelines=[];}
}

function renderSeasonOtioWorkspace():string{
 if(!state.corePostgresOtioEnabled)return '<section class="panel season-otio-review"><div class="eyebrow">OPEN TIMELINE INTERCHANGE</div><h3>Season conform review</h3><p class="muted">The audited OTIO approval and revision service is disabled until its isolated PostgreSQL migrations are reviewed and explicitly enabled.</p></section>';
 const active=state.seriesPlans.find(item=>item.id===state.activeSeriesId);
 const season=active?.seasons.find(item=>item.id===state.seasonOtioSelectedSeasonId)||active?.seasons[0];
 if(!active||!season)return '<section class="panel season-otio-review"><div class="eyebrow">OPEN TIMELINE INTERCHANGE</div><h3>Season conform review</h3><p class="muted">Create or select a Series Producer plan with at least one season to export or review an OpenTimelineIO edit.</p></section>';
 return '<section class="panel season-otio-review"><div class="section-title"><div><div class="eyebrow">OPEN TIMELINE INTERCHANGE</div><h3>Season OTIO review</h3><p class="muted">Save the authoritative series plan to PostgreSQL before importing an edited timeline. Import and review are planning-only; approval and application are separate audited actions.</p></div><span class="status">No generation</span></div><div class="form-grid"><label>Season<select id="series-otio-season-select">'+active.seasons.map(item=>'<option value="'+esc(item.id)+'" '+(item.id===season.id?'selected':'')+'>Season '+item.number+' · '+esc(item.title)+'</option>').join("")+'</select></label><div class="vector-toolbar-group"><button type="button" class="secondary" data-series-season-otio="'+esc(season.id)+'">Export OTIO ↓</button><button type="button" class="secondary" data-series-season-otio-review="'+esc(season.id)+'">Review edited OTIO ↑</button><input type="file" accept=".otio,.json,application/json" hidden data-series-season-otio-import="'+esc(season.id)+'"></div></div>'+renderSeasonOtioReview(active)+'</section>';
}
function renderCorePostgresPilot():string{
 if(!state.corePostgresPilotEnabled)return "";
 const selected=state.corePostgresPilotProjects.find(item=>item.id===state.corePostgresPilotSelectedId);
 const documentText=JSON.stringify(state.corePostgresPilotDocument??{},null,2);
 return '<section class="panel core-postgres-pilot"><div class="core-postgres-pilot-heading"><div><div class="eyebrow">ISOLATED STAGING PILOT · POSTGRESQL</div><h2>Durable project workspace</h2><p>Exercises the new authenticated PostgreSQL project API independently of the existing SQLite production workspace.</p></div><span class="core-postgres-pilot-status">POSTGRESQL · FEATURE-GATED</span></div>'+
 (state.corePostgresPilotMessage?'<div class="notice">'+esc(state.corePostgresPilotMessage)+'</div>':'')+
 '<div class="core-postgres-pilot-warning"><b>Staging validation only.</b> These pilot records are separate from active production projects. Series plans and timeline documents now persist here with revision checks; media, campaigns and generation jobs remain separately gated.</div>'+
 '<div class="core-postgres-pilot-timelines"><div class="section-title"><div><div class="eyebrow">PERSISTED EDITING STRUCTURE</div><h3>PostgreSQL timelines</h3></div><span class="muted">'+state.corePostgresPilotTimelines.length+' saved</span></div>'+(state.corePostgresPilotTimelines.length?'<div class="project-grid compact">'+state.corePostgresPilotTimelines.map(item=>'<article class="project"><small>REVISION '+item.revision+'</small><b>'+esc(item.name)+'</b><p>Updated '+esc(new Date(item.updatedAt).toLocaleString())+'</p><span>'+esc(item.id)+'</span></article>').join("")+'</div>':'<p class="muted">No PostgreSQL timelines yet. Create an episode timeline from Series Producer to save its editable structure here.</p>')+'</div>'+
 '<div class="core-postgres-pilot-grid"><form id="core-postgres-project-create"><label>New isolated project</label><input name="name" required maxlength="180" placeholder="e.g. PostgreSQL acceptance project" '+(state.corePostgresPilotBusy?'disabled':'')+'><textarea name="description" rows="2" maxlength="4000" placeholder="Purpose for this staging test" '+(state.corePostgresPilotBusy?'disabled':'')+'></textarea><button class="primary" type="submit" '+(state.corePostgresPilotBusy?'disabled':'')+'>Create test project</button></form>'+
 '<div><label class="field-label" for="core-postgres-project-select">Saved PostgreSQL projects</label><select id="core-postgres-project-select" '+(state.corePostgresPilotBusy||!state.corePostgresPilotProjects.length?'disabled':'')+'><option value="">Select a project</option>'+state.corePostgresPilotProjects.map(item=>'<option value="'+esc(item.id)+'" '+(item.id===state.corePostgresPilotSelectedId?'selected':'')+'>'+esc(item.name)+' · r'+item.revision+'</option>').join("")+'</select>'+
 (selected?'<div class="core-postgres-pilot-meta"><b>'+esc(selected.name)+'</b><span>Revision '+state.corePostgresPilotRevision+' · '+esc(selected.id)+'</span></div>':'<p class="muted">Create a test project to begin checking durable workspace saves.</p>')+'</div></div>'+
 (selected?'<form id="core-postgres-workspace-save"><label for="core-postgres-document">Workspace document · JSON</label><textarea id="core-postgres-document" name="document" rows="12" spellcheck="false" required '+(state.corePostgresPilotBusy?'disabled':'')+'>'+esc(documentText)+'</textarea><div class="core-postgres-pilot-actions"><button class="primary" type="submit" '+(state.corePostgresPilotBusy?'disabled':'')+'>Save revision '+(state.corePostgresPilotRevision+1)+'</button><button class="secondary" type="button" data-core-postgres-pilot-reload '+(state.corePostgresPilotBusy?'disabled':'')+'>Reload saved revision</button></div></form>':'')+
 (selected?'<div class="core-postgres-pilot-members"><div class="section-title"><div><div class="eyebrow">TEAM ACCESS · PROJECT ROLES</div><h3>Workspace members</h3></div><span class="muted">'+state.corePostgresPilotMembers.length+' members</span></div><form id="core-postgres-member-add"><label>Existing account ID</label><input name="memberId" required maxlength="256" placeholder="Supabase account UUID"><select name="role"><option value="editor">Editor · can edit</option><option value="reviewer">Reviewer · can review</option><option value="viewer">Viewer · read only</option></select><button class="secondary" type="submit" '+(state.corePostgresPilotBusy?'disabled':'')+'>Add existing account</button><small>Staging pilot only. This does not send an email invitation or create an account.</small></form><div class="core-postgres-pilot-member-list">'+(state.corePostgresPilotMembers.length?state.corePostgresPilotMembers.map(member=>'<form class="core-postgres-member-row" data-core-postgres-member-update data-member-id="'+esc(member.memberId)+'"><div><b>'+esc(member.memberId)+'</b><small>Added by '+esc(member.invitedBy)+' · '+esc(member.createdAt)+'</small></div><select name="role" '+(state.corePostgresPilotBusy?'disabled':'')+'>'+["editor","reviewer","viewer"].map(role=>'<option value="'+role+'" '+(member.role===role?'selected':'')+'>'+role+'</option>').join("")+'</select><button class="secondary" type="submit" '+(state.corePostgresPilotBusy?'disabled':'')+'>Update role</button><button class="quiet" type="button" data-core-postgres-member-remove="'+esc(member.memberId)+'" '+(state.corePostgresPilotBusy?'disabled':'')+'>Remove</button></form>').join(""):'<p class="muted">No team members yet. Add an existing staging account to test project roles.</p>')+'</div></div>':'')+
 '</section>'+renderSeasonOtioWorkspace();
}

function cloudWorkspace(){
 const cloudDisabled=state.cloudMediaReady!==true;
 const usage=state.cloudStorageUsage;
 const usagePercent=usage&&usage.limitBytes>0?Math.min(100,Math.max(0,usage.usedBytes/usage.limitBytes*100)):0;
 const formatStorage=(bytes:number)=>bytes>=1024*1024*1024?(bytes/1024/1024/1024).toFixed(2)+" GB":(bytes/1024/1024).toFixed(1)+" MB";
 return header("SHARED PRODUCTION SPACE","Cloud projects & media",cloudDisabled?"Cloud media is not configured. Local projects and media remain available in the Studio runtime.":"Your private project hub: create productions, upload source media, and browse the same assets used by cloud timelines and workers.",'<button class="secondary" data-cloud-refresh>↻ Refresh</button>')+
 renderD1StagingWorkspacePanel()+
 renderCorePostgresPilot()+
 agencyBillingPanel.render()+
 (cloudDisabled?'<div class="notice">Cloud storage is safely gated. This deployment currently reports local SQLite and disk storage; no cloud project, bucket or upload operation is being attempted. A dedicated Supabase database with the reviewed Executive Visuals migrations and a private media bucket must be provisioned before enabling this workspace.</div>':'')+
 '<div class="two-col"><section class="panel"><div class="eyebrow">PROJECTS</div><h2>Start or select a production</h2><form id="cloud-project"><label>Project name</label><input name="name" required maxlength="160" placeholder="Campaign / film / production"'+(cloudDisabled?' disabled':'')+'><label>Description</label><textarea name="description" rows="3" maxlength="4000" placeholder="Purpose, audience and delivery goals"'+(cloudDisabled?' disabled':'')+'></textarea><button class="primary wide"'+(cloudDisabled?' disabled':'')+'>＋ Create cloud project</button></form><label class="field-label">Your projects</label><select id="cloud-project-select"'+(cloudDisabled?' disabled':'')+'><option value="" disabled>Select a project</option>'+state.cloudProjects.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===state.cloudProjectId?'selected':'')+'>'+esc(p.name)+'</option>').join("")+'</select><div class="project-grid compact">'+state.cloudProjects.map(p=>'<article class="project"><small>REVISION '+p.revision+'</small><b>'+esc(p.name)+'</b><p>'+esc(p.description||"No description yet.")+'</p><span>'+esc([p.settings?.creativeProduction?.project?.audience,p.settings?.creativeProduction?.project?.style,p.settings?.creativeProduction?.project?.duration].filter(Boolean).join(" · ")||"Production workspace")+"</span></article>").join("")+'</div></section>'+
 '<section class="panel"><div class="eyebrow">PRIVATE MEDIA LIBRARY</div><h2>Bring source media into the production</h2><form id="cloud-upload"><label>Upload image, video, audio or reference files</label><input type="file" name="file" required multiple accept="image/*,video/*,audio/*,.pdf,.txt,.vtt,.json"'+(cloudDisabled?' disabled':'')+'><button class="primary wide"'+(cloudDisabled?' disabled':'')+'>Upload selected files (up to 50)</button></form><p class="muted">'+(cloudDisabled?'Uploads will become available after private cloud storage passes the server readiness check.':'Uploads are limited to 50 MiB per file on Supabase Free. When resumable B2 uploads are enabled, large files can transfer directly to private B2 up to the configured cloud limit. Uploads are signature-checked, checksummed and stored privately. Project uploads require editor access. Larger footage requires an explicitly enabled storage provider or a higher storage tier.')+'</p>'+(state.cloudUploadItems.length?'<div class="cloud-upload-queue" aria-live="polite"><div class="section-title"><b>Upload queue</b>'+(cloudUploadAbortController?'<button type="button" class="secondary" data-cloud-upload-cancel>Cancel remaining</button>':'')+'</div>'+state.cloudUploadItems.map(item=>'<div class="cloud-upload-row"><span>'+esc(item.file.name)+'</span><span class="status">'+esc(item.status)+'</span>'+'<div class="cloud-upload-progress" role="progressbar" aria-label="Upload progress for '+esc(item.file.name)+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+(item.progress||0)+'"><span style="width:'+Math.max(0,Math.min(100,item.progress||0))+'%"></span></div><small class="cloud-upload-bytes">'+(item.status==="succeeded"?"Verified":item.status==="uploading"?Math.round(item.progress||0)+"% · "+formatStorage(item.uploadedBytes||0)+" / "+formatStorage(item.totalBytes||item.file.size):item.status==="queued"?"Waiting":item.status==="cancelled"?"Cancelled":"")+'</small>'+(item.error?'<small class="error-text">'+esc(item.error)+'</small>':'')+'</div>').join('')+'</div>':'')+'</section></div>'+
 (usage?'<section class="panel cloud-storage-usage"><div class="section-title"><div><div class="eyebrow">PRIVATE STORAGE</div><h3>Storage usage</h3></div><span class="status">'+usage.assetCount+' asset(s)</span></div><div class="cloud-storage-meter" role="progressbar" aria-label="Account storage usage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.round(usagePercent)+'"><span style="width:'+usagePercent.toFixed(1)+'%"></span></div><div class="cloud-storage-stats"><b>'+formatStorage(usage.usedBytes)+' <small>used</small></b><span>'+formatStorage(usage.remainingBytes)+' remaining</span><span>Account allowance · '+formatStorage(usage.limitBytes)+'</span></div></section>':'')+
 '<div class="section-title"><div><div class="eyebrow">EDITING STRUCTURE</div><h2>Saved timelines</h2></div><button class="secondary" data-cloud-create-timeline'+(cloudDisabled?' disabled':'')+'>＋ New timeline</button></div><div class="project-grid">'+(state.cloudTimelines.length?state.cloudTimelines.map(t=>'<article class="project"><small>REVISION '+t.revision+'</small><b>'+esc(t.name)+'</b><p>Updated '+esc(new Date(t.updatedAt).toLocaleString())+'</p><span>'+esc(t.id)+'</span></article>').join(""):'<div class="empty">No saved cloud timelines in this project yet.</div>')+'</div><div class="section-title"><div class="eyebrow">ASSET REGISTER</div><h2>Production media</h2></div><div class="notice">'+esc(state.cloudMessage)+'</div><div class="asset-grid">'+(state.cloudAssets.length?state.cloudAssets.map(a=>'<article class="asset"><div class="asset-preview">'+(a.mediaType.startsWith("image/")?"▧":a.mediaType.startsWith("video/")?"▷":a.mediaType.startsWith("audio/")?"♫":"▤")+'</div><b>'+esc(a.name)+'</b><small>'+esc(a.mediaType)+' · '+(a.size/1048576).toFixed(2)+' MB</small><small>SHA-256 · '+esc(a.sha256.slice(0,16))+'…</small><div class="asset-actions"><button class="secondary" data-cloud-asset-link="'+esc(a.id)+'">Create private preview link</button>'+(state.googleGeminiFilesEnabled?'<button class="secondary" data-cloud-gemini-asset="'+esc(a.id)+'">Prepare for Gemini</button>':'')+''+(googleDriveConnection?.connected?'<button class="secondary" data-cloud-export-asset="'+esc(a.id)+'">Export to Google Drive</button>':'')+''+(cloudAssetUrls.has(a.id)?'<a href="'+esc(cloudAssetUrls.get(a.id)!)+'" target="_blank" rel="noopener noreferrer">Open / download ↗</a>':'')+'</div></article>').join(""):'<div class="empty">No cloud assets in this project yet.</div>')+'</div>';
}
function buildWorkflowGraph():WorkflowGraph{
 const nodes=state.graph.map((label,i)=>({
  id:"step-"+i,
  kind:i===0?"text" as const:"media.process" as const,
  label,
  inputs:i===0?[]:[{id:"input",label:"Input",type:"any" as const,required:true}],
  outputs:i===state.graph.length-1?[]:[{id:"output",label:"Output",type:"any" as const}],
  config:{}
 }));
 const edges=state.graph.slice(1).map((_,i)=>({
  id:"edge-"+i,
  sourceNodeId:"step-"+i,
  sourcePortId:"output",
  targetNodeId:"step-"+(i+1),
  targetPortId:"input"
 }));
 return {id:"local-workflow",projectId:state.activeProject||"local-project",revision:1,name:"Local draft workflow",nodes,edges};
}
function canvas(){return header("VISUAL WORKFLOW DESIGNER","Workflow canvas","Build typed production graphs, connect media and AI stages, validate dependencies, save revisions and preview partial execution plans.",'<span class="count-pill">TYPED GRAPH</span>')+renderWorkflowWorkspacePanel();}
function characters(){return header("IDENTITY & CONTINUITY","Characters & voices","Reusable character bibles, presenter profiles, wardrobe references and authorized voice identities.",'<button class="primary" data-action="character">＋ Add character</button>')+'<div class="notice">Real-person likeness, voice cloning and identity transfer require documented permission. A checkbox alone is not proof of consent.</div>'+(state.characters.length?'<div class="project-grid">'+state.characters.map(c=>'<article class="project"><small>CHARACTER PROFILE</small><b>'+esc(c.name)+'</b><p>'+esc(c.description)+'</p><span>Voice: '+esc(c.voice)+' · Permission: '+(c.consent?.kind==="fictional"?"Fictional":c.consent?.kind==="authorized"?"Documented · "+esc(c.consent.scopes.join(", ")):"Not authorized")+'</span></article>').join("")+'</div>':'<div class="empty">No reusable profiles. Add original characters or identities you are authorized to use.</div>')+panel("Continuity data","<p>Appearance, wardrobe, personality, voice, pronunciation, reference images, age range, camera blocking and per-scene continuity notes.</p>");}
function cinema(){
 const totalSeconds=state.shots.reduce((sum,shot)=>sum+Math.max(0,Number(shot.duration)||0),0);
 const selectField=(shot:Shot,label:string,key:keyof Shot,values:string[],fallback:string)=>{
  const current=String(shot[key]||fallback);
  return '<label>'+label+'<select data-cinema-shot-field="'+String(key)+'" data-shot-id="'+esc(shot.id)+'">'+values.map(value=>'<option value="'+esc(value)+'" '+(value===current?'selected':'')+'>'+esc(value)+'</option>').join('')+'</select></label>';
 };
 const textField=(shot:Shot,label:string,key:keyof Shot,value:string,wide=false)=>{
  const content=String(shot[key]||"");
  return wide
   ? '<label class="cinema-field-wide">'+label+'<textarea rows="2" data-cinema-shot-field="'+String(key)+'" data-shot-id="'+esc(shot.id)+'" maxlength="600" placeholder="'+esc(value)+'">'+esc(content)+'</textarea></label>'
   : '<label>'+label+'<input type="text" data-cinema-shot-field="'+String(key)+'" data-shot-id="'+esc(shot.id)+'" value="'+esc(content||value)+'" maxlength="600" placeholder="'+esc(value)+'"></label>';
 };
 const cards=state.shots.length?state.shots.map((shot,index)=>
  '<article class="cinema-shot-card"><div class="cinema-shot-heading"><div><span class="eyebrow">SHOT '+String(index+1).padStart(2,'0')+'</span><h3>'+esc(shot.scene||'Untitled scene')+'</h3><p>'+esc(shot.camera||'Camera direction pending')+' · '+esc(shot.lens||'Lens pending')+' · '+shot.duration+' sec</p></div><button class="quiet" data-cinema-shot-delete="'+esc(shot.id)+'" aria-label="Remove shot '+(index+1)+'">Remove</button></div><div class="cinema-shot-fields">'+
  textField(shot,'Scene / setup','scene','Describe the scene')+
  selectField(shot,'Camera system','cameraBody',['Digital cinema','35mm film','65mm large format','IMAX','16mm film','Documentary handheld','Virtual camera'],'Digital cinema')+
  selectField(shot,'Shot size','framing',['Extreme wide','Wide','Medium wide','Medium','Medium close-up','Close-up','Extreme close-up','Macro'],'Medium')+
  selectField(shot,'Camera angle','angle',['Eye level','Low angle','High angle','Overhead','Dutch tilt','Point of view','Over the shoulder'],'Eye level')+
  selectField(shot,'Lens','lens',['18mm wide','24mm wide','35mm prime','50mm standard','85mm portrait','100mm macro','35mm anamorphic','50mm anamorphic','Vintage 40mm'],'50mm standard')+
  selectField(shot,'Focal length','focalLength',['18mm','24mm','28mm','35mm','50mm','65mm','85mm','100mm'],'50mm')+
  selectField(shot,'Aperture','aperture',['f/1.4','f/2','f/2.8','f/4','f/5.6','f/8'],'f/2.8')+
  selectField(shot,'Camera movement','movement',['Locked-off','Slow push-in','Pull-back','Dolly left','Dolly right','Tracking shot','Orbit','Crane up','Handheld','Whip pan','Steadicam'],'Slow push-in')+
  selectField(shot,'Lighting','lighting',['Soft natural key','Golden-hour backlight','Hard directional key','Low-key chiaroscuro','High-key studio','Neon practicals','Overcast diffuse','Silhouette / rim light'],'Soft key / natural fill')+
  selectField(shot,'Color treatment','colorGrade',['Natural filmic','Warm highlights / cool shadows','Neutral commercial','Bleach bypass','Vintage 35mm','High contrast noir','Pastel soft','Monochrome'],'Natural filmic')+
  '<label>Duration (seconds)<input type="number" min="1" max="60" step="1" data-cinema-shot-field="duration" data-shot-id="'+esc(shot.id)+'" value="'+shot.duration+'"></label>'+
  textField(shot,'Action & blocking','action','Describe subject movement and blocking',true)+
  '</div><p class="cinema-shot-footnote">Direction is saved with this project. Actual camera, lens and duration support depends on the selected generation provider; unsupported settings must be adapted before execution.</p></article>'
 ).join(''):'<div class="empty">Your shot list is empty. Add a shot to start building a directed production.</div>';
 return header("SCENE DESIGN & CAMERA LANGUAGE","Cinematic studio","A real shot-planning workspace: define the camera system, framing, lens, movement, lighting, grade and subject action for every shot.",'<button class="primary" data-action="shot">＋ Add shot</button>')+
 '<section class="panel cinema-director-summary"><div><span class="eyebrow">DIRECTOR’S SHOT LIST</span><h2>'+state.shots.length+' planned shots</h2><p class="muted">'+totalSeconds+' seconds of planned screen time · editable direction saved with your workspace</p></div><div class="cinema-summary-stat"><b>'+new Set(state.shots.map(shot=>shot.cameraBody||'Digital cinema')).size+'</b><small>CAMERA SYSTEMS</small></div><div class="cinema-summary-stat"><b>'+new Set(state.shots.map(shot=>shot.lens||'Unspecified')).size+'</b><small>LENS CHOICES</small></div></section>'+
 '<div class="cinema-shot-list">'+cards+'</div>'+
 '<section class="panel cinema-capability-note"><b>Production-aware direction</b><p>These controls describe creative intent; they do not claim that every model physically simulates a real camera. Provider capability checks and cost approval remain separate prerequisites before paid generation.</p><button class="secondary" data-tab="director">Open AI Director →</button> <button class="secondary" data-tab="video">Open Video Studio →</button></section>';
}
async function queueVoiceWorkflow(script:string,config:Record<string,unknown>){
 const approvalId=uid(),voiceId=uid(),projectId=getCurrentProjectId()||"";
 const approvalNode={id:approvalId,kind:"approval",label:"Human approval · voice generation",inputs:[{id:"input",label:"Narration request",type:"any",required:true}],outputs:[{id:"result",label:"Approved narration",type:"any"},{id:"approved",label:"Approval record",type:"structured-data"}],config:{input:script},position:{x:30,y:40}};
 const voiceNode={id:voiceId,kind:"voice.generate",label:"Generate approved narration",inputs:[{id:"script",label:"Narration script",type:"text",required:true}],outputs:[{id:"audio",label:"Generated speech",type:"audio"}],config:{script,voice:String(config.voice||"alloy"),speed:Number(config.speed||1),format:String(config.format||"mp3")},position:{x:380,y:40}};
 const graph:WorkflowGraph={id:uid(),projectId,revision:1,name:"Voice generation · "+script.slice(0,48),nodes:[approvalNode as any,voiceNode as any],edges:[{id:uid(),sourceNodeId:approvalId,sourcePortId:"result",targetNodeId:voiceId,targetPortId:"script"}]};
 const saved=await apiRequest<{workflow:{id:string}}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:graph.name,projectId:projectId||undefined,graph})});
 const run=await apiRequest<{runId:string;status:string}>("/api/workflows/"+encodeURIComponent(saved.workflow.id)+"/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target:{kind:"all"}})});
 state.script=script;state.tab="canvas";save();render();
 await refreshWorkflowWorkspace("Voice workflow saved. Review and approve the exact script and provider request before speech generation.");
 state.cloudMessage="Voice workflow "+run.runId+" · "+run.status+". Provider execution remains gated until approval and server-side provider readiness.";render();
}
async function queueTranscriptionWorkflow(assetId:string,language:string,targetLanguage:string){
 const source=state.cloudAssets.find(asset=>asset.id===assetId&&asset.mediaType.toLowerCase().startsWith("audio/"));
 if(!source)throw new Error("Choose an audio asset in the current cloud project.");
 const projectId=getCurrentProjectId()||"";
 if(!projectId)throw new Error("Open a cloud project before preparing transcription.");
 const approvalId=uid(),transcribeId=uid(),translateId=uid(),captionId=uid();
 const approvalNode={id:approvalId,kind:"approval",label:"Approve source audio transcription",inputs:[{id:"input",label:"Source audio",type:"any",required:true}],outputs:[{id:"result",label:"Approved source audio",type:"any"},{id:"approved",label:"Approval record",type:"structured-data"}],config:{input:assetId},position:{x:30,y:40}};
 const transcribeNode={id:transcribeId,kind:"voice.transcribe",label:"Transcribe with word timing",inputs:[{id:"audio",label:"Private source audio",type:"audio",required:true}],outputs:[{id:"transcript",label:"Transcript",type:"text"},{id:"segments",label:"Timed segments",type:"structured-data"},{id:"words",label:"Word-level timing",type:"structured-data"}],config:{sourceAssetId:assetId,language:language.trim().slice(0,48)},position:{x:380,y:40}};
 const nodes:any[]=[approvalNode,transcribeNode];
 const edges:any[]=[{id:uid(),sourceNodeId:approvalId,sourcePortId:"result",targetNodeId:transcribeId,targetPortId:"audio"}];
 let captionInput="words",captionLanguage=language.trim().slice(0,48),captionX=730;
 if(targetLanguage.trim()){
  const translateNode={id:translateId,kind:"voice.translate",label:"Translate timed captions",inputs:[{id:"segments",label:"Timed source captions",type:"structured-data",required:true}],outputs:[{id:"segments",label:"Translated timed captions",type:"structured-data"}],config:{targetLanguage:targetLanguage.trim().slice(0,48),sourceLanguage:language.trim().slice(0,48)},position:{x:730,y:40}};
  nodes.push(translateNode);edges.push({id:uid(),sourceNodeId:transcribeId,sourcePortId:"segments",targetNodeId:translateId,targetPortId:"segments"});captionInput="segments";captionLanguage=targetLanguage.trim().slice(0,48);captionX=1080;
 }
 const captionNode={id:captionId,kind:"voice.caption",label:targetLanguage.trim()?"Create translated WebVTT subtitles":"Create WebVTT subtitles",inputs:[{id:captionInput,label:captionInput==="words"?"Word-level transcript":"Timed captions",type:"structured-data",required:true}],outputs:[{id:"subtitle",label:"Subtitle asset",type:"subtitle-file"}],config:{sourceAssetId:assetId,language:captionLanguage},position:{x:captionX,y:40}};
 nodes.push(captionNode);edges.push({id:uid(),sourceNodeId:targetLanguage.trim()?translateId:transcribeId,sourcePortId:targetLanguage.trim()?"segments": "words",targetNodeId:captionId,targetPortId:captionInput});
 const graph:WorkflowGraph={id:uid(),projectId,revision:1,name:(targetLanguage.trim()?"Transcribe, translate & caption · ":"Transcribe & caption · ")+source.name.slice(0,60),nodes:nodes as any,edges};
 const saved=await apiRequest<{workflow:{id:string}}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:graph.name,projectId,graph})});
 const run=await apiRequest<{runId:string;status:string}>("/api/workflows/"+encodeURIComponent(saved.workflow.id)+"/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target:{kind:"all"}})});
 state.tab="canvas";render();
 await refreshWorkflowWorkspace("Transcription workflow saved. Review and approve the exact private source audio. Word-level timing is converted into WebVTT; an optional translation stage preserves timed caption segments.");
 state.cloudMessage="Audio workflow "+run.runId+" · "+run.status+". Transcription and optional translation remain behind the approval and provider-readiness gates.";render();
}
async function queueVoiceProcessingWorkflow(assetId:string,operation:"isolate"|"dub",targetLang:string,disableVoiceCloning:boolean,dropBackgroundAudio:boolean,voiceConsentConfirmed:boolean){
 const source=state.cloudAssets.find(asset=>asset.id===assetId&&asset.mediaType.toLowerCase().startsWith("audio/"));
 if(!source)throw new Error("Choose a private audio asset in the active cloud project.");
 const projectId=getCurrentProjectId()||"";
 if(!projectId||!canEditCurrentProject())throw new Error("Open a cloud project where you have owner or editor access.");
 if(operation==="dub"&&!targetLang.trim())throw new Error("Choose a target language for dubbing.");
 if(operation==="dub"&&!disableVoiceCloning&&!voiceConsentConfirmed)throw new Error("Voice cloning requires explicit confirmation that you have the speaker’s permission. Choose generic voice instead if you do not have that permission.");
 const approvalId=uid(),processId=uid();
 const approvalNode={id:approvalId,kind:"approval",label:"Approve remote voice processing",inputs:[{id:"input",label:"Source audio",type:"any",required:true}],outputs:[{id:"result",label:"Approved source audio",type:"any"},{id:"approved",label:"Approval record",type:"structured-data"}],config:{input:assetId},position:{x:30,y:40}};
 const processNode={id:processId,kind:operation==="dub"?"voice.dub":"voice.isolate",label:operation==="dub"?"Dub audio · "+targetLang:"Isolate dialogue",inputs:[{id:"audio",label:"Approved private audio",type:"audio",required:true}],outputs:[{id:"audio",label:operation==="dub"?"Dubbed audio":"Isolated voice",type:"audio"}],config:{sourceAssetId:assetId,targetLang:targetLang.trim().toLowerCase(),disableVoiceCloning,dropBackgroundAudio,voiceConsentConfirmed},position:{x:420,y:40}};
 const graph:WorkflowGraph={id:uid(),projectId,revision:1,name:(operation==="dub"?"Dub audio · "+targetLang:"Isolate dialogue")+" · "+source.name.slice(0,60),nodes:[approvalNode as any,processNode as any],edges:[{id:uid(),sourceNodeId:approvalId,sourcePortId:"result",targetNodeId:processId,targetPortId:"audio"}]};
 const saved=await apiRequest<{workflow:{id:string}}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:graph.name,projectId,graph})});
 const run=await apiRequest<{runId:string;status:string}>("/api/workflows/"+encodeURIComponent(saved.workflow.id)+"/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target:{kind:"all"}})});
 state.tab="canvas";render();
 await refreshWorkflowWorkspace("Voice workflow saved. Approve the exact private audio before Runway processing. The output is stored as a new private audio derivative; the source remains unchanged.");
 state.cloudMessage="Voice "+operation+" workflow "+run.runId+" · "+run.status+". Remote Runway audio processing requires explicit server-side enablement.";render();
}
async function queueVideoDubWorkflow(videoAssetId:string,targetLang:string,disableVoiceCloning:boolean,voiceConsentConfirmed:boolean,dropBackgroundAudio:boolean,rightsConfirmed:boolean){
 const source=state.cloudAssets.find(asset=>asset.id===videoAssetId&&asset.mediaType.toLowerCase().startsWith("video/"));
 if(!source)throw new Error("Choose a private video asset in the active cloud project.");
 const projectId=getCurrentProjectId()||"";
 if(!projectId||!canEditCurrentProject())throw new Error("Open a cloud project where you have owner or editor access.");
 if(!targetLang.trim())throw new Error("Choose a target language for dubbing.");
 if(!rightsConfirmed)throw new Error("Confirm that you have the rights to use this video and its dialogue before preparing dubbing.");
 if(!disableVoiceCloning&&!voiceConsentConfirmed)throw new Error("Voice cloning requires explicit confirmation that you have the speaker’s permission. Choose generic voice instead if you do not have that permission.");
 const approvalId=uid(),extractId=uid(),dubId=uid(),replaceId=uid();
 const approvalNode={id:approvalId,kind:"approval",label:"Approve video dialogue dubbing",inputs:[{id:"input",label:"Source video",type:"any",required:true}],outputs:[{id:"result",label:"Approved source video",type:"any"},{id:"approved",label:"Approval record",type:"structured-data"}],config:{input:videoAssetId,rightsConfirmed},position:{x:30,y:40}};
 const extractNode={id:extractId,kind:"video.extract-audio",label:"Extract original dialogue audio",inputs:[{id:"video",label:"Approved source video",type:"video",required:true}],outputs:[{id:"audio",label:"Extracted source audio",type:"audio"}],config:{sourceAssetId:videoAssetId},position:{x:380,y:40}};
 const dubNode={id:dubId,kind:"voice.dub",label:"Dub dialogue · "+targetLang,inputs:[{id:"audio",label:"Extracted dialogue audio",type:"audio",required:true}],outputs:[{id:"audio",label:"Dubbed dialogue audio",type:"audio"}],config:{targetLang:targetLang.trim().toLowerCase(),disableVoiceCloning,voiceConsentConfirmed,dropBackgroundAudio,sourceVideoAssetId:videoAssetId,sourceRightsConfirmed:rightsConfirmed},position:{x:760,y:40}};
 const replaceNode={id:replaceId,kind:"video.replace-audio",label:"Replace soundtrack · "+targetLang,inputs:[{id:"video",label:"Original picture",type:"video",required:true},{id:"audio",label:"Dubbed soundtrack",type:"audio",required:true}],outputs:[{id:"video",label:"Localized MP4 master",type:"video"}],config:{sourceAssetId:videoAssetId,sourceRightsConfirmed:rightsConfirmed},position:{x:1160,y:40}};
 const graph:WorkflowGraph={id:uid(),projectId,revision:1,name:"Dub and finish video · "+targetLang+" · "+source.name.slice(0,48),nodes:[approvalNode as any,extractNode as any,dubNode as any,replaceNode as any],edges:[{id:uid(),sourceNodeId:approvalId,sourcePortId:"result",targetNodeId:extractId,targetPortId:"video"},{id:uid(),sourceNodeId:extractId,sourcePortId:"audio",targetNodeId:dubId,targetPortId:"audio"},{id:uid(),sourceNodeId:approvalId,sourcePortId:"result",targetNodeId:replaceId,targetPortId:"video"},{id:uid(),sourceNodeId:dubId,sourcePortId:"audio",targetNodeId:replaceId,targetPortId:"audio"}]};
 const saved=await apiRequest<{workflow:{id:string}}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:graph.name,projectId,graph})});
 const run=await apiRequest<{runId:string;status:string}>("/api/workflows/"+encodeURIComponent(saved.workflow.id)+"/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target:{kind:"all"}})});
 state.tab="canvas";render();
 await refreshWorkflowWorkspace("Video localization workflow saved. Approve the source video before extraction and paid dubbing. After dubbing, FFmpeg replaces the soundtrack in a new private MP4 derivative while copying the original video stream; the source remains unchanged.");
 state.cloudMessage="Video localization "+run.runId+" · "+run.status+". The workflow extracts dialogue, dubs it and builds a new localized MP4 derivative.";render();
}
async function queueGenerationWorkflow(kind:"image.generate"|"video.generate",prompt:string,config:Record<string,unknown>){
 const approvalId=uid(),generationId=uid(),image=kind==="image.generate";
 const projectId=image?"":getCurrentProjectId();
 if(!image&&(!projectId||!canEditCurrentProject()))throw new Error("Select a saved project where you have owner or editor access before preparing video generation.");
 if(!image&&(String(config.referenceAssetId||"").trim()||String(config.sourceVideoAssetId||"").trim())&&config.rightsConfirmed!==true)throw new Error("Confirm that you have the rights to use the selected source/reference media before preparing generation.");
 const requestedModel=String(config.model||"model-router");
 const requestedProvider=String(config.provider||"");
 const googleOmni=requestedProvider==="google"||requestedModel==="gemini-omni-1.1-flash";
 const lumaRay=requestedProvider==="luma"||requestedModel==="ray-3.2";
 const lumaOperation=String(config.operation||"generate"),sourceVideoAssetId=String(config.sourceVideoAssetId||"").trim();
 const runwayVideoEdit=requestedProvider==="runway"&&getVideoWorkflowOperationOptions("runway",requestedModel).some(value=>value.id==="video-to-video")&&lumaOperation==="video-to-video";
 if(!lumaRay&&!runwayVideoEdit&&lumaOperation!=="generate")throw new Error("Choose a verified model that supports the selected source-video operation.");
 if(lumaRay&&lumaOperation!=="generate"&&!sourceVideoAssetId)throw new Error("Choose a private project source video for this edit operation.");
 if(runwayVideoEdit&&!sourceVideoAssetId)throw new Error("Choose a private project source video for this edit operation.");
 if(lumaRay&&lumaOperation==="generate"&&sourceVideoAssetId)throw new Error("Source video is only accepted for Luma edit or reframe; clear the source selection to generate new footage.");
 const referenceAssetId=String(config.referenceAssetId||"").trim();
 const generationConfig=image?config:{
  ...config,
  provider:lumaRay?"luma":googleOmni?"google":"runway",
  model:requestedModel,
  projectId,
  durationSeconds:config.duration==="auto"?undefined:Number(config.durationSeconds??config.duration??5),
  aspectRatio:String(config.aspectRatio||"16:9"),
  resolution:lumaRay?String(config.resolution||"720p"):googleOmni?"720p":String(config.resolution||"provider_default"),
  rightsConfirmed:config.rightsConfirmed===true,
  referenceAssetId:undefined,
  ...(lumaRay?{operation:String(config.operation||"generate"),...(String(config.operation||"generate")==="generate"?{}:{sourceVideoAssetId:String(config.sourceVideoAssetId||"").trim(),editStrength:String(config.editStrength||"flex_2")})}:{}),
  ...(referenceAssetId?(googleOmni?{firstFrameAssetId:referenceAssetId}:lumaRay&&String(config.operation||"generate")!=="generate"||runwayVideoEdit?{}:{startFrameAssetId:referenceAssetId}):{}),
  ...(googleOmni?{operation:"generate",outputFormat:"mp4",audioMode:"none"}:lumaRay?{outputFormat:"mp4",audioMode:"none"}:{})
 };
 const approvalNode={id:approvalId,kind:"approval",label:"Human approval · paid generation",inputs:[{id:"input",label:"Generation request",type:"any",required:true}],outputs:[{id:"result",label:"Approved prompt",type:"any"},{id:"approved",label:"Approval record",type:"structured-data"}],config:{input:prompt},position:{x:30,y:40}};
 const generationNode={id:generationId,kind,label:image?"Generate image":"Generate video",inputs:image?[{id:"prompt",label:"Prompt",type:"text",required:true},{id:"reference",label:"Reference",type:"image"}]:[{id:"prompt",label:"Prompt",type:"text",required:true},{id:"start-frame",label:"Start frame",type:"start-frame"},{id:"reference",label:"Reference",type:"video",multiple:true}],outputs:[{id:image?"image":"video",label:image?"Generated image":"Generated video",type:image?"image":"video"}],config:generationConfig,position:{x:380,y:40}};
 const graph:WorkflowGraph={id:uid(),projectId,revision:1,name:(image?"Image":"Video")+" generation · "+prompt.slice(0,48),nodes:[approvalNode as any,generationNode as any],edges:[{id:uid(),sourceNodeId:approvalId,sourcePortId:"result",targetNodeId:generationId,targetPortId:"prompt"}]};
 const saved=await apiRequest<{workflow:{id:string}}>("/api/workflows",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:graph.name,projectId:projectId||undefined,graph})});
 const run=await apiRequest<{runId:string;status:string}>("/api/workflows/"+saved.workflow.id+"/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({target:{kind:"all"}})});
 state.tab="canvas";render();
 await refreshWorkflowWorkspace("Generation workflow saved to the selected project. Review the exact quote and owner approval checkpoint before any paid provider call.");
 state.cloudMessage="Workflow "+run.runId+" · "+run.status+". Provider execution remains gated until the project owner approves the exact quote.";
}
function images(){return header("STILL IMAGE CREATION","Image studio","Generate a still image through a verified image adapter, with an explicit human approval checkpoint before any paid request.",'<button class="secondary" data-tab="canvas">Open workflow canvas</button>')+'<div class="two-col"><section class="panel"><div class="eyebrow">IMAGE GENERATION</div><form id="image"><label>Visual prompt</label><textarea name="prompt" rows="6" required maxlength="12000" placeholder="Subject, composition, environment, lighting, camera, materials and mood..."></textarea><div class="form-grid"><div><label>Generation model</label><select name="model">'+renderImageModelOptions()+'</select></div><div><label>Reference image (optional)</label><select name="referenceAssetId" data-luma-reference>'+renderReferenceImageOptions()+'</select></div><div><label>Output size</label><select name="size">'+options(["1024x1024","1536x1024","1024x1536"])+'</select></div><div><label>Quality</label><select name="quality">'+options(["medium","high"])+'</select></div></div><button class="primary wide">Prepare image generation →</button></form><p class="muted">'+renderImageModelNote()+'</p><p class="muted">The workflow pauses for approval before a billable request. Provider charges are separate from any Executive Visuals subscription.</p></section>'+panel("What happens next","<ol><li>Save a real server-side workflow.</li><li>Review the prompt and provider status.</li><li>Approve the paid generation step.</li><li>Track the job and inspect the generated asset.</li></ol>")+'</div>';}
function lumaKeyframePreviewMarkup(assetId:string):string{const asset=state.cloudAssets.find(item=>item.id===assetId&&item.mediaType.toLowerCase().startsWith("image/"));if(!asset)return '<span class="luma-keyframe-empty">Select an authorized project image</span>';const url=cloudAssetUrls.get(assetId);return url?'<img src="'+esc(url)+'" alt="Private keyframe preview · '+esc(asset.name)+'" loading="lazy">':'<span class="luma-keyframe-empty">'+esc(asset.name)+' · private preview not loaded</span><button type="button" class="quiet" data-cloud-asset-link="'+esc(assetId)+'">Load preview</button>';}
function lumaKeyframeRowMarkup(defaultIndex:number,maxFrame:number):string{const assets=state.cloudAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("image/"));const assetOptions='<option value="">Choose private image…</option>'+assets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+(asset.size/1048576).toFixed(1)+' MB</option>').join("");return '<article class="luma-keyframe-row" data-luma-keyframe-row><div class="luma-keyframe-preview" data-luma-keyframe-preview>'+lumaKeyframePreviewMarkup("")+'</div><div class="luma-keyframe-fields"><label>Private image<select name="lumaKeyframeAssetId" data-luma-keyframe-asset required>'+assetOptions+'</select></label><label>Output frame index<input name="lumaKeyframeIndex" data-luma-keyframe-index type="number" min="0" max="'+maxFrame+'" step="1" value="'+defaultIndex+'" required></label></div><button type="button" class="quiet luma-keyframe-remove" data-luma-keyframe-remove aria-label="Remove keyframe">Remove</button></article>';}
function updateLumaKeyframeCount(form:HTMLFormElement):void{const count=form.querySelector<HTMLElement>("[data-luma-keyframe-count]"),rows=form.querySelectorAll("[data-luma-keyframe-row]").length;if(count)count.textContent=rows+" / 16 frames";const add=form.querySelector<HTMLButtonElement>("[data-luma-keyframe-add]");if(add)add.disabled=rows>=16||!form.querySelector<HTMLInputElement>('[name="useKeyframes"]')?.checked;}
function video(){
 const videoAssets=state.cloudAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"));
 const brandKit=state.brandKit,brandReady=hasBrandVisualDirection(brandKit);
 const brandPalette=[["Primary",brandKit.colors?.primary],["Secondary",brandKit.colors?.secondary],["Accent",brandKit.colors?.accent]].filter((item):item is [string,string]=>typeof item[1]==="string"&&/^#[0-9a-f]{6}$/i.test(item[1]));
 const selected=selectedVideoModel();
 const initialLuma=selected?.provider.provider==="luma",initialRunwayEdit=selected?.provider.provider==="runway"&&getVideoWorkflowOperationOptions("runway",selected.model.id).some(value=>value.id==="video-to-video"),initialKling3=selected?.model.id.startsWith("kling3.0_")===true,initialAudio=selected?.provider.provider==="runway"&&["seedance2_5","kling3.0_standard","kling3.0_pro","kling3.0_4k"].includes(selected.model.id);
 const initialOperations=initialLuma?'<option value="generate">Generate new video</option><option value="edit">Edit existing video</option><option value="reframe">Reframe existing video</option>':initialRunwayEdit?'<option value="generate">Generate new video</option><option value="video-to-video">Edit private source video</option>':'<option value="generate">Generate new video</option>';
 return header("FRAME-ACCURATE EDITORIAL WORKSPACE","Video studio & editor","Generate new footage, edit an existing private source clip or reframe it for another aspect ratio — then continue in the multitrack timeline.",'<span class="count-pill">GOVERNED GENERATION + EDITOR</span>')+
 '<section class="panel"><div class="eyebrow">AI VIDEO GENERATION & SOURCE EDITING</div><form id="video-generate"><label>Scene, edit direction or reframing instruction</label><textarea name="prompt" rows="5" required maxlength="26000" placeholder="Describe the scene to generate, the changes to make to existing footage, or how to recompose the shot..."></textarea>'+(brandReady?'<section class="video-brand-direction"><label class="rights-confirm"><input type="checkbox" name="applyBrandKit" checked> Apply active brand direction · '+esc(brandKit.name||"Saved brand identity")+'</label><p class="muted">'+esc(brandKit.visualStyle||"Use the saved brand palette as visual guidance.")+' Exact logos and readable brand text are not invented; attach authorized references when exact identity matters.</p><div class="video-brand-swatches">'+brandPalette.map(([label,color])=>'<span><i style="background:'+esc(color)+'"></i>'+esc(label)+'</span>').join("")+'</div></section>':'<section class="video-brand-direction"><label class="rights-confirm"><input type="checkbox" name="applyBrandKit" disabled> Apply active brand direction</label><p class="muted">Set up a visual style or brand palette in Campaign Factory to reuse it in video generation.</p></section>')+'<div class="form-grid"><div><label>Generation model</label><select name="model">'+renderVideoModelOptions()+'</select></div><div><label>Video operation</label><select name="operation" data-luma-operation>'+initialOperations+'</select></div><div><label>Seedance source mode</label><select name="mode" disabled><option value="reference">Reference · create a new conditioned clip</option><option value="extend">Extend · continue the source clip</option><option value="edit">Edit · change the source clip in place</option></select></div><div><label>Private source video · authorized project asset</label><select name="sourceVideoAssetId" data-luma-source disabled ><option value="">Choose a video in this project…</option>'+videoAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("")+'</select></div><div><label>Edit strength · Luma edit</label><select name="editStrength" data-luma-edit disabled >'+options(["adhere_1","adhere_2","adhere_3","flex_1","flex_2","flex_3","reimagine_1","reimagine_2","reimagine_3"])+'</select></div><div><label>Reference image / first frame (optional)</label><select name="referenceAssetId">'+renderReferenceImageOptions()+'</select></div><div><label>Duration / source duration (seconds)</label><select name="duration">'+renderVideoDurationOptions()+'</select></div><div><label>Aspect ratio / target reframe</label><select name="aspectRatio">'+renderVideoAspectRatioOptions()+'</select></div><div><label>Resolution</label><select name="resolution">'+renderVideoResolutionOptions()+'</select></div></div><section class="luma-keyframe-panel" data-luma-keyframe-panel hidden><div class="eyebrow">RAY 3.2 · MULTI-KEYFRAME DIRECTING</div><label class="rights-confirm"><input type="checkbox" name="useKeyframes" data-luma-keyframes-toggle disabled> Direct the clip with indexed image anchors</label><p class="muted">Add up to 16 visible directing anchors. Frames are sorted by output index before quoting. Each image is resolved from this project through the owner-scoped Luma Files workflow. 5s = frames 0–120; 10s = frames 0–240 at 24 fps.</p><div data-luma-keyframe-editor hidden><div class="luma-keyframe-toolbar"><span data-luma-keyframe-count>0 / 16 frames</span><button type="button" class="secondary" data-luma-keyframe-add disabled>+ Add keyframe</button></div><div class="luma-keyframe-list" data-luma-keyframe-list></div></div></section><label>Multi-shot prompt segments · Kling 3.0 only<textarea name="multiPrompt" rows="4"'+(initialKling3?'':' disabled')+' placeholder="[{&quot;prompt&quot;:&quot;Wide establishing shot of the scene&quot;,&quot;duration&quot;:5},{&quot;prompt&quot;:&quot;Close-up detail shot&quot;,&quot;duration&quot;:5}]"></textarea></label><label>Multi-shot mode<select name="shotType"'+(initialKling3?'':' disabled')+' ><option value="customize">Customize · each segment controls its own shot</option><option value="intelligence">Intelligence · use the main prompt to direct the sequence</option></select></label><label class="rights-confirm"><input type="checkbox" name="audio"'+(initialAudio?' checked':'')+(initialAudio?'':' disabled')+'> Generate native audio when the selected model supports an audio toggle.</label><label class="rights-confirm"><input type="checkbox" name="rightsConfirmed"> I have the rights to use the selected source/reference media.</label><p class="muted">Kling 3.0 multi-shot accepts up to six 3–512 character shot prompts with a combined duration of 3–15 seconds. Luma Ray 3.2 supports source edit/reframe; Seedance 2.5 and Kling 4 support source-video transformations; Runway Model Router can route source-video edits to eligible models. Choose a private project video for source edits and confirm usage rights. The server verifies asset ownership, source duration, pricing and provider readiness. A non-billable quote identifies the selected route and estimated cost before explicit project-owner approval.</p><div class="form-actions"><button type="button" class="secondary" data-video-credit-preview>Estimate generation cost & credits</button><button type="button" class="secondary" data-video-model-compare>Compare qualified models</button><button class="primary">Prepare governed video operation →</button></div><div class="notice" data-video-credit-preview-result role="status" aria-live="polite" hidden></div></form><p class="muted">'+renderVideoModelNote()+'</p><p class="muted">Provider charges are separate from any Executive Visuals subscription. No provider request is submitted until the exact quote is approved by the project owner.</p></section>'+renderTimelineWorkspacePanel();
}
function voice(){
 const audioAssets=state.cloudAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("audio/"));
 const videoAssets=state.cloudAssets.filter(asset=>asset.mediaType.toLowerCase().startsWith("video/"));
 const videoOptionsHtml=videoAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+(asset.size/1048576).toFixed(1)+' MB</option>').join("");
 const optionsHtml=audioAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+esc(asset.mediaType)+'</option>').join("");
 return header("SPEECH, AUDIO & LOCALIZATION","Voice & localization","Generate narration, transcribe approved private audio and create word-timed subtitle assets in one governed workflow.",'<button class="secondary" data-tab="canvas">Open workflow canvas</button>')+
 '<div class="two-col"><section class="panel"><div class="eyebrow">GOVERNED TEXT-TO-SPEECH</div><form id="voice"><label>Narration script</label><textarea name="script" rows="8" required maxlength="12000" placeholder="Write or paste the narration exactly as it should be spoken...">'+esc(state.script)+'</textarea><div class="form-grid"><label>Provider voice ID<input name="voice" maxlength="100" value="alloy" required pattern="[A-Za-z0-9_.-]+" placeholder="Provider voice identifier"></label><label>Speaking speed<select name="speed"><option value="0.85">Slow · 0.85×</option><option value="1" selected>Natural · 1.0×</option><option value="1.15">Fast · 1.15×</option></select></label><label>Audio format<select name="format"><option value="mp3" selected>MP3</option><option value="wav">WAV</option><option value="flac">FLAC</option><option value="ogg">OGG</option></select></label></div><p class="muted">Provider credentials remain server-side. Remote speech execution requires administrator configuration, explicit remote opt-in and project-owner approval.</p><button class="primary wide">Prepare voice generation →</button></form></section>'+
 '<section class="panel"><div class="eyebrow">TRANSCRIPTION & SUBTITLES</div><form id="voice-transcribe"><label>Private audio asset</label><select name="assetId" required>'+(optionsHtml||'<option value="">Upload an audio file to this project first</option>')+'</select><label>Language hint (optional)<input name="language" maxlength="48" placeholder="e.g. English, Luganda, Swahili"></label><label>Translate captions into (optional)<input name="targetLanguage" maxlength="48" placeholder="e.g. English, Luganda, Swahili"></label><p class="muted">Creates a human-approval checkpoint, transcribes the selected project audio with word-level timing, then generates a private WebVTT subtitle asset. Audio must already be uploaded to the active cloud project.</p><button class="primary wide" '+(audioAssets.length?'':'disabled')+'>Prepare transcription & subtitles →</button></form></section><section class="panel"><div class="eyebrow">AI VOICE PROCESSING</div><form id="voice-process"><label>Private audio asset</label><select name="assetId" required>'+(optionsHtml||'<option value="">Upload an audio file to this project first</option>')+'</select><label>Operation<select name="operation"><option value="isolate">Isolate dialogue from background noise</option><option value="dub">Dub into another language</option></select></label><label>Target language<select name="targetLang"><option value="">Choose a language</option><option value="en">English</option><option value="hi">Hindi</option><option value="pt">Portuguese</option><option value="zh">Chinese</option><option value="es">Spanish</option><option value="fr">French</option><option value="de">German</option><option value="ja">Japanese</option><option value="ar">Arabic</option><option value="ru">Russian</option><option value="ko">Korean</option><option value="id">Indonesian</option><option value="it">Italian</option><option value="nl">Dutch</option><option value="tr">Turkish</option><option value="pl">Polish</option><option value="sv">Swedish</option><option value="fil">Filipino</option><option value="ms">Malay</option><option value="ro">Romanian</option><option value="uk">Ukrainian</option><option value="el">Greek</option><option value="cs">Czech</option><option value="da">Danish</option><option value="fi">Finnish</option><option value="bg">Bulgarian</option><option value="hr">Croatian</option><option value="sk">Slovak</option><option value="ta">Tamil</option></select></label><label><input type="checkbox" name="disableVoiceCloning" checked> Use generic voice; do not clone the source speaker</label><label><input type="checkbox" name="voiceConsentConfirmed"> I have the speaker’s permission to clone their voice</label><label><input type="checkbox" name="dropBackgroundAudio" checked> Remove background audio in dubbed output</label><p class="muted">Runway voice isolation and dubbing are paid remote operations. The workflow requires approval and server-side remote access, then stores a separate derivative. No provider request occurs before approval.</p><button class="primary wide" '+(audioAssets.length?'':'disabled')+'>Prepare isolation / dubbing →</button></form></section><section class="panel"><div class="eyebrow">VIDEO DUBBING · TIMELINE HANDOFF</div><form id="video-dub-audio"><label>Private source video</label><select name="videoAssetId" required>'+(videoOptionsHtml||'<option value="">Upload a video to this project first</option>')+'</select><label>Target language<select name="targetLang" required><option value="">Choose a language</option><option value="en">English</option><option value="hi">Hindi</option><option value="pt">Portuguese</option><option value="zh">Chinese</option><option value="es">Spanish</option><option value="fr">French</option><option value="de">German</option><option value="ja">Japanese</option><option value="ar">Arabic</option><option value="ru">Russian</option><option value="ko">Korean</option><option value="id">Indonesian</option><option value="it">Italian</option><option value="nl">Dutch</option><option value="tr">Turkish</option><option value="pl">Polish</option><option value="sv">Swedish</option><option value="fil">Filipino</option><option value="ms">Malay</option><option value="ro">Romanian</option><option value="uk">Ukrainian</option><option value="el">Greek</option><option value="cs">Czech</option><option value="da">Danish</option><option value="fi">Finnish</option><option value="bg">Bulgarian</option><option value="hr">Croatian</option><option value="sk">Slovak</option><option value="ta">Tamil</option></select></label><label><input type="checkbox" name="disableVoiceCloning" checked> Use generic voice; do not clone the source speaker</label><label><input type="checkbox" name="voiceConsentConfirmed"> I have the speaker’s permission to clone their voice</label><label><input type="checkbox" name="rightsConfirmed"> I have the rights to use this video and its dialogue</label><label><input type="checkbox" name="dropBackgroundAudio" checked> Remove background audio in dubbed output</label><p class="muted">Extracts audio from the selected video, then runs approval-gated dubbing. The resulting private audio asset is ready for timeline placement. The original video is never overwritten; automatic final-video remux is not yet part of this step.</p><button class="primary wide" '+(videoAssets.length?'':'disabled')+'>Prepare video dubbing workflow →</button></form></section></div>'+
 panel("Workflow stages","<ol><li>Review and approve the exact source audio</li><li>Speech transcription with word-level timing</li><li>Private WebVTT subtitle asset creation</li><li>Caption translation through the workflow canvas</li><li>Review and timeline handoff</li></ol>");
}
function enhance(){
 const videoAssets=state.cloudAssets.filter(asset=>asset.mediaType.startsWith("video/"));
 const imageAssets=state.cloudAssets.filter(asset=>asset.mediaType.startsWith("image/"));
 for(const id of Array.from(transformationReferenceSelection)){if(!imageAssets.some(asset=>asset.id===id))transformationReferenceSelection.delete(id);}
 const selectedReferenceIds=new Set(Array.from(transformationReferenceSelection).slice(0,4));
 const operationOptions=[["vehicle_replace","Vehicle replacement"],["wardrobe_replace","Wardrobe transformation"],["object_replace","Object replacement"],["background_replace","Background / location replacement"],["person_replace","Person replacement · consent required"],["style_transfer","Visual restyling"],["object_remove","Object removal"],["relight","Relighting"]];
 const referencePicker=imageAssets.length?'<div class="transformation-reference-grid">'+imageAssets.map(asset=>'<article class="transformation-reference-card"><label><input type="checkbox" name="referenceAssetIds" value="'+esc(asset.id)+'" data-transformation-reference '+(selectedReferenceIds.has(asset.id)?'checked':'')+'><span class="transformation-reference-preview">'+(cloudAssetUrls.has(asset.id)?'<img src="'+esc(cloudAssetUrls.get(asset.id)!)+'" alt="Private preview of '+esc(asset.name)+'" loading="lazy">':'<span aria-hidden="true">▧</span>')+'</span><span class="transformation-reference-meta"><b>'+esc(asset.name)+'</b><small>'+esc(asset.mediaType)+' · '+(asset.size/1048576).toFixed(2)+' MB</small></span></label><button class="secondary" type="button" data-cloud-asset-link="'+esc(asset.id)+'">'+(cloudAssetUrls.has(asset.id)?'Open private preview ↗':'Load private preview')+'</button></article>').join('')+'</div>':'<div class="empty">No private project images are available yet. Upload approved reference images to this project, then refresh the asset library.</div>';
 const drafts=state.transformationDrafts.filter(draft=>draft.projectId===state.cloudProjectId).slice(0,8).map(draft=>'<article class="project"><small>TRANSFORMATION '+esc((draft.status||"draft").toUpperCase())+' · '+(draft.status==="cancelled"?"CANCELLED":draft.status==="queued"||draft.status==="running"?"EXECUTION STATE":"NOT SUBMITTED")+' · '+esc(new Date(draft.createdAt).toLocaleString())+'</small><b>'+esc(draft.operation.replaceAll("_"," "))+'</b><p>'+esc(draft.targetDescription)+'</p><span>Source: '+esc(draft.sourceName)+' · '+draft.durationSeconds+' sec · '+draft.referenceAssetIds.length+' reference(s)</span><code>'+esc(draft.id)+'</code>'+((draft.status==="draft"||draft.status==="approved")?'<button class="secondary" type="button" data-cancel-transformation="'+esc(draft.id)+'">Cancel plan</button>':"")+'</article>').join("");
 return header("RESTORATION & MEDIA REPAIR","Enhancement lab","Refine media and plan targeted video transformations while keeping source footage immutable.",'<button class="secondary" data-tab="runtime">Open media finishing</button><button class="secondary" data-tab="library">Browse all assets</button>')+
 '<div class="notice"><b>Professional audio mastering:</b> open Media finishing to select private audio originals and queue measured two-pass EBU R128 mastering. Outputs are 48 kHz / 24-bit WAV derivatives with loudness evidence; originals remain unchanged.</div>'+
 '<div class="notice">Existing local enhancement tools remain available below. Transformation plans are saved in the private project API. Draft creation does not call a provider or spend credits.</div>'+
 renderAiUpscaleReadiness()+
 '<section class="panel"><div class="eyebrow">EXECUTION RELEASE GATES</div><h3>'+(!state.transformationReadiness?'Readiness evidence unavailable':state.transformationReadiness.canSubmit?'All release gates verified':'Execution safely blocked')+'</h3><p>'+(state.transformationReadiness?state.transformationReadiness.missing.length+' of '+state.transformationReadiness.gates.length+' prerequisites still need verified evidence.': 'The API did not return a readiness report. Execution remains blocked.')+'</p><div class="task-list">'+(state.transformationReadiness?.gates||[]).map(gate=>'<div class="task"><div><b>'+esc(gate.label)+'</b><small>'+esc(gate.detail)+'</small></div><span class="status">'+(gate.ready?'Verified':'Required')+'</span></div>').join('')+'</div><p class="muted">A gate is complete only when the server confirms it. A draft or approval record alone never enables generation.</p></section>'+
 '<section class="panel"><div class="eyebrow">VIDEO-TO-VIDEO · NEW WORKFLOW</div><h2>Transform selected elements in existing footage</h2><p>Change vehicles, wardrobe, objects, people, backgrounds or lighting. Define what must stay consistent, then review the draft before any future execution is enabled.</p>'+
 '<div class="form-grid"><div><label>Private source-video assets</label><select id="transformation-source"><option value="">'+(videoAssets.length?"Select a source video":"No cloud video assets loaded")+'</option>'+videoAssets.map(asset=>'<option value="'+esc(asset.id)+'">'+esc(asset.name)+' · '+(asset.size/1048576).toFixed(1)+' MB</option>').join("")+'</select></div><div><label>Load / refresh private project assets</label><button class="secondary" type="button" data-transformation-refresh>↻ Load private assets</button></div></div>'+
 '<form id="video-transformation" class="form-grid"><label>Transformation type<select name="operation">'+operationOptions.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join("")+'</select></label><label>Clip duration (seconds)<input name="durationSeconds" type="number" min="1" max="30" step="1" value="5" required></label><label>Describe the target result<textarea name="targetDescription" rows="2" maxlength="500" required placeholder="Replace the blue hatchback with a metallic graphite electric SUV"></textarea></label><label>Detailed edit instruction<textarea name="prompt" rows="4" maxlength="6000" required placeholder="Change only the vehicle. Match its perspective, scale, reflections, shadows and contact with the road. Keep the camera movement, scene, subject and original audio unchanged."></textarea></label><div class="transformation-reference-field"><div class="transformation-reference-heading"><b>Private reference images</b><span data-transformation-reference-count>'+selectedReferenceIds.size+' / 4 selected</span></div><p class="muted">Choose up to four images from this project. Load a private preview when you need to inspect the exact reference before selecting it.</p>'+referencePicker+'</div><div class="transformation-preserve"><b>Preserve where the selected model supports it</b><label><input type="checkbox" name="preserve" value="camera_motion" checked> Camera movement</label><label><input type="checkbox" name="preserve" value="timing" checked> Timing</label><label><input type="checkbox" name="preserve" value="composition" checked> Composition</label><label><input type="checkbox" name="preserve" value="source_audio" checked> Source audio</label><label><input type="checkbox" name="preserve" value="subject_identity"> Subject identity</label><label><input type="checkbox" name="preserve" value="pose"> Pose / movement</label><label><input type="checkbox" name="preserve" value="lighting"> Lighting</label><label><input type="checkbox" name="preserve" value="background"> Background</label></div><div class="transformation-consent"><label><input type="checkbox" name="rightsConfirmed" required> I have rights to use this source and all reference media.</label><label><input type="checkbox" name="subjectConsentConfirmed"> I confirm explicit subject consent if this edit replaces a real person.</label><small>This records an attestation only. Real-person replacement remains blocked until current, evidence-backed consent is independently verified.</small></div><button class="primary wide">Build transformation draft · no generation submitted</button></form></section>'+
 '<div class="section-title"><div class="eyebrow">DRAFT REGISTER</div><h2>Saved transformation plans</h2></div><div class="project-grid">'+(drafts||'<div class="empty">No transformation drafts yet. Select an uploaded source video to begin.</div>')+'</div>'+
 '<div class="section-title"><div class="eyebrow">EXISTING MEDIA OPERATIONS</div><h2>Enhancement tools</h2></div>'+renderAssetLibrary();
}
function collectBrandKit(form:HTMLFormElement):BrandKit{
 const d=new FormData(form);
 return {...state.brandKit,
  name:String(d.get("name")||"").trim(),tagline:String(d.get("tagline")||"").trim(),
  voice:String(d.get("voice")||"").trim(),visualStyle:String(d.get("visualStyle")||"").trim(),
  colors:{primary:String(d.get("primary")||"#202124"),secondary:String(d.get("secondary")||"#5F6368"),accent:String(d.get("accent")||"#7C5CFC"),background:String(d.get("background")||"#FFFFFF"),text:String(d.get("text")||"#202124")},
  typography:{heading:String(d.get("headingFont")||"").trim(),body:String(d.get("bodyFont")||"").trim()},
  prohibitedTerms:String(d.get("prohibitedTerms")||"").split(",").map(x=>x.trim()).filter(Boolean),
  legalFooter:String(d.get("legalFooter")||"").trim(),updatedAt:new Date().toISOString()
 };
}
async function loadCampaignProductResearch(apiProjectId:string){
 const workspace=await apiRequest<{document:Record<string,unknown>;revision:number}>("/api/projects/"+encodeURIComponent(apiProjectId)+"/workspace");
 const records=Array.isArray(workspace.document.knowledgeRecords)?workspace.document.knowledgeRecords as Array<Record<string,unknown>>:[];
 const sources=Array.isArray(workspace.document.researchSources)?workspace.document.researchSources as Array<Record<string,unknown>>:[];
 const record=records.filter(item=>Array.isArray(item.tags)&&(item.tags as unknown[]).includes("imported-source")).sort((a,b)=>String(b.updatedAt||b.createdAt||"").localeCompare(String(a.updatedAt||a.createdAt||"")))[0];
 if(!record)return null;
 const sourceId=Array.isArray(record.sourceIds)?String(record.sourceIds[0]||""):"";
 const source=sources.find(item=>item.id===sourceId);
 if(!source)return null;
 return {title:String(source.title||record.title||"Imported product research"),url:String(source.url||""),author:String(source.author||""),publishedAt:String(source.publishedAt||""),text:String(record.content||"").slice(0,6000),characterCount:String(record.content||"").length};
}
function renderCampaignProductResearchPanel(){
 const activeProject=state.projects.find(item=>item.id===state.activeProject);
 const activeApiProjectId=activeProject?.apiProjectId||"";
 if(activeApiProjectId&&campaignProductResearchProjectId!==activeApiProjectId&&!campaignProductResearchBusy){
  campaignProductResearchBusy=true;
  void loadCampaignProductResearch(activeApiProjectId).then(result=>{
   if(state.projects.find(item=>item.id===state.activeProject)?.apiProjectId===activeApiProjectId){
    campaignProductResearch=result;
    campaignProductResearchProjectId=activeApiProjectId;
    campaignProductResearchMessage=result?"Restored source research from this project's private knowledge library.":"No product page has been imported into this project yet.";
   }
  }).catch(()=>{}).finally(()=>{campaignProductResearchBusy=false;render();});
 }
 const visibleResearch=campaignProductResearchProjectId===activeApiProjectId?campaignProductResearch:null;
 return '<section class="panel campaign-product-intelligence"><div class="eyebrow">PRODUCT INTELLIGENCE · SOURCE-GROUNDED</div><h3>Start with the real product</h3><p class="muted">Import a public product page over HTTPS. Extracted text is stored in the project research library; promotional claims are not treated as independently verified facts.</p><div class="form-grid"><label>Product page URL<input id="campaign-product-url" type="url" inputmode="url" placeholder="https://your-store.com/products/item" maxlength="2048"></label><button type="button" class="secondary" data-campaign-product-import '+(campaignProductResearchBusy?'disabled':'')+'>'+(campaignProductResearchBusy?'Importing source…':'Import product research ↗')+'</button></div><p class="muted" role="status">'+esc(campaignProductResearchMessage||"Public HTTPS only · owner/editor permission required · human verification required.")+'</p>'+(visibleResearch?'<div class="campaign-source-result"><b>'+esc(visibleResearch.title)+'</b><a href="'+esc(visibleResearch.url)+'" target="_blank" rel="noopener noreferrer">'+esc(new URL(visibleResearch.url).hostname)+'</a><small>'+visibleResearch.characterCount+' source characters · '+esc(visibleResearch.author||"Author not identified")+' · '+esc(visibleResearch.publishedAt||"Publication date not identified")+'</small><p>'+esc(visibleResearch.text.slice(0,1200))+(visibleResearch.text.length>1200?'…':'')+'</p><span class="status">Imported · verification required</span></div>':'')+'</section>';
}

function renderCampaignClaimEvidencePanel(){
 const project=state.projects.find(item=>item.id===state.activeProject);
 const activeApiProjectId=project?.apiProjectId||"";
 const research=activeApiProjectId&&campaignProductResearchProjectId===activeApiProjectId?campaignProductResearch:null;
 const report=campaignClaimEvidenceProjectId===activeApiProjectId?campaignClaimEvidenceReport:null;
 const statusLabel=report?({no_claims:"No claim text supplied",source_unavailable:"Source unavailable",matched:"All claim phrases located",partial:"Some claim phrases located",not_found:"No claim phrases located"} as const)[report.status]:"";
 const rows=report?.items.map(item=>'<div class="claim-evidence-row"><span class="claim-evidence-state '+(item.status==="mentioned_in_source"?"is-mentioned":"is-unlocated")+'">'+(item.status==="mentioned_in_source"?"Mentioned":"Not located")+'</span><p>'+esc(item.claim)+'</p></div>').join("")||"";
 return '<section class="panel campaign-claim-evidence"><div class="eyebrow">PRODUCT CLAIM TRACEABILITY · SOURCE MATCH ONLY</div><h3>Check campaign claims against the imported product page</h3><p class="muted">Compare the core promise and evidence wording with the imported source. This is a phrase-location aid, not fact-checking, legal approval or proof of product performance.</p><div class="action-row"><button type="button" class="secondary" data-campaign-claim-audit '+(!research?'disabled':'')+'>Check promise and evidence ↗</button><span class="muted">'+(research?'Source ready · '+esc(research.title):'Import a product page above to enable source comparison.')+'</span></div>'+(report?'<div class="claim-evidence-summary"><b>'+esc(statusLabel)+'</b><span>'+report.mentionedCount+' of '+report.claimCount+' claim phrase(s) mentioned in source</span></div><div class="claim-evidence-list">'+rows+'</div><p class="campaign-claim-limitation">'+esc(report.limitation)+'</p>'+(report.sourceUrl?'<a href="'+esc(report.sourceUrl)+'" target="_blank" rel="noopener noreferrer">Open imported source ↗</a>':''):'')+'</section>';
}

function renderCampaignDirectionHandoff(){
 const project=state.projects.find(item=>item.id===state.activeProject);
 const direction=project?.modelCreativeDirection;
 if(!project)return '<section class="panel campaign-direction-handoff"><div class="eyebrow">CAMPAIGN → PRODUCTION</div><h3>Turn a campaign into a production</h3><p class="muted">Create a campaign brief and request AI direction to unlock a reviewed creative route, storyboard and production handoff.</p><button type="button" class="secondary" data-tab="director">Open AI Director ↗</button></section>';
 if(!direction)return '<section class="panel campaign-direction-handoff"><div class="eyebrow">CAMPAIGN → PRODUCTION</div><h3>'+esc(project.name)+'</h3><p class="muted">Your campaign brief is ready. Generate model-backed creative direction to develop the strategic thesis, hooks, visual grammar and distribution cuts. No media is generated until you separately approve a production workflow.</p><button type="button" class="secondary" data-tab="director">Review brief in AI Director ↗</button></section>';
 const list=(items:string[])=>items.slice(0,4).map(item=>'<li>'+esc(item)+'</li>').join('');
 return '<section class="panel campaign-direction-handoff"><div class="section-title"><div><div class="eyebrow">CAMPAIGN → PRODUCTION HANDOFF</div><h3>'+esc(direction.title||project.name)+'</h3></div><span class="status">Direction saved</span></div><p>'+esc(direction.creativePromise)+'</p><div class="campaign-direction-grid"><div><small>STRATEGIC THESIS</small><p>'+esc(direction.strategicThesis)+'</p></div><div><small>AUDIENCE CONTRACT</small><p>'+esc(direction.audienceContract)+'</p></div></div><div class="campaign-direction-grid"><div><b>Hook angles</b><ul>'+list(direction.hookAngles)+'</ul></div><div><b>Visual grammar</b><ul>'+list(direction.visualGrammar)+'</ul></div><div><b>Distribution cuts</b><ul>'+list(direction.distributionCuts)+'</ul></div><div><b>Proof & trust checks</b><ul>'+list(direction.proofAndTrustChecks)+'</ul></div></div><p class="muted">Model: '+esc(direction.model)+' · Project: '+esc(project.name)+' · This handoff is planning only; review claims and rights before generation.</p><div class="action-row"><button type="button" class="primary" data-tab="director">Review storyboard & build production ↗</button><button type="button" class="secondary" data-action="publish-brief-cloud">Save production to cloud ↗</button></div></section>';
}
function activeCampaignApiProjectId():string{
 return state.projects.find(item=>item.id===state.activeProject)?.apiProjectId||"";
}
async function loadCampaignPackHistory(force=false):Promise<void>{
 const projectId=activeCampaignApiProjectId();
 if(!projectId){state.campaignPackHistory=[];state.campaignPackHistoryProjectId="";state.campaignPackRecord=null;return;}
 if(state.campaignPackHistoryProjectId!==projectId){state.campaignPackHistory=[];state.campaignPackRecord=null;}
 if(state.campaignPackHistoryLoading||(!force&&state.campaignPackHistoryProjectId===projectId))return;
 state.campaignPackHistoryLoading=true;state.campaignPackHistoryProjectId=projectId;
 try{
  const result=await apiRequest<{packs:CampaignDeliveryRevision[]}>("/api/projects/"+encodeURIComponent(projectId)+"/campaign-packs?limit=50");
  if(activeCampaignApiProjectId()===projectId)state.campaignPackHistory=Array.isArray(result.packs)?result.packs:[];
 }catch(error){
  if(activeCampaignApiProjectId()===projectId)state.campaignPackMessage=error instanceof Error?error.message:"Campaign revision history could not be loaded.";
 }finally{
  state.campaignPackHistoryLoading=false;
  if(state.tab==="campaigns"&&activeCampaignApiProjectId()===projectId)render();
 }
}
async function saveCampaignPackRevision():Promise<void>{
 const projectId=activeCampaignApiProjectId(),pack=state.campaignDeliveryPack;
 if(!projectId){state.campaignPackMessage="Select or connect a project before saving a shared campaign revision.";render();return;}
 if(!pack){state.campaignPackMessage="Create a campaign delivery pack before saving.";render();return;}
 if(state.campaignPackSaving)return;
 state.campaignPackSaving=true;state.campaignPackMessage="Saving an immutable project revision…";render();
 try{
  const result=await apiRequest<{pack:CampaignDeliveryRevision;persistence:{backend:string;durableAcrossDeploys:boolean}}>("/api/projects/"+encodeURIComponent(projectId)+"/campaign-packs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pack})});
  if(activeCampaignApiProjectId()!==projectId)return;
  state.campaignPackRecord=result.pack;
  state.campaignPackHistory=[result.pack,...state.campaignPackHistory.filter(item=>item.id!==result.pack.id)];
  state.campaignPackMessage=result.persistence?.durableAcrossDeploys
   ?"Revision "+result.pack.revision+" saved to durable project storage."
   :"Revision "+result.pack.revision+" saved to the current application database; cross-deploy durability is not enabled.";
  task("Campaign revision "+result.pack.revision+" saved","Campaign",pack.campaign.product+" · "+pack.outputs.length+" channel deliverables · immutable project history.");
  save();
 }catch(error){state.campaignPackMessage=error instanceof Error?error.message:"Campaign revision could not be saved.";}
 finally{state.campaignPackSaving=false;render();}
}
async function restoreCampaignPackRevision():Promise<void>{
 const projectId=activeCampaignApiProjectId(),select=document.querySelector<HTMLSelectElement>("#campaign-pack-history-select"),packId=select?.value||"";
 if(!projectId||!packId){state.campaignPackMessage="Choose a saved campaign revision first.";render();return;}
 try{
  const result=await apiRequest<{pack:CampaignDeliveryRevision}>("/api/projects/"+encodeURIComponent(projectId)+"/campaign-packs/"+encodeURIComponent(packId));
  if(activeCampaignApiProjectId()!==projectId)return;
  state.campaignDeliveryPack=result.pack.pack;state.campaignPackRecord=result.pack;
  state.campaignPackMessage="Loaded immutable revision "+result.pack.revision+". Editing and saving creates a new revision; this historical record is unchanged.";
  save();render();
 }catch(error){state.campaignPackMessage=error instanceof Error?error.message:"Campaign revision could not be restored.";}
}
function renderCampaignPackPersistenceControls(){
 const projectId=activeCampaignApiProjectId();
 return '<div class="campaign-pack-persistence"><div class="campaign-pack-persistence-head"><div><b>Project revision history</b><small>'+(projectId?"Shared project storage · owner/editor write access":"Connect a cloud project to save across devices")+'</small></div><span class="status">'+(state.campaignPackRecord?"Revision "+state.campaignPackRecord.revision:"Unsaved draft")+'</span></div><div class="campaign-delivery-actions"><button type="button" class="primary" data-campaign-pack-save '+(!projectId||!state.campaignDeliveryPack||state.campaignPackSaving?"disabled":"")+'>'+(state.campaignPackSaving?"Saving revision…":"Save immutable project revision")+'</button><button type="button" class="secondary" data-campaign-pack-refresh '+(!projectId||state.campaignPackHistoryLoading?"disabled":"")+'>'+(state.campaignPackHistoryLoading?"Refreshing…":"Refresh history")+'</button></div><div class="campaign-pack-history-row"><select id="campaign-pack-history-select" '+(!state.campaignPackHistory.length?"disabled":"")+'><option value="">Choose a saved revision…</option>'+state.campaignPackHistory.map(item=>'<option value="'+esc(item.id)+'" '+(state.campaignPackRecord?.id===item.id?'selected':'')+'>Revision '+item.revision+' · '+esc(String(item.pack.campaign.product||"Campaign"))+(item.pack.performanceSnapshot?' · performance report':'')+' · '+esc(new Date(item.createdAt).toLocaleString())+'</option>').join("")+'</select><button type="button" class="secondary" data-campaign-pack-restore '+(!projectId||!state.campaignPackHistory.length?"disabled":"")+'>Load revision</button></div><p class="muted" role="status">'+esc(state.campaignPackMessage||"Saved revisions are append-only. Loading an older version never overwrites history.")+'</p></div>';
}
function renderCampaignCopyCompliance(pack:ReturnType<typeof buildCampaignVariantDelivery>["deliveryPack"]):string{
 const audit:CampaignCopyAudit=auditCampaignCopy(pack);
 const statusLabel=audit.status==="blocked"?"Publication blockers found":audit.status==="review_required"?"Human substantiation review required":"No automated copy blockers";
 const issue=(item:CampaignCopyAudit["issues"][number])=>'<article class="campaign-copy-issue copy-'+item.severity+'"><div><b>'+esc(item.title)+'</b><span>'+esc(item.severity.toUpperCase())+'</span></div><p>'+esc(item.detail)+'</p><small>'+[item.template,item.channel,item.location,item.term?'"'+item.term+'"':""].filter(Boolean).map(value=>esc(String(value))).join(" · ")+'</small></article>';
 return '<section class="campaign-copy-audit"><div class="campaign-copy-audit-head"><div><div class="eyebrow">BRAND SAFETY · COPY PREFLIGHT</div><h4>Campaign language & claims audit</h4><p class="muted">Scans hooks, captions, scripts and brief inputs against the active brand guardrails.</p></div><span class="status">'+esc(statusLabel)+'</span></div><div class="campaign-copy-metrics"><div><b>'+audit.blockerCount+'</b><small>BLOCKERS</small></div><div><b>'+audit.warningCount+'</b><small>CLAIM REVIEWS</small></div><div><b>'+audit.infoCount+'</b><small>ADVISORIES</small></div><div><b>'+audit.scannedTextCount+'</b><small>TEXT FIELDS</small></div></div><div class="campaign-copy-summary">'+(audit.status==="blocked"?"Resolve blockers before human approval.":audit.status==="review_required"?"Review flagged wording and substantiate claims before approval.":"Automated checks found no blockers; human approval is still required.")+'</div>'+(audit.issues.length?'<div class="campaign-copy-issues">'+audit.issues.map(issue).join('')+'</div>':'<p class="muted">No configured brand-language conflicts or automated claim flags were found.</p>')+'<p class="muted">Deterministic copy checks only · not legal advice or factual verification · never auto-approves publication.</p></section>';
}

function renderCampaignTrackingLinks(pack:ReturnType<typeof buildCampaignVariantDelivery>["deliveryPack"]):string{
 const links=campaignTrackingPackCreatedAt===pack.createdAt?campaignTrackingLinks:[];
 const results=links.length?'<div class="campaign-tracking-results"><div class="campaign-tracking-results-head"><b>'+links.length+' channel tracking links ready</b><button type="button" class="secondary" data-campaign-tracking-csv>Export CSV ↓</button></div>'+links.map(item=>'<article class="campaign-tracking-link"><div><b>'+esc(item.channel)+' · '+esc(item.template)+'</b><small>UTM source · medium · campaign · content</small></div><a href="'+esc(item.url)+'" target="_blank" rel="noopener noreferrer">'+esc(item.url)+'</a><button type="button" class="secondary" data-campaign-tracking-copy="'+esc(item.url)+'">Copy link</button></article>').join('')+'</div>':'<div class="empty" id="campaign-tracking-results">Build channel-specific links to measure campaign traffic in your analytics platform.</div>';
 return '<section class="campaign-tracking-kit"><div class="eyebrow">CAMPAIGN MEASUREMENT · LAUNCH KIT</div><h4>Track every creative channel</h4><p class="muted">Create distinct UTM links for each campaign deliverable. Use the same links in your ad destinations and analytics setup.</p><div class="campaign-tracking-form"><label>Public HTTPS landing page<input id="campaign-tracking-destination" type="url" placeholder="https://yourbrand.com/product" autocomplete="url"></label><div class="campaign-tracking-fields"><label>UTM medium<input id="campaign-tracking-medium" value="paid_social" maxlength="80"></label><label>Campaign name<input id="campaign-tracking-name" value="'+esc(pack.campaign.product)+'" maxlength="180"></label><label>Campaign ID · optional<input id="campaign-tracking-id" placeholder="Your ad-platform campaign ID" maxlength="100"></label></div><button type="button" class="primary" data-campaign-tracking-generate>Build '+pack.outputs.length+' channel tracking link(s)</button><p class="muted" id="campaign-tracking-status" role="status">No tracking links generated for this delivery pack yet.</p></div>'+results+'<p class="campaign-tracking-boundary">Measurement-ready URLs only. Visits, conversions, ad spend and ROAS are not collected or reported by this tool. Connect your analytics and consent systems separately.</p></section>';
}
function renderCampaignLaunchReadiness(pack:ReturnType<typeof buildCampaignVariantDelivery>["deliveryPack"]):string{
 const links=campaignTrackingPackCreatedAt===pack.createdAt?campaignTrackingLinks:[];
 const readiness=buildCampaignLaunchReadiness({pack,trackingLinks:links});
 const statusLabel=readiness.status==="blocked"?"Resolve blockers":readiness.status==="ready_for_human_review"?"Ready for human review":"Review required";
 const gateLabel=(status:string)=>status==="complete"?"Complete":status==="blocked"?"Blocked":status==="not_started"?"Not started":"Human review";
 const gateClass=(status:string)=>status==="complete"?"complete":status==="blocked"?"blocked":"review";
 return '<section class="campaign-launch-readiness"><div class="campaign-launch-readiness-head"><div><div class="eyebrow">CAMPAIGN OPERATIONS · PRE-FLIGHT</div><h4>Launch readiness</h4><p class="muted">One consolidated view of deliverables, brand copy, tracking, rights and human approval.</p></div><span class="campaign-readiness-status '+(readiness.status==="blocked"?"blocked":"review")+'">'+esc(statusLabel)+'</span></div><div class="campaign-readiness-summary"><b>'+readiness.completeCount+' / '+readiness.gates.length+'</b><span>checks complete</span><b>'+readiness.blockerCount+'</b><span>blockers</span></div><div class="campaign-readiness-gates">'+readiness.gates.map(gate=>'<article class="campaign-readiness-gate '+gateClass(gate.status)+'"><div><b>'+esc(gate.label)+'</b><span>'+gateLabel(gate.status)+'</span></div><p>'+esc(gate.detail)+'</p></article>').join('')+'</div><p class="campaign-readiness-boundary">'+(readiness.canProceedToHumanReview?"The pack can proceed to human review.":"Resolve blocking items before it proceeds to human review.")+' Publication remains disabled here: rights, claims, platform rules and final approval must be checked by an authorized person.</p></section>';
}
function renderCampaignDeliveryPackPanel(){
 const pack=state.campaignDeliveryPack;
 if(!pack)return '<section class="panel campaign-delivery-pack"><div class="eyebrow">CAMPAIGN DELIVERY SYSTEM</div><h3>Turn the brief into a production-ready handoff</h3><p class="muted">Create the planning variants first. The delivery pack then assembles channel-specific hooks, script beats, captions, technical specs, brand guardrails and claim-review requirements. This is a planning export only; no media is generated or published.</p><div class="empty">Your channel-ready campaign handoff will appear here after you create planning variants.</div>'+renderCampaignPackPersistenceControls()+'</section>';
 const outputs=Array.isArray(pack.outputs)?pack.outputs:[];
 const claims=Array.isArray(pack.claimReview)?pack.claimReview:[];
 return '<section class="panel campaign-delivery-pack"><div class="campaign-delivery-heading"><div><div class="eyebrow">CAMPAIGN DELIVERY SYSTEM · VERSION '+esc(String(pack.schemaVersion))+'</div><h3>Production handoff · '+esc(pack.campaign.product)+'</h3><p class="muted">Created '+esc(new Date(pack.createdAt).toLocaleString())+' · '+outputs.length+' channel deliverable(s) · '+(state.campaignPackRecord?"project revision "+state.campaignPackRecord.revision:"unsaved draft")+'</p></div><span class="status">Human review required</span></div>'+renderCampaignPackPersistenceControls()+'<div class="campaign-delivery-actions"><button type="button" class="primary" data-campaign-pack-export="markdown">Export production brief ↓</button><button type="button" class="secondary" data-campaign-pack-export="json">Export structured pack ↓</button></div><div class="campaign-delivery-claims"><b>Claims & source review</b>'+claims.map((item:any)=>'<div class="campaign-delivery-claim"><span class="status">'+esc(String(item.status).replaceAll("_"," "))+'</span><span>'+esc(String(item.claim||"Evidence not supplied"))+'</span><small>'+esc(String(item.note||""))+'</small></div>').join("")+(pack.researchSource?'<div class="muted">Source lead: <a href="'+esc(pack.researchSource.url)+'" target="_blank" rel="noopener noreferrer">'+esc(pack.researchSource.title||pack.researchSource.url)+'</a> · unverified'+(pack.researchSource.excerpt?'<details><summary>Review imported source excerpt · unverified</summary><p>'+esc(pack.researchSource.excerpt)+'</p></details>':'')+'</div>':'')+'</div>'+renderCampaignCopyCompliance(pack)+renderCampaignTrackingLinks(pack)+renderCampaignLaunchReadiness(pack)+'<div class="campaign-delivery-outputs">'+outputs.map((output:any)=>'<article class="campaign-delivery-output"><div class="campaign-delivery-output-head"><div><b>'+esc(output.template.name)+'</b><small>'+esc(output.template.channel)+' · '+esc(output.template.aspectRatio)+' · '+output.template.width+' × '+output.template.height+' · '+output.targetDurationSeconds+'s</small></div><span class="status">Draft</span></div><b>Hook options</b><ol>'+output.hooks.map((hook:any)=>'<li><b>'+esc(hook.label)+':</b> '+esc(hook.copy)+'</li>').join("")+'</ol><b>Caption draft</b><p>'+esc(output.captionDraft||"Not supplied")+'</p><b>Script beats</b><ol>'+output.scriptBeats.map((beat:any)=>'<li><b>'+esc(beat.beat)+' · '+beat.seconds+'s:</b> '+esc(beat.direction)+'</li>').join("")+'</ol><details><summary>Production specifications & guardrails</summary><ul>'+output.productionNotes.map((note:string)=>'<li>'+esc(note)+'</li>').join("")+'</ul></details></article>').join("")+'</div><div class="notice">NOT APPROVED FOR PUBLICATION · Verify product claims, rights, legal disclosures, brand compliance and platform rules. This export does not create assets, submit provider jobs, spend credits or publish campaigns.</div></section>';
}
let campaignVariantMatrixExportText="";
let campaignTrackingLinks:CampaignTrackingLink[]=[];
let campaignTrackingPackCreatedAt="";
let campaignPerformanceImport:CampaignPerformanceImport|null=null;
let campaignPerformanceExperimentTargets:CampaignExperimentThresholds={...DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS};
function renderCampaignVariantMatrixPlanner(){
 return '<section class="panel campaign-variant-matrix"><div class="eyebrow">CREATIVE MULTIPLIER · ONE BRIEF, MANY TESTABLE ROUTES</div><h3>Build a channel-aware creative matrix</h3><p class="muted">Create four distinct creative angles per selected format and compile the matching channel delivery pack, with scripts, captions, technical specs and review gates.</p><form id="campaign-variant-matrix" class="form-grid"><label>Creative recipe<select name="recipeId">' + listCampaignCreativeRecipes().map(recipe=>'<option value="'+esc(recipe.id)+'"'+(recipe.id==="hero_product_demo"?" selected":"")+'">'+esc(recipe.label)+'</option>').join("") + '</select><small id="campaign-recipe-description">' + esc(resolveCampaignCreativeRecipe("hero_product_demo").description) + '</small></label><label>Campaign objective<select name="objective"><option value="product_launch">Product launch</option><option value="brand_awareness">Brand awareness</option><option value="consideration" selected>Consideration</option><option value="direct_response">Direct response / sales</option><option value="retargeting">Retargeting</option></select><small>Choose the business outcome first. Executive Visuals will prioritize creative angles and review guardrails for that goal.</small></label><label>Product / offer<input name="product" maxlength="160" required placeholder="What are we promoting?"></label><label>Target audience<input name="audience" maxlength="500" required placeholder="Who is this for, and what matters to them?"></label><label>Core promise<textarea name="promise" rows="2" maxlength="700" required placeholder="What meaningful outcome can you substantiate?"></textarea></label><label>Proof / evidence<textarea name="proof" rows="2" maxlength="700" placeholder="Verified demonstration, source, product detail or approved evidence"></textarea></label><label>One call to action<input name="callToAction" maxlength="240" required placeholder="Explore the product, book a demo…"></label><label>Voice / tone<input name="tone" maxlength="120" placeholder="Premium, warm, direct, playful…"></label><fieldset class="variant-format-options"><legend>Recommended delivery formats · adjust as needed</legend><label><input type="checkbox" name="formats" value="vertical_short" checked> Vertical 9:16</label><label><input type="checkbox" name="formats" value="portrait_feed"> Portrait 4:5</label><label><input type="checkbox" name="formats" value="landscape" checked> Landscape 16:9</label><label><input type="checkbox" name="formats" value="square" checked> Square 1:1</label></fieldset><button class="primary wide">Compile campaign + production handoff →</button></form><div id="campaign-variant-matrix-result" aria-live="polite"><div class="empty">Your creative matrix will appear here. Planning only: no provider jobs or credits are used.</div></div></section>';
}
function renderCampaignVariantMatrix(matrix:CampaignVariantMatrix){
 const cards=matrix.variants.map(item=>'<article class="campaign-variant-card"><header><div><b>'+esc(item.angleLabel)+'</b><small>'+esc(item.formatLabel)+' · '+item.aspectRatio+' · '+item.targetDurationSeconds+'s</small></div><span class="status">'+(item.evidenceSupplied?'Evidence supplied · verify':'Evidence missing')+'</span></header><h4>'+esc(item.hook)+'</h4><div class="campaign-recipe-sequence"><b>Production recipe · '+esc(matrix.recipe.label)+'</b><ol>'+item.productionSequence.map(step=>'<li>'+esc(step)+'</li>').join('')+'</ol></div><ul>'+item.narrativeBeats.map(beat=>'<li>'+esc(beat)+'</li>').join('')+'</ul><p><b>Proof direction:</b> '+esc(item.proofDirection)+'</p><p>'+esc(item.direction)+'</p>'+'<div class="campaign-variant-review">Human review required before production. '+(item.evidenceSupplied?'Verify the supplied evidence and claim wording.':'Add verifiable evidence before this concept advances.')+'</div>'+'</article>').join('');
 return '<div class="section-title"><div><div class="eyebrow">CREATIVE MATRIX · '+esc(matrix.recipe.label.toUpperCase())+' · '+esc(matrix.strategy.label.toUpperCase())+'</div><h3>'+matrix.variants.length+' planned variants · '+matrix.formats.length+' formats · '+matrix.angleCount+' creative angles</h3></div><button type="button" class="secondary" data-campaign-matrix-copy>Copy matrix</button></div><section class="campaign-objective-strategy"><div><small>STRATEGIC HYPOTHESIS</small><p>'+esc(matrix.strategy.hypothesis)+'</p></div><div><small>PRIMARY READOUT</small><b>'+esc(matrix.strategy.primaryKpi)+'</b></div></section><div class="campaign-variant-results">'+cards+'</div><div class="campaign-variant-notes"><b>Objective-specific review gates</b><ul>'+matrix.reviewNotes.map(note=>'<li>'+esc(note)+'</li>').join('')+'</ul><p>Planning artifact only. No media was generated, no provider was contacted, no credits were spent and no campaign was published.</p><p id="campaign-variant-matrix-copy-status" role="status"></p></div>';
}

async function saveCampaignPerformanceSnapshot():Promise<void>{
 const projectId=activeCampaignApiProjectId(),report=campaignPerformanceImport,pack=state.campaignDeliveryPack;
 if(!projectId){state.campaignPackMessage="Connect this production to a shared cloud project before saving a performance report.";render();return;}
 if(!report){state.campaignPackMessage="Import a campaign performance CSV before saving a report snapshot.";render();return;}
 if(!pack){state.campaignPackMessage="Create a campaign delivery pack first. The performance snapshot will be attached to its next immutable project revision.";render();return;}
 if(state.campaignPackSaving)return;
 const snapshot:CampaignPerformanceSnapshot={schemaVersion:1,capturedAt:new Date().toISOString(),report:structuredClone(report),experimentThresholds:{...campaignPerformanceExperimentTargets}};
 state.campaignDeliveryPack={...pack,performanceSnapshot:snapshot} as CampaignDeliveryPackWithPerformance;
 state.campaignPackMessage="Saving actual campaign metrics and experiment thresholds as an immutable project revision…";
 await saveCampaignPackRevision();
 const saved=state.campaignPackRecord?.pack.performanceSnapshot;
 if(saved?.report.importedAt===report.importedAt&&saved.experimentThresholds.targetClickThroughRatePercent===snapshot.experimentThresholds.targetClickThroughRatePercent&&saved.experimentThresholds.targetReturnOnAdSpend===snapshot.experimentThresholds.targetReturnOnAdSpend&&saved.experimentThresholds.minimumImpressions===snapshot.experimentThresholds.minimumImpressions&&saved.experimentThresholds.minimumClicks===snapshot.experimentThresholds.minimumClicks){campaignPerformanceImport=null;render();}
}
function renderCampaignPerformanceImportPanel():string{
 const imported=campaignPerformanceImport;
 const savedPack=state.campaignPackRecord?.pack||(!state.campaignDeliveryPack?state.campaignPackHistory[0]?.pack:undefined);
 const persistedSnapshot=(savedPack as CampaignDeliveryPackWithPerformance|undefined)?.performanceSnapshot||null;
 const report=imported||persistedSnapshot?.report||null,totals=report?.totals;
 const targets=imported?campaignPerformanceExperimentTargets:persistedSnapshot?.experimentThresholds||campaignPerformanceExperimentTargets;
 const currentRevision=imported?Math.max(0,...state.campaignPackHistory.map(item=>item.revision))+1:(state.campaignPackRecord?.revision??state.campaignPackHistory[0]?.revision??1);
 const currentLearningSnapshot=report&&totals?{
  revision:imported?currentRevision:state.campaignPackRecord?.revision??state.campaignPackHistory[0]?.revision??currentRevision,
  capturedAt:imported?report.importedAt:persistedSnapshot?.capturedAt||report.importedAt,
  report:{importedAt:report.importedAt,periodStart:report.periodStart,periodEnd:report.periodEnd,totals,campaigns:report.campaigns}
 }:null;
 const learningHistory=state.campaignPackHistory
  .filter(item=>item.pack.performanceSnapshot&&(!persistedSnapshot||imported||item.revision<currentRevision))
  .map(item=>({revision:item.revision,...item.pack.performanceSnapshot!}));
 const learning=currentLearningSnapshot?buildCampaignPerformanceLearning(currentLearningSnapshot,learningHistory):null;
 const learningValue=(key:string,value:number|null)=>{
  if(value===null)return "—";
  if(["spend","revenue","costPerAcquisition"].includes(key))return money(value);
  if(key==="returnOnAdSpend")return number(value)+"×";
  if(key==="clickThroughRatePercent")return number(value)+"%";
  return number(value,key==="impressions"||key==="clicks"||key==="conversions"?0:2);
 };
 const learningPanel=learning?'<section class="campaign-learning-panel"><div class="campaign-experiment-heading"><div><div class="eyebrow">PROJECT MEMORY · PERFORMANCE LEARNING</div><h4>What changed since the previous report?</h4><p>Revision '+(learning.previousRevision??"—")+' → '+(learning.currentRevision??"—")+' · '+(learning.previousPeriod.start||"Undated")+' to '+(learning.previousPeriod.end||"Undated")+' compared with '+(learning.currentPeriod.start||"Undated")+' to '+(learning.currentPeriod.end||"Undated")+'</p></div><span class="campaign-experiment-count">'+esc(learning.status.replace(/_/g," "))+'</span></div>'+
  (learning.status==="comparable"?'<div class="campaign-learning-grid">'+learning.metrics.filter(item=>["spend","clickThroughRatePercent","conversions","revenue","returnOnAdSpend","costPerAcquisition"].includes(item.key)).map(item=>'<article class="campaign-learning-metric '+item.interpretation+'"><small>'+esc(item.label)+'</small><b>'+learningValue(item.key,item.previous)+' → '+learningValue(item.key,item.current)+'</b><span>'+(item.percentChange===null?"Change unavailable":(item.percentChange>0?"+":"")+number(item.percentChange)+"% versus previous")+'</span></article>').join("")+'</div>'+
  (learning.campaignChanges.length?'<div class="campaign-learning-campaigns"><b>Matched campaigns</b>'+learning.campaignChanges.slice(0,6).map(item=>'<div><span>'+esc(item.campaignName)+'</span><small>'+(item.matchedBy==="id"?"Matched by platform ID":"Matched by normalized name")+' · ROAS '+learningValue("returnOnAdSpend",item.metrics.find(metric=>metric.key==="returnOnAdSpend")?.previous??null)+' → '+learningValue("returnOnAdSpend",item.metrics.find(metric=>metric.key==="returnOnAdSpend")?.current??null)+'</small></div>').join("")+'</div>':'')+
  '<ul class="campaign-learning-observations">'+learning.observations.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul>':'<p class="campaign-learning-warning">'+(learning.status==="currency_mismatch"?"Reports use different or missing currencies. A numeric comparison is intentionally withheld.":learning.status==="period_unavailable"?"Both reports need explicit start and end dates before a comparison is safe.":"Reporting windows overlap. A period-over-period comparison is intentionally withheld.")+'</p>')+
  '<p class="campaign-experiment-boundary">'+esc(learning.caveat)+'</p></section>':'';
 const money=(value:number|null)=>{
  if(value===null)return "—";
  const formatted=new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
  if(!totals?.currency)return formatted+" · currency not supplied";
  try{return new Intl.NumberFormat(undefined,{style:"currency",currency:totals.currency,maximumFractionDigits:2}).format(value);}
  catch{return formatted+" "+totals.currency;}
 };
 const number=(value:number|null,digits=2)=>value===null?"—":new Intl.NumberFormat(undefined,{maximumFractionDigits:digits}).format(value);
 const metric=(label:string,value:string,note:string)=>'<article class="campaign-performance-metric"><small>'+label+'</small><strong>'+value+'</strong><span>'+note+'</span></article>';
 const plan=report?.campaigns.length?buildCampaignExperimentPlan(report.campaigns,targets):null;
 const experimentPanel=plan?'<section class="campaign-experiment-planner"><div class="campaign-experiment-heading"><div><div class="eyebrow">PERFORMANCE → CREATIVE LEARNING LOOP</div><h4>Turn observed results into the next test</h4><p>Evidence-led hypotheses from the imported campaign rows. Adjust your own targets; no automatic budget changes or performance promises.</p></div><span class="campaign-experiment-count">'+plan.items.length+' campaign(s)</span></div><form id="campaign-experiment-targets" class="campaign-experiment-controls"><label>Target CTR (%)<input name="targetClickThroughRatePercent" type="number" min="0.01" max="100" step="0.01" value="'+targets.targetClickThroughRatePercent+'" required></label><label>Target ROAS (×)<input name="targetReturnOnAdSpend" type="number" min="0.01" max="1000" step="0.01" value="'+targets.targetReturnOnAdSpend+'" required></label><label>Minimum impressions<input name="minimumImpressions" type="number" min="1" max="1000000000" step="1" value="'+targets.minimumImpressions+'" required></label><label>Minimum clicks<input name="minimumClicks" type="number" min="1" max="1000000000" step="1" value="'+targets.minimumClicks+'" required></label><button type="submit" class="secondary">Update test thresholds</button></form><div class="campaign-experiment-list">'+plan.items.map(item=>'<article class="campaign-experiment-card priority-'+item.priority+'"><header><div><b>'+esc(item.campaignName)+'</b><small>'+esc(item.priorityLabel)+' · '+esc(item.statusLabel)+'</small></div><span>'+esc(item.primaryMetricLabel)+'</span></header><p class="campaign-experiment-evidence">'+esc(item.observation)+'</p><h5>Recommended next experiment</h5><p>'+esc(item.experiment)+'</p><div class="campaign-experiment-brief"><div><small>Control</small><span>'+esc(item.control)+'</span></div><div><small>Variant</small><span>'+esc(item.variant)+'</span></div><div><small>Readout</small><span>'+esc(item.readout)+'</span></div></div><p class="campaign-experiment-caveat">'+esc(item.caveat)+'</p></article>').join('')+'</div><p class="campaign-experiment-boundary">These are test hypotheses, not causal diagnoses or forecasts. Compare one major creative change at a time, preserve a control, use a consistent attribution window and confirm contribution margin before scaling.</p></section>':'';
 const saveControl=imported ? '<div class=campaign-performance-persistence><div><b>Keep this result with the client project</b><small>'+(activeCampaignApiProjectId()?(state.campaignDeliveryPack?'Append an immutable campaign revision with normalized metrics and experiment thresholds.':'Create or load a campaign delivery pack before saving.'):'Connect a shared cloud project to enable project history.')+'</small></div><button type=button class=primary data-campaign-performance-save '+(!activeCampaignApiProjectId()||!state.campaignDeliveryPack||state.campaignPackSaving?'disabled':'')+'>'+(state.campaignPackSaving?'Saving…':'Save report to project history')+'</button></div>' : persistedSnapshot ? '<div class=campaign-performance-persistence saved><div><b>Saved project performance snapshot</b><small>Captured '+esc(new Date(persistedSnapshot.capturedAt).toLocaleString())+' · immutable revision '+(state.campaignPackRecord?.revision??state.campaignPackHistory[0]?.revision??'')+'</small></div><span class=status>Project history</span></div>' : '';
 const results=totals?'<div class="campaign-performance-meta">'+(imported?'Imported ':'Saved report · ')+totals.rows+' report row(s) · '+esc(new Date(report!.importedAt).toLocaleString())+' · '+(totals.currency?esc(totals.currency):"Currency not supplied")+(report!.periodStart?' · '+esc(report!.periodStart):'')+(report!.periodEnd&&report!.periodEnd!==report!.periodStart?' – '+esc(report!.periodEnd):'')+'</div>'+saveControl+learningPanel+'<div class="campaign-performance-grid">'+
  metric("Ad spend",money(totals.spend),"Platform-reported spend")+
  metric("Attributed revenue",money(totals.revenue),"Platform-reported conversion value")+
  metric("ROAS",totals.returnOnAdSpend===null?"—":number(totals.returnOnAdSpend)+"×","Revenue ÷ ad spend")+
  metric("Conversions",number(totals.conversions),"Imported conversion count")+
  metric("Cost per acquisition",money(totals.costPerAcquisition),"Spend ÷ conversions")+
  metric("Revenue after media spend",money(totals.revenueAfterMediaSpend),"Not contribution profit")+
  metric("Impressions",number(totals.impressions,0),"Reported delivery")+
  metric("Clicks",number(totals.clicks,0),number(totals.clickThroughRatePercent)+"% click-through rate")+
  metric("Cost per click",money(totals.costPerClick),"Spend ÷ clicks")+
  '</div>'+
  (report!.campaigns.length?'<div class="campaign-performance-breakdown"><div class="campaign-performance-breakdown-heading"><div><b>Campaign comparison</b><p>Ranked by reported media spend · '+report!.campaigns.length+' campaign(s)</p></div><span>Top 20 shown</span></div><div class="campaign-performance-table-wrap"><table class="campaign-performance-table"><thead><tr><th>Campaign</th><th>Spend</th><th>Revenue</th><th>ROAS</th><th>Conversions</th><th>CPA</th></tr></thead><tbody>'+report!.campaigns.slice(0,20).map(item=>'<tr><td><b>'+esc(item.campaignName)+'</b>'+(item.campaignId?'<small>'+esc(item.campaignId)+'</small>':'')+'</td><td>'+money(item.spend)+'</td><td>'+money(item.revenue)+'</td><td>'+(item.returnOnAdSpend===null?'—':number(item.returnOnAdSpend)+'×')+'</td><td>'+number(item.conversions)+'</td><td>'+money(item.costPerAcquisition)+'</td></tr>').join('')+'</tbody></table></div></div>'+experimentPanel:'<div class="campaign-experiment-empty">This report has no campaign-level identifiers. Include Campaign or Campaign ID in the next export to build individual creative experiments.</div>')+
  '<div class="campaign-performance-warnings"><b>Measurement notes</b><ul>'+report!.warnings.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul></div>'+(imported?'<button type="button" class="secondary" data-campaign-performance-clear>Clear imported report</button>':''):'<div class="empty">No performance report imported. Upload a CSV export to summarize actual platform-reported spend, clicks, conversions, revenue and ROAS.</div>';
 return '<section class="panel campaign-performance-import"><div class="eyebrow">CAMPAIGN INTELLIGENCE · ACTUAL RESULTS</div><h3>Compare campaign reality with your plan</h3><p class="muted">Import an ad-platform CSV to compare campaign-level results. The raw file stays in this browser; normalized metrics can be saved into immutable project history.</p><label class="campaign-performance-upload">Campaign report CSV<input type="file" accept=".csv,text/csv" data-campaign-performance-file></label><p class="muted" id="campaign-performance-status" role="status">CSV up to 5 MB and 10,000 rows. Include impressions, clicks, spend, and at least conversions or revenue. Campaign name/ID and ISO dates add breakdowns.</p>'+results+'<p class="campaign-performance-boundary">Platform-reported attribution varies by provider and attribution window. ROAS is not profit; contribution margin requires product, refund, fulfilment, tax and other cost inputs. No ad account is connected and no campaign is changed.</p></section>';
}

function renderCampaignEconomicsPlanner(){
 return '<section class="panel campaign-economics"><div class="eyebrow">CAMPAIGN TEST PLANNER · ASSUMPTION-DRIVEN</div><h3>Model the economics before spending</h3><p class="muted">Enter your own media and sales assumptions to estimate a scenario. Use the same currency for budget and average order value.</p><form id="campaign-economics" class="form-grid"><label>Test budget<input name="budget" type="number" min="0.01" max="1000000000" step="0.01" value="100" required></label><label>CPM · cost per 1,000 impressions<input name="cpm" type="number" min="0.01" max="1000000" step="0.01" value="8" required></label><label>Click-through rate (%)<input name="clickThroughRatePercent" type="number" min="0" max="100" step="0.01" value="1.5" required></label><label>Click-to-purchase conversion (%)<input name="conversionRatePercent" type="number" min="0" max="100" step="0.01" value="2" required></label><label>Average order value<input name="averageOrderValue" type="number" min="0" max="1000000000" step="0.01" value="50" required></label><label>Cost of goods (%)<input name="costOfGoodsPercent" type="number" min="0" max="100" step="0.01" value="30"></label><label>Fulfilment cost per order<input name="fulfillmentCostPerOrder" type="number" min="0" max="1000000000" step="0.01" value="0"></label><label>Payment / platform fees (%)<input name="platformFeePercent" type="number" min="0" max="100" step="0.01" value="3"></label><label>Refund rate (%)<input name="refundRatePercent" type="number" min="0" max="100" step="0.01" value="0"></label><label>Creative production cost<input name="productionCost" type="number" min="0" max="1000000000" step="0.01" value="0"></label><label>Other fixed costs<input name="otherFixedCosts" type="number" min="0" max="1000000000" step="0.01" value="0"></label><label>Currency<select name="currency"><option value="USD">USD</option><option value="UGX">UGX</option><option value="EUR">EUR</option><option value="GBP">GBP</option><option value="KES">KES</option><option value="NGN">NGN</option></select></label><button class="primary">Calculate scenario →</button></form><div id="campaign-economics-result" class="campaign-economics-results" role="status" aria-live="polite"><p class="muted">Your scenario results will appear here. No money is spent and no ad platform is contacted.</p></div><p class="muted">Estimates are arithmetic scenarios, not forecasts or guarantees. Enter cost of goods, fulfilment, platform fees, refunds and production costs to estimate contribution profit. Tax, attribution, working capital and costs you do not enter remain excluded; this is a scenario tool, not a forecast.</p></section>';
}


function renderAgencyClientDesk(){
 const canSave=Boolean(getCurrentProjectId()&&canEditCurrentProject());
 const money=(value:number,currency:string)=>{try{return new Intl.NumberFormat(undefined,{style:"currency",currency,maximumFractionDigits:2}).format(value);}catch{return value.toLocaleString()+" "+currency;}};
 const portfolio=summarizeAgencyPortfolio(state.agencyEngagements);
 const portfolioMarkup=portfolio.length?'<div class="agency-portfolio-summary">'+portfolio.map(item=>'<article><small>'+esc(item.currency)+' · '+item.engagements+' engagement(s)</small><strong>'+money(item.quotedFee,item.currency)+'</strong><span>Quoted fees</span><div><span>Collected '+money(item.paidToDate,item.currency)+'</span><span>Outstanding '+money(item.outstanding,item.currency)+'</span></div><div><span>Actual costs '+money(item.actualCosts,item.currency)+'</span><span>Est. margin '+money(item.estimatedMargin,item.currency)+'</span></div></article>').join('')+'</div>':'<div class="empty">No client engagements yet. Create the first client scope below to start tracking delivery and commercial health.</div>';
 const today=new Date(),asOfDate=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
 const actionPlan=buildAgencyActionPlan(state.agencyEngagements,asOfDate);
 const actionPriorityLabel=(priority:string)=>priority==="critical"?"Needs attention":priority==="warning"?"Review soon":"Upcoming";
 const actionPlanMarkup='<section class="agency-action-plan"><div class="agency-action-plan-heading"><div><div class="eyebrow">AGENCY INTELLIGENCE · PRIORITIZED ACTIONS</div><h4>What needs attention next?</h4><p>Deterministic checks from your recorded costs, payment status, due dates and deliverables · '+esc(asOfDate)+'</p></div>'+(actionPlan.actions.length?'<button type="button" class="secondary" data-agency-action-export>Export action plan</button>':'')+'</div><div class="agency-action-health"><span><b>'+actionPlan.health.critical+'</b> Critical</span><span><b>'+actionPlan.health.watch+'</b> At risk</span><span><b>'+actionPlan.health.healthy+'</b> Healthy</span></div>'+(actionPlan.actions.length?'<div class="agency-action-list">'+actionPlan.actions.slice(0,6).map(item=>'<article class="agency-action-item '+item.priority+'"><div class="agency-action-top"><span class="agency-action-priority">'+actionPriorityLabel(item.priority)+'</span><span>'+esc(item.currency)+(item.amount!==undefined?' · '+money(item.amount,item.currency):'')+'</span></div><b>'+esc(item.title)+'</b><p>'+esc(item.clientName)+' · '+esc(item.engagementName)+'</p><small>'+esc(item.detail)+'</small><div class="agency-action-recommendation">Next: '+esc(item.recommendation)+'</div></article>').join('')+'</div>'+(actionPlan.actions.length>6?'<p class="muted">Showing 6 of '+actionPlan.actions.length+' actions. Export the complete action plan for the full queue.</p>':''):'<div class="agency-action-clear"><b>No urgent actions detected.</b><span>Keep engagement costs, payment status and delivery dates up to date to maintain a useful operating view.</span></div>')+(actionPlan.currencySummaries.length?'<div class="agency-action-currency">'+actionPlan.currencySummaries.map(item=>'<span>'+esc(item.currency)+': '+item.atRiskEngagements+' at-risk engagement(s) · '+item.criticalActions+' critical action(s)</span>').join('')+'</div>':'')+'</section>';
 const stageOptions=(current:string)=>["lead","proposal","active","in-review","delivered","closed","on-hold"].map(value=>'<option value="'+value+'" '+(current===value?'selected':'')+'>'+value.replace(/-/g," ")+'</option>').join('');
 const invoiceOptions=(current:string)=>["not-issued","draft","sent","part-paid","paid","overdue"].map(value=>'<option value="'+value+'" '+(current===value?'selected':'')+'>'+value.replace(/-/g," ")+'</option>').join('');
 const entries=state.agencyEngagements.map(item=>{
  const summary=summarizeAgencyEngagement(item),fmt=(value:number)=>money(value,item.currency);
  return '<article class="agency-engagement-card"><div class="agency-engagement-head"><div><small>'+esc(item.clientName)+'</small><h4>'+esc(item.engagementName)+'</h4><span>'+esc(item.contactEmail||"No client email")+(item.dueDate?' · Due '+esc(item.dueDate):'')+'</span></div><div class="agency-engagement-stage"><label>Stage<select data-agency-stage="'+esc(item.id)+'">'+stageOptions(item.stage)+'</select></label></div></div>'+
   '<div class="agency-engagement-metrics"><div><small>Quoted fee</small><b>'+fmt(item.quotedFee)+'</b></div><div><small>Collected</small><b>'+fmt(summary.paidToDate)+'</b></div><div><small>Outstanding</small><b>'+fmt(summary.outstanding)+'</b></div><div><small>Est. margin</small><b>'+fmt(summary.estimatedMargin)+'</b></div></div>'+
   '<div class="agency-engagement-controls"><label>Invoice status<select data-agency-invoice="'+esc(item.id)+'">'+invoiceOptions(item.invoiceStatus)+'</select></label><label>Actual costs ('+esc(item.currency)+')<input type="number" min="0" step="0.01" max="1000000000000" value="'+item.actualCosts+'" data-agency-cost="'+esc(item.id)+'"></label><label>Paid to date ('+esc(item.currency)+')<input type="number" min="0" step="0.01" max="1000000000000" value="'+item.paidToDate+'" data-agency-paid="'+esc(item.id)+'"></label></div>'+
   '<div class="agency-engagement-foot"><span>Production budget '+fmt(item.productionBudget)+' · '+(summary.budgetOverrun>0?'<b class="agency-overrun">Over budget '+fmt(summary.budgetOverrun)+'</b>':'Remaining '+fmt(summary.remainingProductionBudget))+'</span><span>'+item.deliverables.length+' deliverable(s) · '+summary.revisionsRemaining+' revision(s) remaining</span></div>'+
   '<div class="agency-engagement-actions"><button type="button" class="secondary" data-agency-client-handoff="'+esc(item.id)+'">Export client handoff</button></div>'+
   (item.scope?'<p class="agency-scope">'+esc(item.scope)+'</p>':'')+
   (item.deliverables.length?'<div class="agency-deliverables">'+item.deliverables.map(d=>'<div><span><b>'+esc(d.name)+'</b><small>'+esc(d.channel||"Unassigned channel")+(d.dueDate?' · '+esc(d.dueDate):'')+'</small></span><select aria-label="Deliverable status" data-agency-deliverable="'+esc(item.id)+'" data-deliverable-id="'+esc(d.id)+'">'+["planned","in-progress","in-review","approved","delivered"].map(v=>'<option value="'+v+'" '+(d.status===v?'selected':'')+'>'+v.replace(/-/g," ")+'</option>').join('')+'</select><small>'+d.revisionsUsed+'/'+d.revisionAllowance+' revisions used</small></div>').join('')+'</div>':'')+
  '</article>';
 }).join('');
 return '<section class="panel agency-client-desk"><div class="eyebrow">AGENCY OPERATIONS · CLIENT PROFITABILITY</div><div class="agency-desk-heading"><div><h3>Client engagement desk</h3><p>Track client scope, delivery, quoted fees, collected payments and production costs in the current project workspace.</p></div><span class="status">'+(canSave?'Project sync available':'Read-only · select an owner/editor project')+'</span></div>'+
 portfolioMarkup+
 actionPlanMarkup+
 '<details class="agency-create-details" '+(state.agencyEngagements.length?'':'open')+'><summary>Create client engagement</summary><form id="agency-engagement-create" class="agency-create-form"><div class="agency-form-grid"><label>Client / organization<input name="clientName" required maxlength="120" placeholder="Client name"></label><label>Engagement / campaign<input name="engagementName" required maxlength="180" placeholder="Campaign or production name"></label><label>Client email (optional)<input name="contactEmail" type="email" maxlength="254" placeholder="client@example.com"></label><label>Delivery due date<input name="dueDate" type="date"></label><label>Currency<select name="currency">'+["USD","UGX","EUR","GBP","KES","NGN"].map(v=>'<option value="'+v+'" '+(v==="UGX"?'selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Quoted fee<input name="quotedFee" type="number" min="0" max="1000000000000" step="0.01" value="0" required></label><label>Production budget<input name="productionBudget" type="number" min="0" max="1000000000000" step="0.01" value="0" required></label><label>Actual costs to date<input name="actualCosts" type="number" min="0" max="1000000000000" step="0.01" value="0" required></label><label>Paid to date<input name="paidToDate" type="number" min="0" max="1000000000000" step="0.01" value="0" required></label><label>Engagement stage<select name="stage">'+stageOptions("proposal")+'</select></label><label>Invoice status<select name="invoiceStatus">'+invoiceOptions("not-issued")+'</select></label><label class="agency-wide">Scope / agreed work<textarea name="scope" rows="2" maxlength="4000" placeholder="Summarize the agreed scope, boundaries and assumptions"></textarea></label><label class="agency-wide">Deliverables (one per line)<textarea name="deliverables" rows="3" maxlength="3000" placeholder="Hero film | YouTube | 2026-12-15\nThree vertical cutdowns | Reels | 2026-12-18"></textarea><small>Format: deliverable name | channel | optional due date. Up to 20.</small></label></div><button class="primary" type="submit" '+(canSave?'':'disabled')+'>Save client engagement</button></form></details>'+
 (entries?'<div class="agency-engagement-list">'+entries+'</div>':'')+
 '<p class="agency-disclaimer">Commercial planning and internal receivables tracking only. This does not create a legal contract, issue an invoice, collect payment or verify bank settlement. Figures are project-entered and are not accounting advice. Records sync to the current project workspace; before relying on them as durable business records, confirm that Release readiness reports persistent application storage and a successful backup-and-restore exercise. Until then, treat hosted records as staging data and keep independent copies.</p></section>';
}

function campaigns(){
 const brand=state.brandKit,templates=state.campaignTemplates;
 if(activeCampaignApiProjectId())void loadCampaignPackHistory();
 const colorField=(key:string,label:string)=>'<label>'+label+'<input name="'+key+'" type="color" value="'+esc(brand.colors[key as keyof BrandKit["colors"]])+'"></label>';
 return header("MULTI-CHANNEL CREATIVE PRODUCTION","Campaign factory","Build reusable brand rules, channel-ready creative templates and consistent campaign variants.",'<button class="secondary" data-action="export">Export campaign</button>')+
 renderAgencyClientDesk()+
 renderCampaignProductResearchPanel()+
 renderCampaignClaimEvidencePanel()+
 renderCampaignDirectionHandoff()+
 renderCampaignVariantMatrixPlanner()+
 '<section class="panel"><div class="eyebrow">VERSIONED PROJECT BRAND KIT</div><p class="muted">Set reusable brand identity, voice and guardrails. The kit is saved with the current project, not only in this browser.</p><form id="brand-kit" class="form-grid"><label>Brand name<input name="name" maxlength="120" value="'+esc(brand.name)+'" placeholder="Brand / organization"></label><label>Tagline<input name="tagline" maxlength="240" value="'+esc(brand.tagline)+'"></label><label>Brand voice<textarea name="voice" rows="2" maxlength="1200" placeholder="How should the brand sound?">'+esc(brand.voice)+'</textarea></label><label>Visual direction<textarea name="visualStyle" rows="2" maxlength="1200" placeholder="Photography, composition, motion and visual style">'+esc(brand.visualStyle)+'</textarea></label><div class="form-grid">'+colorField("primary","Primary color")+colorField("secondary","Secondary color")+colorField("accent","Accent color")+colorField("background","Background")+colorField("text","Text color")+'</div><label>Heading font<input name="headingFont" maxlength="80" value="'+esc(brand.typography.heading)+'"></label><label>Body font<input name="bodyFont" maxlength="80" value="'+esc(brand.typography.body)+'"></label><label>Prohibited claims / terms<textarea name="prohibitedTerms" rows="2" maxlength="1200" placeholder="Comma-separated claims, words or phrases">'+esc(brand.prohibitedTerms.join(", "))+'</textarea></label><label>Required legal footer<input name="legalFooter" maxlength="600" value="'+esc(brand.legalFooter)+'"></label><button class="primary">Save project brand kit</button></form></section>'+
 '<section class="panel"><div class="eyebrow">SAVED BRAND KIT PRESETS</div><p class="muted">Keep multiple named brand identities in this project. Save a snapshot, apply it to the editor, or remove an obsolete preset. '+(state.apiProjectId?'Connected project sync is available for your account role.':'Connect a shared project as an owner or editor to sync presets across devices; otherwise they remain in this browser.')+'</p><form id="brand-kit-preset" class="form-grid"><label>Preset name<input name="presetName" required maxlength="120" placeholder="e.g. Northstar master brand"></label><button class="secondary">Save current brand as preset</button></form><div class="form-grid"><label>Saved preset<select id="brand-kit-preset-select"><option value="">Choose a saved preset…</option>'+state.savedBrandKits.map(item=>'<option value="'+esc(item.id)+'" '+(item.id===state.activeBrandKitPresetId?'selected':'')+'>'+esc(item.name)+'</option>').join('')+'</select></label><div class="action-row"><button type="button" class="secondary" data-brand-kit-apply>Apply preset</button><button type="button" class="quiet" data-brand-kit-delete>Delete preset</button></div></div><p class="muted">'+state.savedBrandKits.length+' of 20 saved presets · applying a preset immediately updates the active project brand kit; save subsequent edits from the main form.</p></section>'+
 '<div class="two-col"><section class="panel"><div class="eyebrow">CAMPAIGN BRIEF</div><form id="campaign"><label>Product / offer</label><input name="product" required placeholder="What are we promoting?"><label>Audience & pain point</label><textarea name="audience" rows="3"></textarea><label>Core promise</label><textarea name="promise" rows="2" maxlength="1200" required placeholder="What meaningful outcome does the product deliver?"></textarea><label>Evidence / proof</label><textarea name="proof" rows="2" maxlength="1200" placeholder="What can the campaign demonstrate or substantiate?"></textarea><label>Call to action</label><input name="callToAction" maxlength="240" placeholder="What should the audience do next?"><div class="form-grid"><div><label>Tone</label><select name="tone">'+options(["Premium","Relatable UGC","Bold","Educational","Emotional"])+'</select></div><div><label>Channels</label><select name="channels">'+options(["TikTok + Reels + Shorts","YouTube + Instagram","Facebook + Instagram","All social channels"])+'</select></div></div><div class="campaign-ai-actions"><button class="primary wide" type="submit">Create planning variants →</button><button class="secondary wide" type="button" data-campaign-ai>Generate AI campaign direction ↗</button></div><p class="muted">Planning variants are local. AI direction uses the configured text gateway only after confirmation; it does not generate or publish media.</p></form></section>'+panel("Campaign variants",state.variants.length?'<ul>'+state.variants.map(v=>'<li>'+esc(v)+'</li>').join("")+'</ul>':'<div class="empty">Campaign concepts and variations will appear here.</div>')+'</div>'+
 renderCampaignDeliveryPackPanel()+
 renderCampaignEconomicsPlanner()+
 renderCampaignPerformanceImportPanel()+
 '<section class="panel"><div class="eyebrow">CHANNEL TEMPLATE PRESETS</div><p class="muted">Reusable export targets with dimensions, duration ceilings and safe areas for captions and platform controls.</p><div class="task-list">'+templates.map(t=>'<div class="task"><div><b>'+esc(t.name)+'</b><small>'+esc(t.channel)+' · '+esc(t.aspectRatio)+' · '+t.width+' × '+t.height+' · max '+t.maxDurationSeconds+'s · safe area '+t.safeArea.top+'/'+t.safeArea.right+'/'+t.safeArea.bottom+'/'+t.safeArea.left+'%</small></div><span class="status">'+(t.enabled?"Enabled":"Disabled")+'</span></div>').join("")+'</div><form id="campaign-template" class="form-grid"><label>Template name<input name="name" required maxlength="120"></label><label>Channel / destination<input name="channel" required maxlength="80" placeholder="e.g. LinkedIn"></label><label>Aspect ratio<select name="aspectRatio">'+options(["9:16","16:9","1:1","4:5","3:4","2:3"])+'</select></label><label>Maximum duration (seconds)<input name="maxDurationSeconds" type="number" min="1" max="3600" value="60"></label><label>Width<input name="width" type="number" min="1" max="8192" value="1080"></label><label>Height<input name="height" type="number" min="1" max="8192" value="1920"></label><label>Top safe area (%)<input name="safeTop" type="number" min="0" max="40" value="10"></label><label>Bottom safe area (%)<input name="safeBottom" type="number" min="0" max="40" value="18"></label><label><input name="subtitleSafeArea" type="checkbox" checked> Reserve subtitle safe area</label><button class="primary">Add channel template</button></form></section>'+modelCreativeDirectionPanel();
}

function library(){return header("MEDIA & PROJECT ASSETS","Asset library","Persistent source media, derivatives, checksums, processing history and private file access.",'<button class="secondary" data-tab="runtime">Open runtime console</button>')+renderAssetLibrary();}

function engines(){return header("ENGINE READINESS","Creative engines","Verified local processing and explicitly gated model adapters. Unavailable engines are shown as unavailable.",'<button class="secondary" data-action="export">Export capability map</button>')+renderEngineStatus();}

function settings(){if(!googleDriveStatusLoaded&&!googleDriveStatusLoading)void refreshGoogleDriveStatus();return header("WORKSPACE CONFIGURATION","Project settings","Security, persistence, identity consent and server-side execution controls.",'<button class="secondary" data-action="export">Export browser planning drafts</button>')+
 googleDriveSettings()+
 panel("Persistent data","<p>Authenticated projects, source assets, processing jobs, reviews and audit events are stored by the API in SQLite and the configured media volume. Durable production use requires a mounted persistent volume. The cloud database migration is prepared but has not been applied.</p>")+
 panel("Text-model gateway","<p>The text gateway is disabled by default. Enable it only through server environment settings. Text-model workflow nodes require a completed upstream human approval. Credentials must never be entered into browser forms or workflow JSON.</p>")+
 panel("Identity and rights","<ul><li>Use only source media and identities you own or are authorized to use.</li><li>Require documented consent for likeness transfer and voice cloning.</li><li>Require explicit review before publishing, paid execution or destructive actions.</li><li>Preserve original files and record derivative lineage.</li></ul>")+
 panel("Browser planning drafts","<p>Creative briefs, shot lists and prototype planning data are currently saved in this browser. Clearing them does not delete API-backed projects, media, jobs, reviews or audit history.</p><button class='danger' data-action='clear'>Clear browser planning drafts</button>");}

function capabilityCards(items:readonly CapabilityDefinition[]){
 return items.length?'<div class="capability-grid">'+items.map(item=>'<article class="capability-card"><div class="capability-card-top"><span>'+esc(item.domain.replace(/-/g," "))+'</span><small>'+esc(item.readiness)+'</small></div><h3>'+esc(item.label)+'</h3><code>'+esc(item.id)+' · v'+item.version+'</code><p class="capability-meta">Evidence: '+esc(item.evidence)+' · Execution: '+esc(item.execution.join(", "))+'</p><div class="capability-ports"><div><b>Inputs</b><p>'+item.inputs.map(port=>'<span>'+esc(port.role)+(port.required?' · required':' · optional')+'</span>').join("")+'</p></div><div><b>Outputs</b><p>'+item.outputs.map(port=>'<span>'+esc(port.role)+'</span>').join("")+'</p></div></div>'+(item.approvals?.length?'<div class="capability-approvals">Approval gates: '+esc(item.approvals.join(", "))+'</div>':'')+'</article>').join("")+'</div>':'<div class="empty">No capabilities match these filters.</div>';
}
function capabilities(){
 const domains=[...new Set(CAPABILITY_ATLAS.map(item=>item.domain))].sort();
 return header("SYSTEM MAP · "+CAPABILITY_ATLAS.length+" CAPABILITIES","Capability atlas","A searchable map of the complete planned production system, with inputs, outputs, execution modes and approval requirements.",'<span class="count-pill">'+CAPABILITY_ATLAS.length+' definitions</span>')+
 '<div class="capability-filters"><input id="capability-search" type="search" placeholder="Search capabilities, IDs or media roles..."><select id="capability-domain"><option value="">All domains</option>'+domains.map(domain=>'<option value="'+esc(domain)+'">'+esc(domain.replace(/-/g," "))+'</option>').join("")+'</select><span id="capability-count">'+CAPABILITY_ATLAS.length+' capabilities</span></div>'+
 '<div id="capability-list">'+capabilityCards(CAPABILITY_ATLAS)+'</div>'+
 '<div class="notice">Registry status is specification-only until a provider or local adapter passes contract, safety and end-to-end tests. Browsing this catalog does not trigger paid jobs.</div>';
}
function explore(){
 const items=tabs.filter(item=>!["home","explore","settings","capabilities"].includes(item.id));
 const domains=[...new Set(CAPABILITY_ATLAS.map(item=>item.domain))].sort();
 return header("DISCOVER THE STUDIO","Explore","Browse the full creative workspace by what you want to accomplish. Choose a tool, open a production, or inspect the capability registry before you commit to a workflow.",'<button class="primary" data-tab="director">＋ Start a production</button>')+
 '<div class="explore-hero"><div><span class="eyebrow">START WITH YOUR GOAL</span><h2>What would you like to make?</h2><p>Move from a creative idea to a complete, reviewable production. Start with planning, editing, enhancement or delivery.</p><div class="explore-actions"><button class="primary" data-tab="director">Create from an idea</button><button class="secondary" data-tab="cloud">Open projects</button><button class="secondary" data-tab="capabilities">Explore '+CAPABILITY_ATLAS.length+' capabilities</button></div></div><div class="explore-stat"><b>'+items.length+'</b><span>connected workspaces</span><small>'+CAPABILITY_ATLAS.length+' capabilities catalogued across '+domains.length+' domains</small></div></div>'+
 '<div class="explore-search"><span>⌕</span><input id="explore-search" type="search" placeholder="Find a workspace, tool or task…" aria-label="Search workspaces"></div>'+
 '<div class="section-title"><div class="eyebrow">WORKSPACE DIRECTORY</div><h2>Choose your next step</h2></div><div class="explore-grid" id="explore-workspaces">'+items.map(item=>'<button class="explore-card" data-tab="'+item.id+'" data-explore-text="'+esc((item.label+" "+moduleDesc(item.id)+" "+item.group).toLowerCase())+'"><span>'+esc(item.group)+'</span><b>'+esc(item.label)+'</b><p>'+esc(moduleDesc(item.id))+'</p><i>Open workspace ↗</i></button>').join("")+'</div>'+
 '<div class="section-title"><div class="eyebrow">KNOW BEFORE YOU RUN</div><h2>Capability explorer</h2></div><p class="muted">Inspect inputs, outputs, readiness, execution modes and approval gates. A listed capability is not automatically an enabled provider.</p><div class="capability-filters"><input id="explore-capability-search" type="search" placeholder="Search all '+CAPABILITY_ATLAS.length+' capabilities…"><select id="explore-capability-domain"><option value="">All domains</option>'+domains.map(domain=>'<option value="'+esc(domain)+'">'+esc(domain.replace(/-/g," "))+'</option>').join("")+'</select><span id="explore-capability-count">'+CAPABILITY_ATLAS.length+' definitions</span></div><div id="explore-capability-results">'+capabilityCards(CAPABILITY_ATLAS)+'</div><button class="secondary" data-tab="capabilities">Open full capability atlas ↗</button>';
}
function provenance(){
 const complete=[["01","Official CAI Node SDK","Pinned @contentauth/c2pa-node 0.10.0 and patched Node.js 22.23.4 runtime."],["02","Read-only credential verification","Authenticated endpoint checks stored-file size and SHA-256 before and after manifest parsing; distinguishes trusted, valid-untrusted, invalid, absent and unavailable."],["03","Transformation preservation","Shared preservation path covers local and cloud media transformations, derivatives and multi-source timeline ingredients."],["04","Nine-format round-trip matrix","Real CAI SDK fixtures cover JPEG, PNG, WebP, GIF, MP3, WAV, M4A, MP4 and MOV with embedded source ingredients. WebM, MKV and OGG remain ingest-only because they are not listed in the current CAI core supported-format table."],["05","Local media and timeline evidence","SQLite transcode, AI-upscale executor and multi-source timeline round-trips verify embedded source credentials and post-signing checksums."],["06","Cancellation and size guards","Pre-abort, streaming checksum cancellation, callback cancellation cleanup, output immutability and oversized preflight rejection are tested."],["07","Protected callback signer","Official CAI CallbackSigner contract tested with test-only key material; adapter accepts public certificates and a server-side callback, never private keys."],["08","Asset Library inspection","Image, audio and video assets expose authenticated inspection with manifest, ingredients, validation findings and checksum details."],["09","Automated acceptance","39/39 provenance tests and 460/460 full regression tests passed in CI run 8479, including real CAI round-trips for all nine app-supported overlapping formats and the 96 MiB streaming stress test.; typecheck, full build and disposable PostgreSQL publication integration passed on CI run 8465."]];
 const gates=[["Real neural upscaling","Executor round-trip uses a deterministic Lanczos fixture. Real-ESRGAN model inference and output-quality acceptance remain unverified."],["Large-file and codec stress","Cancellation and oversize preflight are tested. Near-limit throughput/memory stress and additional container/codec variants remain."],["Production KMS / HSM","No provider-specific adapter, non-exportable key, workload identity, rotation/revocation policy or production identity is configured."],["Independent browser acceptance","Inspection panel is implemented and build-checked; keyboard, responsive, screen-reader and real-browser acceptance remain."],["Isolated staging sign-off","Dedicated non-production signer, approved trust anchors, staging deployment and independent end-to-end acceptance remain."]];
 const stage=(item:string[],done:boolean)=>'<article class="provenance-stage"><div class="provenance-stage-top"><b>'+item[0]+' · '+item[1]+'</b><em class="provenance-state '+(done?'complete':'gated')+'">'+(done?'Complete':'Release gate')+'</em></div><p>'+item[2]+'</p></article>';
 return header("CONTENT AUTHENTICITY · RELEASE EVIDENCE","Trust & provenance","A visible implementation ledger: completed work, supporting evidence and remaining release gates.",'<button class="primary" data-tab="library">Inspect assets →</button>')+
 '<section class="panel provenance-hero"><div class="eyebrow">IMPLEMENTATION STATUS · MERGED TO MAIN · PR #249</div><div class="provenance-score"><div><strong>9</strong><span>verified stages</span></div><div><strong>5</strong><span>open release gates</span></div><div><strong>460</strong><span>regression tests passed</span></div></div><p>Complete means implemented and supported by recorded test or build evidence. Release gates are not represented as complete.</p><p><a href="https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/249" target="_blank" rel="noopener">View PR #249 ↗</a> · <a href="https://github.com/Chrishem2003/EXECUTIVE-VISUALS/actions/runs/42510033410" target="_blank" rel="noopener">Post-merge CI run #8481 · 39/39 provenance tests · 460/460 regression tests ↗</a></p></section>'+
 '<div class="section-title"><div class="eyebrow">BUILT AND VERIFIED</div><h2>Completed stages</h2></div><div class="provenance-stage-list">'+complete.map(item=>stage(item,true)).join('')+'</div>'+
 '<div class="section-title"><div class="eyebrow">NOT RELEASE-APPROVED</div><h2>Remaining release gates</h2></div><div class="provenance-stage-list">'+gates.map(item=>stage(item,false)).join('')+'</div>'+
 '<section class="panel"><div class="eyebrow">REAL ASSET VERIFICATION</div><h3>Inspect Content Credentials in the Asset Library</h3><p>Open an image, audio or video asset and choose Inspect Content Credentials. Signature validity does not by itself establish signer trust, identity, rights clearance or factual accuracy.</p><button class="secondary" data-tab="library">Open Asset Library ↗</button></section>'+
 '<section class="panel"><div class="eyebrow">SAFE SIGNING BOUNDARY</div><h3>Production signing remains disabled</h3><p>CI uses test-only signing material. No production or staging key, paid provider call, shared database migration or deployment was provisioned. The callback signer is an integration boundary, not a connected KMS/HSM.</p></section>';
}
async function refreshLiveReadiness(){
 const target=document.querySelector<HTMLElement>("#live-readiness-report");
 if(!target)return;
 const button=document.querySelector<HTMLButtonElement>("[data-readiness-refresh]");
 if(button){button.disabled=true;button.textContent="Checking…";}
 target.innerHTML='<p class="muted">Checking the hosted runtime and production gates…</p>';
 try{
  const [readyResponse,healthResponse]=await Promise.all([
   fetch("/api/ready",{headers:{accept:"application/json"},cache:"no-store"}),
   fetch("/api/health",{headers:{accept:"application/json"},cache:"no-store"})
  ]);
  const readiness=await readyResponse.json().catch(()=>({}));
  const health=await healthResponse.json().catch(()=>({}));
  const ready=readyResponse.ok&&readiness.ready===true;
  const healthy=healthResponse.ok&&health.status==="ok";
  const checks: Array<{id?:string;status?:string;reason?:string}>=Array.isArray(readiness.checks)?readiness.checks:[];
  const details=[
   ["Database",health.database],
   ["Storage",health.storage],
   ["Data persistence",health.persistence?.dataDirectory==="operator-confirmed-volume"?"Operator-confirmed persistent volume":"Ephemeral or unverified"],
   ["Creative artifact storage",health.creativeArtifacts?.backend==="supabase-postgres"?(health.creativeArtifacts?.ready===true?"Supabase Postgres reachable; backup/restore unverified":"Supabase Postgres configured but not ready"):"SQLite local"],
   ["Creative artifacts durable across deployments",health.creativeArtifacts?.durableAcrossDeploys===true?"Yes — Postgres; backup/restore still gated":"No — local SQLite"],
   ["Persistent volume required",health.persistence?.persistentVolumeRequired===true?"Yes":"No"],
   ["Authentication mode",health.authMode],
   ["Hosted sessions",health.authSession?.configurationReady===true?"Configured":"Not configured"],
   ["Private cloud media",health.cloudMedia?.ready===true?"Enabled and ready":health.cloudMedia?.enabled===true?"Enabled but not ready":"Disabled"],
   ["Cloud video worker",health.cloudVideoWorker?.enabled===true?"Enabled":"Disabled — separate process"],
   ["Remote generation gates",health.cloudVideoWorker?.remoteExecutionGates===true?"Enabled":"Disabled"],
   ["Video provider adapter",health.cloudVideoWorker?.falAdapterConfigured===true?"FAL configured":health.cloudVideoWorker?.modelRouterEnabled===true?"Model Router enabled":"No active provider adapter"],
   ["Image gateway",health.imageGateway?.enabled===true?(health.imageGateway?.configured===true?"Enabled and configured":"Enabled but not configured"):"Disabled"],
   ["Text AI gateway",health.textGateway?.enabled===true?(health.textGateway?.configured===true?"Enabled and configured":"Enabled but not configured"):"Disabled"],
   ["Billing API",health.billing?.enabled===true?"Enabled":"Disabled"],
   ["Legacy Flutterwave credentials",health.billing?.providerKeyConfigured===true?"Configured":"Not configured"],
   ["Legacy Flutterwave webhook",health.billing?.webhookSecretConfigured===true?"Configured":"Not configured"],
   ["Paddle/Pesapal billing enabled",health.billing?.paddlePesapal?.enabled===true?"Enabled":"Disabled"],
   ["Paddle merchant configuration",health.billing?.paddlePesapal?.paddle?.configured===true?"Configured":"Not configured"],
   ["Paddle checkout availability",health.billing?.paddlePesapal?.paddle?.enabled===true?"Available":"Unavailable"],
   ["Pesapal merchant configuration",health.billing?.paddlePesapal?.pesapal?.configured===true?"Configured":"Not configured"],
   ["Pesapal checkout availability",health.billing?.paddlePesapal?.pesapal?.enabled===true?"Available":"Unavailable"],
   ["Paddle/Pesapal checkout readiness",health.billing?.paddlePesapal?.ready===true?"Ready":"Blocked — no configured provider and database combination is ready"],
   ["Media tools",health.media?.ffmpeg===true&&health.media?.ffprobe===true?"FFmpeg and FFprobe available":"Media tools incomplete"]
  ].filter(([,value])=>value!==undefined&&value!==null);
  const detailHtml=details.map(([label,value])=>'<div class="readiness-item"><div class="readiness-item-top"><b>'+esc(String(label))+'</b><span>'+esc(String(value))+'</span></div></div>').join("");
  const checkHtml=checks.length?checks.map(check=>{
   const passed=check?.status==="passed";
   return '<article class="readiness-item"><div class="readiness-item-top"><b>'+esc(String(check?.id||"Readiness check"))+'</b><span class="readiness-pill '+(passed?"done":"blocked")+'">'+(passed?"Passed":"Blocked")+'</span></div><p>'+esc(String(check?.reason||(passed?"Requirement verified.":"Requirement not verified.")))+'</p></article>';
  }).join(""):'<p class="muted">The server did not return individual production checks.</p>';
  target.innerHTML=
   '<div class="readiness-item"><div class="readiness-item-top"><b>Runtime liveness</b><span class="readiness-pill '+(healthy?"done":"blocked")+'">'+(healthy?"Healthy":"Unavailable")+'</span></div><p>HTTP '+healthResponse.status+'. Liveness confirms that the service responds; it does not certify durable production readiness.</p></div>'+
   '<div class="readiness-item"><div class="readiness-item-top"><b>Production readiness</b><span class="readiness-pill '+(ready?"done":"blocked")+'">'+(ready?"Ready":"Not approved")+'</span></div><p>HTTP '+readyResponse.status+'. A blocked response is an intentional release safeguard, not necessarily an application outage.</p></div>'+
   (detailHtml?'<div class="readiness-list">'+detailHtml+'</div>':"")+
   '<div class="section-title"><div class="eyebrow">SERVER-REPORTED GATES</div><h3>Readiness checks</h3></div><div class="readiness-list">'+checkHtml+'</div>'+
   '<p class="muted">Checked '+esc(new Date().toLocaleString())+'. Secrets and filesystem paths are not displayed.</p>';
 }catch(error){
  target.innerHTML='<div class="readiness-item"><div class="readiness-item-top"><b>Live check unavailable</b><span class="readiness-pill blocked">Error</span></div><p>'+esc(error instanceof Error?error.message:"The live readiness check could not be completed.")+'</p><p class="muted">The static release inventory remains available; retry when the API is reachable.</p></div>';
 }finally{
  if(button){button.disabled=false;button.textContent="Refresh live checks";}
 }
}
function readiness(){
 const capabilities=[
  ["Creative direction and storyboard planning","Brief compilation, shot planning and storyboard-to-timeline foundations are available in this release branch. Paid model calls remain separately gated."],
  ["Campaign Factory and client workflows","Campaign planning, brand kits, channel templates, delivery packs and project-scoped agency engagement tools are available."],
  ["Production editor","Timeline editing, captions, audio, source-media workflows, revision history and render handoff are implemented."],
  ["Financial command centre","Customer economics, subscription metrics, provider-cost evidence, reconciliation and profitability reporting foundations are implemented."]
 ];
 const releaseGates=[
  ["Durable customer data and private media","Do not onboard paid customers or promise persistent media until isolated PostgreSQL, private object storage, tenant isolation and restore acceptance all pass."],
  ["Independent generation workers","Provider execution stays disabled until the separately operated worker passes lease fencing, crash recovery, idempotent publication and real staging job acceptance."],
  ["Provider cost and credit settlement","Paid generation requires current verified provider rates, customer quotes, margin reserves, approved reservations and actual-cost reconciliation."],
  ["Payments and subscriptions","Complete Paddle and Pesapal merchant onboarding, provider-specific prices, signed webhook verification, refunds and subscription lifecycle tests before charging customers."],
  ["Backups, restore and monitoring","A healthy endpoint or successful deploy is not backup evidence. Complete a witnessed restore, restart recovery and alert-delivery test."]
 ];
 const card=(item:string[],status:"available"|"gate")=>'<article class="readiness-item"><div class="readiness-item-top"><b>'+esc(item[0])+'</b><span class="readiness-pill '+(status==="available"?"done":"blocked")+'">'+(status==="available"?"Implemented foundation":"Commercial release gate")+'</span></div><p>'+esc(item[1])+'</p></article>';
 return header("PRODUCT DELIVERY · STAGING RELEASE TRUTH","Full-system readiness","A live view of this staging release, the implemented product foundations and the evidence still required before accepting paying customers.",'<button class="primary" data-tab="runtime">Open workspace →</button>')+
 '<section class="panel readiness-hero"><div class="eyebrow">STAGING RELEASE · COMMERCIAL LAUNCH GATED</div><h2>The product foundations are progressing; public paid launch is not yet approved.</h2><p>This environment is for controlled staging verification. A running studio, merged feature branch or successful CI job does not by itself prove durable customer storage, safe paid generation, payment settlement or production recovery.</p><div class="readiness-metrics"><div><strong>STAGING</strong><span>Verification environment</span></div><div><strong>GATED</strong><span>Paid generation</span></div><div><strong>GATED</strong><span>Public subscriptions</span></div></div><p class="muted">Use the live checks below as the source of truth for the deployed runtime. This page does not infer readiness from stale pull-request counts or historical commit snapshots.</p></section>'+
 '<section class="panel"><div class="eyebrow">LIVE HOSTED RUNTIME</div><h2>Check the running application</h2><p>Query the deployed health and production-readiness endpoints. Liveness and production readiness are separate: a reachable website is not proof of durable storage, backups, provider execution or release approval.</p><button class="secondary" data-readiness-refresh>Refresh live checks</button><div id="live-readiness-report" aria-live="polite"><p class="muted">Select Refresh live checks to inspect the hosted runtime.</p></div></section>'+
 '<div class="section-title"><div class="eyebrow">IMPLEMENTED PRODUCT FOUNDATIONS</div><h2>Capabilities available in this release</h2></div><div class="readiness-list">'+capabilities.map(item=>card(item,"available")).join("")+'</div>'+
 '<div class="section-title"><div class="eyebrow">COMMERCIAL LAUNCH CRITICAL PATH</div><h2>Evidence required before taking customer payments</h2></div><div class="readiness-list">'+releaseGates.map(item=>card(item,"gate")).join("")+'</div>'+
 '<section class="panel readiness-links"><div><div class="eyebrow">LAUNCH CONTROL</div><h3>Release gates and unit economics</h3><p>Keep public plan prices private until provider costs, retries, payment fees, infrastructure reserves and target contribution margins have been validated. Enable only the payment and generation paths that have passed staging acceptance.</p></div><a href="https://github.com/Chrishem2003/EXECUTIVE-VISUALS/blob/main/docs/PUBLIC-RELEASE-GATES.md" target="_blank" rel="noopener">Public release gates ↗</a><a href="https://github.com/Chrishem2003/EXECUTIVE-VISUALS/blob/main/docs/FINANCIAL-PROFITABILITY-UNIT-ECONOMICS-BATCH-20.md" target="_blank" rel="noopener">Profitability and unit economics ↗</a></section>';
}

function runtime(){return header("PERSISTENT PRODUCTION RUNTIME","Runtime console","Sign in, create projects, upload original media and execute verified local processing operations.",'<span class="count-pill">LOCAL WORKER</span>')+renderRuntimeWorkspace();}
function billingMoney(amount:number,currency="UGX"){try{return new Intl.NumberFormat("en-UG",{style:"currency",currency,maximumFractionDigits:currency==="UGX"?0:2}).format(amount);}catch{return String(amount)+" "+currency;}}
function billingDate(value:unknown){if(!value)return "Not scheduled";const date=new Date(String(value));return Number.isNaN(date.getTime())?"Not available":date.toLocaleDateString("en-UG",{year:"numeric",month:"short",day:"numeric"});}
function billingWorkspace(){
 const sub=billingState.subscription;
 const usage=billingState.creditUsage;
 const providerSpend=billingState.providerSpend;
 const usagePercent=usage?.allowancePublished&&usage.allowance&&usage.allowance>0?Math.floor(usage.usedCredits*100/usage.allowance):null;
 const status=sub?.status||"No active plan";
 const currentAmount=sub?billingMoney(Number(sub.amount_minor),sub.currency):"";
 const plans=billingState.plans.filter(plan=>plan.billing_interval!=="none");
 const loyalty=billingState.loyalty||{rewards:[],events:[],creditBalance:0,offer:null};
 const welcomeOffer=loyalty.offer||{};
 const referrals=billingState.referrals||{code:null,codeStatus:"",referrals:[],rewardsEarned:0,offer:null};
 const referralOffer=referrals.offer||{};
 const convertedReferrals=referrals.referrals.filter((item:any)=>item.status==="converted").length;
 const welcomeReward=loyalty.rewards.find((reward:any)=>reward.reward_code==="first_paid_creator_welcome");
 const creatorProgress=billingState.success||{progress:[],milestones:[],points:0,completedCount:0,totalCount:0};
 const progressRows=creatorProgress.progress||[];
 const nextMilestone=progressRows.find((item:any)=>!item.completed);
 const progressPct=creatorProgress.totalCount?Math.round(creatorProgress.completedCount/creatorProgress.totalCount*100):0;
 const statusClass=sub?.status==="active"?"success":sub?.status==="past_due"?"warning":"neutral";
 const availableProviderOptions=[
  ...(billingState.providerStatus.paddle.enabled?['<option value="paddle">Paddle · primary</option>']:[]),
  ...(billingState.providerStatus.pesapal.enabled?['<option value="pesapal">Pesapal · Uganda</option>']:[])
 ].join("");
 return header("ACCOUNT · PAYMENTS & ENTITLEMENTS","Billing & subscription","Manage your plan, review payment activity and control renewal preferences. All payment confirmation remains server-verified.",'<button class="secondary" data-billing-refresh>↻ Refresh billing</button>')+
 (billingState.error?'<div class="notice warning">'+esc(billingState.error)+'</div>':"")+
 (billingState.message?'<div class="notice">'+esc(billingState.message)+'</div>':"")+
 (billingState.loading?'<div class="panel"><div class="empty">Loading your secure billing records…</div></div>':"")+
 '<section class="panel"><div class="eyebrow">YOUR CREATOR JOURNEY · CUSTOMER SUCCESS</div><h2>Build your creative momentum</h2><p>Track meaningful production milestones as you turn ideas into finished work. Your progress is private to your account.</p><div class="billing-metrics"><div><small>Achievements unlocked</small><b>'+Number(creatorProgress.completedCount||0)+' / '+Number(creatorProgress.totalCount||0)+'</b></div><div><small>Creator points</small><b>'+Number(creatorProgress.points||0)+'</b></div><div><small>Journey progress</small><b>'+progressPct+'%</b></div></div><progress max="100" value="'+progressPct+'" aria-label="Creator journey progress"></progress>'+(nextMilestone?'<p><b>Next milestone:</b> '+esc(String(nextMilestone.title||""))+' — '+esc(String(nextMilestone.description||""))+'</p>':'<p><b>Outstanding achievement:</b> You have completed every currently available creator milestone. More milestones will arrive as the studio grows.</p>')+'<div class="task-list">'+progressRows.map((item:any)=>'<div class="task"><div><b>'+esc(String(item.title||item.code))+'</b><small>'+esc(String(item.description||""))+'</small></div><span class="status">'+(item.completed?'Unlocked':'In progress')+'</span></div>').join("")+'</div></section>'+
 (sub?'<section class="panel billing-current"><div class="billing-current-top"><div><div class="eyebrow">CURRENT SUBSCRIPTION</div><h2>'+esc(sub.plan_code.replaceAll("-"," ").toUpperCase())+'</h2><p class="muted">Your entitlements are controlled by the verified subscription record. Payment provider: '+esc(String(sub.provider||"legacy"))+'</p></div><span class="readiness-pill '+statusClass+'">'+esc(status.replaceAll("_"," "))+'</span></div><div class="billing-metrics"><div><small>Plan price</small><b>'+esc(currentAmount)+'</b><span>per '+esc(sub.billing_interval)+'</span></div><div><small>Current period ends</small><b>'+esc(billingDate(sub.current_period_end))+'</b><span>Local account timezone</span></div><div><small>Next plan</small><b>'+esc(sub.scheduled_plan_code||"No change scheduled")+'</b><span>'+esc(sub.scheduled_plan_at?billingDate(sub.scheduled_plan_at):"Current plan continues")+'</span></div></div>'+
 (sub.grace_until?'<div class="notice warning">Payment grace period ends '+esc(billingDate(sub.grace_until))+'. Complete a renewal to restore uninterrupted access.</div>':"")+
 (sub.cancel_at_period_end?'<div class="notice warning">Cancellation is scheduled for '+esc(billingDate(sub.current_period_end))+'. Your paid access remains until then if the subscription stays active.</div>':"")+
  '<div class="billing-actions">'+(sub.provider==="paddle"?(billingState.providerStatus.paddle.enabled?'<button class="primary" data-billing-portal>Manage subscription in Paddle</button>':'<span class="muted">Paddle management is not configured in this environment.</span>'):(sub.cancel_at_period_end?'<button class="primary" data-billing-action="resume">Keep my subscription</button>':sub.status==="active"?'<button class="secondary" data-billing-action="cancel_at_period_end">Cancel at period end</button>':"")+(sub.scheduled_plan_code?'<button class="secondary" data-billing-action="cancel_plan_change">Cancel scheduled plan change</button>':"")+(["active","past_due"].includes(sub.status)&&!sub.cancel_at_period_end?'<button class="danger" data-billing-action="cancel_immediately">Cancel immediately</button>':""))+'</div></section>':
 '<section class="panel"><div class="eyebrow">NO ACTIVE SUBSCRIPTION</div><h2>Choose a plan when billing is enabled</h2><p>Your account currently has no active paid subscription. Available plans are shown below. Checkout availability depends on your merchant and billing configuration.</p></section>')+
 (billingState.credits?'<section class="panel"><div class="eyebrow">GENERATION WALLET</div><h2>Your creator credits</h2><p>Customer credits are platform units. They are separate from provider billing credits and are quoted using the current server-side cost and margin policy.</p><div class="billing-metrics"><div><small>Available to use</small><b>'+Number(billingState.credits.available).toLocaleString()+'</b><span>Customer credits</span></div><div><small>Reserved for jobs</small><b>'+Number(billingState.credits.reserved).toLocaleString()+'</b><span>Pending completion</span></div><div><small>Total ledger balance</small><b>'+Number(billingState.credits.ledgerBalance).toLocaleString()+'</b><span>Before active reservations</span></div></div></section>':'<section class="panel"><div class="eyebrow">GENERATION WALLET</div><h2>Credit balance unavailable</h2><p>Your customer credit ledger could not be loaded. Refresh billing before starting a paid generation.</p></section>')+
 (billingState.credits?'<section class="panel"><div class="eyebrow">CREDIT ACTIVITY</div><h2>Your credit history</h2><p>Every grant, reservation, settlement, refund and expiry is shown from your immutable wallet ledger. Positive amounts add credits; negative amounts consume or expire credits.</p>'+(billingState.creditHistory.length?'<div class="table-wrap"><table><thead><tr><th>Activity</th><th>Details</th><th>Credits</th><th>Date</th></tr></thead><tbody>'+billingState.creditHistory.map((entry:any)=>'<tr><td>'+esc(String(entry.eventType||"credit activity").replaceAll("_"," "))+'</td><td>'+esc(String(entry.description||""))+'</td><td class="tabular">'+(Number(entry.amount)>0?"+":"")+Number(entry.amount||0).toLocaleString()+'</td><td>'+esc(billingDate(String(entry.createdAt||"")))+'</td></tr>').join("")+'</tbody></table></div>':'<div class="empty">No credit activity has been recorded yet.</div>')+(billingState.creditHistoryHasMore?'<div class="billing-actions"><button class="secondary" data-credit-history-more '+(billingState.creditHistoryLoadingMore?'disabled':'')+' >'+(billingState.creditHistoryLoadingMore?'Loading more activity…':'Load older activity')+'</button></div>':'<p class="muted">You are viewing all available credit activity.</p>')+'</section>':'')+ (billingState.creditUsage?'<section class="panel credit-usage-panel"><div class="section-title"><div><div class="eyebrow">SPENDING & BUDGET CONTROL</div><h2>Billing-period usage</h2><p class="muted">'+esc(billingDate(usage!.periodStart))+' – '+esc(billingDate(usage!.periodEnd))+(usage!.periodType==="subscription_period"?' · subscription period':' · calendar month')+'</p></div><span class="status">'+(usage!.subscriptionAmbiguous?'Subscription review required':usage!.allowancePublished?'Budget tracking active':'Usage tracking active')+'</span></div><div class="billing-metrics"><div><small>Settled generation spend</small><b>'+Number(usage!.settledCredits).toLocaleString()+'</b><span>Provider-verified actual credits</span></div><div><small>Reserved for active jobs</small><b>'+Number(usage!.reservedCredits).toLocaleString()+'</b><span>Included in budget consumption</span></div><div><small>Total period usage</small><b>'+Number(usage!.usedCredits).toLocaleString()+'</b><span>Settled plus reserved</span></div></div>'+(usage!.allowancePublished&&usage!.allowance?'<div class="credit-usage-budget"><div class="section-title"><b>Published credit allowance</b><strong>'+Number(usage!.allowance).toLocaleString()+' credits</strong></div><progress max="100" value="'+Math.min(100,Math.max(0,usagePercent||0))+'" aria-label="Billing-period credit allowance usage"></progress><p class="muted">'+(usagePercent||0)+'% consumed · '+Math.max(0,usage!.allowance-usage!.usedCredits).toLocaleString()+' credits remaining before new reservations</p></div>':'<div class="notice">Actual usage is tracked, but no monthly credit allowance has been published. Budget alerts remain disabled until provider-cost evidence and the allowance receive approval.</div>')+(usage!.alertsEnabled&&usage!.alerts.length?'<div class="credit-usage-alerts">'+usage!.alerts.map(alert=>'<div class="notice '+(alert.level==="critical"?'warning':'')+'"><b>'+alert.threshold+'% budget threshold reached</b><span> · '+Number(alert.usedCredits).toLocaleString()+' of '+Number(alert.allowance).toLocaleString()+' credits committed.</span></div>').join('')+'</div>':'')+'</section>':'<section class="panel"><div class="eyebrow">SPENDING & BUDGET CONTROL</div><h2>Usage summary unavailable</h2><p>Refresh billing before approving new paid work. The platform will not estimate a budget from incomplete transaction history.</p></section>')+
 (billingState.products.length?'<section class="panel credit-topup"><div class="eyebrow">PREPAID CREDIT PACKS</div><h2>Add production credits</h2><p>Choose an active pack from the server catalogue. The final amount and credit quantity are confirmed by the server; this page cannot change either value.</p>'+
 '<div class="billing-plan-grid">'+billingState.products.map(product=>'<article class="billing-plan"><div class="eyebrow">'+esc(String(product.product_type||"CREDIT PACK").replaceAll("_"," ").toUpperCase())+'</div><h3>'+esc(product.name)+'</h3><p>'+esc(product.description||"Prepaid credits for eligible production workflows.")+'</p><strong>'+esc(billingMoney(Number(product.amount_minor||0),product.currency||"UGX"))+'</strong><small>'+Number(product.credit_units||0).toLocaleString()+' credits · one-time purchase</small></article>').join("")+'</div>'+
 (billingState.providerStatus.ready&&billingState.providerStatus.pesapal.configured?'<form id="billing-credit-topup-form" class="form-grid"><label>Credit pack<select name="productCode" required>'+billingState.products.map(product=>'<option value="'+esc(product.product_code)+'">'+esc(product.name)+' · '+esc(billingMoney(Number(product.amount_minor||0),product.currency||"UGX"))+' · '+Number(product.credit_units||0).toLocaleString()+' credits</option>').join("")+'</select></label><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Uganda mobile number<input name="phone" required placeholder="+256…" autocomplete="tel"></label><button class="primary" type="submit" '+(billingState.topupSubmitting?'disabled':'')+'>Continue to secure Pesapal checkout →</button></form><p class="muted">Payment is completed on the Pesapal hosted checkout page. Credits appear only after the server verifies the payment. This is a one-time purchase, not a recurring subscription.</p>':'<div class="notice warning">Hosted credit-pack checkout is not ready in this environment. Confirm provider sandbox credentials and billing readiness before accepting payments.</div>')+'</section>':'<section class="panel credit-topup"><div class="eyebrow">PREPAID CREDIT PACKS</div><h2>Credit packs not yet available</h2><p>No active credit packs are published. Existing subscriptions and wallet balances remain available.</p></section>')+
 (welcomeReward?'<section class="panel"><div class="eyebrow">CREATOR MOMENTUM · REWARD UNLOCKED</div><h2>Your first-subscription bonus is active</h2><p>You received '+Number(welcomeReward.granted_days||0)+' extra days on your purchased plan and '+Number(welcomeReward.bonus_credits||0).toLocaleString()+' bonus creator credits. Your reward was granted after verified payment and does not create an automatic renewal.</p><div class="billing-metrics"><div><small>Bonus access until</small><b>'+esc(billingDate(String(welcomeReward.rewarded_period_end||"")))+'</b></div><div><small>Bonus credits</small><b>'+Number(welcomeReward.bonus_credits||0).toLocaleString()+'</b></div><div><small>Credit ledger balance</small><b>'+Number(loyalty.creditBalance||0).toLocaleString()+'</b></div></div></section>':welcomeOffer.rewardDays!==undefined?'<section class="panel"><div class="eyebrow">CREATOR MOMENTUM · WELCOME REWARD</div><h2>Make your first subscription go further</h2><p>'+(welcomeOffer.name?esc(String(welcomeOffer.name))+': ':'')+'Your first verified paid subscription unlocks '+Number(welcomeOffer.rewardDays)+' extra days on the plan you choose plus '+Number(welcomeOffer.bonusCredits||0).toLocaleString()+' bonus creator credits. No hidden renewal or surprise charge is added by this reward.</p><p class="muted">One welcome reward per customer account. Offer availability is subject to campaign limits and dates.</p></section>':'<section class="panel"><div class="eyebrow">CREATOR MOMENTUM</div><h2>More value for every creator</h2><p>No first-subscription welcome campaign is currently active. Your current plan and billing terms remain unchanged.</p></section>')+ (referrals.code&&referralOffer.bonusCreditsPerSide!==undefined?'<section class="panel"><div class="eyebrow">CREATOR CIRCLE · GROW TOGETHER</div><h2>Invite a creator. Both of you earn.</h2><p>Share your personal invite code. When a new creator uses it before their first paid subscription and completes that first verified payment, you both receive '+Number(referralOffer.bonusCreditsPerSide).toLocaleString()+' bonus creator credits.</p><div class="billing-metrics"><div><small>Your invite code</small><b>'+esc(referrals.code)+'</b><button class="secondary" data-referral-copy="'+esc(referrals.code)+'">Copy invite code</button></div><div><small>Creators who subscribed</small><b>'+convertedReferrals+'</b></div><div><small>Referral credits earned</small><b>'+Number(referrals.rewardsEarned||0).toLocaleString()+'</b></div></div><div class="billing-actions"><input id="billing-referral-code-entry" maxlength="12" minlength="8" placeholder="Enter a creator invite code" autocomplete="off"><button class="secondary" data-referral-attribute>Apply invite code</button></div><p class="muted">One referrer per account. Self-referrals are blocked. Rewards are credited only after a referred creator completes a first verified paid subscription.</p></section>':'<section class="panel"><div class="eyebrow">CREATOR CIRCLE</div><h2>Grow with other creators</h2><p>The referral programme is currently paused or has reached its campaign limit. Your existing subscription and rewards are unaffected.</p></section>')+ '<div class="section-title"><div class="eyebrow">PLANS & CHANGES</div><h2>Available subscription plans</h2></div><div class="billing-plan-grid">'+(plans.length?plans.map(plan=>'<article class="billing-plan"><div class="eyebrow">'+esc(plan.billing_interval.toUpperCase())+'</div><h3>'+esc(plan.name)+'</h3><p>'+esc(plan.description||"")+'</p><strong>'+esc(billingMoney(Number(plan.amount_minor),plan.currency))+'</strong><small>'+Number(plan.included_credits||0).toLocaleString()+" included credits per period"+'</small>'+(sub&&plan.plan_code===sub.plan_code?'<span class="readiness-pill success">Current plan</span>':sub&&sub.provider!=="paddle"&&sub.status==="active"&&!sub.cancel_at_period_end?'<button class="secondary" data-billing-plan="'+esc(plan.plan_code)+'">Schedule change</button>':'<span class="muted">Contact support for initial plan activation</span>')+'</article>').join(""):'<div class="empty">No paid plans are currently published for customer self-service.</div>')+'</div>'+
  (!sub&&plans.length?'<section class="panel"><div class="eyebrow">START YOUR SUBSCRIPTION</div><h2>Choose a secure payment provider</h2><p>Paddle is the primary international subscription provider. Pesapal is the secondary Uganda checkout option. Prices are controlled by the server-side provider catalogue; Paddle prices use their configured supported currency, while Pesapal plans use UGX.</p>'+(billingState.providerStatus.ready?'<form id="billing-provider-checkout-form" class="form-grid"><label>Subscription plan<select name="planCode" required>'+plans.map(plan=>'<option value="'+esc(plan.plan_code)+'">'+esc(plan.name)+' · '+esc(plan.billing_interval)+'</option>').join("")+'</select></label><label>Payment provider<select name="provider" required>'+availableProviderOptions+'</select></label><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Phone number<input name="phone" required placeholder="+256…" autocomplete="tel"></label><button class="primary" type="submit">Continue to secure checkout →</button></form><p class="muted">You will complete payment on the provider-hosted checkout page. Executive Visuals never collects card details or mobile-money PINs. Access activates only after a verified provider webhook.</p>':'<div class="notice warning">No subscription payment provider is ready in this environment. Configure at least one provider, its server-side credentials, webhook or notification callback, provider-specific prices and verified database access before charging customers. Existing billing remains unchanged.</div>')+'</section>':"")+
  (sub&&sub.provider==="pesapal"&&billingState.providerStatus.pesapal.enabled&&["active","past_due"].includes(sub.status)&&!sub.cancel_at_period_end?'<section class="panel"><div class="eyebrow">MANUAL RENEWAL · PESAPAL</div><h2>Renew your subscription securely</h2><p>Pesapal is configured for one-time hosted payments in this release. Your access extends only after the server verifies the UGX payment and applies the renewal to your existing subscription.</p><form id="billing-pesapal-renewal-form" class="form-grid"><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Uganda mobile number<input name="phone" required placeholder="+256…" autocomplete="tel"></label><button class="primary" type="submit">Continue to Pesapal renewal →</button></form><p class="muted">No automatic recurring debit is enabled. You authorize each renewal on Pesapal checkout.</p></section>':sub&&sub.provider==="paddle"&&["active","past_due"].includes(sub.status)?'<section class="panel"><div class="eyebrow">AUTOMATIC RENEWAL · PADDLE</div><h2>Your subscription renews through Paddle</h2><p>Renewal payments are processed by Paddle using your approved payment method. Subscription changes and cancellation controls will be connected to the Paddle customer portal before public launch.</p></section>':sub&&sub.provider==="flutterwave"&&["active","past_due"].includes(sub.status)&&!sub.cancel_at_period_end?'<section class="panel"><div class="eyebrow">LEGACY CUSTOMER-AUTHORIZED PAYMENT</div><h2>Renew with mobile money</h2><p>Choose MTN or Airtel and authorize the payment on your phone. Executive Visuals never stores your MoMo PIN or initiates an unattended debit.</p><form id="billing-renewal-form" class="form-grid"><label>First name<input name="firstName" required maxlength="80" autocomplete="given-name"></label><label>Last name<input name="lastName" required maxlength="80" autocomplete="family-name"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Uganda mobile number<input name="phoneNumber" required placeholder="07XXXXXXXX" autocomplete="tel"></label><label>Mobile money network<select name="network" required><option value="MTN">MTN MoMo</option><option value="AIRTEL">Airtel Money</option></select></label><button class="primary" type="submit">Continue to secure payment →</button></form><p class="muted">The amount is taken from your server-side subscription price. Your subscription changes only after Flutterwave confirms the payment.</p></section>':"")+
 '<div class="section-title"><div class="eyebrow">ACCOUNT HISTORY</div><h2>Payments & invoices</h2></div><section class="panel"><h3>Recent transactions</h3>'+(billingState.transactions.length?'<div class="task-list">'+billingState.transactions.map(tx=>'<div class="task"><div><b>'+esc(String(tx.description||tx.tx_ref||"Payment"))+'</b><small>'+esc(String(tx.tx_ref||""))+' · '+esc(billingDate(tx.created_at))+'</small></div><span class="status">'+esc(String(tx.status||"unknown"))+' · '+esc(billingMoney(Number(tx.amount_minor||0),String(tx.currency||"UGX")))+'</span></div>').join("")+'</div>':'<div class="empty">No transactions found.</div>')+'</section>'+
 '<section class="panel"><h3>Invoices</h3>'+(billingState.invoices.length?'<div class="task-list">'+billingState.invoices.map(inv=>'<div class="task"><div><b>'+esc(String(inv.invoiceNumber||"Invoice"))+'</b><small>'+esc(billingDate(inv.issuedAt))+'</small></div><span class="status">'+esc(billingMoney(Number(inv.totalMinor||0),String(inv.currency||"UGX")))+'</span></div>').join("")+'</div>':'<div class="empty">No invoices are available yet.</div>')+'<p class="muted">PDF downloads will appear when invoice document storage is configured. Invoice records shown here are read from your authenticated account.</p></section>'+
 '<section class="panel"><h3>Billing notifications</h3>'+(billingState.notifications.length?'<div class="task-list">'+billingState.notifications.map(note=>'<div class="task"><div><b>'+esc(String((note.payload as Record<string,unknown>)?.title||note.notification_type||"Billing update"))+'</b><small>'+esc(String((note.payload as Record<string,unknown>)?.message||""))+' · '+esc(billingDate(note.created_at))+'</small></div>'+(note.read_at?'<span class="status">Read</span>':'<button class="secondary" data-billing-notification-read="'+esc(String(note.id||""))+'">Mark read</button>')+'</div>').join("")+'</div>':'<div class="empty">No billing notifications.</div>')+'</section>'+
 '<section class="panel"><h3>Subscription activity</h3>'+(billingState.events.length?'<div class="task-list">'+billingState.events.map(event=>'<div class="task"><div><b>'+esc(String(event.event_type||"Subscription event").replaceAll("_"," "))+'</b><small>'+esc(String(event.reason||""))+'</small></div><span class="status">'+esc(billingDate(event.created_at))+'</span></div>').join("")+'</div>':'<div class="empty">No subscription events recorded.</div>')+'</section>';
}
function trackCustomerSuccessEvent(eventType:"session_started"|"workspace_opened"|"project_created"|"render_completed"|"asset_uploaded"|"workflow_completed"|"tutorial_completed"|"billing_viewed"){
 const eventKey=uid();
 void apiRequest("/api/customer-success/events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({eventType,eventKey})}).catch(()=>{});
}
async function loadBillingWorkspace(){
 billingState.loading=true;billingState.error="";render();
 try{
  const [subscription,plans,products,transactions,invoices,notifications,credits,creditHistory,creditUsage,providerSpend,loyalty,referrals,success,health]=await Promise.all([
   apiRequest<{subscription:BillingSubscription|null}>("/api/billing/subscription"),
   apiRequest<{plans:BillingPlan[]}>("/api/billing/plans"),
   apiRequest<{products:BillingProduct[]}>("/api/billing/products").catch(()=>({products:[] as BillingProduct[]})),
   apiRequest<{transactions:Array<Record<string,unknown>>}>("/api/billing/transactions?limit=20"),
   apiRequest<{invoices:Array<Record<string,unknown>>}>("/api/billing/invoices?limit=20"),
   apiRequest<{notifications:Array<Record<string,unknown>>}>("/api/billing/notifications?limit=20"),
   apiRequest<{credits:{ledgerBalance:number;reserved:number;available:number}}>("/api/billing/credits").catch(()=>({credits:null as any})),
   apiRequest<{entries:Array<Record<string,unknown>>;hasMore:boolean}>("/api/billing/credits/history?limit=20").catch(()=>({entries:[],hasMore:false})),
   apiRequest<{usage:BillingCreditUsage}>("/api/billing/credits/usage").catch(()=>({usage:null as any})),
   apiRequest<{spend:BillingProviderSpend}>("/api/billing/provider-spend").catch(()=>({spend:null as any})),
   apiRequest<{loyalty:{rewards:Array<Record<string,unknown>>;events:Array<Record<string,unknown>>;creditBalance:number;offer:Record<string,unknown>|null}}>("/api/billing/loyalty"),
   apiRequest<{referrals:{code:string|null;codeStatus:string;referrals:Array<Record<string,unknown>>;rewardsEarned:number;offer:Record<string,unknown>|null}}>("/api/billing/referrals"),
   apiRequest<{success:{progress:Array<Record<string,unknown>>;milestones:Array<Record<string,unknown>>;points:number;completedCount:number;totalCount:number}}>("/api/customer-success/me"),
   apiRequest<{billing?:{paddlePesapal:{ready:boolean;enabled:boolean;paddle:{configured:boolean;enabled:boolean;environment:string};pesapal:{configured:boolean;enabled:boolean;environment:string}}}}>("/api/health")
  ]);
  billingState.subscription=subscription.subscription;billingState.plans=plans.plans||[];billingState.products=products.products||[];
  billingState.transactions=transactions.transactions||[];billingState.invoices=invoices.invoices||[];
  billingState.notifications=notifications.notifications||[];billingState.credits=credits.credits||null;billingState.creditHistory=creditHistory.entries||[];billingState.creditHistoryHasMore=creditHistory.hasMore===true;billingState.creditHistoryLoadingMore=false;billingState.creditUsage=creditUsage.usage||null;billingState.providerSpend=providerSpend.spend||null;billingState.loyalty=loyalty.loyalty||{rewards:[],events:[],creditBalance:0,offer:null};billingState.referrals=referrals.referrals||{code:null,codeStatus:"",referrals:[],rewardsEarned:0,offer:null};billingState.success=success.success||{progress:[],milestones:[],points:0,completedCount:0,totalCount:0};
  billingState.events=billingState.subscription?(await apiRequest<{events:Array<Record<string,unknown>>}>("/api/billing/subscription/events?subscriptionId="+encodeURIComponent(billingState.subscription.id))).events||[]:[];
   billingState.providerStatus=health.billing?.paddlePesapal||{ready:false,enabled:false,paddle:{configured:false,enabled:false,environment:"sandbox"},pesapal:{configured:false,enabled:false,environment:"sandbox"}};
 }catch(error){billingState.error=error instanceof Error?error.message:"Could not load billing records. Sign in again and retry.";}
 finally{billingState.loading=false;if(state.tab==="billing")render();}
}
async function loadMoreCreditHistory(){
 if(billingState.creditHistoryLoadingMore||!billingState.creditHistoryHasMore)return;
 billingState.creditHistoryLoadingMore=true;render();
 try{
  const offset=billingState.creditHistory.length;
  const result=await apiRequest<{entries:Array<Record<string,unknown>>;hasMore:boolean}>("/api/billing/credits/history?limit=20&offset="+offset);
  const seen=new Set(billingState.creditHistory.map(entry=>String(entry.id||"")));
  billingState.creditHistory=[...billingState.creditHistory,...(result.entries||[]).filter(entry=>!seen.has(String(entry.id||"")))];
  billingState.creditHistoryHasMore=result.hasMore===true;
 }catch(error){
  billingState.error=error instanceof Error?error.message:"Could not load older credit activity.";
 }finally{
  billingState.creditHistoryLoadingMore=false;
  if(state.tab==="billing")render();
 }
}
async function manageBilling(action:string,planCode=""){
 const sub=billingState.subscription;if(!sub)return;
 if(action==="cancel_immediately"&&!confirm("Cancel this subscription immediately? Paid access will stop after the server confirms the request. This does not automatically issue a refund."))return;
 if(action==="cancel_at_period_end"&&!confirm("Schedule cancellation at the end of the current paid period?"))return;
 try{
  const result=await apiRequest<{message?:string}>("/api/billing/subscription/manage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({subscriptionId:sub.id,action,planCode})});
  billingState.message=result.message||"Subscription settings updated.";await loadBillingWorkspace();
 }catch(error){billingState.error=error instanceof Error?error.message:"Subscription update failed.";render();}
}
function financeMinor(value:unknown,currency="UGX"){const n=Number(value||0);return billingMoney(currency==="UGX"||currency==="JPY"||currency==="KRW"?n:n/100,currency);}

function remediationEvidenceList(action:Record<string,any>){
 const evidence=Array.isArray(action.evidence)?action.evidence:[];
 if(!evidence.length)return "";
 return '<div class="remediation-evidence-list">'+evidence.map((item:any)=>'<div class="remediation-evidence-item">'+(item.assetId?'<a href="/api/assets/'+esc(String(item.assetId))+'/file" download>'+esc(String(item.fileName||item.label))+'</a>':'<span>'+esc(String(item.label))+'</span>')+'<small>'+esc(String(item.mediaType||"Legacy metadata"))+' · '+(item.byteSize?Math.ceil(Number(item.byteSize)/1024)+" KB · ":"")+'SHA-256 '+(item.sha256?"server recorded":"unavailable")+' · '+(item.scanStatus==="not_scanned"?"Not malware-scanned":"")+'</small></div>').join("")+'</div>';
}
function remediationEvidenceDownloads(action:Record<string,any>){
 const downloads=Array.isArray(action.evidenceDownloads)?action.evidenceDownloads:[];
 if(!downloads.length)return "";
 return '<details class="remediation-download-history"><summary>Evidence access history · '+downloads.length+(downloads.length===25?"+":"")+'</summary><ol>'+downloads.map((item:any)=>'<li><b>File accessed</b><span>'+esc(new Date(String(item.at)).toLocaleString())+' · Account '+esc(String(item.actorId||"").slice(0,8))+'</span><p>'+esc(String(item.details?.label||"Evidence"))+' · SHA-256 '+(item.details?.sha256?"recorded":"unavailable")+'</p></li>').join("")+'</ol><small>Records are generated after a successful authenticated file response. Latest 25 events are shown.</small></details>';
}
function remediationOwnerLabel(action:Record<string,any>){
 if(!action.ownerId)return "Unassigned";
 if(!action.projectId)return "You";
 if(financeState.projectMembers?.owner?.id===action.ownerId)return "Project owner";
 const member=financeState.projectMembers?.members?.find((item:any)=>item.id===action.ownerId);
 return member?.email||"Assigned project member";
}
function remediationAssignmentPanel(action:Record<string,any>){
 const project=financeState.projects.find((item:any)=>String(item.id)===String(action.projectId));
 if(!project||project.access_role!=="owner")return "";
 const memberState=financeState.projectMembers||{owner:null,members:[]};
 const ownerChoices=[...(memberState.owner?.id?[{id:memberState.owner.id,email:"Project owner",role:"owner"}]:[]),...memberState.members.filter((item:any)=>item.role==="editor")];
 const reviewerChoices=[...(memberState.owner?.id?[{id:memberState.owner.id,email:"Project owner",role:"owner"}]:[]),...memberState.members.filter((item:any)=>item.role==="reviewer")].filter((item:any)=>item.id!==action.ownerId);
 const ownerOptions=ownerChoices.map((item:any)=>'<option value="'+esc(String(item.id))+'"'+(item.id===action.ownerId?" selected":"")+'>'+esc(String(item.email)+" · "+item.role)+'</option>').join("");
 const reviewerOptions=reviewerChoices.map((item:any)=>'<option value="'+esc(String(item.id))+'"'+(item.id===action.reviewerId?" selected":"")+'>'+esc(String(item.email)+" · "+item.role)+'</option>').join("");
 return '<details class="remediation-assignment"><summary>Manage owner, reviewer & action plan</summary><form data-remediation-assignment-form data-remediation-id="'+esc(String(action.id))+'"><input type="hidden" name="expectedRevision" value="'+Number(action.revision||0)+'"><label>Accountable owner<select name="ownerId" required><option value="">Select an owner…</option>'+ownerOptions+'</select></label><label>Independent reviewer<select name="reviewerId" required><option value="">Select a reviewer…</option>'+reviewerOptions+'</select></label><label>Due date<input name="dueAt" type="date" required value="'+esc(String(action.dueAt||"").slice(0,10))+'"></label><label>Action plan<textarea name="actionPlan" rows="3" maxlength="4000" required>'+esc(String(action.actionPlan||""))+'</textarea></label><button class="secondary" type="submit">Save assignment & plan</button><small>Only project owners can change assignments. The API rechecks project membership and reviewer independence.</small></form></details>';
}
function remediationAssurancePanel(){
 const a=financeState.assurance;
 if(!a||a.loadError)return '<section class="reviewer-inbox assurance-inbox"><div class="reviewer-inbox-head"><div><div class="eyebrow">PORTFOLIO ASSURANCE · BATCH 57</div><h3>Executive control exposure</h3><p>'+(a?.loadError?esc(String(a.loadError)):"Assurance summary is unavailable. Refresh protected financial intelligence to retry.")+'</p></div></div></section>';
 const t=a.totals||{},coverage=a.coverage||{},projects=Array.isArray(a.byProject)?a.byProject:[],items=Array.isArray(a.priorityItems)?a.priorityItems:[];
 const metric=(label:string,value:unknown,detail:string)=>'<div class="assurance-metric"><small>'+label+'</small><b>'+esc(String(value??"—"))+'</b><span>'+detail+'</span></div>';
 return '<section class="reviewer-inbox assurance-inbox"><div class="reviewer-inbox-head"><div><div class="eyebrow">PORTFOLIO ASSURANCE · BATCH 57</div><h3>Executive control exposure</h3><p>Server-calculated view across currently accessible, non-archived projects and your personal register. No cross-project records outside your access scope are included.</p></div><span class="governance-generated">Updated '+esc(new Date(String(a.generatedAt)).toLocaleString())+'</span><button class="secondary" data-assurance-report-export>Download verified report ↓</button></div><div class="assurance-metrics">'+metric("Open actions",t.open,"Not independently verified")+metric("Critical open",t.criticalOpen,"Highest severity")+metric("Overdue",t.overdue,"Past server deadline")+metric("Awaiting review",t.pendingReview,"Independent review queue")+metric("Evidence coverage",coverage.evidenceCoveragePct===null?"—":coverage.evidenceCoveragePct+"%","Actions with evidence metadata")+metric("Missing reviewer",t.missingReviewer,"Open actions without reviewer")+'</div><div class="assurance-split"><div><h4>Project exposure</h4>'+(projects.length?'<div class="assurance-project-list">'+projects.map((p:any)=>'<button type="button" class="assurance-project" data-remediation-project-open="'+esc(p.projectId==="personal"?"":String(p.projectId))+'"><span><b>'+esc(String(p.projectName))+'</b><small>'+Number(p.total||0)+' actions · '+Number(p.open||0)+' open</small></span><span class="assurance-project-risk"><b>'+Number(p.highPriority||0)+'</b><small>High / critical</small><b>'+Number(p.overdue||0)+'</b><small>Overdue</small></span></button>').join("")+'</div>':'<div class="empty">No remediation projects in the current access scope.</div>')+'</div><div><h4>Priority attention</h4>'+(items.length?'<div class="assurance-priority-list">'+items.slice(0,8).map((x:any)=>'<article class="assurance-priority"><div><span class="remediation-severity '+esc(String(x.severity))+'">'+esc(String(x.severity).toUpperCase())+'</span><b>'+esc(String(x.title))+'</b><small>'+esc(String(x.projectName))+' · '+esc(String(x.status).replaceAll("_"," "))+'</small></div><div><small>Due '+esc(new Date(String(x.dueAt)).toLocaleDateString())+'</small><button type="button" class="quiet" data-remediation-project-open="'+esc(String(x.projectId||""))+'">Open register →</button></div></article>').join("")+'</div>':'<div class="empty">No open remediation actions in the current access scope.</div>')+'</div></div><p class="reviewer-inbox-footnote">Evidence coverage means at least one evidence metadata record is attached; it does not mean the file was malware-scanned, independently validated or judged sufficient. This view does not calculate a fraud score, monetary loss estimate or composite control-effectiveness rating. Archived projects are excluded.</p></section>';
}
function remediationReviewerPerformance(){
 const data=financeState.reviewerPerformance;
 if(!data||data.loadError)return '<section class="reviewer-inbox reviewer-performance"><div class="reviewer-inbox-head"><div><div class="eyebrow">REVIEW OPERATIONS · BATCH 59</div><h3>Reviewer performance</h3><p>'+esc(String(data?.loadError||"Reviewer analytics are unavailable."))+'</p></div></div></section>';
 const t=data.totals||{},reviewers=Array.isArray(data.reviewers)?data.reviewers:[],projects=Array.isArray(data.byProject)?data.byProject:[];
 const fmt=(v:unknown)=>v===null||v===undefined?"—":Number(v).toFixed(1)+" h";
 const metric=(label:string,value:unknown,detail:string)=>'<div class="assurance-metric"><small>'+label+'</small><b>'+esc(String(value??"—"))+'</b><span>'+detail+'</span></div>';
 return '<section class="reviewer-inbox reviewer-performance"><div class="reviewer-inbox-head"><div><div class="eyebrow">REVIEW OPERATIONS · BATCH 59</div><h3>Reviewer workload & turnaround</h3><p>Measured from actual submission and verification history in projects you can access. Reviewer identities are shown as opaque account references.</p></div><span class="governance-generated">Updated '+esc(new Date(String(data.generatedAt)).toLocaleString())+'</span></div><div class="assurance-metrics">'+metric("Assigned",t.assigned,"Actions with a reviewer") +metric("Awaiting review",t.awaitingReview,"Current review queue")+metric("Action deadline overdue",t.actionDeadlineOverdueAwaiting,"Awaiting review past action deadline")+metric("Verified by assigned reviewer",t.verifiedByAssignedReviewer,"Recorded reviewer decisions")+metric("Measured reviews",t.measuredReviews,"Valid completed intervals")+metric("Portfolio median",fmt(t.portfolioMedianTurnaroundHours),"Calendar hours · completed reviews")+'</div><h4>Reviewer workload</h4>'+(reviewers.length?'<div class="reviewer-performance-table"><table><thead><tr><th>Reviewer reference</th><th>Assigned</th><th>Awaiting</th><th>Overdue action deadline</th><th>Verified</th><th>Median turnaround</th><th>Current queue age</th></tr></thead><tbody>'+reviewers.map((r:any)=>'<tr><td><code>'+esc(String(r.reviewerId))+'</code></td><td>'+Number(r.assigned||0)+'</td><td>'+Number(r.awaitingReview||0)+'</td><td>'+Number(r.actionDeadlineOverdueAwaiting||0)+'</td><td>'+Number(r.verifiedByReviewer||0)+'</td><td>'+esc(fmt(r.medianTurnaroundHours))+'</td><td>'+esc(fmt(r.medianCurrentPendingAgeHours))+'</td></tr>').join("")+'</tbody></table></div>':'<div class="governance-empty">No reviewer assignments exist in the accessible project scope.</div>')+'<h4>Project review queue</h4>'+(projects.length?'<div class="reviewer-performance-projects">'+projects.map((p:any)=>'<div><b>'+esc(String(p.projectName))+'</b><span>'+Number(p.awaitingReview||0)+' awaiting · '+Number(p.actionDeadlineOverdueAwaiting||0)+' past action deadline · '+Number(p.verifiedByReviewer||0)+' verified</span></div>').join("")+'</div>':'<div class="governance-empty">No project review queue data.</div>')+'<p class="reviewer-inbox-footnote">Turnaround is elapsed calendar time from the latest submission to review preceding a verification by the assigned reviewer. Current queue age starts at the latest submission. A past-due action deadline is not evidence of a missed reviewer SLA. No contractual SLA target or business-hours calendar is configured; this view does not trigger reassignment or notifications.</p></section>';
}
function remediationReviewerInbox(){
 const inbox=financeState.reviewInbox||{actions:[],counts:{total:0},policy:{dueSoonHours:72}};
 const actions=Array.isArray(inbox.actions)?inbox.actions:[];
 const count=(key:string)=>Number(inbox.counts?.[key]||0);
 const labels:Record<string,string>={overdue:"Overdue",due_soon:"Due within 72h",on_track:"On track",completed:"Completed",unknown:"Due date unknown"};
 return '<section class="reviewer-inbox"><div class="reviewer-inbox-head"><div><div class="eyebrow">INDEPENDENT REVIEW · BATCH 55</div><h3>My reviewer inbox</h3><p>Only actions assigned to your reviewer account in projects you can currently access.</p></div><button class="secondary" data-remediation-review-refresh>↻ Refresh inbox</button></div><div class="reviewer-inbox-stats"><span><b>'+count("awaitingReview")+'</b> Awaiting review</span><span><b>'+count("overdue")+'</b> Overdue</span><span><b>'+count("dueSoon")+'</b> Due soon</span><span><b>'+count("onTrack")+'</b> On track</span></div>'+(actions.length?'<div class="reviewer-inbox-list">'+actions.map((a:any)=>'<article class="reviewer-inbox-item"><div><span class="control-status '+esc(String(a.status))+'">'+esc(String(a.status).replaceAll("_"," "))+'</span> <span class="sla-state '+esc(String(a.slaState||"unknown"))+'">'+esc(labels[a.slaState]||"Unknown")+'</span><h4>'+esc(String(a.title))+'</h4><p>'+esc(String(a.controlId))+' · '+esc(String(a.severity).toUpperCase())+' · Due '+esc(new Date(String(a.dueAt)).toLocaleDateString())+'</p><div class="reviewer-inbox-evidence">'+(a.evidence||[]).map((e:any)=>e.assetId?'<a href="/api/assets/'+esc(String(e.assetId))+'/file" target="_blank" rel="noopener">'+esc(String(e.fileName||e.label))+'</a>':"").join("")+'</div></div><div class="reviewer-inbox-actions"><button class="secondary" data-remediation-project-open="'+esc(String(a.projectId||""))+'">Open register</button>'+(a.status==="pending_review"?'<button class="primary" data-remediation-transition="verified" data-remediation-id="'+esc(String(a.id))+'">Verify after review</button>':"")+'</div></article>').join("")+'</div>':'<div class="governance-empty">'+(count("total")?"No matching reviewer actions.":"No actions are currently assigned to you as an independent reviewer.")+'</div>')+'<small class="reviewer-inbox-footnote">SLA is calculated from the server due date: overdue after the deadline; due soon within '+Number(inbox.policy?.dueSoonHours||72)+' hours. Escalation is visibility-only in this batch; no automatic reassignment or notifications are sent.</small></section>';
}
function remediationPanel(governance:GovernanceAssessment){
 const actions=financeState.remediations||[],projects=financeState.projects||[],known=new Set(actions.map(a=>String(a.findingId)));
 const candidates=governance.findings.filter(f=>!known.has(f.id)&&!["evidence_gap","not_assessed"].includes(f.status));
 const open=actions.filter(a=>a.status!=="verified"),overdue=open.filter(a=>Date.parse(String(a.dueAt))<Date.now());
 const today=new Date().toISOString().slice(0,10),due=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
 return (financeState.remediationLoadError?'<div class="notice warning">Remediation register unavailable: '+esc(financeState.remediationLoadError)+'</div>':"")+'<section class="panel remediation-workbench"><div class="governance-heading"><div><div class="eyebrow">PERSISTENT CONTROL REMEDIATION · BATCH 53</div><h2>Remediation operations</h2><p>Turn governance findings into accountable actions with independent ownership, due dates, managed evidence files and review history.</p></div><div class="actions"><button class="secondary" data-remediation-refresh>↻ Refresh</button><button class="secondary" data-remediation-export>Export JSON ↓</button></div><form data-remediation-project-form class="remediation-project-form"><label>Shared project register<select name="projectId"><option value="">Personal register</option>'+projects.map((p:any)=>'<option value="'+esc(String(p.id))+'"'+(p.id===financeState.remediationProjectId?" selected":"")+'>'+esc(String(p.name))+' · '+esc(String(p.access_role))+'</option>').join("")+'</select></label><button class="secondary" type="submit">Open register</button></form></div>'+remediationReviewerPerformance()+remediationReviewerInbox()+remediationAssurancePanel()+'<div class="governance-overview"><div class="governance-stat"><small>Total actions</small><b>'+actions.length+'</b><span>Persisted</span></div><div class="governance-stat"><small>Open</small><b>'+open.length+'</b><span>Not verified</span></div><div class="governance-stat"><small>Overdue</small><b>'+overdue.length+'</b><span>Past due</span></div><div class="governance-stat"><small>Awaiting review</small><b>'+actions.filter(a=>a.status==="pending_review").length+'</b><span>Evidence submitted</span></div></div><div class="governance-section-title"><div><h3>Action register</h3><p>All actions and transitions are stored server-side.</p></div></div>'+(actions.length?'<div class="remediation-list">'+actions.map(a=>'<article class="remediation-card"><div class="remediation-card-head"><div><span class="control-status '+esc(String(a.status))+'">'+esc(String(a.status).replaceAll("_"," "))+'</span><small>'+esc(String(a.controlId))+' · '+esc(String(a.findingId))+'</small></div><b class="remediation-severity '+esc(String(a.severity))+'">'+esc(String(a.severity).toUpperCase())+'</b></div><h4>'+esc(String(a.title))+'</h4><p>'+esc(String(a.actionPlan||"No action plan recorded."))+'</p>'+remediationAssignmentPanel(a)+'<div class="remediation-meta"><span>Owner: '+esc(remediationOwnerLabel(a))+'</span><span>Due '+esc(new Date(String(a.dueAt)).toLocaleDateString())+'</span><span>'+(a.evidence||[]).length+' evidence</span></div>'+remediationEvidenceList(a)+remediationEvidenceDownloads(a)+(a.status==="open"||a.status==="reopened"?'<button class="secondary" data-remediation-transition="in_progress" data-remediation-id="'+esc(String(a.id))+'">Start action →</button>':"")+(a.status==="in_progress"&&(a.evidence||[]).length?'<button class="secondary" data-remediation-transition="pending_review" data-remediation-id="'+esc(String(a.id))+'">Submit for review →</button>':a.status==="in_progress"?'<div class="remediation-review-note">Add at least one evidence item before requesting review.</div>':"")+(a.status==="pending_review"?'<div class="remediation-review-note">Awaiting an independent project reviewer. Personal records cannot be self-verified.</div>'+(a.projectId&&a.reviewerId?'<details class="remediation-review-form"><summary>Request changes</summary><form data-remediation-return-form data-remediation-id="'+esc(String(a.id))+'"><label>Review note<textarea name="note" rows="3" minlength="8" maxlength="1000" required placeholder="Explain what must change before approval"></textarea></label><button class="secondary" type="submit">Return to owner →</button></form></details>':""):"")+(a.status!=="verified"?'<details class="remediation-evidence"><summary>Attach evidence file</summary><form class="remediation-evidence-form" data-remediation-evidence-form data-remediation-id="'+esc(String(a.id))+'" data-remediation-project-id="'+esc(String(a.projectId||""))+'"><label>Evidence label<input name="label" required maxlength="180" placeholder="e.g. Signed bank reconciliation"></label><div class="form-grid"><label>Type<select name="kind"><option value="workpaper">Workpaper</option><option value="source">Source record</option><option value="approval">Approval</option><option value="test">Control test</option><option value="other">Other</option></select></label><label>Captured date<input name="capturedAt" type="date" required value="'+today+'"></label></div><label>Evidence file<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" required></label><button class="secondary" type="submit">Upload and attach evidence</button><small>PDF, PNG or JPEG · maximum 10 MB. SHA-256 is calculated from uploaded bytes. Malware scanning is not configured; upload trusted files only.</small></form></details>':"")+'<div class="remediation-audit-export"><button class="secondary" data-remediation-audit-export="'+esc(String(a.id))+'">Download integrity-checked audit export ↓</button><small>Includes action, evidence metadata, review history and recorded audit events.</small></div><details class="remediation-history"><summary>History · '+(a.history||[]).length+'</summary><ol>'+((a.history||[]).slice().reverse().map((h:any)=>'<li><b>'+esc(String(h.event||"event").replaceAll("_"," "))+'</b><span>'+esc(new Date(String(h.at)).toLocaleString())+'</span><p>'+esc(String(h.note||""))+'</p></li>').join("")||'<li>No history.</li>')+'</ol></details></article>').join("")+'</div>':'<div class="governance-empty">No actions yet. Convert an actionable finding below to begin.</div>')+'<div class="governance-section-title"><div><h3>Create from a governance finding</h3><p>Confirm the action plan and deadline before saving.</p></div></div>'+(candidates.length?'<form id="finance-remediation-create-form" class="remediation-create-form"><label>Finding<select name="findingId" required><option value="">Select a finding…</option>'+candidates.map(f=>'<option value="'+esc(f.id)+'" data-control-id="'+esc(f.controlId)+'" data-title="'+esc(f.title)+'" data-severity="'+esc(f.severity)+'">'+esc(f.severity.toUpperCase()+' · '+f.title)+'</option>').join("")+'</select></label><label>Action plan<textarea name="actionPlan" rows="3" maxlength="4000" required></textarea></label><label>Due date<input name="dueAt" type="date" value="'+due+'" required></label><button class="primary" type="submit">Create remediation action →</button></form>':'<div class="governance-empty">No unregistered actionable findings are available.</div>')+'<p class="governance-footnote">Personal actions belong to the authenticated creator. Evidence SHA-256 is calculated server-side; malware scanning is not configured and durable retention depends on verified persistent storage. No payments, journals, subscriptions or access entitlements are changed.</p></section>';
}
function invoiceBackedAllowancePanel():string{
 const result=financeState.invoiceAllowanceSimulation;
 const evidence=result?.costEvidenceSummary||{};
 const assumptions=result?.assumptions||{};
 const bpsLabel=(value:any)=>Number.isSafeInteger(value)?(Number(value)/100).toFixed(2)+"%":"—";
 const plans=Array.isArray(result?.simulation?.plans)?result.simulation.plans:[];
 const rows=plans.map((plan:any)=>'<tr><td><b>'+esc(String(plan.name||plan.planCode))+'</b><small>'+esc(String(plan.planCode||''))+'</small></td><td>'+esc(financeMinor(plan.monthlyPriceMinor,plan.currency||'USD'))+'</td><td><b>'+(Number.isSafeInteger(plan.estimatedIncludedCredits)?Number(plan.estimatedIncludedCredits).toLocaleString():'Blocked — no verified sample')+'</b></td><td>'+esc(String(plan.allowanceStatus||'awaiting_evidence').replaceAll('_',' '))+'</td><td>Not publishable</td></tr>').join('');
 const evidencePanel=result?'<div class="billing-metrics"><div><small>Evidence status</small><b>'+esc(String(evidence.status||'unknown').replaceAll('_',' '))+'</b></div><div><small>Verified jobs</small><b>'+Number(evidence.sampleJobs||0).toLocaleString()+'</b></div><div><small>Settled platform credits</small><b>'+Number(evidence.sampleCredits||0).toLocaleString()+'</b></div><div><small>Invoice-backed provider cost</small><b>'+esc(evidence.totalProviderCostMinor==null?'—':financeMinor(evidence.totalProviderCostMinor,'USD'))+'</b></div><div><small>Cost per platform credit</small><b>'+esc(evidence.providerCostPerCustomerCreditMinor==null?'—':financeMinor(evidence.providerCostPerCustomerCreditMinor,'USD'))+'</b></div><div><small>Excluded jobs</small><b>'+esc(evidence.excludedJobs==null?'—':String(evidence.excludedJobs))+'</b></div></div><p class="muted">Applied scenario assumptions · margin '+bpsLabel(assumptions.targetGrossMarginBps)+' · payment fee '+bpsLabel(assumptions.paymentFeeBps)+' · VAT on payment fee '+bpsLabel(assumptions.paymentFeeVatBps)+' · refund reserve '+bpsLabel(assumptions.refundReserveBps)+' · fixed payment fee '+esc(assumptions.fixedPaymentFeeMinor==null?"—":financeMinor(assumptions.fixedPaymentFeeMinor,"USD"))+' · support reserve '+esc(assumptions.supportReserveMinor==null?"—":financeMinor(assumptions.supportReserveMinor,"USD"))+' · infrastructure reserve '+esc(assumptions.infrastructureReserveMinor==null?"—":financeMinor(assumptions.infrastructureReserveMinor,"USD"))+'</p><div class="table-wrap"><table><thead><tr><th>Plan</th><th>Monthly price</th><th>Scenario allowance</th><th>Evidence status</th><th>Publication</th></tr></thead><tbody>'+rows+'</tbody></table></div><p class="muted">Evidence method '+esc(String(evidence.rateCardVersion||'not established'))+' · reporting period '+esc(String(evidence.periodMonth||'—'))+' · minimum verified jobs '+Number(evidence.minimumSampleJobs||5)+'.</p>':'<div class="empty">No invoice-backed scenario has been run. Allowances remain blocked until the server finds at least five complete, invoice-attributed, settled jobs.</div>';
 const limitations=Array.isArray(result?.simulation?.limitations)?result.simulation.limitations:[];
 return '<section class="panel credit-pricing-panel credit-invoice-evidence"><div class="eyebrow">INVOICE-BACKED UNIT ECONOMICS · BATCH 268</div><h2>Measured subscription allowance simulator</h2><p>Reads reconciled invoice attribution and settled customer-credit reservations on the server. Browser-supplied costs and evidence are rejected. This is a historical scenario only; it cannot publish plan allowances or change customer entitlements.</p><div class="form-grid"><label>Reporting month · first day<input id="finance-evidence-period" type="date" value="'+esc(financeState.invoiceAllowancePeriod)+'"></label><label>Target contribution margin · basis points<input id="finance-evidence-margin" type="number" min="0" max="9500" step="1" value="7000"></label><label>Payment fee · basis points<input id="finance-evidence-payment-fee" type="number" min="0" max="10000" step="1" value="350"></label><label>VAT on payment fee · basis points<input id="finance-evidence-fee-vat" type="number" min="0" max="3000" step="1" placeholder="Enter verified assumption"></label><label>Fixed payment fee · USD cents<input id="finance-evidence-fixed-fee" type="number" min="0" step="1" value="30"></label><label>Refund reserve · basis points<input id="finance-evidence-refund" type="number" min="0" max="10000" step="1" value="200"></label><label>Support reserve · USD cents<input id="finance-evidence-support" type="number" min="0" step="1" value="20"></label><label>Infrastructure reserve · USD cents<input id="finance-evidence-infra" type="number" min="0" step="1" value="30"></label></div><button class="primary" data-finance-invoice-allowance>Calculate from verified invoice evidence</button>'+evidencePanel+(limitations.length?'<ul class="governance-limitations">'+limitations.map((x:string)=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'')+'<p class="governance-footnote">At least five complete jobs are required. Every included usage event must have exactly one immutable invoice attribution in USD, and every job must have exactly one settled customer-credit reservation. Truncated samples, failed jobs, duplicate links, non-USD records and ambiguous reservations are excluded. All allowances remain unpublished pending separate finance and product approval.</p></section>';
}
function financeWorkspace(){
 if(!financialGovernanceModule){
  if(!financialGovernanceLoading&&!financialGovernanceLoadError){
   financialGovernanceLoading=true;
   void import("./financial-governance").then(module=>{
    financialGovernanceModule=module;financialGovernanceLoading=false;render();
   }).catch(()=>{
    financialGovernanceLoading=false;financialGovernanceLoadError=true;render();
   });
  }
  return '<section class="panel"><div class="eyebrow">FINANCIAL INTELLIGENCE</div><h2>'+(financialGovernanceLoadError?'Financial governance could not be loaded':'Loading financial governance…')+'</h2><p>'+(financialGovernanceLoadError?'The financial workspace is temporarily unavailable. Retry the module load or refresh the application.':'Loading the protected financial governance workspace on demand.')+'</p>'+(financialGovernanceLoadError?'<button class="secondary" data-finance-governance-retry>Retry loading</button>':'')+'</section>';
 }
 const d=financeState.data||{};
 const governance=financialGovernanceModule.buildFinancialGovernanceAssessment({commandCentre:d,liquidityAlerts:financeState.liquidityAlerts,marginAlerts:financeState.marginAlerts,cashflowReconciliation:financeState.cashflowReconciliation,disputes:financeState.disputes,auditVerification:financeState.auditVerification,auditEvents:financeState.auditEvents,closeWorkflow:financeState.closeWorkflow,scenarioSnapshots:financeState.scenarioSnapshots});
 const currencies=Array.isArray(d.byCurrency)?d.byCurrency:[];
 const tiers=Array.isArray(d.tiers)?d.tiers:[];
 const customers=Array.isArray(d.customerProfiles)?d.customerProfiles:[];
 const risks=Array.isArray(d.riskIndicators)?d.riskIndicators:[];
 const recovery=d.failedPaymentRecovery||{},refunds=d.refunds||{},chargebacks=d.chargebacks||{};
 const refundQueue=Array.isArray(d.refundQueue)?d.refundQueue:[],failedQueue=Array.isArray(d.failedPaymentQueue)?d.failedPaymentQueue:[],exceptions=Array.isArray(d.reconciliationExceptions)?d.reconciliationExceptions:[],disputeData=financeState.disputes||{},disputes=Array.isArray(disputeData.cases)?disputeData.cases:[],disputeEvidence=Array.isArray(disputeData.evidence)?disputeData.evidence:[],deadlines=disputeData.deadlines||{};
 const successData=financeState.customerSuccess||{},successCustomers=Array.isArray(successData.customers)?successData.customers:[],growthData=financeState.growth||{},growthCohorts=Array.isArray(growthData.cohorts)?growthData.cohorts:[],renewalWatchlist=Array.isArray(growthData.renewalWatchlist)?growthData.renewalWatchlist:[],cancellationReasons=Array.isArray(growthData.cancellationReasons)?growthData.cancellationReasons:[],growthExperiments=Array.isArray(growthData.experiments)?growthData.experiments:[],interventionSummary=growthData.interventions||{};const forecastData=financeState.forecast||{},forecastCurrencies=Array.isArray(forecastData.currencies)?forecastData.currencies:[],forecastLimitations=Array.isArray(forecastData.limitations)?forecastData.limitations:[];const cashflowForecastData=financeState.cashflowForecast||{},cashflowReconciliationData=financeState.cashflowReconciliation||{},cashflowReconciliationRows=Array.isArray(cashflowReconciliationData.items)?cashflowReconciliationData.items:[],cashflowReconciliationCurrencies=Array.isArray(cashflowReconciliationData.currencies)?cashflowReconciliationData.currencies:[],liquidityGuardrailsData=financeState.liquidityGuardrails||{},liquidityPolicyRows=Array.isArray(liquidityGuardrailsData.policies)?liquidityGuardrailsData.policies:[],liquidityScenarioRows=Array.isArray(liquidityGuardrailsData.scenarios)?liquidityGuardrailsData.scenarios:[],liquidityAlertData=financeState.liquidityAlerts||{},liquidityAlertRows=Array.isArray(liquidityAlertData.alerts)?liquidityAlertData.alerts:[],liquidityStressData=financeState.liquidityStress||{},liquidityStressScenarios=Array.isArray(liquidityStressData.scenarios)?liquidityStressData.scenarios:[],liquidityStressRuns=Array.isArray(liquidityStressData.runs)?liquidityStressData.runs:[],liquidityContingencyOptions=Array.isArray(liquidityStressData.contingencyOptions)?liquidityStressData.contingencyOptions:[],cashflowScenarioRows=Array.isArray(cashflowForecastData.scenarios)?cashflowForecastData.scenarios:[],cashflowItemRows=Array.isArray(cashflowForecastData.items)?cashflowForecastData.items:[],cashflowPositionRows=Array.isArray(cashflowForecastData.positions)?cashflowForecastData.positions:[],cashflowLimitations=Array.isArray(cashflowForecastData.limitations)?cashflowForecastData.limitations:[];const revenueMovementData=financeState.revenueMovement||{},revenueMovementComparison=revenueMovementData.comparison||{},revenueMovementRows=Array.isArray(revenueMovementData.movement)?revenueMovementData.movement:[],revenueCohortCurveRows=Array.isArray(revenueMovementData.cohorts)?revenueMovementData.cohorts:[],revenueMovementLimitations=Array.isArray(revenueMovementData.limitations)?revenueMovementData.limitations:[];const revenueData=financeState.revenue||{},retentionRows=Array.isArray(revenueData.retention)?revenueData.retention:[],acquisitionRows=Array.isArray(revenueData.acquisition)?revenueData.acquisition:[],forecastAccuracyRows=Array.isArray(revenueData.forecastAccuracy)?revenueData.forecastAccuracy:[],revenueLimitations=Array.isArray(revenueData.limitations)?revenueData.limitations:[];const subscriptionEconomics=financeState.subscriptionEconomics||{},subscriptionEconomicsRows=Array.isArray(subscriptionEconomics.customers)?subscriptionEconomics.customers:[],subscriptionEconomicsCurrencies=Array.isArray(subscriptionEconomics.byCurrency)?subscriptionEconomics.byCurrency:[],subscriptionEconomicsLimitations=Array.isArray(subscriptionEconomics.limitations)?subscriptionEconomics.limitations:[];const profitabilityData=financeState.profitability||{},profitabilityCurrencies=Array.isArray(profitabilityData.byCurrency)?profitabilityData.byCurrency:[],profitabilityCustomers=Array.isArray(profitabilityData.customers)?profitabilityData.customers:[],sharedCostRows=Array.isArray(profitabilityData.sharedCosts)?profitabilityData.sharedCosts:[],profitabilityLimitations=Array.isArray(profitabilityData.limitations)?profitabilityData.limitations:[];const marginAlertData=financeState.marginAlerts||{},marginAlertRows=Array.isArray(marginAlertData.alerts)?marginAlertData.alerts:[];const trendData=financeState.profitabilityTrends||{},profitabilityTrendRows=Array.isArray(trendData.periods)?trendData.periods:[];const allocationData=financeState.sharedCostAllocations||{},allocationPolicies=Array.isArray(allocationData.policies)?allocationData.policies:[],allocationBatches=Array.isArray(allocationData.batches)?allocationData.batches:[],allocationCustomers=Array.isArray(allocationData.customers)?allocationData.customers:[];const profitabilityTrendCustomerRows=Array.isArray(trendData.customers)?trendData.customers:[];const lifetimeAcquisitionData=financeState.lifetimeAcquisition||{},lifetimeCurrencyRows=Array.isArray(lifetimeAcquisitionData.byCurrency)?lifetimeAcquisitionData.byCurrency:[],lifetimeChannelRows=Array.isArray(lifetimeAcquisitionData.channels)?lifetimeAcquisitionData.channels:[],lifetimeCampaignRows=Array.isArray(lifetimeAcquisitionData.campaigns)?lifetimeAcquisitionData.campaigns:[],lifetimeCustomerRows=Array.isArray(lifetimeAcquisitionData.customers)?lifetimeAcquisitionData.customers:[],lifetimeLimitations=Array.isArray(lifetimeAcquisitionData.limitations)?lifetimeAcquisitionData.limitations:[];
 const table=(headers:string[],rows:string)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join("")+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
 return header("EXECUTIVE VISUALS · FINANCIAL OPERATIONS","Financial command centre","Live financial intelligence from verified payment, refund, subscription and settlement records. Currency totals remain separated; MRR/ARR are run-rate metrics, not cash collected.",'<button class="secondary" data-finance-refresh>↻ Refresh intelligence</button>')+

 '<section class="panel executive-intelligence"><div class="eyebrow">EXECUTIVE INTELLIGENCE · BATCH 47</div><div class="executive-heading"><div><h2>Boardroom brief & decision intelligence</h2><p>Generate a concise, evidence-linked management brief from the financial records already loaded in this workspace. Currency totals stay separate; missing sources are shown as gaps, never as zero.</p></div><div class="actions"><button class="primary" data-finance-executive-generate>Generate executive brief</button>'+(financeState.executiveBrief?'<button class="secondary" data-finance-executive-export>Export evidence JSON</button><button class="secondary" data-finance-executive-print>Print / save PDF</button>':'')+'</div></div>'+(financeState.executiveBrief?'<div class="executive-report" id="finance-executive-report"><div class="executive-report-top"><div><span>EXECUTIVE VISUALS · CONFIDENTIAL DRAFT</span><h3>Financial performance & decision brief</h3><p>Reporting period '+esc(String(financeState.executiveBrief.periodMonth||''))+' · Generated '+esc(new Date(String(financeState.executiveBrief.generatedAt)).toLocaleString())+'</p></div><span class="report-status">DRAFT · REVIEW REQUIRED</span></div><div class="executive-kpis">'+(financeState.executiveBrief.kpis||[]).map((x:any)=>'<div><small>'+esc(String(x.label))+'</small><b>'+esc(String(x.value))+'</b><span>'+esc(String(x.detail))+'</span></div>').join('')+'</div><h4>Executive readout</h4><ul>'+((financeState.executiveBrief.insights||[]) as string[]).map((x:string)=>'<li>'+esc(x)+'</li>').join('')+'</ul><h4>Management attention & decisions</h4><ul>'+((financeState.executiveBrief.decisions||[]) as string[]).map((x:string)=>'<li>'+esc(x)+'</li>').join('')+'</ul><h4>Source coverage & evidence</h4><div class="table-wrap"><table><thead><tr><th>Source domain</th><th>Coverage</th><th>Records</th></tr></thead><tbody>'+(financeState.executiveBrief.sources||[]).map((x:any)=>'<tr><td>'+esc(String(x.label))+'</td><td>'+esc(String(x.status))+'</td><td>'+esc(String(x.records))+'</td></tr>').join('')+'</tbody></table></div><h4>Currency-separated financial performance</h4><div class="table-wrap"><table><thead><tr><th>Currency</th><th>Net collected</th><th>Gross</th><th>Refunds</th><th>MRR · run rate</th><th>ARR · run rate</th><th>Payment success</th></tr></thead><tbody>'+(financeState.executiveBrief.currencyPerformance||[]).map((x:any)=>'<tr><td>'+esc(String(x.currency))+'</td><td>'+esc(financeMinor(x.netRevenueMinor,x.currency))+'</td><td>'+esc(financeMinor(x.grossRevenueMinor,x.currency))+'</td><td>'+esc(financeMinor(x.refundsMinor,x.currency))+'</td><td>'+esc(financeMinor(x.mrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.arrMinor,x.currency))+'</td><td>'+esc(String(x.paymentSuccessRatePct??"—"))+'%</td></tr>').join('')+'</tbody></table></div><p class="muted">Net collected is reported separately from recurring revenue run-rate (MRR/ARR). No cross-currency totals are calculated.</p><h4>Currency-separated source evidence</h4><pre class="code-block">'+esc(JSON.stringify(financeState.executiveBrief.currencyEvidence||[],null,2))+'</pre><h4>Limitations & sign-off</h4><ul>'+((financeState.executiveBrief.limitations||[]) as string[]).map((x:string)=>'<li>'+esc(x)+'</li>').join('')+'</ul><p class="report-footnote">Generated from the records visible to this authenticated finance-admin session. This draft is not an audited financial statement, a board-approved pack, an accounting journal or an authorization to act. Verify underlying source documents, reporting cut-offs, accounting policies and materiality before circulation.</p></div>':'<div class="executive-empty"><div class="executive-orb">✦</div><b>Your boardroom view is ready to assemble</b><span>Generate a concise executive readout using the current protected financial data, with visible gaps, evidence coverage and management attention items.</span></div>')+'</section>'+
 (financeState.error?'<div class="notice warning">'+esc(financeState.error)+'</div>':"")+
 (d.generatedAt?'<div class="muted">Last refreshed '+esc(new Date(String(d.generatedAt)).toLocaleString())+' · auto-refresh every 60 seconds while this workspace is open</div>':"")+
 (financeState.loading?'<div class="panel"><div class="empty">Loading protected financial records…</div></div>':"")+
 '<section class="panel"><div class="eyebrow">PREDICTIVE WORKLOAD ECONOMICS · ADMIN ONLY</div><h2>Preflight cost & pricing estimator</h2><p>Estimate the cost of a planned creative job from an explicit provider rate card. Values are entered in currency minor units; no provider prices are assumed.</p><div class="form-grid"><label>Provider<input id="finance-workload-provider" value="provider-name" maxlength="80"></label><label>Model<input id="finance-workload-model" value="model-name" maxlength="160"></label><label>Currency<input id="finance-workload-currency" value="UGX" maxlength="3"></label><label>Rate-card version<input id="finance-workload-version" value="manual-v1" maxlength="80"></label><label>Workload type<select id="finance-workload-operation"><option value="image">Image generation</option><option value="video">Video generation</option><option value="render">Render compute</option></select></label><label>Planned quantity<input id="finance-workload-quantity" type="number" min="0.000001" step="any" value="1"></label><label>Rate per unit · minor units<input id="finance-workload-rate" type="number" min="0" step="1" value="1000"></label><label>Successful outputs<input id="finance-workload-outputs" type="number" min="1" step="1" value="1"></label><label>Target gross margin · %<input id="finance-workload-margin" type="number" min="10" max="90" step="1" value="60"></label><label>Payment fee · %<input id="finance-workload-fee" type="number" min="0" max="20" step="0.1" value="3"></label></div><button class="primary" data-finance-workload-estimate>Calculate forecast & minimum price</button>'+
 (financeState.workloadEstimate?'<div class="billing-metrics"><div><small>Base estimated cost</small><b>'+esc(financeMinor(financeState.workloadEstimate.costRange?.baseMinor,financeState.workloadEstimate.currency))+'</b></div><div><small>High estimate</small><b>'+esc(financeMinor(financeState.workloadEstimate.costRange?.highMinor,financeState.workloadEstimate.currency))+'</b></div><div><small>Cost per successful output</small><b>'+esc(financeMinor(financeState.workloadEstimate.unitCostMinor,financeState.workloadEstimate.currency))+'</b></div><div><small>Minimum price · target margin</small><b>'+esc(financeMinor(financeState.workloadEstimate.pricing?.minimumPriceMinor,financeState.workloadEstimate.currency))+'</b></div><div><small>High-cost price floor</small><b>'+esc(financeMinor(financeState.workloadEstimate.pricing?.highCostMinimumPriceMinor,financeState.workloadEstimate.currency))+'</b></div></div><p class="muted">Forecast only · rate card '+esc(String(financeState.workloadEstimate.rateCardVersion||""))+' · uncertainty '+Number(financeState.workloadEstimate.assumptions?.uncertaintyBps||0)/100+'%</p>':'<div class="empty">Enter a current provider rate and planned quantity to calculate a preflight estimate.</div>')+
 '<p class="muted">This does not execute a job, call a provider, post a cost or change customer pricing. Taxes, discounts and FX are excluded unless modelled separately.</p></section>'+
 '<section class="panel"><div class="eyebrow">UNIT ECONOMICS · BATCH 284</div><h2>Per-generation cost reconciliation</h2><p>Compare metered generation estimates and provider-reported usage against amounts explicitly matched to imported provider invoices. Customer credits remain usage units, not cash revenue.</p>'+
 (financeState.aiUsageReconciliation?'<div class="billing-metrics"><div><small>Recent usage events</small><b>'+Number(financeState.aiUsageReconciliation.summary.returned||0)+'</b></div><div><small>Invoice-confirmed</small><b>'+Number(financeState.aiUsageReconciliation.summary.invoiceConfirmed||0)+'</b></div><div><small>Estimate only</small><b>'+Number(financeState.aiUsageReconciliation.summary.estimatedOnly||0)+'</b></div><div><small>Unpriced events</small><b>'+Number(financeState.aiUsageReconciliation.summary.unpriced||0)+'</b></div></div>'+
 (financeState.aiUsageReconciliation.events.length?'<div class="table-wrap"><table><thead><tr><th>Generation</th><th>Provider / model</th><th>Estimate / reported</th><th>Invoice-confirmed</th><th>Variance</th><th>Customer credits</th><th>Evidence</th></tr></thead><tbody>'+financeState.aiUsageReconciliation.events.map((x:any)=>'<tr><td>'+esc(String(x.occurredAt||""))+'<small>'+esc(String(x.operation||""))+' · '+esc(String(x.status||""))+'</small><small>'+esc(String(x.jobId||x.operationId||"No job link"))+'</small></td><td>'+esc(String(x.provider||""))+'<small>'+esc(String(x.responseModel||x.requestedModel||""))+'</small></td><td>'+(x.estimateMinor!==null?esc(financeMinor(x.estimateMinor,x.currency))+" estimated":x.providerReportedMinor!==null?esc(financeMinor(x.providerReportedMinor,x.currency))+" reported":"—")+'</td><td>'+(x.invoiceConfirmedMinor!==null?esc(financeMinor(x.invoiceConfirmedMinor,x.invoiceCurrency)):"—")+'</td><td>'+(x.estimateVarianceMinor!==null?esc(financeMinor(x.estimateVarianceMinor,x.currency)):"—")+'</td><td>'+(x.customerCreditsSettled!==null?Number(x.customerCreditsSettled).toLocaleString()+" settled":x.customerCreditReservationState==="reserved"?Number(x.customerCreditsReserved||0).toLocaleString()+" reserved":"—")+'</td><td>'+esc(String(x.invoiceEvidenceStatus||""))+'</td></tr>').join("")+'</tbody></table></div>':'<div class="empty">No AI usage events have been recorded for this reporting window.</div>'):'<div class="empty">Usage reconciliation evidence is currently unavailable.</div>')+
 '<p class="muted">Invoice-confirmed amounts come only from immutable cost-attribution links created after exact invoice reconciliation and explicit posting. Catalog estimates and provider-reported values remain separately labelled. Credit reservations are not revenue recognition.</p></section>'+
 '<section class="panel"><div class="eyebrow">REVENUE ASSURANCE · ADMIN ONLY</div><h2>Financial reconciliation workbench</h2><p>Run an exact-reference, read-only reconciliation preview. Supply source records exported from approved provider statements and the matching internal finance records. No ledger, invoice, payment or subscription is modified.</p><label>Reconciliation input · JSON<textarea id="finance-reconciliation-input" rows="9" placeholder="Paste source record arrays as JSON; see Batch 28 documentation for supported shapes."></textarea></label><button class="primary" data-finance-reconciliation-preview>Run read-only reconciliation</button>'+
 (financeState.reconciliationPreview?'<div class="notice success">Preview completed · '+esc(String(financeState.reconciliationPreview.mode||"read_only_preview"))+' · automatic posting disabled</div><pre class="code-block">'+esc(JSON.stringify(financeState.reconciliationPreview,null,2))+'</pre>':'<div class="empty">No reconciliation preview has been run in this session.</div>')+
 '<p class="muted">Matching uses provider reference, currency, exact minor-unit amount, status and invoice usage metadata. Ambiguous, missing, duplicate and mismatched records remain exceptions for human review.</p></section>'+
 '<section class="panel governance-panel"><div class="eyebrow">FINANCIAL GOVERNANCE · BATCH 48</div><div class="governance-heading"><div><h2>Control room & risk intelligence</h2><p>Rule-based monitoring of loaded finance evidence, exceptions and control coverage. Findings are triage signals for accountable owners—not automated fraud conclusions or a substitute for independent assurance.</p></div><div class="actions"><button class="primary" data-finance-governance-export>Export governance evidence</button><button class="secondary" data-finance-governance-audit-refresh>Refresh audit evidence</button><button class="secondary" data-finance-governance-audit-verify>Verify audit chain</button></div></div><div class="governance-overview"><div class="governance-score"><small>RULE-BASED TRIAGE INDEX</small><b>'+(governance.score===null?"—":governance.score)+'</b><span>'+esc(governance.scoreLabel)+'</span></div><div class="governance-stat"><small>Open findings</small><b>'+governance.summary.open+'</b><span>Loaded evidence only</span></div><div class="governance-stat"><small>Critical findings</small><b>'+governance.summary.critical+'</b><span>Immediate owner review</span></div><div class="governance-stat"><small>Evidence coverage</small><b>'+governance.coverage.available+' / '+governance.coverage.total+'</b><span>Governance control domains</span></div><div class="governance-stat"><small>Evidence gaps</small><b>'+governance.summary.gaps+'</b><span>Not assessed / unavailable</span></div></div><div class="governance-section-title"><div><h3>Priority findings</h3><p>Sorted by severity, with missing source coverage shown separately.</p></div><span class="governance-generated">Assessed '+esc(new Date(governance.generatedAt).toLocaleString())+'</span></div>'+(governance.findings.length?'<div class="governance-findings">'+governance.findings.map(f=>'<article class="governance-finding '+esc(f.severity)+'"><div class="finding-top"><span class="finding-severity">'+esc(f.severity.replaceAll("_"," "))+'</span><span class="finding-id">'+esc(f.id)+'</span></div><h4>'+esc(f.title)+'</h4><p>'+esc(f.rationale)+'</p><div class="finding-meta"><span>'+esc(f.evidence)+'</span><b>'+(f.count?f.count+' record(s)':'No count asserted')+'</b></div><div class="finding-action"><b>Recommended response</b><span>'+esc(f.recommendedAction)+'</span></div></article>').join('')+'</div>':'<div class="governance-empty">No open rule findings were identified in the loaded sources. This does not establish that all controls are effective or that no risk exists.</div>')+'<div class="governance-section-title"><div><h3>Control effectiveness register</h3><p>Source presence is not equivalent to tested operating effectiveness.</p></div></div><div class="table-wrap"><table class="governance-table"><thead><tr><th>Control</th><th>Objective</th><th>Accountable function</th><th>Cadence</th><th>Evidence status</th><th>Findings</th></tr></thead><tbody>'+governance.controls.map(c=>'<tr><td><b>'+esc(c.name)+'</b><small>'+esc(c.id)+'</small></td><td>'+esc(c.objective)+'</td><td>'+esc(c.owner)+'</td><td>'+esc(c.frequency)+'</td><td><span class="control-status '+esc(c.status)+'">'+esc(c.status.replaceAll("_"," "))+'</span><small>'+esc(c.evidence)+'</small></td><td>'+c.findingCount+'</td></tr>').join('')+'</tbody></table></div><div class="governance-section-title"><div><h3>Coverage & assurance limitations</h3><p>Transparent limitations are part of the control report.</p></div></div><ul class="governance-limitations">'+governance.limitations.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><div class="governance-footnote">Generated from the current authenticated finance-admin session. The index is a rule-weighted triage score, not a probability, loss estimate, fraud score or audited control rating. Review findings with the responsible owner and preserve independent evidence before escalation or closure.</div></section>'+
 remediationPanel(governance)+
 '<section class="panel"><div class="eyebrow">PERSISTENT FINANCIAL AUDIT LEDGER · ADMIN ONLY</div><h2>Append-only audit history</h2><p>Record a financial close event with an idempotency key, then inspect and verify the stored SHA-256 chain. Corrections must be new events; existing entries cannot be edited or deleted.</p><label>Audit event · JSON<textarea id="finance-audit-event-input" rows="7" placeholder="Enter event type, idempotency key and payload as JSON"></textarea></label><div class="actions"><button class="primary" data-finance-audit-append>Append audit event</button><button data-finance-audit-refresh>Refresh history</button><button data-finance-audit-verify>Verify chain</button><button data-finance-audit-export>Export audit evidence</button></div>'+
 (financeState.auditVerification?'<div class="notice '+(financeState.auditVerification.valid?"success":"warning")+'">Chain integrity · '+(financeState.auditVerification.valid?"verified":"verification failed")+' · '+Number(financeState.auditVerification.verifiedCount||0)+' records checked</div><p class="muted">Head '+Number(financeState.auditVerification.headSequence||0)+' · '+esc(String(financeState.auditVerification.headHash||""))+'</p><pre class="code-block">'+esc(JSON.stringify(financeState.auditVerification,null,2))+'</pre>':'<div class="empty">No integrity verification has been run.</div>')+
 (financeState.auditEvents?'<p class="muted">Stored events · '+(financeState.auditEvents.events||[]).length+' · current head '+Number(financeState.auditEvents.head?.sequence||0)+'</p><pre class="code-block">'+esc(JSON.stringify(financeState.auditEvents,null,2))+'</pre>':'<div class="empty">Audit history has not been loaded.</div>')+
 '<p class="muted">The database rejects UPDATE and DELETE. The chain detects record changes and broken ordering. A separately retained trusted checkpoint is still required to detect complete historical replacement by a privileged database operator.</p></section>'+
 '<section class="panel"><div class="eyebrow">CONTINUOUS FINANCIAL CLOSE · ADMIN ONLY</div><h2>Close readiness & audit evidence</h2><p>Assess a financial period against its close tasks, independent reviews, reconciliations and evidence references. This is a read-only readiness assessment: it does not lock a period, approve a close or post journals.</p><label>Close assessment input · JSON<textarea id="finance-close-readiness-input" rows="10" placeholder="Paste period, tasks, reconciliations and evidence JSON; see Batch 29 documentation for the schema."></textarea></label><button class="primary" data-finance-close-readiness>Assess close readiness</button>'+
 (financeState.closeReadiness?'<div class="notice '+(financeState.closeReadiness.status==="eligible_for_human_signoff"?"success":"warning")+'">Assessment · '+esc(String(financeState.closeReadiness.status||"blocked").replaceAll("_"," "))+' · human sign-off required · automatic close disabled</div><div class="billing-metrics"><div><small>Tasks complete</small><b>'+Number(financeState.closeReadiness.summary?.completedTasks||0)+' / '+Number(financeState.closeReadiness.summary?.taskCount||0)+'</b></div><div><small>Open reconciliations</small><b>'+Number(financeState.closeReadiness.summary?.openReconciliations||0)+'</b></div><div><small>Evidence items</small><b>'+Number(financeState.closeReadiness.summary?.evidenceCount||0)+'</b></div><div><small>Completion</small><b>'+Number(financeState.closeReadiness.summary?.completionPercent||0)+'%</b></div></div><p class="muted">Evidence manifest SHA-256: '+esc(String(financeState.closeReadiness.evidenceManifestSha256||""))+'</p><pre class="code-block">'+esc(JSON.stringify(financeState.closeReadiness,null,2))+'</pre>':'<div class="empty">No close readiness assessment has been run in this session.</div>')+
 '<p class="muted">Self-approval, missing evidence, overdue tasks, open reconciliations and unresolved control exceptions prevent sign-off eligibility. Evidence hashes are format-checked; source-file bytes are not independently retrieved or verified in this preview.</p></section>'+
 '<section class="panel"><div class="eyebrow">PERSISTENT FINANCIAL CLOSE · BATCHES 32–33</div><h2>Close execution, reconciliations & approvals</h2><p>Create durable periods, assign tasks, record evidence-backed completion, reconcile ledger balances to source statements, submit for independent review and lock only after all required tasks, zero-variance reconciliations and approval stages pass. Each command and its audit event commit in one database transaction.</p><label>Close command · JSON<textarea id="finance-close-command-input" rows="11" placeholder="JSON commands: create_period, assign_task, complete_task, record_reconciliation, submit_for_approval, review_reconciliation, record_approval, lock_period, reopen_period."></textarea></label><div class="actions"><button class="primary" data-finance-close-command>Execute audited close command</button><button data-finance-close-refresh>Refresh close workflow</button></div>'+
 (financeState.closeWorkflow?'<div class="billing-metrics"><div><small>Periods</small><b>'+(financeState.closeWorkflow.periods||[]).length+'</b></div><div><small>Open tasks</small><b>'+(financeState.closeWorkflow.tasks||[]).filter((x:Record<string,unknown>)=>x.status==="pending").length+'</b></div><div><small>Pending approvals</small><b>'+(financeState.closeWorkflow.approvals||[]).filter((x:Record<string,unknown>)=>x.status==="pending").length+'</b></div><div><small>Locked periods</small><b>'+(financeState.closeWorkflow.periods||[]).filter((x:Record<string,unknown>)=>x.status==="locked").length+'</b></div><div><small>Reconciliations</small><b>'+(financeState.closeWorkflow.reconciliations||[]).length+'</b></div><div><small>Unapproved reconciliations</small><b>'+(financeState.closeWorkflow.reconciliations||[]).filter((x:Record<string,unknown>)=>x.status!=="approved").length+'</b></div></div><pre class="code-block">'+esc(JSON.stringify(financeState.closeWorkflow,null,2))+'</pre>':'<div class="empty">No persistent close periods have been loaded.</div>')+
 '<p class="muted">Locking requires required tasks completed or explicitly waived, at least two distinct reviewers approving, and at least one persisted reconciliation with zero variance and independent approval. Source evidence references and SHA-256 manifests are retained, but source-file bytes are not fetched or independently verified. Self-approval is blocked; reopening requires a reason. This workflow does not post journals.</p></section>'+
 '<section class="panel"><div class="eyebrow">CUSTOMER LIFETIME INTELLIGENCE · ADMIN ONLY</div><h2>Customer health & retention</h2><p>Explainable engagement indicators based on recent product activity, achieved milestones and subscription state. Risk scores are prioritization signals, not automated decisions.</p><div class="billing-metrics"><div><small>Customers monitored</small><b>'+Number(successData.totalCustomers||0)+'</b></div><div><small>Healthy</small><b>'+Number(successData.healthy||0)+'</b></div><div><small>Watch</small><b>'+Number(successData.watch||0)+'</b></div><div><small>At risk</small><b>'+Number(successData.atRisk||0)+'</b></div><div><small>Critical</small><b>'+Number(successData.critical||0)+'</b></div><div><small>Average health</small><b>'+Number(successData.averageHealthScore||0)+'/100</b></div></div>'+table(["Customer","Health","Risk","Last active","Projects / renders","Recommended action"],successCustomers.map((x:any)=>{const h=x.health||{};return '<tr><td>'+esc(String(x.email||x.ownerId))+'</td><td>'+Number(h.score||0)+'/100</td><td>'+esc(String(h.riskLevel||"unknown").replaceAll("_"," "))+'</td><td>'+esc(h.lastSeenAt?billingDate(h.lastSeenAt):"No activity")+'</td><td>'+Number(h.projects30d||0)+' / '+Number(h.renders30d||0)+'</td><td>'+esc(String(h.recommendedIntervention||"review").replaceAll("_"," "))+'</td></tr>';}).join(""))+'</section>'+
 '<section class="panel"><div class="eyebrow">SUBSCRIPTION GROWTH ENGINE · ADMIN ONLY</div><h2>Paid cohorts & renewal intelligence</h2><p>'+esc(String(growthData.cohortDefinition||"Waiting for the growth analytics migration."))+'</p>'+
 '<div class="billing-metrics"><div><small>Upcoming renewals · 30 days</small><b>'+renewalWatchlist.length+'</b></div><div><small>Active experiments</small><b>'+growthExperiments.filter((x:any)=>x.status==="running").length+'</b></div><div><small>Interventions completed</small><b>'+Number(interventionSummary.completed||0)+'</b></div><div><small>Positive outcomes</small><b>'+Number(interventionSummary.positive_outcomes||0)+'</b></div></div>'+
 '<h3>First-paid-month cohorts</h3>'+table(["Cohort","Paid customers","Active now","Current retention","Cohort age"],growthCohorts.map((x:any)=>'<tr><td>'+esc(billingDate(x.cohortMonth))+'</td><td>'+Number(x.customers||0)+'</td><td>'+Number(x.activeNow||0)+'</td><td>'+Number(x.currentRetentionPct||0)+'%</td><td>'+Number(x.ageMonths||0)+' months</td></tr>').join(""))+
 '<p class="muted">Retention is a current paid-status snapshot for each first-paid cohort, not a historical month-by-month survival curve. Cohorts with incomplete billing history should be interpreted cautiously.</p>'+
 '<h3>Renewals requiring attention</h3>'+table(["Customer","Plan","Renewal date","Status","Health","Suggested review"],renewalWatchlist.map((x:any)=>'<tr><td>'+esc(String(x.email||x.ownerId))+'</td><td>'+esc(String(x.planCode||"—"))+' · '+esc(String(x.billingInterval||""))+'</td><td>'+esc(billingDate(x.currentPeriodEnd))+'</td><td>'+esc(String(x.status||"unknown"))+'</td><td>'+Number(x.health?.score||0)+'/100</td><td>'+esc(String(x.attention||"review").replaceAll("_"," "))+'</td></tr>').join(""))+
 '<h3>Recorded cancellation reasons · 180 days</h3>'+table(["Reason","Occurrences"],cancellationReasons.map((x:any)=>'<tr><td>'+esc(String(x.reason||"Not recorded"))+'</td><td>'+Number(x.count||0)+'</td></tr>').join(""))+
 '<h3>Retention experiments</h3>'+table(["Experiment","Primary metric","Status","Assigned"],growthExperiments.map((x:any)=>'<tr><td>'+esc(String(x.name||x.experimentKey))+'</td><td>'+esc(String(x.primaryMetric||"").replaceAll("_"," "))+'</td><td>'+esc(String(x.status||"draft"))+'</td><td>'+Number(x.assigned_count||0)+'</td></tr>').join(""))+
 '<p class="muted">Experiment assignments are stable per customer and experiment. Compare outcomes only after sufficient sample size and exposure; assignment counts alone do not establish causality.</p></section>'+

 '<section class="panel"><div class="eyebrow">PREDICTIVE REVENUE INTELLIGENCE · ADMIN ONLY</div><h2>Revenue scenarios & customer economics</h2><p>'+esc(String(forecastData.methodology||"Forecasts will appear after the predictive intelligence migration is enabled."))+'</p>'+
 (forecastData.generatedAt?'<div class="muted">Model '+esc(String(forecastData.modelVersion||""))+' · 180-day evidence window · Snapshot '+esc(billingDate(forecastData.generatedAt))+'</div>':"")+
 (forecastCurrencies.length?forecastCurrencies.map((x:any)=>{const points=Array.isArray(x.forecast)?x.forecast:[];return '<div class="panel"><h3>'+esc(String(x.currency||""))+' · '+Number(x.activeSubscribers||0)+' active paid subscriptions</h3>'+
 '<div class="billing-metrics"><div><small>Current MRR</small><b>'+esc(financeMinor(x.currentMrrMinor,x.currency))+'</b></div><div><small>Current ARR run rate</small><b>'+esc(financeMinor(x.currentArrMinor,x.currency))+'</b></div><div><small>Observed monthly churn</small><b>'+(x.observedMonthlyChurnPct==null?"Not enough data":Number(x.observedMonthlyChurnPct)+"%")+'</b><span>'+esc(String(x.churnConfidence||"insufficient_data").replaceAll("_"," "))+' · n='+Number(x.churnSampleSize||0)+'</span></div><div><small>Realized average LTV</small><b>'+esc(financeMinor(x.averageRealizedLtvMinor,x.currency))+'</b></div><div><small>Scenario LTV estimate</small><b>'+(x.predictedLtvMinor==null?"Insufficient data":esc(financeMinor(x.predictedLtvMinor,x.currency)))+'</b><span>'+esc(String(x.ltvConfidence||"insufficient_data").replaceAll("_"," "))+'</span></div><div><small>Revenue due for renewal · 30 days</small><b>'+esc(financeMinor(x.renewalMrr30dMinor,x.currency))+'</b></div><div><small>Expansion review candidates</small><b>'+Number(x.highHealthExpansionCandidates||0)+'</b></div><div><small>Win-back candidates</small><b>'+Number(x.winbackCandidates90d||0)+'</b></div></div>'+
 '<h4>Projected ending MRR by scenario</h4>'+table(["Horizon","Conservative","Base case","Upside","Base MRR at risk"],points.map((p:any)=>'<tr><td>'+Number(p.days)+' days</td><td>'+esc(financeMinor(p.conservative?.endMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(p.base?.endMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(p.upside?.endMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(p.base?.mrrAtRiskMinor,x.currency))+'</td></tr>').join(""))+'</div>';}).join(""):'<div class="empty">No paid subscription or payment history is available for a currency forecast yet.</div>')+
 '<p class="muted">'+esc(String(forecastData.forecastSemantics||"Scenario outputs are estimates, not booked revenue or guaranteed collections."))+'</p>'+
 (forecastLimitations.length?'<ul>'+forecastLimitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join("")+'</ul>':"")+
 '<p class="muted">Customer acquisition cost and channel profitability remain unavailable until acquisition-source and campaign-cost instrumentation is added. Do not use these estimates as accounting revenue or cash forecasts.</p></section>'+
'<section class="panel"><div class="eyebrow">REVENUE RETENTION & ACQUISITION ECONOMICS · ADMIN ONLY</div><h2>Retention, acquisition cost & forecast accountability</h2><p>Measured customer-level subscription snapshots, recorded acquisition spend and forecast-versus-actual checks. Historical comparisons begin only after real monthly snapshots exist.</p><div class="finance-intelligence-actions"><button class="secondary" data-finance-snapshot>Capture this month’s revenue snapshot</button><button class="secondary" data-finance-spend>Record acquisition spend</button><button class="secondary" data-finance-attribute>Attribute a paid customer</button><button class="secondary" data-finance-cost>Record service cost</button></div>'+
 (revenueData.generatedAt?'<p class="muted">Intelligence refreshed '+esc(new Date(String(revenueData.generatedAt)).toLocaleString())+'</p>':"")+
 '<h3>Gross & net revenue retention by cohort</h3>'+table(["Comparison","Currency","Paid cohort","Opening customers","Retained","GRR","NRR","Opening MRR","Ending MRR"],retentionRows.map((x:any)=>'<tr><td>'+esc(String(x.priorMonth||"—"))+' → '+esc(String(x.currentMonth||"—"))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(String(x.cohortMonth||""))+'</td><td>'+Number(x.openingCustomers||0)+'</td><td>'+Number(x.retainedCustomers||0)+'</td><td>'+(x.grrPct==null?"—":Number(x.grrPct).toFixed(2)+"%")+'</td><td>'+(x.nrrPct==null?"—":Number(x.nrrPct).toFixed(2)+"%")+'</td><td>'+esc(financeMinor(x.openingMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.endingMrrMinor,x.currency))+'</td></tr>').join(""))+
 (retentionRows.length?"":'<div class="empty">No comparable monthly snapshots yet. Capture this month’s snapshot; GRR and NRR will become measurable after the next month’s snapshot. No historical values are fabricated.</div>')+
 '<h3>Acquisition economics by channel</h3>'+table(["Month","Channel","Currency","Recorded spend","New paid customers","CAC","CAC payback"],acquisitionRows.map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||""))+'</td><td>'+esc(String(x.channel||""))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(financeMinor(x.spendMinor,x.currency))+'</td><td>'+Number(x.attributedNewCustomers||0)+'</td><td>'+(x.cacMinor==null?"Insufficient attribution":esc(financeMinor(x.cacMinor,x.currency)))+'</td><td>'+esc(String(x.paybackAvailability||"not_available").replaceAll("_"," "))+'</td></tr>').join(""))+
 (acquisitionRows.length?"":'<div class="empty">No acquisition spend has been recorded yet. Add campaign costs and attribute newly paid customers to measure CAC.</div>')+
 '<section class="panel"><div class="eyebrow">CASH-FLOW, LIQUIDITY & RUNWAY INTELLIGENCE · BATCH 40</div><h2>Cash position and forward liquidity</h2><p>Build a dated cash forecast from evidence-referenced cash positions and explicit planned or committed receipts and payments. Cash is kept separate from MRR, invoices and recognized revenue. Restricted balances are excluded from available liquidity.</p>'+
 '<div class="actions"><button type="button" data-finance-cashflow-refresh>Refresh cash forecast</button></div>'+
 (cashflowPositionRows.length?table(["Currency","Available cash","Restricted cash","As of","Evidence"],cashflowPositionRows.map((x:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.availableCashMinor,x.currency))+'</td><td>'+esc(financeMinor(x.restrictedCashMinor,x.currency))+'</td><td>'+esc(String(x.asOfDate||''))+'</td><td>'+esc(String(x.sourceType||''))+' · '+esc(String(x.sourceReference||''))+'</td></tr>').join('')):'<div class="empty">No cash position has been captured. Record a reconciled bank/cashbook balance with its evidence reference before relying on runway.</div>')+
 '<h3>Capture an actual cash position</h3><p>Enter the available and restricted balances from a dated bank statement, bank portal or controlled cashbook. Do not include forecast receipts.</p>'+
 '<form id="finance-cash-position-form" class="form-grid">'+
 '<label>Currency<input name="currency" placeholder="UGX" required minlength="3" maxlength="3" pattern="[A-Za-z]{3}"></label>'+
 '<label>Available cash (major units)<input name="availableCash" type="number" min="0" step="0.01" required></label>'+
 '<label>Restricted cash (major units)<input name="restrictedCash" type="number" min="0" step="0.01" value="0"></label>'+
 '<label>Balance date<input name="asOfDate" type="date" max="'+new Date().toISOString().slice(0,10)+'" required value="'+new Date().toISOString().slice(0,10)+'"></label>'+
 '<label>Evidence source<select name="sourceType" required><option value="bank_statement">Bank statement</option><option value="bank_portal">Bank portal</option><option value="cashbook">Cashbook</option><option value="manual_attestation">Manual attestation</option><option value="other">Other</option></select></label>'+
 '<label>Statement/reference<input name="sourceReference" required minlength="3" maxlength="240" placeholder="Statement number or reference"></label>'+
 '<label class="wide">Evidence note<textarea name="evidenceNote" required minlength="3" maxlength="1000" placeholder="Reconciliation date, account scope and reviewer"></textarea></label>'+
 '<button class="primary" type="submit">Save cash position evidence</button></form>'+
 '<h3>Schedule expected receipts and payments</h3><p>Record the expected date, evidence reference and collection confidence. Only planned and committed items are forecast; paid, received and cancelled entries are not projected.</p>'+
 '<form id="finance-cashflow-item-form" class="form-grid">'+
 '<label>Direction<select name="direction" required><option value="inflow">Expected receipt</option><option value="outflow">Expected payment</option></select></label>'+
 '<label>Currency<input name="currency" placeholder="UGX" required minlength="3" maxlength="3" pattern="[A-Za-z]{3}"></label>'+
 '<label>Amount (major units)<input name="amount" type="number" min="0.01" step="0.01" required></label>'+
 '<label>Expected date<input name="expectedDate" type="date" min="'+new Date().toISOString().slice(0,10)+'" required></label>'+
 '<label>Receipt confidence (%)<input name="confidencePct" type="number" min="0" max="100" step="1" value="100" required></label>'+
 '<label>Status<select name="status" required><option value="planned">Planned</option><option value="committed">Committed</option></select></label>'+
 '<label>Source category<select name="sourceType" required><option value="customer_receipt">Customer receipt</option><option value="subscription_collection">Subscription collection</option><option value="invoice">Invoice</option><option value="vendor_bill">Vendor bill</option><option value="payroll">Payroll</option><option value="infrastructure">Infrastructure</option><option value="tax">Tax</option><option value="debt_service">Debt service</option><option value="capital_expenditure">Capital expenditure</option><option value="other">Other</option></select></label>'+
 '<label>Source reference<input name="sourceReference" required minlength="3" maxlength="240" placeholder="Invoice, contract, PO or payment reference"></label>'+
 '<label class="wide">Description<input name="description" required minlength="3" maxlength="500" placeholder="What is expected to be received or paid?"></label>'+
 '<button class="primary" type="submit">Save dated cashflow item</button></form>'+
 '<h3>Scenario forecasts by currency</h3><p>Base applies entered receipt confidence; downside realizes 80% of confidence-adjusted inflows and stresses outflows by 10%; upside applies 110% to confidence-adjusted inflows. These are transparent sensitivities, not predictions or guaranteed funding.</p>'+
 (cashflowScenarioRows.length?table(["Currency","Scenario","Opening available cash","30 days","60 days","90 days","180 days","30-day net burn","Runway (days)","First shortfall"],cashflowScenarioRows.map((x:any)=>{const hs=Array.isArray(x.horizons)?x.horizons:[];const h=(days:number)=>hs.find((v:any)=>Number(v.days)===days);return '<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(String(x.scenario||''))+'</td><td>'+esc(financeMinor(x.openingAvailableCashMinor,x.currency))+'</td>'+[30,60,90,180].map(days=>{const v=h(days);return '<td>'+(v?esc(financeMinor(v.projectedClosingMinor,x.currency))+(v.liquidityShortfall?' · shortfall':''):'—')+'</td>'}).join('')+'<td>'+esc(financeMinor(x.netBurn30Minor,x.currency))+'</td><td>'+(x.runwayDays==null?'—':Number(x.runwayDays)+' days')+'</td><td>'+esc(String(x.firstProjectedShortfallDate||'—'))+'</td></tr>'}).join('')):'<div class="empty">Capture a cash position to initialize the forecast. Each currency is modeled independently.</div>')+
 '<h3>13-week rolling cash view</h3>'+
 (cashflowScenarioRows.filter((x:any)=>x.scenario==="base").length?table(["Currency","Week ending","Expected receipts","Expected payments","Projected closing cash"],cashflowScenarioRows.filter((x:any)=>x.scenario==="base").flatMap((x:any)=>(Array.isArray(x.weekly)?x.weekly:[]).map((w:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(String(w.weekEnd||''))+'</td><td>'+esc(financeMinor(w.expectedInflowsMinor,x.currency))+'</td><td>'+esc(financeMinor(w.expectedOutflowsMinor,x.currency))+'</td><td>'+esc(financeMinor(w.projectedClosingMinor,x.currency))+'</td></tr>')).join('')):'<div class="empty">The 13-week view appears when a current cash position is available.</div>')+
 '<h3>Six-month liquidity view</h3>'+
 (cashflowScenarioRows.filter((x:any)=>x.scenario==="base").length?table(["Currency","Period","Expected receipts","Expected payments","Projected closing cash"],cashflowScenarioRows.filter((x:any)=>x.scenario==="base").flatMap((x:any)=>(Array.isArray(x.monthly)?x.monthly:[]).map((m:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(String(m.periodStart||''))+' – '+esc(String(m.periodEnd||''))+'</td><td>'+esc(financeMinor(m.expectedInflowsMinor,x.currency))+'</td><td>'+esc(financeMinor(m.expectedOutflowsMinor,x.currency))+'</td><td>'+esc(financeMinor(m.projectedClosingMinor,x.currency))+'</td></tr>')).join('')):'<div class="empty">The six-month view appears when a current cash position is available.</div>')+
 '<h3>Upcoming scheduled cash items</h3>'+
 (cashflowItemRows.length?table(["Date","Direction","Currency","Amount","Confidence","Status","Source","Description"],cashflowItemRows.map((x:any)=>'<tr><td>'+esc(String(x.expectedDate||''))+'</td><td>'+esc(String(x.direction||''))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.amountMinor,x.currency))+'</td><td>'+Number(x.confidenceBps||0)/100+'%</td><td>'+esc(String(x.status||''))+'</td><td>'+esc(String(x.sourceType||''))+' · '+esc(String(x.sourceReference||''))+'</td><td>'+esc(String(x.description||''))+'</td></tr>').join('')):'<div class="empty">No planned or committed cashflow items in the next 180 days.</div>')+
 '<h3>Record actual receipts and payments</h3><p>Match each actual bank movement to a scheduled item. Partial settlements are supported; unmatched bank movements are intentionally not auto-allocated.</p>'+
 (cashflowItemRows.length?'<form id="finance-cashflow-actual-form" class="form-grid">'+
 '<label class="wide">Scheduled item<select name="cashflowItemId" required><option value="">Choose a planned or committed item</option>'+cashflowItemRows.map((x:any)=>'<option value="'+esc(String(x.id||''))+'">'+esc(String(x.expectedDate||''))+' · '+esc(String(x.direction||''))+' · '+esc(String(x.currency||''))+' · '+esc(String(x.description||''))+' · '+esc(financeMinor(x.amountMinor,x.currency))+'</option>').join('')+'</select></label>'+
 '<label>Actual amount (major units)<input name="amount" type="number" min="0.01" step="0.01" required></label>'+
 '<label>Actual date<input name="actualDate" type="date" max="'+new Date().toISOString().slice(0,10)+'" value="'+new Date().toISOString().slice(0,10)+'" required></label>'+
 '<label>Evidence source<select name="sourceType" required><option value="bank_statement">Bank statement</option><option value="bank_portal">Bank portal</option><option value="cashbook">Cashbook</option><option value="payment_confirmation">Payment confirmation</option><option value="receipt_confirmation">Receipt confirmation</option><option value="other">Other</option></select></label>'+
 '<label>Bank/payment reference<input name="sourceReference" required minlength="3" maxlength="240"></label>'+
 '<label class="wide">Evidence note<textarea name="evidenceNote" required minlength="3" maxlength="1000" placeholder="Bank transaction reference, matching rationale and reviewer"></textarea></label>'+
 '<button class="primary" type="submit">Record actual movement</button></form>':'<div class="empty">Schedule a planned or committed cashflow item before recording a matched actual movement.</div>')+
 '<h3>Forecast versus actual reconciliation</h3>'+
 (cashflowReconciliationCurrencies.length?table(["Currency","Forecast cash","Actual cash","Favourable variance","Remaining forecast","Items reconciled"],cashflowReconciliationCurrencies.map((x:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.forecastAmountMinor,x.currency))+'</td><td>'+esc(financeMinor(x.actualAmountMinor,x.currency))+'</td><td>'+esc(financeMinor(x.favorableVarianceMinor,x.currency))+'</td><td>'+esc(financeMinor(x.remainingForecastMinor,x.currency))+'</td><td>'+Number(x.reconciledItemCount||0)+' / '+Number(x.itemCount||0)+'</td></tr>').join('')):'<div class="empty">No scheduled cashflow items fall within the reconciliation window.</div>')+
 (cashflowReconciliationRows.length?table(["Expected date","Direction","Currency","Forecast","Actual","Favourable variance","Remaining","Settlement","Latest actual"],cashflowReconciliationRows.map((x:any)=>'<tr><td>'+esc(String(x.expectedDate||''))+'</td><td>'+esc(String(x.direction||''))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.forecastAmountMinor,x.currency))+'</td><td>'+esc(financeMinor(x.actualAmountMinor,x.currency))+'</td><td>'+esc(financeMinor(x.favorableVarianceMinor,x.currency))+'</td><td>'+esc(financeMinor(x.remainingForecastMinor,x.currency))+'</td><td>'+esc(String(x.settlementStatus||'').replaceAll('_',' '))+'</td><td>'+esc(String(x.latestActualDate||'—'))+'</td></tr>').join('')):'')+
 (Array.isArray(cashflowReconciliationData.limitations)&&cashflowReconciliationData.limitations.length?'<ul>'+cashflowReconciliationData.limitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join('')+'</ul>':'')+
 '<h3>Minimum liquidity and reserve policies</h3><p>Set an effective-dated minimum available-cash floor and a higher operating reserve target for each currency. Policies are append-only; later approved policies supersede earlier ones from their effective date.</p>'+
 (liquidityPolicyRows.length?table(["Currency","Minimum cash floor","Reserve target","Effective from","Policy reference"],liquidityPolicyRows.map((x:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.minimumCashFloorMinor,x.currency))+'</td><td>'+esc(financeMinor(x.reserveTargetMinor,x.currency))+'</td><td>'+esc(String(x.effectiveFrom||''))+'</td><td>'+esc(String(x.sourceReference||''))+'</td></tr>').join('')):'<div class="empty">No liquidity floor or reserve policies are configured. Forecasts remain visible without a policy threshold.</div>')+
 '<form id="finance-liquidity-policy-form" class="form-grid">'+
 '<label>Currency<input name="currency" placeholder="UGX" required minlength="3" maxlength="3" pattern="[A-Za-z]{3}"></label>'+
 '<label>Minimum available-cash floor<input name="minimumCashFloor" type="number" min="0" step="0.01" required></label>'+
 '<label>Operating reserve target<input name="reserveTarget" type="number" min="0" step="0.01" required></label>'+
 '<label>Effective from<input name="effectiveFrom" type="date" min="'+new Date().toISOString().slice(0,10)+'" value="'+new Date().toISOString().slice(0,10)+'" required></label>'+
 '<label>Policy/source reference<input name="sourceReference" required minlength="3" maxlength="240" placeholder="Board-approved treasury policy"></label>'+
 '<label class="wide">Rationale<textarea name="rationale" required minlength="3" maxlength="1000" placeholder="Minimum operating liquidity, payroll cover and reserve rationale"></textarea></label>'+
 '<button class="primary" type="submit">Save effective-dated liquidity policy</button></form>'+
 (liquidityScenarioRows.length?table(["Currency","Scenario","Minimum floor","Lowest projected cash","Lowest headroom","First floor breach","Maximum reserve gap"],liquidityScenarioRows.map((x:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(String(x.scenario||''))+'</td><td>'+esc(x.minimumCashFloorMinor==null?"No policy":financeMinor(x.minimumCashFloorMinor,x.currency))+'</td><td>'+esc(financeMinor(x.lowestProjectedClosingMinor,x.currency))+'</td><td>'+esc(x.lowestHeadroomMinor==null?"—":financeMinor(x.lowestHeadroomMinor,x.currency))+'</td><td>'+esc(String(x.firstFloorBreachDate||'—'))+'</td><td>'+esc(x.maximumReserveGapMinor==null?"—":financeMinor(x.maximumReserveGapMinor,x.currency))+'</td></tr>').join('')):'<div class="empty">Configure a policy and capture cash evidence to calculate scenario headroom.</div>')+
 (Array.isArray(liquidityGuardrailsData.limitations)&&liquidityGuardrailsData.limitations.length?'<ul>'+liquidityGuardrailsData.limitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join('')+'</ul>':'')+
 '<h3>Liquidity early-warning alerts & action tracking · Batch 43</h3><p>Alerts are generated from configured cash floors and reserve targets. Each detection preserves a forecast observation and an append-only action history. Alerts are decision support, not payment instructions.</p>'+
 (liquidityAlertRows.length?table(["Severity","Alert","Scenario","Forecast date","Gap","Status","Owner / due","Action"],liquidityAlertRows.map((x:any)=>'<tr><td><strong>'+esc(String(x.severity||'').toUpperCase())+'</strong></td><td>'+esc(String(x.title||''))+'<div class="muted">'+esc(String(x.currency||''))+' · '+esc(String(x.alertType||'').replaceAll('_',' '))+'</div></td><td>'+esc(String(x.scenario||''))+'</td><td>'+esc(String(x.forecastDate||'—'))+'</td><td>'+esc(x.gapMinor==null?'—':financeMinor(x.gapMinor,x.currency))+'</td><td>'+esc(String(x.status||'open').replaceAll('_',' '))+'</td><td>'+esc(String(x.assignedTo||'Unassigned'))+'<div class="muted">'+esc(String(x.dueDate||'No due date'))+'</div></td><td><form class="form-grid finance-liquidity-alert-action" data-alert-id="'+esc(String(x.id||''))+'"><label>Action<select name="eventType"><option value="acknowledged">Acknowledge</option><option value="action_assigned">Assign action</option><option value="in_progress">Mark in progress</option><option value="resolved">Resolve</option><option value="reopened">Reopen</option><option value="false_positive">Mark false positive</option></select></label><label>Owner<input name="assignedTo" maxlength="160" placeholder="Responsible person / team" value="'+esc(String(x.assignedTo||''))+'"></label><label>Due date<input name="dueDate" type="date" min="'+new Date().toISOString().slice(0,10)+'"></label><label>Decision / action note<textarea name="note" required minlength="3" maxlength="1000" placeholder="Record why this action is appropriate and what will be done"></textarea></label><button class="primary" type="submit">Record action</button></form></td></tr>').join('')):'<div class="empty">No liquidity alerts are currently recorded. Alerts appear when an evidence-backed forecast breaches a configured cash floor or reserve target.</div>')+
 (Array.isArray(liquidityAlertData.refresh&&liquidityAlertData.refresh.scenariosEvaluated)?'<p class="muted">Scenarios evaluated: '+esc(String(liquidityAlertData.refresh.scenariosEvaluated))+' · New alerts: '+esc(String(liquidityAlertData.refresh.newAlerts||0))+' · New evidence observations: '+esc(String(liquidityAlertData.refresh.newObservations||0))+'</p>':'')+
 '<h3>Treasury stress laboratory & contingency plan · Batch 44</h3><p>Run severe-but-plausible sensitivities against captured base cashflow evidence. Weekly results show the impact of lower receipts, higher payments and an immediate cash shock. Contingency options remain estimates until readiness is evidenced.</p>'+
 '<form id="finance-liquidity-stress-scenario-form" class="form-grid">'+
 '<label>Scenario name<input name="name" required minlength="3" maxlength="120" placeholder="Collections delay and supplier shock"></label>'+
 '<label>Currency<input name="currency" required minlength="3" maxlength="3" pattern="[A-Za-z]{3}" placeholder="UGX"></label>'+
 '<label>Receipt reduction (%)<input name="inflowReduction" type="number" min="0" max="100" step="0.1" value="20" required></label>'+
 '<label>Payment increase (%)<input name="outflowIncrease" type="number" min="0" max="300" step="0.1" value="15" required></label>'+
 '<label>Immediate cash shock<input name="cashShock" type="number" min="0" step="0.01" value="0" required></label>'+
 '<label>Evidence reference<input name="sourceReference" required minlength="3" maxlength="240" placeholder="Treasury scenario register"></label>'+
 '<label class="wide">Rationale<textarea name="rationale" required minlength="3" maxlength="1000" placeholder="Why is this shock severe but plausible?"></textarea></label>'+
 '<button class="primary" type="submit">Save stress scenario</button></form>'+
 (liquidityStressScenarios.length?'<form id="finance-liquidity-stress-run-form" class="form-grid"><label>Saved scenario<select name="scenarioId" required>'+liquidityStressScenarios.map((x:any)=>'<option value="'+esc(String(x.id))+'">'+esc(String(x.name))+' · '+esc(String(x.currency))+'</option>').join('')+'</select></label><button class="primary" type="submit">Run 13-week stress test</button></form>':'<div class="empty">Save a scenario to enable stress testing.</div>')+
 (liquidityStressRuns.length?table(["Scenario","Currency","Lowest cash","Floor breach","Negative cash","Run date"],liquidityStressRuns.map((x:any)=>{const r=x.result||{};return '<tr><td>'+esc(String(r.scenarioName||''))+'</td><td>'+esc(String(r.currency||''))+'</td><td>'+esc(financeMinor(r.lowestProjectedCashMinor,r.currency))+'</td><td>'+esc(String(r.firstFloorBreachDate||'None'))+'</td><td>'+esc(String(r.firstNegativeCashDate||'None'))+'</td><td>'+esc(String(x.createdAt||''))+'</td></tr>';}).join('')):'<div class="empty">No stress runs recorded.</div>')+
 '<h4>Contingency funding options</h4>'+
 (liquidityContingencyOptions.length?table(["Currency","Option","Capacity","Lead time","Readiness","Evidence"],liquidityContingencyOptions.map((x:any)=>'<tr><td>'+esc(String(x.currency))+'</td><td>'+esc(String(x.title))+'</td><td>'+esc(financeMinor(x.estimatedCapacityMinor,x.currency))+'</td><td>'+esc(String(x.leadTimeHours))+' h</td><td>'+esc(String(x.availabilityStatus))+'</td><td>'+esc(String(x.sourceReference))+'</td></tr>').join('')):'<div class="empty">No contingency options recorded.</div>')+
 '<form id="finance-liquidity-contingency-form" class="form-grid">'+
 '<label>Currency<input name="currency" required minlength="3" maxlength="3" pattern="[A-Za-z]{3}"></label>'+
 '<label>Option title<input name="title" required minlength="3" maxlength="160"></label>'+
 '<label>Option type<select name="category"><option value="receivables_acceleration">Receivables acceleration</option><option value="discretionary_spend">Discretionary spend reduction</option><option value="supplier_terms">Supplier terms</option><option value="committed_facility">Committed facility</option><option value="asset_monetization">Asset monetization</option><option value="owner_funding">Owner funding</option><option value="other">Other</option></select></label>'+
 '<label>Estimated capacity<input name="capacity" type="number" min="0" step="0.01" required></label>'+
 '<label>Lead time (hours)<input name="leadTimeHours" type="number" min="0" max="8760" required></label>'+
 '<label>Readiness<select name="availabilityStatus"><option value="validated">Validated</option><option value="conditional">Conditional</option><option value="unverified">Unverified</option></select></label>'+
 '<label>Evidence reference<input name="sourceReference" required minlength="3" maxlength="240"></label>'+
 '<label class="wide">Rationale and prerequisites<textarea name="rationale" required minlength="3" maxlength="1000"></textarea></label>'+
 '<button class="primary" type="submit">Record contingency option</button></form>'+
 '<p class="muted">No facility drawdown, asset sale, supplier deferral, payment or transfer is executed. All options require human approval and operational validation.</p>'+




 (cashflowLimitations.length?'<ul>'+cashflowLimitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join('')+'</ul>':'')+
 (cashflowScenarioRows.some((x:any)=>Number(x.positionAgeDays)>14)?'<div class="notice warning">One or more cash positions are older than 14 days. Refresh the evidence before relying on runway or shortfall dates.</div>':'')+
 '</section>'+
'<section class="panel"><div class="eyebrow">REVENUE MOVEMENT & COHORT INTELLIGENCE · BATCH 39</div><h2>Monthly recurring revenue bridge</h2><p>Reconcile the latest two consecutive captured monthly snapshots into new business, expansion, contraction and churn. Each currency is isolated. This is an MRR run-rate bridge, not cash flow, billings or recognized revenue.</p>'+
 (revenueMovementComparison.priorMonth&&revenueMovementComparison.currentMonth?'<p class="muted">Comparison '+esc(String(revenueMovementComparison.priorMonth))+' → '+esc(String(revenueMovementComparison.currentMonth))+' · '+(revenueMovementComparison.available?'consecutive snapshots':'monthly bridge withheld')+'</p>':'')+
 (revenueMovementComparison.note?'<div class="notice '+(revenueMovementComparison.available?'success':'warning')+'">'+esc(String(revenueMovementComparison.note))+'</div>':'')+
 (revenueMovementRows.length?table(["Currency","Opening MRR","New MRR","Expansion","Contraction","Churn","Closing MRR","Reconciliation delta","Ending customers"],revenueMovementRows.map((x:any)=>'<tr><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.openingMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.newMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.expansionMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.contractionMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.churnMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.closingMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.reconciliationDeltaMinor,x.currency))+'</td><td>'+Number(x.endingCustomers||0)+'</td></tr>').join('')):'<div class="empty">No consecutive monthly revenue snapshots are available. Capture actual month-end snapshots before interpreting movement.</div>')+
 '<h3>Observed cohort retention curves</h3><p>Each cohort starts at its first observed monthly snapshot. Logo retention measures active paid customers; revenue retention measures their current MRR against that observed baseline.</p>'+
 (revenueCohortCurveRows.length?table(["Snapshot","Cohort","Baseline month","Currency","Age","Baseline customers","Active customers","Logo retention","Baseline MRR","Current MRR","Revenue retention"],revenueCohortCurveRows.slice(0,500).map((x:any)=>'<tr><td>'+esc(String(x.snapshotMonth||''))+'</td><td>'+esc(String(x.cohortMonth||''))+'</td><td>'+esc(String(x.baselineMonth||''))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+Number(x.monthsSinceBaseline||0)+' mo</td><td>'+Number(x.baselineCustomers||0)+'</td><td>'+Number(x.activeCustomers||0)+'</td><td>'+(x.logoRetentionPct==null?'—':Number(x.logoRetentionPct).toFixed(2)+'%')+'</td><td>'+esc(financeMinor(x.baselineMrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.currentMrrMinor,x.currency))+'</td><td>'+(x.revenueRetentionPct==null?'—':Number(x.revenueRetentionPct).toFixed(2)+'%')+'</td></tr>').join('')):'<div class="empty">Cohort curves will appear after real monthly snapshots are captured. The baseline is explicitly the first observed snapshot, not reconstructed signup-day revenue.</div>')+
 (revenueMovementLimitations.length?'<ul>'+revenueMovementLimitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join('')+'</ul>':'')+
 '<p class="muted">Missing months are not interpolated. No synthetic churn, expansion, cash receipts or accounting revenue is created.</p></section>'+
'<section class="panel"><div class="eyebrow">PROFITABILITY & UNIT ECONOMICS · ADMIN ONLY</div><h2>Customer contribution, gross margin & acquisition payback</h2><p>Current-month subscription MRR less directly attributed service costs. Shared overhead is visible separately and is not silently allocated to customer accounts.</p>'+
 (profitabilityData.generatedAt?'<p class="muted">Profitability evidence refreshed '+esc(new Date(String(profitabilityData.generatedAt)).toLocaleString())+' · period '+esc(String(profitabilityData.periodMonth||"not captured"))+'</p>':"")+
 '<div class="billing-metrics">'+profitabilityCurrencies.map((x:any)=>'<div><small>'+esc(String(x.currency||""))+' direct gross margin</small><b>'+(x.directGrossMarginPct==null?"—":Number(x.directGrossMarginPct).toFixed(2)+"%")+'</b><small>'+esc(financeMinor(x.grossContributionMinor,x.currency))+' contribution</small></div><div><small>'+esc(String(x.currency||""))+' direct service costs</small><b>'+esc(financeMinor(x.directCostMinor,x.currency))+'</b><small>'+Number(x.paidCustomers||0)+' paid customers</small></div>').join("")+'</div>'+
 '<h3>Customer-level profitability</h3>'+table(["Customer","Currency","Monthly MRR","Direct costs","Gross contribution","Gross margin","CAC","Payback","LTV:CAC"],profitabilityCustomers.slice(0,100).map((x:any)=>'<tr><td>'+esc(String(x.ownerId||""))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(financeMinor(x.mrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.directCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.grossContributionMinor,x.currency))+'</td><td>'+(x.grossMarginPct==null?"—":Number(x.grossMarginPct).toFixed(2)+"%")+'</td><td>'+(x.cacMinor==null?"—":esc(financeMinor(x.cacMinor,x.currency)))+'</td><td>'+(x.cacPaybackMonths==null?"—":Number(x.cacPaybackMonths).toFixed(2)+" months")+'</td><td>'+(x.ltvCacRatio==null?"—":Number(x.ltvCacRatio).toFixed(2)+"×")+'</td></tr>').join(""))+
 '<h3>Post a fully reconciled provider invoice</h3><p>Import and exact-match reconciliation must already be complete. Posting is explicit and creates immutable ledger evidence; unmatched or variance lines are rejected.</p><form id="finance-invoice-post-form" class="form-grid"><label>Provider invoice import UUID<input name="importId" placeholder="Invoice import ID" required pattern="[0-9a-fA-F-]{36}"></label><button class="primary" type="submit">Post verified costs to ledger</button></form>'+
 '<h3>Shared-cost allocation policies & controlled runs</h3><p>Allocate only measured shared pools. Choose a causal driver for the cost category; at least two identified recipients are required. Policies and allocation results are immutable. Unsupported support, payment-processing and miscellaneous costs stay unallocated.</p>'+
 '<form id="finance-shared-allocation-policy-form" class="form-grid"><label>Shared cost category<select name="costCategory"><option value="ai_inference">AI inference</option><option value="image_generation">Image generation</option><option value="video_generation">Video generation</option><option value="render_compute">Render compute</option><option value="storage">Storage</option><option value="egress">Egress</option></select></label><label>Measured allocation driver<select name="driverType"><option value="inference_tokens">Successful input + output tokens</option><option value="image_count">Successful image count</option><option value="video_seconds">Successful video seconds</option><option value="ffmpeg_seconds">Measured FFmpeg seconds</option><option value="gpu_seconds">Measured GPU seconds</option><option value="cpu_seconds">Measured CPU seconds</option><option value="storage_gb_days">Measured storage GB-days</option><option value="egress_gb">Measured egress GB</option></select></label><label>Currency<input name="currency" value="UGX" maxlength="3" required></label><label>Effective from · first day of month<input name="effectiveFrom" type="date" value="'+new Date().toISOString().slice(0,7)+'-01" required></label><label>Minimum measured customer recipients<input name="minimumRecipients" type="number" min="2" max="100000" step="1" value="2" required></label><button class="primary" type="submit">Save immutable allocation policy</button></form>'+
 '<form id="finance-shared-allocation-run-form" class="form-grid"><label>Allocation month<input name="periodMonth" type="date" value="'+new Date().toISOString().slice(0,7)+'-01" required></label><label>Currency<input name="currency" value="UGX" maxlength="3" required></label><label>Cost category<select name="costCategory"><option value="ai_inference">AI inference</option><option value="image_generation">Image generation</option><option value="video_generation">Video generation</option><option value="render_compute">Render compute</option><option value="storage">Storage</option><option value="egress">Egress</option></select></label><button class="primary" type="submit">Run measured allocation</button></form>'+
 '<h4>Effective-dated policies</h4>'+table(["Category","Driver","Currency","Effective from","Minimum recipients"],allocationPolicies.map((x:any)=>'<tr><td>'+esc(String(x.costCategory||"").replaceAll("_"," "))+'</td><td>'+esc(String(x.driverType||"").replaceAll("_"," "))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(String(x.effectiveFrom||""))+'</td><td>'+Number(x.minimumRecipients||0)+'</td></tr>').join(""))+
 '<h4>Immutable allocation batches</h4>'+table(["Month","Category","Currency","Source pool","Allocated","Unallocated","Recipients","Driver events"],allocationBatches.map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||""))+'</td><td>'+esc(String(x.costCategory||"").replaceAll("_"," "))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(financeMinor(x.sourcePoolMinor,x.currency))+'</td><td>'+esc(financeMinor(x.allocatedMinor,x.currency))+'</td><td>'+esc(financeMinor(x.unallocatedMinor,x.currency))+'</td><td>'+Number(x.recipientCount||0)+'</td><td>'+Number(x.driverEventCount||0)+'</td></tr>').join(""))+
 '<h4>Customer-level allocated shared costs</h4>'+table(["Month","Customer","Currency","Category","Measured units","Allocated cost"],allocationCustomers.map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||""))+'</td><td>'+esc(String(x.ownerId||""))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(String(x.costCategory||"").replaceAll("_"," "))+'</td><td>'+esc(String(x.driverUnits||0))+'</td><td>'+esc(financeMinor(x.allocatedMinor,x.currency))+'</td></tr>').join(""))+
 (allocationBatches.length?"":'<div class="empty">No shared-cost allocation batches yet. Configure a policy and run it after shared costs and measured workload telemetry are recorded.</div>')+
 '<p class="muted">Allocation uses successful AI usage or measured resource telemetry for the same month. Largest-remainder rounding reconciles to the source pool exactly. This is showback only; it does not change invoices or the original cost ledger.</p>'+
 '<h3>Customer-level fully loaded profitability</h3>'+table(["Month","Customer","Currency","MRR","Direct costs","Allocated shared costs","Fully loaded costs","Direct contribution","Fully loaded contribution","Fully loaded margin"],profitabilityTrendCustomerRows.map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||""))+'</td><td>'+esc(String(x.ownerId||""))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(financeMinor(x.mrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.directCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.allocatedSharedCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.fullyLoadedCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.contributionMinor,x.currency))+'</td><td>'+esc(financeMinor(x.fullyLoadedContributionMinor,x.currency))+'</td><td>'+(x.fullyLoadedGrossMarginPct==null?"—":Number(x.fullyLoadedGrossMarginPct).toFixed(2)+"%")+'</td></tr>').join(""))+
 (profitabilityTrendCustomerRows.length?"":'<div class="empty">Customer-level fully loaded margins appear after a revenue snapshot and a measured allocation are both available for the same month and currency.</div>')+
 '<h3>Monthly profitability trend · last 12 captured months</h3>'+table(["Month","Currency","Paid customers","MRR","Direct costs","Allocated shared costs","Direct contribution","Fully loaded contribution","Direct margin","Fully loaded margin","Negative fully loaded customers","Unallocated shared costs"],profitabilityTrendRows.map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||""))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+Number(x.paidCustomers||0)+'</td><td>'+esc(financeMinor(x.mrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.directCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.allocatedSharedCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.contributionMinor,x.currency))+'</td><td>'+esc(financeMinor(x.fullyLoadedContributionMinor,x.currency))+'</td><td>'+(x.grossMarginPct==null?"—":Number(x.grossMarginPct).toFixed(2)+"%")+'</td><td>'+(x.fullyLoadedGrossMarginPct==null?"—":Number(x.fullyLoadedGrossMarginPct).toFixed(2)+"%")+'</td><td>'+Number(x.negativeFullyLoadedCustomers||0)+'</td><td>'+esc(financeMinor(x.unallocatedSharedCostMinor,x.currency))+'</td></tr>').join(""))+
 (profitabilityTrendRows.length?"":'<div class="empty">No monthly revenue snapshots are available yet. Capture a month-end snapshot to begin a defensible trend series.</div>')+
 '<p class="muted">Only recorded snapshots and posted direct costs are included. Shared overhead is shown separately and never allocated without an approved driver.</p>'+

 (profitabilityCustomers.length?"":'<div class="empty">No monthly revenue snapshot is available yet. Capture a snapshot and record verified customer-level service costs to calculate contribution margins.</div>')+
 '<h3>Shared operating costs · not allocated</h3>'+table(["Category","Currency","Recorded cost"],sharedCostRows.map((x:any)=>'<tr><td>'+esc(String(x.category||"").replaceAll("_"," "))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(financeMinor(x.amountMinor,x.currency))+'</td></tr>').join(""))+
 (sharedCostRows.length?"":'<div class="empty">No shared overhead costs have been recorded for the current snapshot month.</div>')+
 (profitabilityLimitations.length?'<ul>'+profitabilityLimitations.map((x:any)=>'<li>'+esc(String(x))+'</li>').join("")+'</ul>':"")+'</section>'+
 '<section class="panel"><div class="eyebrow">SUBSCRIPTION CUSTOMER ECONOMICS · BATCH 37</div><h2>Customer-level subscription profitability</h2><p>Compare recurring revenue, verified cash receipts, refunds, direct costs, operational credits and multimodal workload evidence. MRR is not cash collected; credit units are not currency. Each currency is reported independently.</p><div class="form-grid"><label>Reporting month<input id="finance-subscription-economics-month" type="month" value="'+esc(String(financeState.subscriptionEconomicsPeriod||new Date().toISOString().slice(0,7)+"-01").slice(0,7))+'" required></label><button class="secondary" data-finance-subscription-economics-refresh>Refresh customer economics</button></div>'+
  (subscriptionEconomicsCurrencies.length?'<div class="billing-metrics">'+subscriptionEconomicsCurrencies.map((x:any)=>'<div><small>'+esc(String(x.currency||""))+' · Subscription MRR</small><b>'+esc(financeMinor(x.mrrMinor,x.currency))+'</b><span>'+Number(x.paidCustomers||0)+' paying customers</span></div><div><small>'+esc(String(x.currency||""))+' · Net cash receipts</small><b>'+esc(financeMinor(x.netCashCollectedMinor,x.currency))+'</b><span>Collected '+esc(financeMinor(x.cashCollectedMinor,x.currency))+' · refunded '+esc(financeMinor(x.refundedMinor,x.currency))+'</span></div><div><small>'+esc(String(x.currency||""))+' · Direct contribution</small><b>'+esc(financeMinor(x.contributionMinor,x.currency))+'</b><span>'+(x.grossMarginPct==null?"Margin unavailable":Number(x.grossMarginPct).toFixed(2)+"% direct margin")+'</span></div><div><small>'+esc(String(x.currency||""))+' · Negative-contribution accounts</small><b>'+Number(x.negativeContributionCustomers||0)+'</b><span>'+Number(x.telemetryEvents||0)+' workload events · '+Number(x.providerCostEvidenceEvents||0)+' cost-evidence events</span></div>').join("")+'</div>':'<div class="empty">No customer economics snapshot is available for this period. Capture the month-end revenue snapshot and post verified direct service costs before interpreting profitability.</div>')+
  '<h3>Customer margin & cash-flow evidence</h3>'+table(["Customer","Plan","Currency","MRR","Cash collected","Refunds","Net cash","Direct cost","Contribution","Margin","Credits granted / used","Workload","Evidence / status"],subscriptionEconomicsRows.slice(0,250).map((x:any)=>'<tr><td>'+esc(String(x.ownerId||""))+'</td><td>'+esc(String(x.planCode||"—"))+' · v'+Number(x.planVersion||0)+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(financeMinor(x.mrrMinor,x.currency))+'</td><td>'+esc(financeMinor(x.cashCollectedMinor,x.currency))+'</td><td>'+esc(financeMinor(x.refundedMinor,x.currency))+'</td><td>'+esc(financeMinor(x.netCashCollectedMinor,x.currency))+'</td><td>'+esc(financeMinor(x.directCostMinor,x.currency))+'</td><td>'+esc(financeMinor(x.contributionMinor,x.currency))+'</td><td>'+(x.grossMarginPct==null?"—":Number(x.grossMarginPct).toFixed(2)+"%")+'</td><td>'+Number(x.subscriptionCreditsGranted||0).toLocaleString()+' / '+Number(x.creditsConsumed||0).toLocaleString()+'</td><td>'+Number(x.generatedVideoSeconds||0)+'s video · '+Number(x.outputImageCount||0)+' images · '+Number(x.renderSeconds||0)+'s render</td><td>'+esc(String(x.marginStatus||"unknown").replaceAll("_"," "))+' · '+esc(String(x.costEvidenceStatus||"unknown").replaceAll("_"," "))+'</td></tr>').join(""))+
  (subscriptionEconomicsRows.length?"":'<div class="empty">No customer rows for the selected month. No missing customers or revenue are inferred.</div>')+
  (subscriptionEconomics.generatedAt?'<p class="muted">Report period '+esc(String(subscriptionEconomics.periodMonth||""))+' · generated '+esc(new Date(String(subscriptionEconomics.generatedAt)).toLocaleString())+' · showing up to 250 ranked customers</p>':"")+
  (subscriptionEconomicsLimitations.length?'<ul>'+subscriptionEconomicsLimitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join("")+'</ul>':"")+
  '<p class="muted">This report is read-only. It does not change subscription prices, debit customers, spend credits, post costs or allocate shared overhead.</p></section>'+
'<section class="panel lifetime-economics"><div class="eyebrow">CUSTOMER LIFETIME & ACQUISITION ECONOMICS · BATCH 45</div><h2>Lifetime value, acquisition efficiency & growth quality</h2><p>Compare realized contribution with a discounted retention-based lifetime estimate. CAC is attributed by the same acquisition month, channel, campaign and currency. No missing spend, retention or cost evidence is imputed.</p><div class="form-grid"><label>Monthly discount rate · basis points<input id="finance-lifetime-discount" type="number" min="0" max="5000" step="25" value="'+Number(financeState.lifetimeDiscountBps??100)+'"></label><label>Projection horizon · months<input id="finance-lifetime-horizon" type="number" min="1" max="60" step="1" value="'+Number(financeState.lifetimeHorizonMonths??36)+'"></label><button class="secondary" data-finance-lifetime-refresh>Recalculate lifetime economics</button></div>'+
(lifetimeCurrencyRows.length?'<div class="billing-metrics">'+lifetimeCurrencyRows.map((x:any)=>'<div><small>'+esc(String(x.currency||''))+' · Realized contribution to date</small><b>'+esc(financeMinor(x.realizedContributionToDateMinor,x.currency))+'</b><span>'+Number(x.activePaidCustomers||0)+' active paid customers</span></div><div><small>'+esc(String(x.currency||''))+' · Predicted lifetime contribution</small><b>'+esc(financeMinor(x.predictedLifetimeContributionMinor,x.currency))+'</b><span>'+Number(x.modeledCustomers||0)+' customers with retention evidence</span></div><div><small>'+esc(String(x.currency||''))+' · Realized after CAC</small><b>'+esc(financeMinor(x.realizedAfterCacMinor,x.currency))+'</b><span>Attributed CAC '+esc(financeMinor(x.attributedCacMinor,x.currency))+'</span></div><div><small>'+esc(String(x.currency||''))+' · Predicted after CAC</small><b>'+esc(financeMinor(x.predictedAfterCacMinor,x.currency))+'</b><span>Modeled contribution net of acquisition cost</span></div>').join('')+'</div>':'<div class="empty">No lifetime economics are available for this period yet. Capture consecutive monthly revenue snapshots and record verified acquisition spend, first-touch attribution and customer-level service costs.</div>')+
'<h3>Acquisition efficiency by channel</h3>'+table(["Month","Channel","Currency","Spend","New paid customers","CAC","Campaign coverage"],lifetimeChannelRows.slice(0,100).map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||''))+'</td><td>'+esc(String(x.channel||''))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.spendMinor,x.currency))+'</td><td>'+Number(x.attributedNewPaidCustomers||0)+'</td><td>'+(x.cacMinor==null?'Unavailable':esc(financeMinor(x.cacMinor,x.currency)))+'</td><td>'+Number(x.campaignsWithAttribution||0)+' / '+Number(x.campaignCount||0)+'</td></tr>').join(''))+
(lifetimeChannelRows.length?'':'<div class="empty">No channel CAC rows yet. CAC requires same-month, same-currency spend and attributed new paid customers.</div>')+
'<h3>Campaign-level economics</h3>'+table(["Month","Channel","Campaign","Currency","Spend","Attributed paid customers","CAC","Evidence coverage"],lifetimeCampaignRows.slice(0,150).map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||''))+'</td><td>'+esc(String(x.channel||''))+'</td><td>'+esc(String(x.campaign||'Unlabelled campaign'))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.spendMinor,x.currency))+'</td><td>'+Number(x.attributedNewPaidCustomers||0)+'</td><td>'+(x.cacMinor==null?'Unavailable':esc(financeMinor(x.cacMinor,x.currency)))+'</td><td>'+esc(String(x.attributionCoverage||'unknown').replaceAll('_',' '))+'</td></tr>').join(''))+
(lifetimeCampaignRows.length?'':'<div class="empty">Campaign-level results appear when campaign spend and first-touch customer attribution are recorded.</div>')+
'<h3>Customer lifetime, payback & retention-adjusted profitability</h3>'+table(["Customer","Channel / campaign","Currency","Realized contribution","Predicted lifetime","CAC","LTV:CAC","Actual payback","Modeled payback","Retention","Confidence / growth quality"],lifetimeCustomerRows.slice(0,150).map((x:any)=>'<tr><td>'+esc(String(x.ownerId||''))+'</td><td>'+esc(String(x.channel||'—'))+' / '+esc(String(x.campaign||'—'))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+esc(financeMinor(x.realizedContributionToDateMinor,x.currency))+'</td><td>'+(x.predictedLifetimeContributionMinor==null?'Insufficient evidence':esc(financeMinor(x.predictedLifetimeContributionMinor,x.currency)))+'</td><td>'+(x.cacMinor==null?'—':esc(financeMinor(x.cacMinor,x.currency)))+'</td><td>'+(x.ltvCacRatio==null?'—':Number(x.ltvCacRatio).toFixed(2)+'×')+'</td><td>'+(x.actualPaybackMonth?esc(String(x.actualPaybackMonth)):'Not yet observed')+'</td><td>'+(x.modeledPaybackMonths==null?'—':Number(x.modeledPaybackMonths).toFixed(2)+' months')+'</td><td>'+(x.observedRetentionRate==null?'—':Number(x.observedRetentionRate).toFixed(2)+'%')+'</td><td>'+esc(String(x.forecastConfidence||'unknown').replaceAll('_',' '))+' · '+esc(String(x.growthQuality||'unknown').replaceAll('_',' '))+'</td></tr>').join(''))+
(lifetimeCustomerRows.length?'':'<div class="empty">No customer rows have enough monthly snapshot evidence for this report.</div>')+
(lifetimeAcquisitionData.generatedAt?'<p class="muted">As of '+esc(String(lifetimeAcquisitionData.periodMonth||''))+' · '+Number(lifetimeAcquisitionData.projectionHorizonMonths||0)+'-month projection · '+Number(lifetimeAcquisitionData.discountRateBps||0)+' bps monthly discount · generated '+esc(new Date(String(lifetimeAcquisitionData.generatedAt)).toLocaleString())+'</p>':'')+
(lifetimeLimitations.length?'<ul>'+lifetimeLimitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join('')+'</ul>':'')+
'<p class="muted">Modelled lifetime value is a management estimate, not a guaranteed forecast. Actual payback appears only when recorded cumulative contribution reaches CAC. This report is read-only and does not change subscriptions, charges, acquisition spend or cost ledgers.</p></section>'+
'<section class="panel"><div class="eyebrow">MARGIN PROTECTION · ADMIN ONLY</div><h2>Customer margin alerts</h2><p>Versioned thresholds compare the latest recorded subscription MRR with directly attributed Batch 20 service costs. Currency remains isolated; shared overhead is not allocated.</p><form id="finance-margin-policy-form" class="form-grid"><label>Policy scope<select name="scopeType"><option value="global">Global default for this currency</option><option value="customer">Specific customer override</option></select></label><label>Customer account UUID · required for customer scope<input name="ownerId" placeholder="Customer UUID (leave blank for global)"></label><label>Currency<input name="currency" value="UGX" maxlength="3" required></label><label>Minimum gross margin %<input name="minGrossMarginPct" type="number" min="0" max="100" step="0.01" value="40"></label><label>Minimum contribution · minor units (optional)<input name="minContributionMinor" type="number" min="0" step="1" placeholder="e.g. 50000"></label><label>Effective from · first day of month<input name="effectiveFrom" type="date" value="'+new Date().toISOString().slice(0,7)+'-01" required></label><button class="primary" type="submit">Save versioned margin policy</button></form><div class="billing-actions"><button class="secondary" data-finance-margin-evaluate>Evaluate customer margins</button><button class="secondary" data-finance-margin-refresh>Refresh alerts</button></div><div class="billing-metrics"><div><small>Recorded margin alerts</small><b>'+Number(marginAlertData.count||0)+'</b></div><div><small>Pending in-app notifications</small><b>'+marginAlertRows.filter((x:any)=>x.notificationStatus==="pending").length+'</b></div></div>'+table(["Period","Customer","Currency","Alert","Gross margin","Contribution","Notification"],marginAlertRows.slice(0,100).map((x:any)=>'<tr><td>'+esc(String(x.periodMonth||""))+'</td><td>'+esc(String(x.ownerId||""))+'</td><td>'+esc(String(x.currency||""))+'</td><td>'+esc(String(x.alertType||"").replaceAll("_"," "))+'</td><td>'+(x.grossMarginPct==null?"—":Number(x.grossMarginPct).toFixed(2)+"%")+'</td><td>'+esc(financeMinor(x.grossContributionMinor,x.currency))+'</td><td>'+esc(String(x.notificationStatus||"pending"))+'</td></tr>').join(""))+(marginAlertRows.length?"":'<div class="empty">No margin alerts recorded. Add a policy and evaluate the latest captured revenue snapshot.</div>')+'<p class="muted">Alert creation is idempotent and creates an in-app notification outbox record. External email/SMS delivery is not enabled. Metered AI and worker costs remain excluded until reconciled into the service-cost ledger, preventing double counting.</p></section>'+
 '<h3>Forecast accuracy</h3>'+table(["Horizon","Currency","Observations","Mean absolute percentage error","Mean absolute error"],forecastAccuracyRows.map((x:any)=>'<tr><td>'+Number(x.horizonDays||0)+' days</td><td>'+esc(String(x.currency||""))+'</td><td>'+Number(x.observations||0)+'</td><td>'+(x.meanAbsolutePercentageError==null?"—":Number(x.meanAbsolutePercentageError).toFixed(2)+"%")+'</td><td>'+esc(financeMinor(x.meanAbsoluteErrorMinor,x.currency))+'</td></tr>').join(""))+
 (forecastAccuracyRows.length?"":'<div class="empty">Forecast accuracy will appear when a later monthly revenue snapshot falls within the measurement window of a saved forecast.</div>')+
 (revenueLimitations.length?'<ul>'+revenueLimitations.map((x:string)=>'<li>'+esc(String(x))+'</li>').join("")+'</ul>':"")+'</section>'+
  (!d.byCurrency?'<div class="panel"><div class="empty">Financial data will appear after an authorized finance administrator session and the Batch 12 staging migration are enabled.</div></div>':"")+
 (currencies.length?'<div class="section-title"><div class="eyebrow">REVENUE & SUBSCRIPTION ECONOMICS</div><h2>Performance by currency</h2></div><div class="billing-metrics">'+currencies.map((x:any)=>'<div><small>'+esc(String(x.currency))+' · Net collected</small><b>'+esc(financeMinor(x.netRevenueMinor,x.currency))+'</b><span>Gross '+esc(financeMinor(x.grossRevenueMinor,x.currency))+' · Refunds '+esc(financeMinor(x.refundsMinor,x.currency))+'</span><span>MRR '+esc(financeMinor(x.mrrMinor,x.currency))+' · ARR '+esc(financeMinor(x.arrMinor,x.currency))+'</span><span>'+Number(x.successfulPayments||0)+' successful · '+Number(x.failedPayments||0)+' failed</span><span>Success '+Number(x.paymentSuccessRatePct||0)+'% · Refund rate '+Number(x.refundRatePct||0)+'%</span></div>').join("")+'</div>':"")+
 '<div class="two-col">'+
 '<section class="panel"><h3>Revenue by subscription tier</h3>'+table(["Plan","Active subscriptions","MRR"],tiers.map((x:any)=>'<tr><td>'+esc(String(x.plan_name||x.plan_code))+'</td><td>'+Number(x.active_subscriptions||0)+'</td><td>'+esc(financeMinor(x.mrr_minor,x.currency))+' '+esc(String(x.currency||""))+'</td></tr>').join(""))+'</section>'+
 '<section class="panel"><h3>Refunds & chargebacks</h3><div class="billing-metrics"><div><small>Pending refunds</small><b>'+Number(refunds.pending||0)+'</b></div><div><small>Completed refunds</small><b>'+Number(refunds.succeeded||0)+'</b></div><div><small>Open disputes</small><b>'+Number(chargebacks.open||0)+'</b></div></div><p>Outstanding chargeback exposure is reported separately by currency below.</p>'+((chargebacks.exposure||[]).map((x:any)=>'<p><b>'+esc(String(x.currency))+'</b> · '+esc(financeMinor(x.amountMinor,x.currency))+'</p>').join(""))+'</section></div>'+
 '<section class="panel"><h3>Refund review queue</h3>'+(refundQueue.length?table(["Refund","Customer","Amount","Status","Reason"],refundQueue.map((x:any)=>'<tr><td>'+esc(String(x.id).slice(0,8))+'…</td><td>'+esc(String(x.ownerId).slice(0,8))+'…</td><td>'+esc(financeMinor(x.amountMinor,x.currency))+' '+esc(String(x.currency))+'</td><td>'+esc(String(x.status))+'</td><td>'+esc(String(x.reason||""))+'</td></tr>').join("")):'<div class="empty">No pending refunds.</div>')+'</section>'+
 '<section class="panel"><h3>Chargeback response & evidence readiness</h3><div class="billing-metrics"><div><small>Overdue responses</small><b>'+Number(deadlines.overdue||0)+'</b></div><div><small>Due within 72 hours</small><b>'+Number(deadlines.dueSoon||0)+'</b></div><div><small>Active cases</small><b>'+disputes.filter((x:any)=>["open","under_review"].includes(x.status)).length+'</b></div></div>'+(disputes.length?table(["Case","Customer","Amount","Status","Response due","Evidence","Action"],disputes.map((x:any)=>{const items=disputeEvidence.filter((e:any)=>e.case_id===x.id);const verified=items.filter((e:any)=>e.status==="verified").length;const due=Date.parse(x.response_due_at||"");const urgency=Number.isFinite(due)?(due<Date.now()?"OVERDUE":due-Date.now()<=72*60*60*1000?"DUE SOON":"Scheduled"):"No deadline";return '<tr><td>'+esc(String(x.provider_case_id||x.id))+'</td><td>'+esc(String(x.owner_id).slice(0,8))+'…</td><td>'+esc(financeMinor(x.amount_minor,x.currency))+' '+esc(String(x.currency))+'</td><td>'+esc(String(x.status))+' / '+esc(String(x.stage||"—"))+'</td><td>'+esc(billingDate(x.response_due_at))+' · '+esc(urgency)+'</td><td>'+verified+'/'+items.length+' verified</td><td><button class="quiet" data-finance-evidence="'+esc(String(x.id))+'">Manage evidence</button></td></tr>';}).join("")):'<div class="empty">No provider dispute cases were returned.</div>')+'<p class="muted">Evidence metadata points to private storage objects; this control does not submit evidence to Flutterwave. Provider submission remains a separate, explicitly approved action.</p></section>'+
 '<div class="two-col"><section class="panel"><h3>Failed-payment recovery</h3><div class="billing-metrics"><div><small>Open attempts</small><b>'+Number(recovery.openAttempts||0)+'</b></div><div><small>Scheduled recovery</small><b>'+Number(recovery.scheduledRetries||0)+'</b></div><div><small>Exhausted</small><b>'+Number(recovery.exhausted||0)+'</b></div><div><small>Recovered in period</small><b>'+Number(recovery.recovered||0)+'</b></div><div><small>Recovery rate</small><b>'+Number(recovery.recoveryRatePct||0)+'%</b></div></div><p>Mobile-money retries remain customer-authorized; no unattended debit is initiated.</p></section>'+
 '<section class="panel"><h3>Fraud & suspicious-transaction indicators</h3>'+(risks.length?table(["Customer","Signals","Failed / 24h","Disputes"],risks.map((x:any)=>'<tr><td><button class="quiet" data-finance-customer="'+esc(String(x.ownerId))+'">'+esc(String(x.ownerId).slice(0,8))+'…</button></td><td>'+esc((x.signals||[]).join(", ").replaceAll("_"," "))+'</td><td>'+Number(x.failedPayments24h||0)+'</td><td>'+Number(x.disputeCases||0)+'</td></tr>').join("")):'<div class="empty">No current indicators met the configured review thresholds. These are review signals, not automatic fraud findings.</div>')+'</section></div>'+
 '<section class="panel"><h3>Customer financial profiles</h3>'+table(["Customer","Plan","Status","Payments","Realized lifetime value","Refunded"],customers.map((x:any)=>'<tr><td><button class="quiet" data-finance-customer="'+esc(String(x.ownerId))+'">'+esc(String(x.email||x.ownerId))+'</button></td><td>'+esc(String(x.planCode||"—"))+'</td><td>'+esc(String(x.subscriptionStatus||"—"))+'</td><td>'+Number(x.paymentCount||0)+'</td><td>'+esc(financeMinor(x.realizedLifetimeValueMinor,x.currency))+' '+esc(String(x.currency))+'</td><td>'+esc(financeMinor(x.refundedMinor,x.currency))+'</td></tr>').join(""))+'</section>'+
 (financeState.customer?'<section class="panel"><h3>Customer transaction profile</h3><button class="quiet" data-finance-customer-close>Close profile</button><pre class="finance-json">'+esc(JSON.stringify(financeState.customer,null,2))+'</pre></section>':"")+
 '<section class="panel"><h3>Failed-payment review queue</h3>'+(failedQueue.length?table(["Customer","Amount","Status","Failure","Attempt"],failedQueue.map((x:any)=>'<tr><td>'+esc(String(x.ownerId).slice(0,8))+'…</td><td>'+esc(financeMinor(x.amountMinor,x.currency))+' '+esc(String(x.currency))+'</td><td>'+esc(String(x.status))+'</td><td>'+esc(String(x.failureCode||"—"))+'</td><td>'+Number(x.attemptNumber||0)+'</td></tr>').join("")):'<div class="empty">No failed-payment recovery records.</div>')+'</section>'+
 '<section class="panel"><h3>Settlement exceptions</h3>'+(exceptions.length?table(["Settlement","Currency","Difference","Expected","Actual","Status","Action"],exceptions.map((x:any)=>'<tr><td>'+esc(String(x.providerSettlementId))+'</td><td>'+esc(String(x.currency))+'</td><td>'+esc(String(x.code))+'</td><td>'+esc(x.expectedMinor===null?"—":financeMinor(x.expectedMinor,x.currency))+'</td><td>'+esc(x.actualMinor===null?"—":financeMinor(x.actualMinor,x.currency))+'</td><td>'+esc(String(x.status))+'</td><td><button class="quiet" data-finance-resolve="'+esc(String(x.id))+'">Resolve</button></td></tr>').join("")):'<div class="empty">No unresolved settlement exceptions.</div>')+'</section>'+
 '<section class="panel"><h3>Flutterwave settlement reconciliation</h3><p>Fetch provider settlements, match settlement charge IDs to verified local transactions and preserve unresolved differences for review.</p><div class="form-grid"><label>From<input id="finance-settlement-from" type="date"></label><label>To<input id="finance-settlement-to" type="date"></label></div><div class="billing-actions"><button class="secondary" data-finance-refund-reconcile>Reconcile pending refunds</button><button class="primary" data-finance-reconcile>Reconcile settlements</button><button class="secondary" data-finance-export="payments">Export payments CSV</button><button class="secondary" data-finance-export="refunds">Export refunds CSV</button><button class="secondary" data-finance-export="subscriptions">Export subscriptions CSV</button><button class="secondary" data-finance-export="chargebacks">Export chargebacks CSV</button><button class="secondary" data-finance-export="settlements">Export settlements CSV</button><button class="secondary" data-finance-export="costs">Export service costs CSV</button></div><p class="muted">Settlement data is only considered matched when complete provider line items reconcile to local verified charges.</p></section>'+
 `<section class="panel scenario-intelligence"><div class="eyebrow">SCENARIO INTELLIGENCE · BATCH 46</div><h2>Model decisions before committing capital</h2><p>Build a deterministic monthly model from explicit assumptions, compare downside/base/upside outcomes and preserve an immutable, hash-linked snapshot. Amounts below are integer minor units in the selected currency. The model does not post transactions or execute funding decisions.</p><div class="form-grid">
<label>Scenario name<input id="finance-scenario-name" maxlength="100" value="November operating plan"></label>
<label>Currency (ISO 4217)<input id="finance-scenario-currency" maxlength="3" value="UGX"></label>
<label>Reporting month<input id="finance-scenario-month" type="month" value="${new Date().toISOString().slice(0,7)}"></label>
<label>Opening cash · minor units<input id="finance-scenario-opening" type="number" min="0" step="1" value="0"></label>
<label>Monthly recurring revenue baseline · minor units<input id="finance-scenario-revenue" type="number" min="0" step="1" value="0"></label>
<label>Monthly variable costs · minor units<input id="finance-scenario-variable" type="number" min="0" step="1" value="0"></label>
<label>Monthly fixed costs · minor units<input id="finance-scenario-fixed" type="number" min="0" step="1" value="0"></label>
<label>Monthly capex · minor units<input id="finance-scenario-capex" type="number" min="0" step="1" value="0"></label>
<label>Revenue growth · basis points<input id="finance-scenario-growth" type="number" min="-10000" max="5000" step="25" value="0"></label>
<label>Monthly churn · basis points<input id="finance-scenario-churn" type="number" min="0" max="10000" step="25" value="0"></label>
<label>Collection rate · basis points<input id="finance-scenario-collection" type="number" min="0" max="10000" step="25" value="10000"></label>
<label>Monthly discount · basis points<input id="finance-scenario-discount" type="number" min="0" max="5000" step="25" value="100"></label>
<label>Projection horizon · months<input id="finance-scenario-horizon" type="number" min="1" max="60" step="1" value="12"></label>
<label>Evidence months observed<input id="finance-scenario-evidence-months" type="number" min="0" max="60" step="1" value="0"></label>
<label>Source coverage · basis points<input id="finance-scenario-coverage" type="number" min="0" max="10000" step="100" value="0"></label>
<label>Evidence age · days<input id="finance-scenario-age" type="number" min="0" max="3650" step="1" value="999"></label>
<label class="full">Evidence references · one per line<textarea id="finance-scenario-evidence-refs" rows="2" placeholder="budget approval ID, verified ledger export reference, cash snapshot ID"></textarea></label>
</div><div class="billing-actions"><button class="secondary" data-finance-scenario-baseline>Load verified ledger baseline</button><button class="primary" data-finance-scenario-save>Calculate & save immutable snapshot</button><button class="secondary" data-finance-scenario-refresh>Refresh saved scenarios</button></div>
${financeState.scenarioBaseline?'<p class="muted">Verified baseline loaded for '+esc(String(financeState.scenarioBaseline.periodMonth||''))+'. Source currencies: '+(financeState.scenarioBaseline.byCurrency||[]).map((x:any)=>esc(String(x.currency))).join(', ')+'. Subscription MRR and cash snapshots are separate evidence; direct service costs are displayed as context and are not automatically classified as variable or fixed costs.</p>':''}
<p class="muted">Scenario shocks are explicitly illustrative. Evidence confidence reflects supplied evidence coverage, not a statistical confidence interval. Use verified source references and have assumptions reviewed before decisions.</p>
<h3>Saved scenario evidence</h3>
${(Array.isArray(financeState.scenarioSnapshots?.snapshots)?financeState.scenarioSnapshots!.snapshots:[]).length?table(["Scenario","Period","Currency","Confidence","Ending cash","Break-even","Saved"],(financeState.scenarioSnapshots!.snapshots as any[]).map((x:any)=>'<tr><td>'+esc(String(x.scenarioName||''))+'</td><td>'+esc(String(x.periodMonth||''))+'</td><td>'+esc(String(x.currency||''))+'</td><td>'+esc(String(x.result?.confidence||'unknown').replaceAll('_',' '))+'</td><td>'+esc(financeMinor(x.result?.base?.endingCashMinor,x.currency))+'</td><td>'+esc(String(x.result?.base?.breakEvenStatus||'unknown').replaceAll('_',' '))+'</td><td>'+esc(new Date(String(x.createdAt)).toLocaleString())+'</td></tr>').join('')):'<div class="empty">No saved scenario snapshots. Enter verified baseline assumptions and save your first model.</div>'}
<p class="muted">Saved snapshots are append-only and administrator-only. Each record preserves model inputs, outputs, evidence references and SHA-256 digests. A saved run is not an approved budget or an instruction to spend.</p></section>`+

 '<section class="panel"><div class="eyebrow">CREDIT UNIT ECONOMICS · FINANCE ADMIN ONLY</div><h2>Credit pricing & subscription allowance calculator</h2><p>Calculate a non-binding price floor from measured costs or a conservative subscription credit ceiling. Enter actual evidence from invoices and infrastructure records; no provider rates are assumed.</p><div class="form-grid"><label>Scenario<select id="finance-credit-pricing-mode"><option value="credit_pack">Prepaid credit pack price floor</option><option value="subscription">Monthly subscription credit ceiling</option></select></label><label>Currency (ISO 4217)<input id="finance-credit-pricing-currency" value="USD" maxlength="3"></label><label>Payment fee · basis points<input id="finance-credit-pricing-fee" type="number" min="0" max="5000" step="1" value="0"></label><label>VAT on payment fee · basis points<input id="finance-credit-pricing-fee-vat" type="number" min="0" max="3000" step="1" value="0"></label><label>Target contribution margin · basis points<input id="finance-credit-pricing-margin" type="number" min="0" max="9000" step="1" value="6000"></label><label>Fixed payment fee · minor units<input id="finance-credit-pricing-fixed-fee" type="number" min="0" step="1" value="0"></label><label>Provider invoice cost · minor units<input id="finance-credit-pricing-provider-cost" type="number" min="0" step="1" placeholder="Required for credit packs"></label><label>Allocated infrastructure cost · minor units<input id="finance-credit-pricing-infra-cost" type="number" min="0" step="1" placeholder="Required for credit packs"></label><label>Expected retry cost · minor units<input id="finance-credit-pricing-retry-cost" type="number" min="0" step="1" placeholder="Required for credit packs"></label><label>Credit units in pack<input id="finance-credit-pricing-units" type="number" min="1" step="1" placeholder="Required for credit packs"></label><label>Monthly subscription price · minor units<input id="finance-credit-pricing-monthly-price" type="number" min="0" step="1" placeholder="Required for subscription"></label><label>Monthly fixed service cost · minor units<input id="finance-credit-pricing-fixed-service" type="number" min="0" step="1" placeholder="Required for subscription"></label><label>Measured variable cost per credit · minor units<input id="finance-credit-pricing-variable-credit" type="number" min="0.000001" step="any" placeholder="Required for subscription"></label></div><button class="primary" data-finance-credit-pricing>Calculate evidence-based scenario</button>'+(financeState.creditPricingScenario?'<div class="billing-metrics"><div><small>Scenario result</small><b>'+esc(String(financeState.creditPricingScenario.mode||""))+'</b></div><div><small>'+(financeState.creditPricingScenario.mode==="subscription"?"Monthly subscription price":"Minimum pack price")+'</small><b>'+esc(financeMinor(financeState.creditPricingScenario.mode==="subscription"?financeState.creditPricingScenario.pricing?.monthlyPriceMinor:financeState.creditPricingScenario.pricing?.minimumPriceMinor,financeState.creditPricingScenario.pricing?.currency||"USD"))+'</b></div><div><small>Maximum monthly credits</small><b>'+esc(String(financeState.creditPricingScenario.pricing?.maximumIncludedCredits??"—"))+'</b></div><div><small>Projected contribution margin</small><b>'+esc(String((Number(financeState.creditPricingScenario.pricing?.projectedMarginBps??financeState.creditPricingScenario.pricing?.actualMarginBps??0)/100).toFixed(2)))+'%</b></div></div><pre class="code-block">'+esc(JSON.stringify(financeState.creditPricingScenario.pricing,null,2))+'</pre>':'<div class="empty">No pricing scenario has been calculated. Enter measured costs for the selected scenario.</div>')+'<p class="muted">Scenario only: no customer charge, subscription entitlement change, credit grant, provider request or database write is performed. The calculated subscription allowance is a ceiling, not an automatic grant.</p></section>'+
 creditPricingPanel.render()+
 invoiceBackedAllowancePanel()+
 '<section class="panel"><h3>Financial audit & protected actions</h3><p>Exports, reconciliation and exception resolutions are recorded against the authenticated administrator. Audit records are append-only.</p><button class="secondary" data-finance-audit>Load recent audit trail</button><div id="finance-audit-results"></div></section>';
}
async function loadFinanceWorkspace(){
 if(financeRefreshBusy)return;
 financeRefreshBusy=true;financeState.loading=true;financeState.error="";render();
 try{const [dashboard,disputes,customerSuccess,growth,forecast,revenue,revenueMovement,cashflowForecast,cashflowReconciliation,liquidityGuardrails,liquidityAlerts,liquidityStress,profitability,subscriptionEconomics,marginAlerts,profitabilityTrends,sharedCostAllocations,lifetimeAcquisition,scenarioSnapshots,remediations,assurance,reviewInbox,reviewerPerformance,projects,projectMembers,aiUsageReconciliation]=await Promise.all([apiRequest<FinanceDashboard>("/api/admin/finance/command-centre"),apiRequest<FinanceDashboard>("/api/admin/finance/disputes"),apiRequest<FinanceDashboard>("/api/admin/customer-success/overview"),apiRequest<FinanceDashboard>("/api/admin/customer-success/growth"),apiRequest<FinanceDashboard>("/api/admin/finance/predictive-overview").catch(()=>({forecast:null})),apiRequest<FinanceDashboard>("/api/admin/finance/revenue-retention").catch(()=>({intelligence:null})),apiRequest<FinanceDashboard>("/api/admin/finance/revenue-movement").catch(()=>({movementIntelligence:null})),apiRequest<FinanceDashboard>("/api/admin/finance/cashflow-forecast").catch(()=>({cashflowForecast:null})),apiRequest<FinanceDashboard>("/api/admin/finance/cashflow-reconciliation").catch(()=>({reconciliation:null})),apiRequest<FinanceDashboard>("/api/admin/finance/liquidity-guardrails").catch(()=>({guardrails:null})),apiRequest<FinanceDashboard>("/api/admin/finance/liquidity-alerts").catch(()=>({alerts:null})),apiRequest<FinanceDashboard>("/api/admin/finance/liquidity-stress").catch(()=>({stress:null})),apiRequest<FinanceDashboard>("/api/admin/finance/profitability").catch(()=>({profitability:null})),apiRequest<FinanceDashboard>("/api/admin/finance/subscription-economics?periodMonth="+encodeURIComponent(financeState.subscriptionEconomicsPeriod)).catch(()=>({economics:null})),apiRequest<FinanceDashboard>("/api/admin/finance/margin-alerts").catch(()=>({marginAlerts:null})),apiRequest<FinanceDashboard>("/api/admin/finance/profitability-trends?months=12").catch(()=>({trends:null})),apiRequest<FinanceDashboard>("/api/admin/finance/shared-cost-allocations?months=12").catch(()=>({allocations:null})),apiRequest<FinanceDashboard>("/api/admin/finance/customer-lifetime-acquisition-economics?periodMonth="+encodeURIComponent(financeState.subscriptionEconomicsPeriod)+"&discountRateBps="+financeState.lifetimeDiscountBps+"&horizonMonths="+financeState.lifetimeHorizonMonths).catch(()=>({economics:null})),apiRequest<FinanceDashboard>("/api/admin/finance/scenarios?limit=25").catch(()=>({snapshots:[]})),apiRequest<{actions:Array<Record<string,any>>}>("/api/finance/remediations"+(financeState.remediationProjectId?"?projectId="+encodeURIComponent(financeState.remediationProjectId):"")).catch(error=>({actions:[],loadError:error instanceof Error?error.message:"Remediation register unavailable."})),apiRequest<FinanceDashboard>("/api/finance/remediations/assurance").catch(error=>({loadError:error instanceof Error?error.message:"Executive assurance summary unavailable."})),apiRequest<{actions:Array<Record<string,any>>;counts:Record<string,number>;policy:Record<string,any>}>("/api/finance/remediations/inbox").catch(()=>({actions:[],counts:{total:0,awaitingReview:0,overdue:0,dueSoon:0,onTrack:0,completed:0},policy:{dueSoonHours:72}})),apiRequest<FinanceDashboard>("/api/finance/remediations/reviewer-performance").catch(error=>({loadError:error instanceof Error?error.message:"Reviewer performance analytics unavailable."})),apiRequest<{projects:Array<Record<string,any>>}>("/api/projects").catch(()=>({projects:[]})),financeState.remediationProjectId?apiRequest<{owner:any;members:Array<Record<string,any>>}>("/api/projects/"+encodeURIComponent(financeState.remediationProjectId)+"/members").catch(()=>({owner:null,members:[]})):Promise.resolve({owner:null,members:[]}),apiRequest<{events:Array<Record<string,any>>;summary:Record<string,number>}>("/api/admin/finance/ai-usage-reconciliation?limit=50").catch(()=>({events:[],summary:{returned:0,invoiceConfirmed:0,estimatedOnly:0,providerReportedNotInvoicePosted:0,unpriced:0,ambiguousInvoiceAttribution:0}}))]);financeState.data=dashboard;financeState.disputes=disputes;financeState.customerSuccess=customerSuccess.overview||null;financeState.growth=growth.growth||null;financeState.forecast=forecast.forecast||null;financeState.revenue=revenue.intelligence||null;financeState.revenueMovement=revenueMovement.movementIntelligence||null;financeState.cashflowForecast=cashflowForecast.cashflowForecast||null;financeState.cashflowReconciliation=cashflowReconciliation.reconciliation||null;financeState.liquidityGuardrails=liquidityGuardrails.guardrails||null;financeState.liquidityAlerts=liquidityAlerts.alerts?{...liquidityAlerts.alerts,refresh:(liquidityAlerts as any).refresh||null}:null;financeState.liquidityStress=liquidityStress.stress||null;financeState.profitability=profitability.profitability||null;financeState.subscriptionEconomics=subscriptionEconomics.economics||null;financeState.marginAlerts=marginAlerts.marginAlerts||null;financeState.profitabilityTrends=profitabilityTrends.trends||null;financeState.sharedCostAllocations=sharedCostAllocations.allocations||null;financeState.lifetimeAcquisition=lifetimeAcquisition.economics||null;financeState.scenarioSnapshots=scenarioSnapshots||{snapshots:[]};financeState.remediations=remediations.actions||[];financeState.assurance=assurance;financeState.reviewInbox=reviewInbox as any;financeState.reviewerPerformance=reviewerPerformance;financeState.remediationLoadError=(remediations as any).loadError||"";financeState.projects=projects.projects||[];financeState.projectMembers=projectMembers as any;financeState.aiUsageReconciliation=aiUsageReconciliation;}
 catch(error){financeState.error=error instanceof Error?error.message:"Financial intelligence could not be loaded. Verify finance-admin access and staging readiness.";}
 finally{financeState.loading=false;financeRefreshBusy=false;if(state.tab==="finance")render();}
}
function startFinanceAutoRefresh(){if(financeRefreshTimer)clearInterval(financeRefreshTimer);financeRefreshTimer=setInterval(()=>{if(state.tab==="finance"&&document.visibilityState==="visible")void loadFinanceWorkspace();},60000);}
function stopFinanceAutoRefresh(){if(financeRefreshTimer){clearInterval(financeRefreshTimer);financeRefreshTimer=null;}}
async function exportFinanceReport(kind:string){
 try{
  const result=await apiRequest<{rows:Array<Record<string,unknown>>;generatedAt:string;truncated:boolean}>("/api/admin/finance/export?kind="+encodeURIComponent(kind));
  const rows=result.rows||[];const keys=[...new Set(rows.flatMap(row=>Object.keys(row)))];
  const cell=(value:unknown)=>'"'+String(value??"").replaceAll('"','""')+'"';
  const csv=[keys.map(cell).join(","),...rows.map(row=>keys.map(key=>cell(row[key])).join(","))].join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="executive-visuals-"+kind+"-"+new Date().toISOString().slice(0,10)+".csv";a.click();URL.revokeObjectURL(url);
  financeState.error=result.truncated?"Export reached the configured row limit; narrow the reporting period before relying on a complete extract.":"";
 }catch(error){financeState.error=error instanceof Error?error.message:"Financial export failed.";}render();
}
function renderNav(){const groups=["Workspace","Explore","Plan & direct","Create","Refine","Manage"];$<HTMLElement>("#nav").innerHTML=groups.map(g=>'<div class="nav-group"><small>'+g+'</small>'+tabs.filter(t=>t.group===g&&(t.id!=="admin"||isAdminOperationsAllowed())).map(t=>'<button class="nav-item '+(state.tab===t.id?"active":"")+'" data-tab="'+t.id+'"><i>'+t.icon+'</i><span>'+t.label+'</span></button>').join("")+'</div>').join("");}
function render(){renderNav();const views:Record<Tab,()=>string>={home,explore,cloud:cloudWorkspace,knowledge:renderKnowledgeWorkspacePanel,series,director,canvas,characters,cinema,images,video,voice,vector:renderVectorWorkspacePanel,enhance,campaigns,library,engines,settings,capabilities,provenance,runtime,readiness,billing:billingWorkspace,finance:financeWorkspace,admin:renderAdminOperationsWorkspacePanel};$<HTMLElement>("#view").innerHTML=views[state.tab]();$<HTMLElement>("#view").dataset.knowledgeView=state.tab==="knowledge"?"true":"false";$<HTMLElement>("#view").dataset.adminOperations=state.tab==="admin"?"true":"false";$<HTMLElement>("#view").dataset.vectorView=state.tab==="vector"?"true":"false";$<HTMLElement>("#crumb").textContent=tabs.find(t=>t.id===state.tab)?.label||"Workspace";}
function exportData(){const blob=new Blob([JSON.stringify({product:"EXECUTIVE VISUALS",schemaVersion:2,projects:state.projects,tasks:state.tasks,shots:state.shots,characters:state.characters,seriesPlans:state.seriesPlans,brandKit:state.brandKit,brandKits:state.savedBrandKits,activeBrandKitPresetId:state.activeBrandKitPresetId,campaignTemplates:state.campaignTemplates,assets:state.assets,agencyEngagements:state.agencyEngagements,workflow:state.graph,transformationDrafts:state.transformationDrafts},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="executive-visuals-project.json";a.click();URL.revokeObjectURL(url);}
async function publishBriefToCloud(){
 const project=state.projects.find(item=>item.id===state.activeProject);
 if(!project){state.cloudMessage="Create or select a creative brief first.";state.tab="director";render();return;}
 state.cloudMessage="Saving the production brief and creative bible…";render();
 try{
  await ensureApiProject(project);
  const duration=state.plan.match(/DURATION:\s*([^\n]+)/)?.[1]||"Not specified";
  const existingSettings=state.cloudProjects.find(item=>item.id===state.cloudProjectLinks[project.id]?.id)?.settings||{};
  const settings={...existingSettings,schemaVersion:1,creativeProduction:{version:4,project:{id:project.id,apiProjectId:project.apiProjectId,creativeDirectionArtifactId:project.creativeDirectionArtifactId,creativeDirectionRevision:project.creativeDirectionRevision,storyboardArtifactId:project.storyboardArtifactId,storyboardRevision:project.storyboardRevision,name:project.name,brief:project.brief,audience:project.audience,style:project.style,duration,created:project.created,creativeBriefInput:project.creativeBriefInput,modelCreativeDirection:project.modelCreativeDirection,modelStoryboard:project.modelStoryboard},blueprint:state.plan,creativeDNA:project.creativeDNA||null,storyboard:project.storyboard||null,shots:state.shots,characters:state.characters,variants:state.variants,seriesPlans:state.seriesPlans}};
  const link=state.cloudProjectLinks[project.id];
  let saved:{id:string;name:string;revision:number};
  if(link){
   const result=await apiRequest<{project:{id:string;name:string;revision:number}}>("/api/cloud/projects/"+link.id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({expectedRevision:state.cloudProjects.find(item=>item.id===link.id)?.revision??link.revision,name:project.name,description:project.brief,settings})});
   saved=result.project;
  }else{
   const result=await apiRequest<{project:{id:string;name:string;revision:number}}>("/api/cloud/projects",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:project.name,description:project.brief,settings})});
   saved=result.project;
  }
   state.cloudProjectLinks[project.id]={id:saved.id,revision:saved.revision};
  state.cloudProjectId=saved.id;state.cloudMessage="Production saved. Future saves update this same cloud project using revision checks.";
  save();state.tab="cloud";await loadCloudWorkspace();
 }catch(error){state.cloudMessage=error instanceof Error?error.message:"Could not save the production to cloud.";render();}
}
function action(a:string){if(a==="publish-brief-cloud"){void publishBriefToCloud();return;}if(a==="publish-series-cloud"){void publishSeriesToCloud();return;}if(a==="export")exportData();if(a==="validate-graph"){const graph=buildWorkflowGraph();const validation=validateWorkflow(graph);const plan=planWorkflowExecution(graph,{kind:"all"});state.workflowPreview=validation.valid&&plan.valid?"VALID · "+plan.executionOrder.length+" steps\n\nEXECUTION ORDER\n"+plan.executionOrder.map((id,i)=>(i+1)+". "+(graph.nodes.find(n=>n.id===id)?.label||id)).join("\n")+"\n\nNo provider jobs submitted.":"BLOCKED\n"+[...validation.issues,...plan.issues].map(issue=>issue.code+": "+issue.message).join("\n");save();render();}if(a==="add-node"){const n=prompt("Name this workflow step");if(n){state.graph.push(n);save();render();}}if(a==="reset-graph"){state.graph=baseGraph.slice();save();render();}if(a==="shot"){state.shots.push({id:uid(),scene:"New scene",action:"Describe subject action and blocking",camera:"Medium shot",lens:"50mm",movement:"Slow push-in",lighting:"Soft key / natural fill",duration:5});save();render();}if(a==="character"){
 const n=prompt("Character or presenter name");if(!n)return;
 const d=prompt("Visual character bible: appearance, wardrobe, personality and continuity");if(d===null)return;
 const kind=prompt("Identity category: enter FICTIONAL, AUTHORIZED, or NONE.","FICTIONAL")?.trim().toLowerCase();
 let consent:Character["consent"]={kind:"not-granted",scopes:[],evidenceReference:"",expiresAt:""};
 if(kind==="fictional")consent={kind:"fictional",scopes:["likeness","voice","face-animation","lip-sync","identity-transfer"],evidenceReference:"",expiresAt:""};
 if(kind==="authorized"){
  const scopes=(prompt("Authorized scopes (comma-separated): likeness, voice, face-animation, lip-sync, identity-transfer","likeness,voice")||"").split(",").map(x=>x.trim()).filter(Boolean);
  const evidenceReference=prompt("Reference for the signed release or documented permission (do not paste private documents or sensitive data):")||"";
  const expiresAt=prompt("Permission expiry date (YYYY-MM-DD):")||"";
  consent={kind:"authorized",scopes,evidenceReference,expiresAt};
 }
 state.characters.push({id:uid(),name:n,description:d,voice:"Not assigned",consent});save();render();
}if(a==="clip"){const n=prompt("Timeline clip label");if(n)task(n,"Timeline","Timeline record created; source media and render engine required.");}if(a==="clear"&&confirm("Clear browser planning drafts? API-backed projects, assets and jobs will not be deleted.")){localStorage.removeItem(KEY);location.reload();}}

document.addEventListener("click",e=>{
 const target=e.target as HTMLElement;
 const removeShot=target.closest<HTMLElement>("[data-cinema-shot-delete]");
 if(removeShot){const id=removeShot.dataset.cinemaShotDelete||"";state.shots=state.shots.filter(shot=>shot.id!==id);save();render();return;}
});
document.addEventListener("change",event=>{
 const target=event.target as HTMLInputElement|HTMLSelectElement;
 const stageId=target.dataset.agencyStage||target.dataset.agencyInvoice||target.dataset.agencyCost||target.dataset.agencyPaid||target.dataset.agencyDeliverable||"";
 if(!stageId)return;
 const item=state.agencyEngagements.find(entry=>entry.id===stageId);
 if(!item)return;
 try{
  if(target.dataset.agencyStage){item.stage=String(target.value) as AgencyEngagement["stage"];}
  else if(target.dataset.agencyInvoice){item.invoiceStatus=String(target.value) as AgencyEngagement["invoiceStatus"];}
  else if(target.dataset.agencyCost){item.actualCosts=Number(target.value);}
  else if(target.dataset.agencyPaid){item.paidToDate=Number(target.value);}
  else if(target.dataset.agencyDeliverable){
   const deliverable=item.deliverables.find(entry=>entry.id===target.dataset.deliverableId);
   if(!deliverable)return;
   deliverable.status=String(target.value) as AgencyDeliverable["status"];
  }
  item.updatedAt=new Date().toISOString();
  state.agencyEngagements=normalizeAgencyEngagements(state.agencyEngagements) as AgencyEngagement[];
  save();render();
 }catch(error){alert(error instanceof Error?error.message:"Engagement update was rejected.");render();}
});
document.addEventListener("change",e=>{
 const target=e.target as HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement;
 if(!target.matches("[data-cinema-shot-field]"))return;
 const shot=state.shots.find(item=>item.id===target.dataset.shotId);
 const field=target.dataset.cinemaShotField||"";
 const allowed=["scene","action","camera","lens","movement","lighting","duration","framing","angle","cameraBody","focalLength","aperture","colorGrade"];
 if(!shot||!allowed.includes(field))return;
 if(field==="duration"){const value=Number(target.value);if(!Number.isInteger(value)||value<1||value>60){target.value=String(shot.duration);return;}shot.duration=value;}
 else (shot as unknown as Record<string,string>)[field]=target.value.slice(0,600);
 save();
});
document.addEventListener("click",e=>{
 const t=e.target as HTMLElement,action=t.closest<HTMLElement>("[data-google-drive-action]");
 const geminiButton=t.closest<HTMLElement>("[data-cloud-gemini-asset]");
 if(geminiButton){void prepareCloudAssetForGemini(geminiButton.dataset.cloudGeminiAsset||"");return;}
 const exportButton=t.closest<HTMLElement>("[data-cloud-export-asset]");
 if(exportButton){
  const assetId=exportButton.dataset.cloudExportAsset||"";
  void apiRequest<{file:{name:string;webViewLink:string|null}}>("/api/integrations/google-drive/export",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({assetId,projectId:state.cloudProjectId||null})}).then(result=>{state.cloudMessage="Exported "+result.file.name+" to Google Drive."+(result.file.webViewLink?" "+result.file.webViewLink:"");render();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Google Drive export failed.";render();});
  return;
 }
 if(!action)return;
 const mode=action.dataset.googleDriveAction;
 if(mode==="refresh"){googleDriveStatusLoaded=false;void refreshGoogleDriveStatus();return;}
 if(mode==="browse"){void openGoogleDrivePicker();return;}
 if(mode==="connect"){
  void apiRequest<{authorizationUrl:string}>("/api/integrations/google-drive/connect",{method:"POST"}).then(result=>{if(!result.authorizationUrl)throw new Error("Google authorization URL was not returned.");window.location.assign(result.authorizationUrl);}).catch(error=>{googleDriveStatusError=error instanceof Error?error.message:"Google Drive connection could not be started.";googleDriveStatusLoaded=true;render();});
  return;
 }
 if(mode==="disconnect"){
  if(!confirm("Disconnect Google Drive? The saved refresh token will be revoked where possible."))return;
  void apiRequest<{disconnected:boolean;revoked:boolean}>("/api/integrations/google-drive/disconnect",{method:"POST"}).then(result=>{googleDriveConnection={connected:false,email:null,grantedScopes:[]};googleDriveStatusLoaded=true;googleDriveStatusError=result.revoked?"":"Connection removed, but Google revocation could not be confirmed.";render();}).catch(error=>{googleDriveStatusError=error instanceof Error?error.message:"Google Drive could not be disconnected.";render();});
 }
});
document.addEventListener("click",e=>{
 const t=e.target as HTMLElement;
 const saveStoryboardRevision=t.closest<HTMLElement>("[data-model-storyboard-save-revision]");
 if(saveStoryboardRevision){
  const project=state.projects.find(item=>item.id===state.activeProject),board=project?.modelStoryboard;
  if(!project?.apiProjectId||!project.storyboardArtifactId||!board){state.storyboardAiMessage="Generate and save a model storyboard before saving edited revisions.";render();return;}
  saveStoryboardRevision.setAttribute("disabled","true");state.storyboardAiMessage="Validating and saving an immutable storyboard revision…";render();
  void apiRequest<{artifact:CreativeProjectArtifact;unchanged?:boolean;persistence?:{durableAcrossDeploys:boolean;backend?:string}}>("/api/projects/"+encodeURIComponent(project.apiProjectId)+"/creative-artifacts/"+encodeURIComponent(project.storyboardArtifactId)+"/revisions",{
   method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({content:board})
  }).then(async result=>{
   if(!result.unchanged){project.storyboardArtifactId=result.artifact.id;project.storyboardRevision=result.artifact.revision;}
   state.storyboardAiMessage=result.unchanged?"No storyboard changes detected; the existing immutable revision remains current.":"Edited storyboard saved as "+(result.persistence?.backend==="supabase-postgres"?"durable cloud":"local")+" immutable project revision "+result.artifact.revision+"."+(result.persistence?.durableAcrossDeploys===false?" The current runtime uses SQLite; cross-deployment durability is not yet verified.":"");
   save();await refreshCreativeArtifactHistory(project,true);render();
  }).catch(error=>{
   state.storyboardAiMessage=error instanceof Error?error.message:"The edited storyboard revision could not be saved.";render();
  }).finally(()=>saveStoryboardRevision.removeAttribute("disabled"));
  return;
 }
 const restore=t.closest<HTMLElement>("[data-creative-artifact-restore]");
 if(restore){
  const project=state.projects.find(item=>item.id===state.activeProject);
  const artifactId=restore.dataset.creativeArtifactRestore||"";
  if(!project?.apiProjectId||!artifactId)return;
  state.directorAiMessage="Restoring the selected immutable project revision…";render();
  void apiRequest<{artifact:CreativeProjectArtifact}>("/api/projects/"+encodeURIComponent(project.apiProjectId)+"/creative-artifacts/"+encodeURIComponent(artifactId)).then(result=>{
   if(result.artifact.type==="creative_direction"){
    project.modelCreativeDirection=result.artifact.content as ModelCreativeDirection;
    project.creativeDirectionArtifactId=result.artifact.id;project.creativeDirectionRevision=result.artifact.revision;
    project.modelStoryboard=undefined;project.storyboardArtifactId=undefined;project.storyboardRevision=undefined;
    state.directorAiMessage="Restored creative direction revision "+result.artifact.revision+". The previous storyboard was cleared because it may no longer match this direction.";
   }else{
    project.modelStoryboard=result.artifact.content as ModelStoryboard;
    project.storyboardArtifactId=result.artifact.id;project.storyboardRevision=result.artifact.revision;
    state.storyboardAiMessage="Restored storyboard revision "+result.artifact.revision+".";
   }
   save();render();
  }).catch(error=>{state.directorAiMessage=error instanceof Error?error.message:"The selected project revision could not be restored.";render();});
  return;
 }
 const resumeProject=t.closest<HTMLElement>("[data-resume-project]");
 if(resumeProject){const project=state.projects.find(item=>item.id===resumeProject.dataset.resumeProject);if(project){storyboardPreflightContext=null;state.activeProject=project.id;state.prompt=project.brief;state.plan=project.creativeDNA?formatCreativeIntent(project.creativeDNA):"";state.tab="director";save();render();void refreshCreativeArtifactHistory(project,true).then(()=>render()).catch(error=>{state.directorAiMessage=error instanceof Error?error.message:"Could not load saved creative versions.";render();});}return;}
 const resumeSeries=t.closest<HTMLElement>("[data-resume-series]");
 if(resumeSeries){state.activeSeriesId=resumeSeries.dataset.resumeSeries||"";state.tab="series";save();render();return;}
 if(t.closest("[data-readiness-refresh]")){void refreshLiveReadiness();return;}
 if(t.closest("[data-remediation-refresh]")||t.closest("[data-remediation-review-refresh]")){void loadFinanceWorkspace();return;}
 const reviewerProject=t.closest<HTMLElement>("[data-remediation-project-open]");if(reviewerProject){const projectId=reviewerProject.dataset.remediationProjectOpen||"";if(projectId){financeState.remediationProjectId=projectId;void loadFinanceWorkspace();}return;}
 const assuranceReportButton=t.closest<HTMLElement>("[data-assurance-report-export]");if(assuranceReportButton){void (async()=>{try{const report=await apiRequest<Record<string,any>>("/api/finance/remediations/portfolio-report");if(!report.payload||!report.integrity?.sha256)throw new Error("The server returned an incomplete report manifest.");const digestBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(report.payload)));const digest=Array.from(new Uint8Array(digestBytes),value=>value.toString(16).padStart(2,"0")).join("");if(digest!==String(report.integrity.sha256).toLowerCase())throw new Error("Report integrity check failed. The file was not downloaded.");const blob=new Blob([JSON.stringify(report,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="executive-visuals-assurance-"+new Date(String(report.payload.generatedAt)).toISOString().slice(0,10)+".json";link.click();URL.revokeObjectURL(url);financeState.error=report.payload.completeness?.truncated?"Report downloaded and SHA-256 checked, but the record limit was reached. Export smaller batches to obtain complete coverage.":"Report downloaded and SHA-256 checked. This digest detects post-export changes; it is not a digital signature or issuer authentication.";render();}catch(error){financeState.error=error instanceof Error?error.message:"Assurance report could not be exported.";render();}})();return;}
 const auditExportButton=t.closest<HTMLElement>("[data-remediation-audit-export]");if(auditExportButton){const id=auditExportButton.dataset.remediationAuditExport||"";void apiRequest<Record<string,any>>("/api/finance/remediations/"+encodeURIComponent(id)+"/audit-export").then(exportDoc=>{const blob=new Blob([JSON.stringify(exportDoc,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="executive-visuals-remediation-"+id+"-audit-export.json";a.click();URL.revokeObjectURL(url);financeState.error="Audit export prepared. Keep the SHA-256 manifest separately and verify the file before relying on its integrity.";render();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Audit export could not be prepared.";render();});return;}
 if(t.closest("[data-remediation-export]")){const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),actions:financeState.remediations||[]},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="executive-visuals-remediation-register.json";a.click();URL.revokeObjectURL(url);return;}
 const remediationTransition=t.closest<HTMLElement>("[data-remediation-transition]");if(remediationTransition){const id=remediationTransition.dataset.remediationId||"",to=remediationTransition.dataset.remediationTransition||"";void apiRequest("/api/finance/remediations/"+encodeURIComponent(id)+"/transitions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({to,note:"Updated from the Financial Command Centre."})}).then(()=>{financeState.error="Remediation status updated.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Remediation status could not be updated.";render();});return;}
if(t.closest("[data-finance-cashflow-refresh]")){void loadFinanceWorkspace();return;}const cancelTransformation=t.closest<HTMLElement>("[data-cancel-transformation]");if(cancelTransformation){const id=cancelTransformation.dataset.cancelTransformation||"";cancelTransformation.setAttribute("disabled","true");void apiRequest<{plan:{status:string};idempotentReplay:boolean}>("/api/cloud/transformations/"+encodeURIComponent(id)+"/cancel",{method:"POST"}).then(async result=>{state.cloudMessage=result.idempotentReplay?"Transformation plan was already cancelled.":"Transformation plan cancelled before provider submission. No generation or credit charge occurred.";await loadTransformationPlans(state.cloudProjectId);render();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Transformation plan could not be cancelled.";render();});return;}const transformRefresh=t.closest("[data-transformation-refresh]");if(transformRefresh){state.tab="enhance";void loadCloudWorkspace().then(()=>{state.tab="enhance";render();});return;}const cloudLink=t.closest<HTMLElement>("[data-cloud-asset-link]");if(cloudLink){const assetId=cloudLink.dataset.cloudAssetLink||"";void apiRequest<{url:string}>("/api/cloud/assets/"+assetId).then(result=>{cloudAssetUrls.set(assetId,result.url);state.cloudMessage="A short-lived private media link is ready.";render();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Could not create a private media link.";render();});return;}if(t.closest("[data-cloud-upload-cancel]")){cloudUploadAbortController?.abort();state.cloudMessage="Cancelling active and pending uploads…";render();return;}if(t.closest("[data-cloud-refresh]")){void loadCloudWorkspace();return;}if(t.closest("[data-cloud-create-timeline]")){if(!state.cloudProjectId){state.cloudMessage="Select or create a project before creating a timeline.";render();return;}void apiRequest("/api/cloud/timelines",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:state.cloudProjectId,name:"Untitled timeline",timeline:{width:1280,height:720,frameRate:{numerator:24,denominator:1},tracks:[],markers:[]}})}).then(()=>{state.cloudMessage="Cloud timeline created.";return loadCloudWorkspace();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Timeline creation failed.";render();});return;}const storyboardToTimeline=t.closest<HTMLElement>("[data-storyboard-create-timeline]");if(storyboardToTimeline){const project=state.projects.find(item=>item.id===state.activeProject),link=project?.id?state.cloudProjectLinks[project.id]:undefined;if(!project?.storyboard){alert("Compile a storyboard first.");return;}if(!link?.id){alert("Save this production to an authorized cloud project before creating its cloud timeline.");return;}try{const board=project.storyboard,channel=board.audienceContract.toLowerCase(),aspectRatio=channel.includes("tiktok")||channel.includes("reels")||channel.includes("shorts")?"9:16":"16:9";const plan=buildSeriesPlanFromStoryboard(board,{format:project.style.toLowerCase().includes("commercial")?"brand":"documentary",genre:project.style,aspectRatio,frameRate:24,resolution:"1080p",visualStyle:project.style,language:"English",voiceMode:"Natural narration",captions:"Both",music:"Adaptive cinematic score",cameraLanguage:"Mixed cinematic coverage",shotComposition:"Mixed shot scale",pacing:"Cinematic dramatic",colorGrade:"Natural / true-to-life",continuityNotes:"Creative promise: "+board.creativePromise});const episode=plan.seasons[0].episodes[0],document=buildEpisodeTimelineDocument(plan,episode,link.id),timeline={...document,metadata:{source:"creative-storyboard",storyboardTitle:board.title,creativePromise:board.creativePromise,storyboardShotCount:board.shotCount}};state.tab="video";render();void createCloudTimelineFromDocument(link.id,timeline).catch(error=>alert(error instanceof Error?error.message:"Could not create the cloud timeline from this storyboard."));}catch(error){alert(error instanceof Error?error.message:"Could not prepare the storyboard timeline.");}return;}const storyboardBuildTimeline=t.closest<HTMLElement>("[data-storyboard-build-generated-timeline]");
if(storyboardBuildTimeline){void (async()=>{
 const project=state.projects.find(item=>item.id===state.activeProject),approval=state.videoApproval,link=project?.id?state.cloudProjectLinks[project.id]:undefined;
 if(!project||!approval||approval.status!=="succeeded"||!link?.id||approval.projectId!==link.id){alert("Complete all approved generation jobs and link this production to its cloud project first.");return;}
 storyboardBuildTimeline.setAttribute("disabled","true");
 try{
  if(approval.storyboardSource==="model"){
   const modelBoard=approval.approvedModelStoryboard||project.modelStoryboard;
   if(!modelBoard)throw new Error("The approved model storyboard is no longer available in this project.");
   const modelShots=modelBoard.scenes.flatMap(scene=>scene.shots);
   if(approval.jobStatuses.length!==modelShots.length||approval.jobStatuses.some(job=>job.status!=="succeeded"))throw new Error("Every approved model-storyboard shot must finish successfully before it can be placed on a timeline.");
   const assets=await apiRequest<{assets:Array<{id:string;projectId?:string|null;name:string;mediaType:string;size:number;sha256:string;metadata?:Record<string,unknown>}>}>("/api/cloud/assets?projectId="+encodeURIComponent(link.id));
   const episodeShots=modelShots.map(shot=>({id:shot.id,durationSeconds:shot.durationSeconds,prompt:[shot.action,shot.visualPrompt,shot.motionPrompt].filter(Boolean).join("\\n\\n"),status:"planned" as const,camera:shot.angle,framing:shot.framing,movement:shot.movement,negativePrompt:shot.negativePrompt}));
   const jobIdsByShotIndex=approval.jobStatuses.slice().sort((left,right)=>left.shotIndex-right.shotIndex).map(job=>job.jobId);
   const matched=matchGeneratedStoryboardAssets(episodeShots,assets.assets||[],approval.id,link.id,jobIdsByShotIndex);
   const timeline=createStoryboardTimeline(link.id,uid(),modelBoard,project.name+" — Generated assembly");
   const plan=(timeline.metadata as Record<string,any>)?.storyboardPlan;
   const pictureTrack=timeline.tracks.find(track=>track.id===plan?.trackIds?.picture);
   if(!pictureTrack||!Array.isArray(plan?.scenes))throw new Error("The model storyboard timeline is missing its planned picture track or shot lineage.");
   const plannedShots=plan.scenes.flatMap((scene:any)=>scene.shots||[]);
   for(const {shot,asset,shotIndex} of matched){
    const planned=plannedShots.find((item:any)=>item.id===shot.id),original=modelShots[shotIndex];
    if(!planned||!original)throw new Error("The generated output could not be matched to its exact planned storyboard frame.");
    const metadata=asset.metadata||{};
    pictureTrack.clips.push(createGeneratedVideoClip({id:crypto.randomUUID(),assetId:asset.id,name:original.framing||("Shot "+(shotIndex+1)),durationSeconds:original.durationSeconds,frameRate:timeline.frameRate,startFrame:planned.startFrame,metadata:{source:"model-storyboard",approvalId:approval.id,shotIndex,storyboardShotId:shot.id,provider:String(metadata.provider||"unknown"),model:String(metadata.model||"unknown"),cloudAssetId:asset.id,cloudSha256:asset.sha256}}));
   }
   const generatedTimeline={...timeline,name:timeline.name+" · Generated shots",metadata:{...(timeline.metadata||{}),source:"model-storyboard-generated",approvalId:approval.id,storyboardShotCount:modelShots.length}};
   state.tab="video";render();await createCloudTimelineFromDocument(link.id,generatedTimeline);
   state.videoApproval={...approval,timelineCreated:true};save();render();return;
  }
  const board=project.storyboard;
  if(!board)throw new Error("The approved creative storyboard is no longer available in this project.");
  const channel=board.audienceContract.toLowerCase(),aspectRatio=channel.includes("tiktok")||channel.includes("reels")||channel.includes("shorts")?"9:16":"16:9";
  const plan=buildSeriesPlanFromStoryboard(board,{format:project.style.toLowerCase().includes("commercial")?"brand":"documentary",genre:project.style,aspectRatio,frameRate:24,resolution:"1080p",visualStyle:project.style,language:"English",voiceMode:"Natural narration",captions:"Both",music:"Adaptive cinematic score",cameraLanguage:"Mixed cinematic coverage",shotComposition:"Mixed shot scale",pacing:"Cinematic dramatic",colorGrade:"Natural / true-to-life",continuityNotes:"Creative promise: "+board.creativePromise});
  const episode=plan.seasons[0]?.episodes[0];if(!episode)throw new Error("The reviewed storyboard did not produce an editable episode.");
  const shots=episode.scenes.flatMap(scene=>scene.shots);
  if(approval.jobStatuses.length!==shots.length||approval.jobStatuses.some(job=>job.status!=="succeeded"))throw new Error("Every approved shot must finish successfully before it can be placed on a timeline.");
  const assets=await apiRequest<{assets:Array<{id:string;projectId?:string|null;name:string;mediaType:string;size:number;sha256:string;metadata?:Record<string,unknown>}>}>("/api/cloud/assets?projectId="+encodeURIComponent(link.id));
  const jobIdsByShotIndex=approval.jobStatuses.slice().sort((left,right)=>left.shotIndex-right.shotIndex).map(job=>job.jobId);
  const matched=matchGeneratedStoryboardAssets(shots,assets.assets||[],approval.id,link.id,jobIdsByShotIndex);
  const document=buildEpisodeTimelineDocument(plan,episode,link.id),videoTrack=document.tracks.find(track=>track.kind==="video");
  if(!videoTrack)throw new Error("The storyboard timeline is missing its picture track.");
  const fps=document.frameRate.numerator/document.frameRate.denominator;
  for(const {shot,asset,shotIndex} of matched){
   const marker=document.markers.find(item=>item.id===shot.id);
   if(!marker)throw new Error("The storyboard timeline is missing the marker for shot "+(shotIndex+1)+".");
   const startFrame=Math.round(marker.start.value/marker.start.rate*fps),metadata=asset.metadata||{};
   videoTrack.clips.push(createGeneratedVideoClip({
    id:crypto.randomUUID(),assetId:asset.id,name:shot.framing||("Shot "+(shotIndex+1)),durationSeconds:shot.durationSeconds,
    frameRate:document.frameRate,startFrame,
    metadata:{source:"creative-storyboard",approvalId:approval.id,shotIndex,storyboardShotId:shot.id,provider:String(metadata.provider||"unknown"),model:String(metadata.model||"unknown"),cloudAssetId:asset.id,cloudSha256:asset.sha256}
   }));
  }
  const timeline={...document,name:document.name+" · Generated shots",metadata:{source:"creative-storyboard-generated",approvalId:approval.id,storyboardShotCount:shots.length}};
  state.tab="video";render();
  await createCloudTimelineFromDocument(link.id,timeline);
  state.videoApproval={...approval,timelineCreated:true};save();render();
 }catch(error){alert(error instanceof Error?error.message:"Generated shots could not be placed on a cloud timeline.");}
 finally{storyboardBuildTimeline.removeAttribute("disabled");}
})();return;}
const storyboardToSeries=t.closest<HTMLElement>("[data-storyboard-create-series]");if(storyboardToSeries){const project=state.projects.find(item=>item.id===state.activeProject);if(!project?.storyboard){alert("Compile a storyboard first.");return;}try{const channel=project.storyboard.audienceContract.toLowerCase(),aspectRatio=channel.includes("tiktok")||channel.includes("reels")?"9:16":"16:9";const plan=buildSeriesPlanFromStoryboard(project.storyboard,{format:project.style.toLowerCase().includes("commercial")?"brand":"documentary",genre:project.style,aspectRatio,frameRate:24,resolution:"1080p",visualStyle:project.style,language:"English",voiceMode:"Natural narration",captions:"Both",music:"Adaptive cinematic score",cameraLanguage:"Mixed cinematic coverage",shotComposition:"Mixed shot scale",pacing:"Cinematic dramatic",colorGrade:"Natural / true-to-life",continuityNotes:"Creative promise: "+project.storyboard.creativePromise});state.seriesPlans.unshift(plan);state.activeSeriesId=plan.id;state.tab="series";task(plan.title,"Storyboard handoff","Created one editable episode with "+plan.seasons[0].episodes[0].scenes.length+" scenes and "+plan.seasons[0].episodes[0].scenes.reduce((n,scene)=>n+scene.shots.length,0)+" planned shots. Save to a cloud project when ready; no provider job was submitted.");save();render();}catch(error){alert(error instanceof Error?error.message:"Could not create the Series Producer handoff.");}return;}const storyboardApprovalButton=t.closest<HTMLElement>("[data-storyboard-approve]");if(storyboardApprovalButton){void (async()=>{const context=storyboardPreflightContext,panelRoot=storyboardApprovalButton.closest<HTMLElement>(".panel"),controls=panelRoot?.querySelector<HTMLElement>("[data-storyboard-approval-controls]"),panel=panelRoot?.querySelector<HTMLElement>("[data-storyboard-approval-result]"),budgetInput=panelRoot?.querySelector<HTMLInputElement>("[data-storyboard-budget]");if(!context||!budgetInput||!panel){alert("Run a successful generation readiness check before approving a budget.");return;}if(!panelRoot?.querySelector<HTMLInputElement>(context.source==="model"?"[data-model-storyboard-rights]":"[data-creative-storyboard-rights]")?.checked){panel.hidden=false;panel.textContent="Rights clearance must remain confirmed through budget approval.";return;}const amount=Number(budgetInput.value),currency=context.result.pricing?.quote?.currency;if(!budgetInput.value.trim()||!Number.isFinite(amount)||amount<0||!currency){panel.hidden=false;panel.textContent="Enter a valid non-negative budget ceiling in "+(currency||"the quote currency") + ".";return;}if(amount<context.result.pricing.quote.amount){panel.hidden=false;panel.textContent="The approved ceiling cannot be lower than the verified quote.";return;}if(context.lastBudget!==budgetInput.value){context.idempotencyKey=uid();context.lastBudget=budgetInput.value;}panel.hidden=false;panel.textContent="Recording owner-scoped budget approval…";storyboardApprovalButton.setAttribute("disabled","true");try{const result=await apiRequest<{approval:{id:string;status:string;currency:string;quotedAmount:number;budgetCeiling:number};requestsSubmitted:boolean;message?:string}>("/api/video-production-approvals",{method:"POST",headers:{"content-type":"application/json","idempotency-key":context.idempotencyKey},body:JSON.stringify({projectId:context.projectId||undefined,shots:context.shots,budget:{currency,amount},confirm:true,idempotencyKey:context.idempotencyKey})});panel.textContent="Approval "+result.approval.status+" · "+result.approval.currency+" "+result.approval.quotedAmount+" quoted · "+result.approval.currency+" "+result.approval.budgetCeiling+" ceiling. "+(result.requestsSubmitted?"":"No provider request was submitted.");panel.dataset.status=result.approval.status;if(controls)controls.hidden=true;if(context.projectId){state.videoApproval={id:result.approval.id,projectId:context.projectId,localProjectId:state.activeProject,status:result.approval.status,submitted:false,jobCount:0,jobIds:[],jobStatuses:[],statusSummary:"Approval recorded. Submit the approved shots to create cloud jobs.",storyboardSource:context.source,approvedModelStoryboard:context.storyboardSnapshot};save();const submitControls=panelRoot?.querySelector<HTMLElement>("[data-storyboard-submit-controls]");if(submitControls)submitControls.hidden=false;}else{panel.textContent+=" Attach this production to a cloud project and run approval again before cloud submission.";}}catch(error){panel.textContent=error instanceof Error?error.message:"Budget approval could not be recorded. Retry safely; the same request key is retained.";panel.dataset.status="error";}finally{storyboardApprovalButton.removeAttribute("disabled");}})();return;}const storyboardSubmitButton=t.closest<HTMLElement>("[data-storyboard-submit]");
if(storyboardSubmitButton){void (async()=>{
 const approval=state.videoApproval,panelRoot=storyboardSubmitButton.closest<HTMLElement>(".panel"),panel=panelRoot?.querySelector<HTMLElement>("[data-storyboard-submit-result]");
 if(!approval||!panel){alert("Record a budget approval for a cloud-linked production first.");return;}
 panel.hidden=false;panel.textContent="Submitting approved shots to the durable cloud queue…";
 storyboardSubmitButton.setAttribute("disabled","true");
 try{
  const result=await apiRequest<{approval:{id:string;status:string;shotCount:number};jobs:Array<{jobId:string;shotIndex:number;status:string}>;idempotentReplay:boolean;providerRequestsSubmitted:boolean;backend?:"cloud"|"neon-postgres";message:string}>("/api/video-production-approvals/"+encodeURIComponent(approval.id)+"/submit",{method:"POST"});
  if(result.approval.id!==approval.id||!Array.isArray(result.jobs)||result.jobs.length!==result.approval.shotCount||result.providerRequestsSubmitted!==false)throw new Error("The cloud queue receipt did not match the approved production. Retry the same approval to reconcile safely.");
  state.videoApproval={...approval,status:result.approval.status,backend:result.backend||"cloud",submitted:true,jobCount:result.jobs.length,jobIds:result.jobs.map(job=>job.jobId),jobStatuses:result.jobs.map(job=>({jobId:job.jobId,shotIndex:job.shotIndex,status:job.status,progress:0})),statusSummary:"Queued "+result.jobs.length+" approved shot job(s). Refresh to inspect worker progress."};save();
  panel.textContent="Cloud queue confirmed · "+result.jobs.length+" shot job(s) · "+(result.idempotentReplay?"idempotent replay":"new submission")+". "+result.message;
  panel.dataset.status="queued";
 }catch(error){panel.textContent=error instanceof Error?error.message:"Cloud submission could not be confirmed. Retry the same approval; duplicate jobs are prevented.";panel.dataset.status="error";}
 finally{storyboardSubmitButton.removeAttribute("disabled");}
})();return;}
const storyboardRefreshJobs=t.closest<HTMLElement>("[data-storyboard-refresh-jobs]");
 if(storyboardRefreshJobs){
  if(!state.videoApproval?.jobIds?.length){alert("Submit an approved production to the cloud queue first.");return;}
  storyboardRefreshJobs.setAttribute("disabled","true");
  void refreshCloudGenerationJobs(true).finally(()=>storyboardRefreshJobs.removeAttribute("disabled"));
  return;
 }
 const storyboardCancelButton=t.closest<HTMLElement>("[data-storyboard-cancel]");
 if(storyboardCancelButton){void (async()=>{
  const approval=state.videoApproval,id=storyboardCancelButton.dataset.storyboardCancel||"",panelRoot=storyboardCancelButton.closest<HTMLElement>(".panel"),panel=panelRoot?.querySelector<HTMLElement>("[data-storyboard-job-status]");
  if(!approval||!id)return;
  storyboardCancelButton.setAttribute("disabled","true");
  if(panel){panel.hidden=false;panel.textContent="Requesting cancellation and preserving the provider reconciliation record…";}
  try{
   const neon=approval.backend==="neon-postgres";
   const endpoint=(neon?"/api/neon-staging/video-generation-jobs/":"/api/video-generation-jobs/")+encodeURIComponent(id)+"/cancel";
   const result=await apiRequest<{job:{id:string;status:string};cancellation?:{creditAdjustment:number;balance:number;replayed:boolean};providerCancellation?:string}>(endpoint,{method:"POST"});
   const nextStatus=result.job?.status||(neon?"cancelled":"cancel_requested");
   const statuses=(approval.jobStatuses||[]).map(item=>item.jobId===id?{...item,status:nextStatus}:item);
   const summary=neon
    ?"Shot job "+id+" cancelled before provider submission. "+(result.cancellation?.creditAdjustment??0)+" reserved credits returned."
    :"Cancellation requested for shot job "+id+". Provider termination remains subject to reconciliation.";
   state.videoApproval={...approval,jobStatuses:statuses,statusSummary:summary};save();
   if(panel){panel.textContent=summary;panel.dataset.status=neon?"success":"processing";}
   render();
  }catch(error){
   if(panel){panel.textContent=error instanceof Error?error.message:"Cancellation could not be confirmed. Refresh the job status before retrying.";panel.dataset.status="error";}
   storyboardCancelButton.removeAttribute("disabled");
  }
 })();return;}
 const storyboardPreflightButton=t.closest<HTMLElement>("[data-storyboard-preflight]");if(storyboardPreflightButton){void (async()=>{const project=state.projects.find(item=>item.id===state.activeProject),source=storyboardPreflightButton.dataset.storyboardPreflight==="model"?"model":"creative",board=source==="model"?project?.modelStoryboard:project?.storyboard;if(!project||!board){alert("Generate a storyboard first.");return;}const panelRoot=storyboardPreflightButton.closest<HTMLElement>(".panel"),panel=panelRoot?.querySelector<HTMLElement>("[data-storyboard-preflight-result]");if(panel){panel.hidden=false;panel.textContent="Checking configured provider, model compatibility and current pricing…";}storyboardPreflightButton.setAttribute("disabled","true");try{{const rightsSelector=source==="model"?"[data-model-storyboard-rights]":"[data-creative-storyboard-rights]",rights=panelRoot?.querySelector<HTMLInputElement>(rightsSelector);if(!rights?.checked)throw new Error("Confirm rights clearance and that no unapproved real-person likeness or voice is requested before preflight.");}const catalog=await apiRequest<{providers:Array<Record<string,any>>}>("/api/providers");const video=catalog.providers?.find(item=>item.id==="video");if(!video)throw new Error("The server did not return a video provider capability record.");const allShotCount=source==="model"?(board as ModelStoryboard).scenes.reduce((count,scene)=>count+scene.shots.length,0):(board as CreativeStoryboard).scenes.reduce((count,scene)=>count+scene.shots.length,0);if(allShotCount>12)throw new Error("This readiness endpoint currently checks up to 12 shots per production. Shorten or split the storyboard into smaller approved production segments; no shots were silently omitted.");const aspectRatio=source==="model"?(board as ModelStoryboard).aspectRatio:(/tiktok|reels|shorts/i.test((board as CreativeStoryboard).audienceContract)?"9:16":"16:9");const supportedResolutions=video.modelCapabilities?.resolutions||[];const resolution=supportedResolutions.includes("720p")?"720p":supportedResolutions.includes("480p")?"480p":"provider_default";const shots=source==="model"?buildModelStoryboardGenerationShots(board as ModelStoryboard,{provider:String(video.provider||""),model:String(video.model||""),resolution}).map(shot=>({...shot,rightsConfirmed:true})):(board as CreativeStoryboard).scenes.flatMap(scene=>scene.shots).map(shot=>({id:shot.id,provider:video.provider,model:video.model,prompt:shot.prompt,durationSeconds:shot.durationSeconds,aspectRatio,resolution,audioMode:"none",referenceImageCount:0,rightsConfirmed:true}));const result=await apiRequest<Record<string,any>>("/api/video-shot-preflight",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({shots})});storyboardPreflightContext=result.status==="ready_for_approval"&&result.readyForApproval===true?{shots,result,projectId:state.cloudProjectLinks[project.id]?.id||null,idempotencyKey:"",lastBudget:"",source,storyboardSnapshot:source==="model"?structuredClone(board as ModelStoryboard):undefined}:null;const approvalControls=panelRoot?.querySelector<HTMLElement>("[data-storyboard-approval-controls]"),approvalCurrency=panelRoot?.querySelector<HTMLElement>("[data-storyboard-budget-currency]"),approvalResult=panelRoot?.querySelector<HTMLElement>("[data-storyboard-approval-result]");if(approvalControls)approvalControls.hidden=!storyboardPreflightContext;if(approvalCurrency)approvalCurrency.textContent=result.pricing?.quote?.currency||"";if(approvalResult)approvalResult.hidden=true;if(panel){panel.textContent=result.reason+" "+(result.pricing?.quote?"Estimated "+result.pricing.quote.currency+" "+result.pricing.quote.amount+". ":"")+(result.status==="ready_for_approval"?"No generation has been submitted.":"No generation has been submitted.");panel.dataset.status=result.status;}}catch(error){storyboardPreflightContext=null;const approvalControls=panelRoot?.querySelector<HTMLElement>("[data-storyboard-approval-controls]");if(approvalControls)approvalControls.hidden=true;if(panel){panel.textContent=error instanceof Error?error.message:"Generation preflight could not be completed.";panel.dataset.status="error";}}finally{storyboardPreflightButton.removeAttribute("disabled");}})();return;}const storyboardExport=t.closest<HTMLElement>("[data-storyboard-export]");if(storyboardExport){const project=state.projects.find(item=>item.id===state.activeProject);if(!project?.storyboard){alert("Compile a storyboard first.");return;}const blob=new Blob([JSON.stringify(project.storyboard,null,2)],{type:"application/json;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=(project.name+"-storyboard.json").replace(/[^a-z0-9._-]+/gi,"-");link.click();URL.revokeObjectURL(url);return;}const resetOverrides=t.closest<HTMLElement>("[data-series-reset-overrides]");if(resetOverrides){const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);try{if(!series)throw new Error("Open a series first.");const next=setEpisodeDirectionOverrides(series,resetOverrides.dataset.seriesResetOverrides||"",{});state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not reset episode direction.");}return;}const aiEpisodeButton=t.closest<HTMLElement>("[data-series-ai-episode]");
if(aiEpisodeButton){
 const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);
 const episode=series?.seasons.flatMap(season=>season.episodes).find(item=>item.id===aiEpisodeButton.dataset.seriesAiEpisode);
 if(!series||!episode){alert("Open a valid series episode first.");return;}
 if(episode.aiStatus==="running")return;
 const runtime=Number(episode.overrides?.episodeRuntimeSeconds||episode.runtimeSeconds);
 if(runtime>300){alert("Model-backed episode storyboards currently support up to five minutes per request. Set this episode runtime to five minutes or less, then generate its production pack. Longer episodes can be built as linked parts.");return;}
 if(!confirm("Generate a model-backed episode direction and storyboard for "+episode.title+"? This sends two text-only requests to the configured AI gateway and may incur model usage charges. It does not generate images/video, reserve credits, or submit provider jobs. Regenerating replaces this episode's current scene and shot plan."))return;
 const updateEpisode=(patch:Partial<SeriesEpisode>)=>{
  const currentSeries=state.seriesPlans.find(item=>item.id===series.id)||series;
  const next:SeriesProductionPlan={...currentSeries,updatedAt:new Date().toISOString(),seasons:currentSeries.seasons.map(season=>({...season,episodes:season.episodes.map(item=>item.id===episode.id?{...item,...patch}:item)}))};
  state.seriesPlans=state.seriesPlans.map(item=>item.id===series.id?next:item);
  return next.seasons.flatMap(season=>season.episodes).find(item=>item.id===episode.id)!;
 };
 const project:Project={
  id:uid(),name:series.title+" · "+episode.title,
  brief:series.premise+"\nEpisode: "+episode.title,
  audience:"Audience for the "+series.format+" series "+series.title,
  style:episode.overrides?.visualStyle||series.defaults.visualStyle,
  created:new Date().toISOString()
 };
 if(episode.creativeProjectId)project.apiProjectId=episode.creativeProjectId;
 const sceneBrief=episode.scenes.map(scene=>scene.title+": "+scene.purpose).join("\n");
 const storyBible=series.storyBible?.entries||[];
 const storyBibleContext=storyBible.map(entry=>entry.kind.toUpperCase()+" · "+entry.name+": "+entry.description+(entry.visualRules?" Rules: "+entry.visualRules:"")).join("\n");
 const constraints=[
  "Series format: "+series.format+" · Genre: "+series.genre,
  "Episode runtime: "+runtime+" seconds. Maximum individual generation clip: 30 seconds.",
  "Series visual style: "+(episode.overrides?.visualStyle||series.defaults.visualStyle),
  "Camera language: "+(episode.overrides?.cameraLanguage||series.defaults.cameraLanguage),
  "Composition: "+series.defaults.shotComposition+" · Pacing: "+series.defaults.pacing+" · Colour grade: "+series.defaults.colorGrade,
  "Aspect ratio: "+(episode.overrides?.aspectRatio||series.defaults.aspectRatio)+" · Frame rate: "+(episode.overrides?.frameRate||series.defaults.frameRate),
  "Language: "+series.defaults.language+" · Voice: "+series.defaults.voiceMode+" · Captions: "+series.defaults.captions+" · Music: "+series.defaults.music,
  "Series continuity notes: "+series.continuityNotes,
  "Story Bible:\n"+storyBibleContext,
  "Existing episode beats:\n"+sceneBrief,
  "Global Story Bible rules: "+(series.storyBible?.globalRules||"None supplied."),
  "Do not invent facts, evidence, testimonials, product claims, locations, permissions or real-person identities. Flag unknowns. Suggest only fictional characters unless an existing authorized character is supplied."
 ].filter(Boolean).join("\n");
 updateEpisode({aiStatus:"running",aiMessage:"Preparing a continuity-aware episode brief…"});
 save();render();
 void ensureApiProject(project).then(async apiProjectId=>{
  updateEpisode({creativeProjectId:apiProjectId,aiMessage:"Creative Director is developing the episode's narrative, hooks and visual grammar…"});
  save();render();
  const brief:ModelCreativeBriefInput={
   title:project.name,
   brief:"Create a complete, commercially and editorially useful episode direction for "+series.title+". Series premise: "+series.premise+". Episode: "+episode.title+". Episode number: "+episode.number+". Episode beats: "+sceneBrief+".",
   audience:project.audience,channel:"Episodic "+series.format,style:project.style,
   duration:runtime+" seconds",desiredFeeling:series.genre||series.format,
   differentiator:"A distinctive episode arc that rewards returning viewers while remaining understandable on its own.",
   proof:"Use supplied references and evidence only. Flag factual proof gaps; never invent claims or testimonials.",
   callToAction:episode.number===1?"Invite viewers into the series premise and the next episode.":"Resolve this episode and create a natural, truthful reason to watch the next episode.",
   visualSignature:project.style+"; "+(episode.overrides?.cameraLanguage||series.defaults.cameraLanguage)+"; "+series.defaults.shotComposition,
   soundSignature:series.defaults.voiceMode+"; "+series.defaults.music,
   constraints:constraints.slice(0,1000)
  };
  const directionResult=await apiRequest<{plan:ModelCreativeDirection;model:string;usage:{promptTokens:number;completionTokens:number;totalTokens:number}|null;recordId:string;persistence?:{saved:boolean;artifactId?:string;revision?:number;durableAcrossDeploys?:boolean;backend?:string}}>(
   "/api/creative/director",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:apiProjectId,input:brief})}
  );
  updateEpisode({modelCreativeDirection:directionResult.plan,aiMessage:"Creative direction saved. The storyboard compiler is now building the timed scenes and shots…"});
  save();render();
  const characters=storyBible.filter(entry=>entry.kind==="character").slice(0,12).map(entry=>({
   id:entry.id,name:entry.name,description:entry.description,
   appearance:entry.visualRules||entry.description,wardrobe:"",
   voice:storyBible.find(item=>item.kind==="voice"&&item.name.toLowerCase()===entry.name.toLowerCase())?.description||""
  }));
  const storyboardResult=await apiRequest<{storyboard:ModelStoryboard;model:string;usage:{promptTokens:number;completionTokens:number;totalTokens:number}|null;recordId:string;persistence?:{saved:boolean;artifactId?:string;revision?:number;durableAcrossDeploys?:boolean;backend?:string}}>(
   "/api/creative/storyboard",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
    projectId:apiProjectId,
    input:{creativeDirection:directionResult.plan,targetDurationSeconds:runtime,aspectRatio:episode.overrides?.aspectRatio||series.defaults.aspectRatio,frameRate:episode.overrides?.frameRate||series.defaults.frameRate,constraints:constraints.slice(0,1080)+" Individual generated clips must not exceed 30 seconds.",characters}
   })}
  );
  const board=storyboardResult.storyboard;
  if(board.scenes.some(scene=>scene.shots.some(shot=>shot.durationSeconds>30)))throw new Error("The model storyboard included a shot longer than the 30-second clip limit. Your direction is saved; regenerate the storyboard before production.");
  const characterByName=new Map(storyBible.filter(entry=>entry.kind==="character").map(entry=>[entry.name.toLowerCase(),entry.id]));
  const scenes=board.scenes.map(scene=>{
   const sceneEntryIds=new Set<string>();
   const shots=scene.shots.map(shot=>{
    const entryIds=[...new Set(shot.characterRefs.map(ref=>characterByName.get(ref.name.toLowerCase())).filter((id):id is string=>Boolean(id)))];
    entryIds.forEach(id=>sceneEntryIds.add(id));
    return{id:shot.id,durationSeconds:shot.durationSeconds,prompt:[shot.action,shot.visualPrompt,shot.motionPrompt,shot.narration?"Narration: "+shot.narration:"",shot.dialogue?"Dialogue: "+shot.dialogue:""].filter(Boolean).join("\n"),status:"planned" as const,camera:shot.movement,framing:shot.framing,movement:shot.movement,lens:shot.lens,negativePrompt:shot.negativePrompt,storyBibleEntryIds:entryIds};
   });
   return{id:scene.id,title:scene.title,purpose:scene.purpose,durationSeconds:scene.durationSeconds,shots,storyBibleEntryIds:[...sceneEntryIds]};
  });
  updateEpisode({
   modelStoryboard:board,scenes,runtimeSeconds:board.durationSeconds,
   logline:board.logline,nextHook:directionResult.plan.distributionCuts[0]||"",
   aiStatus:"complete",aiGeneratedAt:new Date().toISOString(),
   aiMessage:"AI episode pack generated and schema-validated · "+board.scenes.length+" scenes · "+board.scenes.reduce((sum,item)=>sum+item.shots.length,0)+" shots · "+board.durationSeconds+" seconds. Creative direction and storyboard are saved as separate project artifacts."
  });
  save();render();
 }).catch(error=>{
  updateEpisode({aiStatus:"partial",aiMessage:error instanceof Error?error.message:"AI episode generation failed. Existing episode planning has been preserved."});
  save();render();
 });
 return;
}
const seasonPackButton=t.closest<HTMLElement>("[data-series-season-package]");if(seasonPackButton){const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId),season=series?.seasons.find(item=>item.id===seasonPackButton.dataset.seriesSeasonPackage);try{if(!series||!season)throw new Error("Open a valid series season first.");const pack=buildSeriesSeasonProductionPack(series,season.id),blob=new Blob([JSON.stringify(pack,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=(series.title+"-S"+String(season.number).padStart(2,"0")+"-season-production-pack.json").replace(/[^a-z0-9._-]+/gi,"-");link.click();URL.revokeObjectURL(url);seriesExportMessage="Season production pack prepared: "+pack.summary.episodeCount+" episodes, "+pack.summary.sceneCount+" scenes, "+pack.summary.shotCount+" shots, "+pack.summary.totalRuntimeSeconds+" seconds. Continuity "+pack.summary.continuityCoveragePercent+"%; shot readiness "+pack.summary.shotReadinessPercent+"%. Planning only; no provider jobs, credits or media were created.";render();}catch(error){alert(error instanceof Error?error.message:"Could not prepare the season production pack.");}return;}const shotPackageButton=t.closest<HTMLElement>("[data-series-shot-package]");if(shotPackageButton){const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId),episode=series?.seasons.flatMap(season=>season.episodes).find(item=>item.id===shotPackageButton.dataset.seriesShotPackage);try{if(!series||!episode)throw new Error("Open a valid episode first.");const pack=buildEpisodeShotPackage(series,episode),blob=new Blob([JSON.stringify(pack,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=(series.title+"-S"+String(pack.seasonNumber).padStart(2,"0")+"E"+String(episode.number).padStart(2,"0")+"-shot-package.json").replace(/[^a-z0-9._-]+/gi,"-");link.click();URL.revokeObjectURL(url);state.cloudMessage="Shot package prepared: "+pack.shotCount+" shots, "+pack.totalShotSeconds+" seconds. No provider has been called.";render();}catch(error){alert(error instanceof Error?error.message:"Could not prepare shot package.");}return;}const timelineButton=t.closest<HTMLElement>("[data-series-timeline]");if(timelineButton){void createEpisodeTimeline(timelineButton.dataset.seriesTimeline||"");return;}const openSeries=t.closest<HTMLElement>("[data-series-open]");if(openSeries){state.activeSeriesId=openSeries.dataset.seriesOpen||"";save();render();return;}const notificationRead=t.closest<HTMLElement>("[data-billing-notification-read]");if(notificationRead){const notificationId=notificationRead.dataset.billingNotificationRead||"";void apiRequest("/api/billing/notifications/read",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({notificationId})}).then(()=>loadBillingWorkspace()).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not update notification.";render();});return;}const referralCopy=t.closest<HTMLElement>("[data-referral-copy]");if(referralCopy){const code=referralCopy.dataset.referralCopy||"";void navigator.clipboard.writeText(code).then(()=>{billingState.message="Creator invite code copied.";render();}).catch(()=>{billingState.message="Your invite code is "+code+".";render();});return;}if(t.closest("[data-referral-attribute]")){const referralCode=$<HTMLInputElement>("#billing-referral-code-entry").value.trim().toUpperCase();if(!/^[A-Z0-9]{8,12}$/.test(referralCode)){billingState.error="Enter a valid 8–12 character creator invite code.";render();return;}void apiRequest("/api/billing/referrals/attribute",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({referralCode})}).then(()=>{billingState.message="Creator referral successfully attributed. Your welcome bonus will be issued after your first verified paid subscription.";return loadBillingWorkspace();}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not apply the referral code.";render();});return;}const billingPortal=t.closest<HTMLElement>("[data-billing-portal]");if(billingPortal&&billingState.subscription){billingPortal.setAttribute("aria-busy","true");void apiRequest<{portal:{portalUrl:string}}>("/api/billing/subscription/provider-portal",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({subscriptionId:billingState.subscription.id})}).then(result=>{if(!result.portal?.portalUrl||!/^https:\/\/customer-portal\.paddle\.com\//.test(result.portal.portalUrl))throw new Error("Paddle returned an invalid customer portal URL.");window.location.assign(result.portal.portalUrl);}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not open Paddle subscription management.";render();});return;}const billingAction=t.closest<HTMLElement>("[data-billing-action]");if(billingAction){void manageBilling(billingAction.dataset.billingAction||"");return;}const billingPlan=t.closest<HTMLElement>("[data-billing-plan]");if(billingPlan){void manageBilling("schedule_plan_change",billingPlan.dataset.billingPlan||"");return;}if(t.closest("[data-finance-invoice-allowance]")){void (async()=>{try{
 const periodMonth=$<HTMLInputElement>("#finance-evidence-period").value;
 const targetGrossMarginBps=Number($<HTMLInputElement>("#finance-evidence-margin").value);
 const paymentFeeBps=Number($<HTMLInputElement>("#finance-evidence-payment-fee").value);
 const paymentFeeVatInput=$<HTMLInputElement>("#finance-evidence-fee-vat").value.trim();
 const paymentFeeVatBps=Number(paymentFeeVatInput);
 const fixedPaymentFeeMinor=Number($<HTMLInputElement>("#finance-evidence-fixed-fee").value);
 const refundReserveBps=Number($<HTMLInputElement>("#finance-evidence-refund").value);
 const supportReserveMinor=Number($<HTMLInputElement>("#finance-evidence-support").value);
 const infrastructureReserveMinor=Number($<HTMLInputElement>("#finance-evidence-infra").value);
 if(!/^\d{4}-\d{2}-01$/.test(periodMonth)||!paymentFeeVatInput||![targetGrossMarginBps,paymentFeeBps,paymentFeeVatBps,fixedPaymentFeeMinor,refundReserveBps,supportReserveMinor,infrastructureReserveMinor].every(Number.isSafeInteger)||targetGrossMarginBps<0||targetGrossMarginBps>9500||paymentFeeBps<0||paymentFeeBps>10000||paymentFeeVatBps<0||paymentFeeVatBps>3000||[fixedPaymentFeeMinor,refundReserveBps,supportReserveMinor,infrastructureReserveMinor].some(value=>value<0))throw new Error("Choose the first day of a reporting month and enter valid fee, VAT, reserve and margin assumptions.");
 financeState.invoiceAllowanceSimulation=null;financeState.invoiceAllowancePeriod=periodMonth;render();
 const result=await apiRequest<FinanceDashboard>("/api/admin/finance/subscription-allowance-simulation",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({periodMonth,targetGrossMarginBps,paymentFeeBps,paymentFeeVatBps,fixedPaymentFeeMinor,refundReserveBps,supportReserveMinor,infrastructureReserveMinor})});
 financeState.invoiceAllowanceSimulation=result;financeState.error="";
 }catch(error){financeState.error=error instanceof Error?error.message:"Invoice-backed subscription allowance simulation failed.";}render();})();return;}
if(t.closest("[data-finance-workload-estimate]")){void (async()=>{
  try{
   const operation=$<HTMLSelectElement>("#finance-workload-operation").value;
   const quantity=Number($<HTMLInputElement>("#finance-workload-quantity").value);
   const rate=Number($<HTMLInputElement>("#finance-workload-rate").value);
   const provider=$<HTMLInputElement>("#finance-workload-provider").value.trim();
   const model=$<HTMLInputElement>("#finance-workload-model").value.trim();
   const currency=$<HTMLInputElement>("#finance-workload-currency").value.trim().toUpperCase();
   const version=$<HTMLInputElement>("#finance-workload-version").value.trim();
   const successfulOutputs=Number($<HTMLInputElement>("#finance-workload-outputs").value);
   const marginBps=Math.round(Number($<HTMLInputElement>("#finance-workload-margin").value)*100);
   const feeBps=Math.round(Number($<HTMLInputElement>("#finance-workload-fee").value)*100);
   const mapping={image:["imageCount","imageMinorPerImage"],video:["videoSeconds","videoMinorPerSecond"],render:["renderSeconds","renderMinorPerSecond"]} as const;
   const [quantityField,rateField]=mapping[operation as keyof typeof mapping];
   if(!provider||!model||!currency||!version||!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(rate)||rate<0||!Number.isSafeInteger(successfulOutputs)||successfulOutputs<1||!Number.isSafeInteger(marginBps)||!Number.isSafeInteger(feeBps))throw new Error("Complete the provider, model, currency, version, quantity and pricing assumptions with valid values.");
   financeState.workloadEstimate=null;render();
   const result=await apiRequest<{estimate:FinanceDashboard}>("/api/admin/finance/workload-estimates",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({rateCard:{provider,model,currency,version,[rateField]:rate},workload:{operation,currency,[quantityField]:quantity,successfulOutputs},pricing:{targetMarginBps:marginBps,paymentFeeBps:feeBps,supportReserveBps:500},uncertaintyBps:1500})});
   financeState.workloadEstimate=result.estimate;financeState.error="";
  }catch(error){financeState.error=error instanceof Error?error.message:"Workload cost forecast failed.";}
  render();})();return;
 }
if(t.closest("[data-finance-reconciliation-preview]")){void (async()=>{
  try{
   const raw=$<HTMLTextAreaElement>("#finance-reconciliation-input").value.trim();
   if(!raw)throw new Error("Paste at least one set of source records before running reconciliation.");
   const payload=JSON.parse(raw) as Record<string,unknown>;
   if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error("Reconciliation input must be a JSON object.");
   financeState.reconciliationPreview=null;render();
   const result=await apiRequest<{reconciliation:FinanceDashboard}>("/api/admin/finance/reconciliation-preview",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
   financeState.reconciliationPreview=result.reconciliation;financeState.error="";
  }catch(error){financeState.error=error instanceof Error?error.message:"Financial reconciliation preview failed.";}
  render();})();return;
 }
if(t.closest("[data-finance-audit-append]")){void (async()=>{
  try{
   const raw=$<HTMLTextAreaElement>("#finance-audit-event-input").value.trim();
   if(!raw)throw new Error("Enter an audit event JSON object.");
   const payload=JSON.parse(raw) as Record<string,unknown>;
   if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error("Audit event input must be a JSON object.");
   await apiRequest<{event:FinanceDashboard}>("/api/admin/finance/audit/events",{method:"POST",headers:{"content-type":"application/json","idempotency-key":String(payload.idempotencyKey||"")},body:JSON.stringify(payload)});
   financeState.error="";financeState.auditVerification=null;
   const history=await apiRequest<FinanceDashboard>("/api/admin/finance/audit/events");
   financeState.auditEvents=history;
  }catch(error){financeState.error=error instanceof Error?error.message:"Audit event could not be appended.";}
  render();})();return;
 }
 if(t.closest("[data-finance-audit-refresh]")){void (async()=>{try{financeState.auditEvents=await apiRequest<FinanceDashboard>("/api/admin/finance/audit/events");financeState.error="";}catch(error){financeState.error=error instanceof Error?error.message:"Audit history could not be loaded.";}render();})();return;}
 if(t.closest("[data-finance-audit-export]")){void (async()=>{
  try{
   const result=await apiRequest<{bundle:Record<string,unknown>}>("/api/admin/finance/audit/export");
   const bundle=result.bundle;
   const url=URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)],{type:"application/json;charset=utf-8"}));
   const a=document.createElement("a");a.href=url;a.download="executive-visuals-financial-audit-"+String(bundle.ownerId||"account")+"-"+new Date().toISOString().slice(0,10)+".json";a.click();URL.revokeObjectURL(url);
   financeState.error=bundle.signature&&((bundle.signature as Record<string,unknown>).status==="signed")?"":"Audit export downloaded without a configured signing key; verify integrity offline and treat signer identity as unverified.";
  }catch(error){financeState.error=error instanceof Error?error.message:"Financial audit export failed.";}
  render();})();return;
 }
 if(t.closest("[data-finance-audit-verify]")){void (async()=>{try{const result=await apiRequest<{verification:FinanceDashboard}>("/api/admin/finance/audit/verify");financeState.auditVerification=result.verification;financeState.error="";}catch(error){financeState.error=error instanceof Error?error.message:"Audit chain verification failed.";}render();})();return;}
 if(t.closest("[data-finance-close-command]")){void (async()=>{
  try{
   const raw=$<HTMLTextAreaElement>("#finance-close-command-input").value.trim();
   if(!raw)throw new Error("Enter a close command JSON object.");
   const command=JSON.parse(raw) as Record<string,unknown>;
   if(!command||typeof command!=="object"||Array.isArray(command))throw new Error("Close command must be a JSON object.");
   const result=await apiRequest<{result:FinanceDashboard}>("/api/admin/finance/close/commands",{method:"POST",headers:{"content-type":"application/json","idempotency-key":String(command.idempotencyKey||"")},body:JSON.stringify(command)});
   financeState.closeWorkflow=(await apiRequest<{close:FinanceDashboard}>("/api/admin/finance/close")).close;
   financeState.error=result.result?.duplicate?"This command was already applied; no duplicate close mutation was made.":"Financial close command committed with its audit event.";
  }catch(error){financeState.error=error instanceof Error?error.message:"Financial close command failed.";}
  render();})();return;
 }
 if(t.closest("[data-finance-close-refresh]")){void (async()=>{try{financeState.closeWorkflow=(await apiRequest<{close:FinanceDashboard}>("/api/admin/finance/close")).close;financeState.error="";}catch(error){financeState.error=error instanceof Error?error.message:"Financial close workflow could not be loaded.";}render();})();return;}
 if(t.closest("[data-finance-close-readiness]")){void (async()=>{
  try{
   const raw=$<HTMLTextAreaElement>("#finance-close-readiness-input").value.trim();
   if(!raw)throw new Error("Paste a close period, task list, reconciliation list and evidence manifest before assessment.");
   const payload=JSON.parse(raw) as Record<string,unknown>;
   if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error("Close readiness input must be a JSON object.");
   financeState.closeReadiness=null;render();
   const result=await apiRequest<{assessment:FinanceDashboard}>("/api/admin/finance/close/readiness",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
   financeState.closeReadiness=result.assessment;financeState.error="";
  }catch(error){financeState.error=error instanceof Error?error.message:"Financial close readiness assessment failed.";}
  render();})();return;
 }

if(t.closest("[data-finance-governance-export]")){
 if(!financialGovernanceModule){financeState.error="Financial governance is still loading. Retry the export after the workspace finishes loading.";render();return;}
 const bundle={schemaVersion:1,reportType:"financial-governance-assessment",generatedAt:new Date().toISOString(),assessment:financialGovernanceModule.buildFinancialGovernanceAssessment({commandCentre:financeState.data,liquidityAlerts:financeState.liquidityAlerts,marginAlerts:financeState.marginAlerts,cashflowReconciliation:financeState.cashflowReconciliation,disputes:financeState.disputes,auditVerification:financeState.auditVerification,auditEvents:financeState.auditEvents,closeWorkflow:financeState.closeWorkflow,scenarioSnapshots:financeState.scenarioSnapshots})};
 const url=URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)],{type:"application/json;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="executive-visuals-financial-governance-"+new Date().toISOString().slice(0,10)+".json";a.click();URL.revokeObjectURL(url);return;
}
if(t.closest("[data-finance-governance-audit-refresh]")){void(async()=>{try{financeState.auditEvents=await apiRequest<FinanceDashboard>("/api/admin/finance/audit/events");financeState.error="Audit evidence refreshed.";}catch(error){financeState.error=error instanceof Error?error.message:"Audit evidence could not be refreshed.";}render();})();return;}
if(t.closest("[data-finance-governance-audit-verify]")){void(async()=>{try{const result=await apiRequest<{verification:FinanceDashboard}>("/api/admin/finance/audit/verify");financeState.auditVerification=result.verification;financeState.error=result.verification.valid?"Audit chain verified.":"Audit chain verification failed; review the first broken sequence."; }catch(error){financeState.error=error instanceof Error?error.message:"Audit chain verification failed.";}render();})();return;}

if(t.closest("[data-finance-refresh]")){void loadFinanceWorkspace();return;}

if(t.closest("[data-finance-executive-generate]")){
 if(!financeState.data){financeState.error="Load protected financial records before generating the executive brief.";render();return;}
 const d=financeState.data||{};
 const sources=[
  {key:"command",label:"Financial command centre",value:d,records:Array.isArray(d.byCurrency)?d.byCurrency.length:0},
  {key:"cashflow",label:"Cash-flow forecast",value:financeState.cashflowForecast,records:Array.isArray(financeState.cashflowForecast?.items)?financeState.cashflowForecast.items.length:0},
  {key:"profitability",label:"Profitability",value:financeState.profitability,records:Array.isArray(financeState.profitability?.byCurrency)?financeState.profitability.byCurrency.length:0},
  {key:"lifetime",label:"Customer lifetime & acquisition",value:financeState.lifetimeAcquisition,records:Array.isArray(financeState.lifetimeAcquisition?.byCurrency)?financeState.lifetimeAcquisition.byCurrency.length:0},
  {key:"liquidity",label:"Liquidity alerts",value:financeState.liquidityAlerts,records:Array.isArray(financeState.liquidityAlerts?.alerts)?financeState.liquidityAlerts.alerts.length:0},
  {key:"margin",label:"Margin alerts",value:financeState.marginAlerts,records:Array.isArray(financeState.marginAlerts?.alerts)?financeState.marginAlerts.alerts.length:0},
  {key:"disputes",label:"Disputes & chargebacks",value:financeState.disputes,records:Array.isArray(financeState.disputes?.cases)?financeState.disputes.cases.length:0},
  {key:"scenarios",label:"Saved scenario snapshots",value:financeState.scenarioSnapshots,records:Array.isArray(financeState.scenarioSnapshots?.snapshots)?financeState.scenarioSnapshots.snapshots.length:0},
  {key:"audit",label:"Audit integrity verification",value:financeState.auditVerification,records:Number(financeState.auditVerification?.verifiedCount||0)},
  {key:"close",label:"Financial close workflow",value:financeState.closeWorkflow,records:Array.isArray(financeState.closeWorkflow?.periods)?financeState.closeWorkflow.periods.length:0}
 ];
 const available=sources.filter(x=>x.value!==null&&x.value!==undefined);
 const decisions:string[]=[];
 const alerts=Number(sources.find(x=>x.key==="liquidity")?.records||0),margins=Number(sources.find(x=>x.key==="margin")?.records||0),disputes=Number(sources.find(x=>x.key==="disputes")?.records||0),scenarios=Number(sources.find(x=>x.key==="scenarios")?.records||0);
 if(alerts)decisions.push(alerts+" recorded liquidity alert(s) require owner review against approved liquidity policy and underlying evidence.");
 else if(!financeState.liquidityAlerts)decisions.push("Liquidity alert source is unavailable; obtain a current liquidity review before relying on this brief.");
 if(margins)decisions.push(margins+" recorded margin alert(s) require investigation of affected products, customers or cost drivers.");
 else if(!financeState.marginAlerts)decisions.push("Margin alert source is unavailable; do not interpret the absence of alerts as evidence of healthy margins.");
 if(disputes)decisions.push(disputes+" dispute case(s) are present in the loaded dispute register; review deadlines, exposure and evidence.");
 else if(!financeState.disputes)decisions.push("Dispute register is unavailable in this session; confirm open cases and deadlines.");
 if(!scenarios)decisions.push("No saved scenario snapshots are available in the current report context; review downside and liquidity scenarios before material commitments.");
 if(!financeState.auditVerification)decisions.push("Audit-chain integrity has not been verified in this session; run the audit verification before formal circulation.");
 if(!decisions.length)decisions.push("No management-attention items were identified from the currently loaded alert sources. This is not a representation that no financial risks exist.");
 const limitations:string[]=[];
 if(sources.some(x=>!x.value))limitations.push("One or more source domains were not loaded; the brief must not be treated as a complete view.");
 if(!financeState.auditVerification?.valid)limitations.push("Audit integrity is not verified as valid in the current session.");
 if(!financeState.data?.generatedAt)limitations.push("The command-centre response did not provide a source-generation timestamp.");
 limitations.push("This brief summarizes available operational intelligence; it does not independently audit source transactions, certify accounting treatment or replace signed financial statements.");
 const kpis=[
  {label:"Currency groups",value:String(Array.isArray(d.byCurrency)?d.byCurrency.length:0),detail:"Reported separately; no FX conversion"},
  {label:"Source domains",value:available.length+" / "+sources.length,detail:"Loaded in this session"},
  {label:"Liquidity alerts",value:financeState.liquidityAlerts?String(alerts):"Unavailable",detail:"Recorded alert rows"},
  {label:"Margin alerts",value:financeState.marginAlerts?String(margins):"Unavailable",detail:"Recorded alert rows"},
  {label:"Dispute cases",value:financeState.disputes?String(disputes):"Unavailable",detail:"Loaded dispute register"},
  {label:"Saved scenarios",value:String(scenarios),detail:"Immutable scenario snapshots"}
 ];
 financeState.executiveBrief={periodMonth:financeState.subscriptionEconomicsPeriod,generatedAt:new Date().toISOString(),kpis,insights:[available.length+" of "+sources.length+" source domains were available when this brief was generated.","The brief preserves currency separation and reports source coverage independently of financial performance.","Executive commentary is rule-based and tied to recorded alert counts; it does not infer causes from incomplete evidence."],decisions,sources:sources.map(x=>({label:x.label,status:x.value?"Loaded":"Unavailable",records:x.records})),currencyPerformance:(Array.isArray(d.byCurrency)?d.byCurrency:[]).map((x:any)=>({currency:x.currency,netRevenueMinor:x.netRevenueMinor,grossRevenueMinor:x.grossRevenueMinor,refundsMinor:x.refundsMinor,mrrMinor:x.mrrMinor,arrMinor:x.arrMinor,paymentSuccessRatePct:x.paymentSuccessRatePct})),currencyEvidence:sources.flatMap(x=>{const value=x.value;if(!value||!Array.isArray(value.byCurrency))return [];return [{source:x.label,rows:value.byCurrency}];}),limitations};
 render();return;
}
if(t.closest("[data-finance-executive-export]")){
 if(!financeState.executiveBrief)return;
 const blob=new Blob([JSON.stringify(financeState.executiveBrief,null,2)],{type:"application/json"});
 const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="executive-visuals-board-brief-"+String(financeState.executiveBrief.periodMonth||"period")+".json";a.click();URL.revokeObjectURL(url);return;
}
if(t.closest("[data-finance-executive-print]")){
 if(!financeState.executiveBrief)return;
 document.body.classList.add("print-executive-brief");
 const cleanup=()=>document.body.classList.remove("print-executive-brief");
 window.addEventListener("afterprint",cleanup,{once:true});window.print();setTimeout(cleanup,1500);return;
}

 if(t.closest("[data-finance-scenario-baseline]")){void (async()=>{try{
  const selectedMonth=$<HTMLInputElement>("#finance-scenario-month").value,periodMonth=selectedMonth+"-01";
  const date=new Date(periodMonth+"T00:00:00Z");if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)||Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==periodMonth)throw new Error("Choose a valid reporting month before loading evidence.");
  const response=await apiRequest<FinanceDashboard>("/api/admin/finance/scenario-baseline?periodMonth="+encodeURIComponent(periodMonth));
  const baseline=response.baseline||{},rows=Array.isArray(baseline.byCurrency)?baseline.byCurrency:[];
  if(!rows.length)throw new Error("No cash, subscription MRR or direct service-cost evidence was found for this month. Enter approved assumptions manually and document their source.");
  const selectedCurrency=$<HTMLInputElement>("#finance-scenario-currency").value.trim().toUpperCase();
  const row=rows.find((item:any)=>item.currency===selectedCurrency)||rows[0];
  $<HTMLInputElement>("#finance-scenario-currency").value=String(row.currency);
  if(row.openingCashMinor!==null&&row.openingCashMinor!==undefined)$<HTMLInputElement>("#finance-scenario-opening").value=String(row.openingCashMinor);
  if(row.monthlyMrrMinor!==null&&row.monthlyMrrMinor!==undefined)$<HTMLInputElement>("#finance-scenario-revenue").value=String(row.monthlyMrrMinor);
  const references=Array.isArray(row.evidenceReferences)?row.evidenceReferences.map((item:any)=>String(item.kind||"source")+":"+String(item.id||item.ownerId||"")).filter((item:string)=>!item.endsWith(":")):[];
  $<HTMLTextAreaElement>("#finance-scenario-evidence-refs").value=references.join("\n");
  financeState.scenarioBaseline=baseline;
  const direct=row.monthlyDirectServiceCostMinor==null?"not recorded":String(row.monthlyDirectServiceCostMinor);
  financeState.error="Loaded "+row.currency+" source evidence. Subscription MRR is not cash collected; direct service costs ("+direct+" minor units) are not assumed to be total variable costs. Verify fixed costs and capex separately.";
  render();
 }catch(error){financeState.error=error instanceof Error?error.message:"Verified scenario baseline could not be loaded.";render();}})();return;}
 if(t.closest("[data-finance-scenario-refresh]")){void apiRequest<FinanceDashboard>("/api/admin/finance/scenarios?limit=25").then(result=>{financeState.scenarioSnapshots=result;financeState.error="";render();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Saved scenarios could not be loaded.";render();});return;}
 if(t.closest("[data-finance-scenario-save]")){void (async()=>{try{
  const value=(id:string)=>$<HTMLInputElement>("#"+id).value.trim();
  const integer=(id:string,min:number,max:number)=>{const raw=value(id);const n=Number(raw);if(raw===""||!Number.isSafeInteger(n)||n<min||n>max)throw new Error(id.replaceAll("finance-scenario-","").replaceAll("-"," ")+" must be an integer between "+min+" and "+max+".");return n;};
  const currency=value("finance-scenario-currency").toUpperCase(),month=value("finance-scenario-month"),periodMonth=month+"-01";
  if(!/^[A-Z]{3}$/.test(currency))throw new Error("Enter a valid three-letter ISO currency code.");
  const date=new Date(periodMonth+"T00:00:00Z");if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==periodMonth)throw new Error("Choose a valid reporting month.");
  const input={currency,periodMonth,openingCashMinor:integer("finance-scenario-opening",0,Number.MAX_SAFE_INTEGER),monthlyRevenueMinor:integer("finance-scenario-revenue",0,Number.MAX_SAFE_INTEGER),monthlyVariableCostMinor:integer("finance-scenario-variable",0,Number.MAX_SAFE_INTEGER),monthlyFixedCostMinor:integer("finance-scenario-fixed",0,Number.MAX_SAFE_INTEGER),monthlyCapexMinor:integer("finance-scenario-capex",0,Number.MAX_SAFE_INTEGER),assumptions:{revenueGrowthBps:integer("finance-scenario-growth",-10000,5000),monthlyChurnBps:integer("finance-scenario-churn",0,10000),collectionRateBps:integer("finance-scenario-collection",0,10000),discountRateBps:integer("finance-scenario-discount",0,5000),horizonMonths:integer("finance-scenario-horizon",1,60),evidenceMonths:integer("finance-scenario-evidence-months",0,60),sourceCoverageBps:integer("finance-scenario-coverage",0,10000),dataAgeDays:integer("finance-scenario-age",0,3650)}};
  const scenarioName=value("finance-scenario-name");if(!scenarioName||scenarioName.length>100)throw new Error("Enter a scenario name of up to 100 characters.");
  const evidenceReferences=$<HTMLTextAreaElement>("#finance-scenario-evidence-refs").value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const saved=await apiRequest<FinanceDashboard>("/api/admin/finance/scenarios",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({scenarioName,input,evidenceReferences,idempotencyKey:"ev-scenario:"+uid()})});
  const listed=await apiRequest<FinanceDashboard>("/api/admin/finance/scenarios?limit=25");financeState.scenarioSnapshots=listed;
  financeState.error=saved.idempotentReplay?"Existing identical snapshot returned safely.":"Scenario calculated and saved as immutable evidence.";render();
 }catch(error){financeState.error=error instanceof Error?error.message:"Scenario could not be calculated and saved.";render();}})();return;}
 if(t.closest("[data-finance-lifetime-refresh]")){const selectedMonth=$<HTMLInputElement>("#finance-subscription-economics-month").value;const month=selectedMonth+"-01";const date=new Date(month+"T00:00:00Z");const discountRateBps=Number($<HTMLInputElement>("#finance-lifetime-discount").value);const horizonMonths=Number($<HTMLInputElement>("#finance-lifetime-horizon").value);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==month||!Number.isSafeInteger(discountRateBps)||discountRateBps<0||discountRateBps>5000||!Number.isSafeInteger(horizonMonths)||horizonMonths<1||horizonMonths>60){financeState.error="Choose a valid month, discount rate (0–5000 basis points) and projection horizon (1–60 months).";render();return;}financeState.subscriptionEconomicsPeriod=month;financeState.lifetimeDiscountBps=discountRateBps;financeState.lifetimeHorizonMonths=horizonMonths;void apiRequest<FinanceDashboard>("/api/admin/finance/customer-lifetime-acquisition-economics?periodMonth="+encodeURIComponent(month)+"&discountRateBps="+discountRateBps+"&horizonMonths="+horizonMonths).then(result=>{financeState.lifetimeAcquisition=result.economics||null;financeState.error="";render();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Customer lifetime economics could not be loaded.";render();});return;}
 if(t.closest("[data-finance-subscription-economics-refresh]")){const selectedMonth=$<HTMLInputElement>("#finance-subscription-economics-month").value;const month=selectedMonth+"-01";const date=new Date(month+"T00:00:00Z");if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==month){financeState.error="Choose a valid reporting month.";render();return;}financeState.subscriptionEconomicsPeriod=month;void apiRequest<FinanceDashboard>("/api/admin/finance/subscription-economics?periodMonth="+encodeURIComponent(month)).then(result=>{financeState.subscriptionEconomics=result.economics||null;financeState.error="";render();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Subscription customer economics could not be loaded.";render();});return;}
 if(t.closest("[data-finance-margin-evaluate]")){void apiRequest<FinanceDashboard>("/api/admin/finance/margin-alerts/evaluate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({})}).then(result=>{financeState.error="Margin evaluation complete: "+Number(result.evaluation?.evaluatedCustomers||0)+" customers checked, "+Number(result.evaluation?.alertsCreated||0)+" new alert(s).";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Margin evaluation failed.";render();});return;}
 if(t.closest("[data-finance-margin-refresh]")){void loadFinanceWorkspace();return;}
 if(t.closest("[data-finance-snapshot]")){void apiRequest("/api/admin/finance/revenue-retention/snapshot",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Monthly revenue snapshot could not be captured.";render();});return;}
 if(t.closest("[data-finance-spend]")){
  const periodMonth=prompt("Month to record (YYYY-MM-01)",new Date().toISOString().slice(0,7)+"-01");if(!periodMonth)return;
  const channel=prompt("Acquisition channel key (e.g. paid_search, referral, organic)");if(!channel)return;
  const currency=(prompt("ISO currency code (e.g. UGX, USD)","UGX")||"").toUpperCase();if(!currency)return;
  const amountMinor=Number(prompt("Campaign spend in minor currency units (UGX is whole shillings; USD uses cents)"));if(!Number.isSafeInteger(amountMinor)||amountMinor<=0){financeState.error="Enter a positive whole-number amount in minor currency units.";render();return;}
  const campaign=prompt("Campaign name (optional)","")||"",description=prompt("Describe this acquisition spend (required)");if(!description)return;
  void apiRequest("/api/admin/finance/acquisition-spend",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({periodMonth,channel,currency,amountMinor,campaign,description,idempotencyKey:"batch19-"+uid()})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Acquisition spend could not be recorded.";render();});return;
 }
 if(t.closest("[data-finance-attribute]")){
  const attributedOwnerId=prompt("Paid customer account UUID");if(!attributedOwnerId)return;
  const channel=prompt("Acquisition channel key (e.g. referral, paid_search, organic)");if(!channel)return;
  const currency=(prompt("Customer subscription currency","UGX")||"").toUpperCase();if(!currency)return;
  const sourceType=prompt("Source type: self_reported, referral, partner, paid_campaign, organic, other","referral");if(!sourceType)return;
  const acquiredAt=prompt("Acquisition timestamp (ISO 8601)",new Date().toISOString());if(!acquiredAt)return;
  const campaign=prompt("Campaign name (optional)","")||"";
  void apiRequest("/api/admin/finance/acquisition-attribution",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ownerId:attributedOwnerId,channel,currency,sourceType,acquiredAt,campaign})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Customer acquisition attribution could not be recorded.";render();});return;
 }
 if(t.closest("[data-finance-cost]")){
  const periodMonth=prompt("Cost month (YYYY-MM-01)",new Date().toISOString().slice(0,7)+"-01");if(!periodMonth)return;
  const ownerId=prompt("Customer account UUID for direct cost; leave blank for shared overhead","")||null;
  const category=prompt("Category: ai_inference, video_generation, image_generation, render_compute, storage, egress, payment_processing, support, other","ai_inference");if(!category)return;
  const sourceType=prompt("Evidence source: provider_invoice, provider_usage_export, cloud_invoice, payment_processor, manual_receipt, other","provider_usage_export");if(!sourceType)return;
  const currency=(prompt("ISO currency code","UGX")||"").toUpperCase();if(!currency)return;
  const amountMinor=Number(prompt("Positive expense amount in currency minor units",""));if(!Number.isSafeInteger(amountMinor)||amountMinor<=0){financeState.error="Enter a positive whole-number cost amount. Reversals require a separate referenced correction.";render();return;}
  const sourceReference=prompt("Invoice or provider evidence reference (no secrets)","")||"",description=prompt("Describe the cost and its evidence (required)");if(!description)return;
  void apiRequest("/api/admin/finance/service-cost",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({periodMonth,ownerId,category,sourceType,currency,amountMinor,sourceReference,description,idempotencyKey:"batch20-"+uid()})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Service cost could not be recorded.";render();});return;
 }
 const financeExport=t.closest<HTMLElement>("[data-finance-export]");if(financeExport){void exportFinanceReport(financeExport.dataset.financeExport||"payments");return;}
 if(t.closest("[data-finance-customer-close]")){financeState.customer=null;render();return;}
 const financeCustomer=t.closest<HTMLElement>("[data-finance-customer]");if(financeCustomer){const ownerId=financeCustomer.dataset.financeCustomer||"";void apiRequest<FinanceDashboard>("/api/admin/finance/customer?ownerId="+encodeURIComponent(ownerId)).then(data=>{financeState.customer=data;render();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Customer financial profile could not be loaded.";render();});return;}
 if(t.closest("[data-finance-reconcile]")){const from=$<HTMLInputElement>("#finance-settlement-from").value,to=$<HTMLInputElement>("#finance-settlement-to").value;if(!from||!to){financeState.error="Select a settlement date range.";render();return;}void apiRequest<FinanceDashboard>("/api/admin/finance/settlements/reconcile",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({from,to})}).then(result=>{financeState.error="Settlement reconciliation checked "+Number(result.checked||0)+" record(s). "+(result.results||[]).filter((x:any)=>x.reconciliationStatus!=="matched").length+" require review.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Settlement reconciliation failed.";render();});return;}
 const manageEvidence=t.closest<HTMLElement>("[data-finance-evidence]");if(manageEvidence){const caseId=manageEvidence.dataset.financeEvidence||"",evidenceType=prompt("Evidence type: payment_receipt, service_delivery, customer_communication, refund_record, terms_acceptance, other","payment_receipt");if(!evidenceType)return;const status=prompt("Evidence status: missing, uploaded, verified, rejected","uploaded");if(!status)return;const storageObjectPath=["uploaded","verified"].includes(status)?prompt("Private storage object path (not a public URL):"):null;if(["uploaded","verified"].includes(status)&&!storageObjectPath)return;const note=prompt("Evidence note (optional):","");const reason=prompt("Reason for this administrative evidence update (required):");if(!reason||reason.trim().length<3){financeState.error="A reason of at least three characters is required.";render();return;}void apiRequest("/api/admin/finance/disputes/evidence",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({caseId,evidenceType,status,storageObjectPath,note,reason})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Dispute evidence update failed.";render();});return;}
  const resolveException=t.closest<HTMLElement>("[data-finance-resolve]");if(resolveException){const reason=prompt("Enter the reason for resolving this settlement exception (required):");if(!reason||reason.trim().length<3){financeState.error="A resolution reason of at least three characters is required.";render();return;}void apiRequest("/api/admin/finance/reconciliation-exceptions/resolve",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({exceptionId:resolveException.dataset.financeResolve,status:"resolved",reason})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Exception resolution failed.";render();});return;}
 if(t.closest("[data-finance-refund-reconcile]")){void apiRequest("/api/admin/finance/reconcile",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({})}).then(()=>loadFinanceWorkspace()).catch(error=>{financeState.error=error instanceof Error?error.message:"Refund reconciliation failed.";render();});return;}
 if(t.closest("[data-finance-audit]")){void apiRequest<{events:Array<Record<string,unknown>>}>("/api/admin/finance/audit").then(result=>{const target=$<HTMLElement>("#finance-audit-results");if(target)target.innerHTML='<pre class="finance-json">'+esc(JSON.stringify(result.events||[],null,2))+'</pre>';}).catch(error=>{financeState.error=error instanceof Error?error.message:"Audit trail unavailable.";render();});return;}
 if(t.closest("[data-billing-refresh]")){void loadBillingWorkspace();return;}if(t.closest("[data-credit-history-more]")){void loadMoreCreditHistory();return;}const tab=t.closest<HTMLElement>("[data-tab]");if(tab){const id=tab.dataset.tab as Tab;if(tabs.some(x=>x.id===id)){state.tab=id;trackCustomerSuccessEvent(id==="billing"?"billing_viewed":"workspace_opened");render();if(id==="cloud"||id==="series")void loadCloudWorkspace();if(id==="billing")void loadBillingWorkspace();if(id==="admin")void loadAdminOperationsWorkspace();if(id==="finance"){void loadFinanceWorkspace();startFinanceAutoRefresh();}else stopFinanceAutoRefresh();}return;}const a=t.closest<HTMLElement>("[data-action]");if(a){action(a.dataset.action||"");return;}const op=t.closest<HTMLElement>("[data-operation]");if(op)task(op.dataset.operation||"Enhancement","Enhancement","Source media and a connected enhancement provider are required.");const rm=t.closest<HTMLElement>("[data-remove]");if(rm){state.graph.splice(Number(rm.dataset.remove),1);save();render();}const ed=t.closest<HTMLElement>("[data-edit]");if(ed){const s=state.shots.find(x=>x.id===ed.dataset.edit);if(s){const n=prompt("Shot title",s.scene);if(n!==null)s.scene=n;const d=prompt("Action and blocking",s.action);if(d!==null)s.action=d;save();render();}}});

document.addEventListener("change",async event=>{
 const input=(event.target as HTMLElement).closest<HTMLInputElement>("[data-campaign-performance-file]");
 if(!input)return;
 const file=input.files?.[0];if(!file)return;
 const status=document.getElementById("campaign-performance-status");
 if(file.size>5*1024*1024){if(status)status.textContent="CSV exceeds the 5 MB import limit.";input.value="";return;}
 if(status)status.textContent="Reading and validating the report locally…";
 try{const {parseCampaignPerformanceCsv}=await import("../core/campaign-performance-import.ts");campaignPerformanceImport=parseCampaignPerformanceCsv(await file.text());campaignPerformanceExperimentTargets={...DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS};render();}
 catch(error){if(status)status.textContent=error instanceof Error?error.message:"The campaign report could not be imported.";input.value="";}
});
document.addEventListener("click",event=>{
 const target=event.target as HTMLElement;
 if(target.closest("[data-campaign-performance-save]")){void saveCampaignPerformanceSnapshot();return;}
 if(!target.closest("[data-campaign-performance-clear]"))return;
 campaignPerformanceImport=null;campaignPerformanceExperimentTargets={...DEFAULT_CAMPAIGN_EXPERIMENT_THRESHOLDS};render();
});

document.addEventListener("submit",event=>{
 const form=event.target as HTMLFormElement;
 if(form.id==="campaign-experiment-targets"){
  event.preventDefault();
  if(!form.reportValidity())return;
  const data=new FormData(form);
  try{
   campaignPerformanceExperimentTargets={
    targetClickThroughRatePercent:Number(data.get("targetClickThroughRatePercent")),
    targetReturnOnAdSpend:Number(data.get("targetReturnOnAdSpend")),
    minimumImpressions:Number(data.get("minimumImpressions")),
    minimumClicks:Number(data.get("minimumClicks"))
   };
   if(!campaignPerformanceImport){const saved=state.campaignPackRecord?.pack.performanceSnapshot||state.campaignPackHistory[0]?.pack.performanceSnapshot;if(saved)campaignPerformanceImport=saved.report;}
   buildCampaignExperimentPlan(campaignPerformanceImport?.campaigns||[],campaignPerformanceExperimentTargets);
   render();
  }catch(error){alert(error instanceof Error?error.message:"Experiment thresholds are invalid.");}
  return;
 }
 if(form.id!=="agency-engagement-create")return;
 event.preventDefault();
 if(!form.reportValidity())return;
 if(!getCurrentProjectId()||!canEditCurrentProject()){alert("Select a project where you have owner or editor access before saving client records.");return;}
 const data=new FormData(form);
 try{
  const lines=String(data.get("deliverables")||"").split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  if(lines.length>20)throw new Error("Add no more than 20 deliverables.");
  const deliverables=lines.map(line=>{
   const [name,channel,dueDate]=line.split("|").map(value=>value.trim());
   if(!name)throw new Error("Each deliverable needs a name.");
   return {id:uid(),name,channel:channel||"",dueDate:dueDate||"",status:"planned",revisionAllowance:2,revisionsUsed:0};
  });
  const now=new Date().toISOString();
  const item=normalizeAgencyEngagements([{
   id:uid(),clientName:String(data.get("clientName")||""),engagementName:String(data.get("engagementName")||""),
   contactEmail:String(data.get("contactEmail")||""),dueDate:String(data.get("dueDate")||""),currency:String(data.get("currency")||"UGX"),
   quotedFee:Number(data.get("quotedFee")),productionBudget:Number(data.get("productionBudget")),
   actualCosts:Number(data.get("actualCosts")),paidToDate:Number(data.get("paidToDate")),
   stage:String(data.get("stage")||"proposal"),invoiceStatus:String(data.get("invoiceStatus")||"not-issued"),
   scope:String(data.get("scope")||""),deliverables,createdAt:now,updatedAt:now
  }])[0] as AgencyEngagement;
  state.agencyEngagements=[...state.agencyEngagements,item];
  save();render();
 }catch(error){alert(error instanceof Error?error.message:"Client engagement could not be saved.");}
});
document.addEventListener("submit",async event=>{
 const form=event.target as HTMLFormElement;
 if(form.id!=="campaign-economics")return;
 event.preventDefault();
 if(!form.reportValidity())return;
 const data=new FormData(form);
 const result=document.getElementById("campaign-economics-result");
 if(!result)return;
 try{
  const assumptions={
   budget:Number(data.get("budget")),
   cpm:Number(data.get("cpm")),
   clickThroughRatePercent:Number(data.get("clickThroughRatePercent")),
   conversionRatePercent:Number(data.get("conversionRatePercent")),
   averageOrderValue:Number(data.get("averageOrderValue")),
   costOfGoodsPercent:Number(data.get("costOfGoodsPercent")||0),
   fulfillmentCostPerOrder:Number(data.get("fulfillmentCostPerOrder")||0),
   platformFeePercent:Number(data.get("platformFeePercent")||0),
   refundRatePercent:Number(data.get("refundRatePercent")||0),
   productionCost:Number(data.get("productionCost")||0),
   otherFixedCosts:Number(data.get("otherFixedCosts")||0)
  };
  const [{estimateCampaignEconomics},{buildCampaignSensitivityScenarios}]=await Promise.all([
   import("../core/campaign-economics.ts"),import("../core/campaign-sensitivity.ts")
  ]);
  const estimate=estimateCampaignEconomics(assumptions);
  const sensitivity=buildCampaignSensitivityScenarios(assumptions);
  const allowed=["USD","UGX","EUR","GBP","KES","NGN"];
  const currency=String(data.get("currency")||"USD");
  const unit=allowed.includes(currency)?currency:"USD";
  const money=(value:number|null)=>value===null?"Not enough data":new Intl.NumberFormat(undefined,{style:"currency",currency:unit,maximumFractionDigits:2}).format(value);
  const count=(value:number)=>new Intl.NumberFormat(undefined,{maximumFractionDigits:0}).format(value);
  const decimal=(value:number)=>new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(value);
  const metric=(label:string,value:string,note:string)=>'<article><small>'+label+'</small><strong>'+value+'</strong><span>'+note+'</span></article>';
  result.innerHTML=metric("Estimated impressions",count(estimate.impressions),"Budget ÷ CPM × 1,000")+
   metric("Estimated clicks",count(estimate.clicks),"Impressions × click-through rate")+
   metric("Estimated purchases",decimal(estimate.conversions),"Clicks × conversion rate")+
   metric("Gross revenue",money(estimate.grossRevenue),"Before refunds and operating costs")+
   metric("Net revenue",money(estimate.netRevenue),"After assumed refunds")+
   metric("Contribution profit",money(estimate.contributionProfit),"After media, production and entered operating costs")+
   metric("Contribution margin",estimate.contributionMarginPercent===null?"Not enough data":decimal(estimate.contributionMarginPercent)+"%","Contribution profit ÷ net revenue")+
   metric("Net ROAS",decimal(estimate.netRoas)+"×","Net revenue ÷ media budget")+
   metric("Total campaign costs",money(estimate.totalCosts),"Media + production + variable + other fixed costs")+
   metric("Cost per acquisition",money(estimate.costPerAcquisition),"Media spend ÷ estimated purchases")+
   '<p class="campaign-economics-break-even">Break-even conversion rate after entered variable and fixed costs: <b>'+(estimate.breakEvenConversionRatePercent===null?"Not enough data":decimal(estimate.breakEvenConversionRatePercent)+"%")+'</b>. Excludes taxes and costs not entered above.</p>'+
   '<section class="campaign-sensitivity"><div><b>Response-rate sensitivity</b><p>Compare conservative, entered and upside assumptions. These are stress-test scenarios, not forecasts.</p></div><div class="campaign-sensitivity-grid">'+sensitivity.map(scenario=>'<article class="campaign-sensitivity-card"><div><b>'+esc(scenario.label)+'</b><small>'+esc(scenario.assumption)+'</small></div><strong>'+money(scenario.economics.contributionProfit)+'</strong><span>Contribution profit</span><p>'+decimal(scenario.economics.conversions)+' purchases · '+decimal(scenario.economics.netRoas)+'× net ROAS</p></article>').join('')+'</div></section>';
 }catch(error){
  result.textContent=error instanceof Error?error.message:"The campaign scenario could not be calculated.";
 }
});
document.addEventListener("submit",async e=>{
 const form=e.target as HTMLFormElement;

 if(form.id==="google-drive-export"){
  e.preventDefault();const assetId=String(new FormData(form).get("assetId")||"").trim();if(!assetId)return;
  googleDriveStatusMessage="Exporting private asset to Google Drive…";googleDriveStatusError="";render();
  void apiRequest<{file:{name:string;webViewLink:string|null}}>("/api/integrations/google-drive/export",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({assetId,projectId:state.cloudProjectId||null})}).then(result=>{googleDriveStatusMessage="Exported "+result.file.name+" to Google Drive."+(result.file.webViewLink?" "+result.file.webViewLink:"");}).catch(error=>{googleDriveStatusError=error instanceof Error?error.message:"Google Drive export failed.";googleDriveStatusMessage="";}).finally(()=>render());
 }
});
document.addEventListener("submit",async e=>{const f=e.target as HTMLFormElement;
 if(f.id==="finance-remediation-create-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),select=f.querySelector<HTMLSelectElement>('select[name="findingId"]'),option=select?.selectedOptions[0],dueValue=String(d.get("dueAt")||"");if(!option||!dueValue){financeState.error="Select a finding and a valid due date.";render();return;}const dueAt=new Date(dueValue+"T23:59:59.000Z");if(!Number.isFinite(dueAt.getTime())){financeState.error="The remediation due date is invalid.";render();return;}const payload={findingId:option.value,controlId:option.dataset.controlId||"",title:option.dataset.title||"",severity:option.dataset.severity||"unknown",actionPlan:String(d.get("actionPlan")||""),dueAt:dueAt.toISOString()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Creating action…";}void apiRequest("/api/finance/remediations",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Persistent remediation action created.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Remediation action could not be created.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Create remediation action →";}});return;}
 if(f.matches("[data-remediation-project-form]")){e.preventDefault();const projectId=String(new FormData(f).get("projectId")||"").trim();if(projectId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId)){financeState.error="Choose a valid shared project.";render();return;}financeState.remediationProjectId=projectId;void loadFinanceWorkspace();return;}
 if(f.matches("[data-remediation-assignment-form]")){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),id=f.dataset.remediationId||"",ownerId=String(d.get("ownerId")||""),reviewerId=String(d.get("reviewerId")||""),dueDate=String(d.get("dueAt")||""),dueAt=new Date(dueDate+"T23:59:59.000Z");if(ownerId===reviewerId){financeState.error="The accountable owner and independent reviewer must be different people.";render();return;}if(!Number.isFinite(dueAt.getTime())){financeState.error="Enter a valid remediation due date.";render();return;}const payload={expectedRevision:Number(d.get("expectedRevision")),ownerId,reviewerId,dueAt:dueAt.toISOString(),actionPlan:String(d.get("actionPlan")||"")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Saving assignments…";}void apiRequest("/api/finance/remediations/"+encodeURIComponent(id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Accountable owner, independent reviewer and action plan updated.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Remediation assignment could not be saved.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Save assignment & plan";}});return;}
 if(f.matches("[data-remediation-return-form]")){e.preventDefault();if(!f.reportValidity())return;const note=String(new FormData(f).get("note")||"").trim(),id=f.dataset.remediationId||"";const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Sending review decision…";}void apiRequest("/api/finance/remediations/"+encodeURIComponent(id)+"/transitions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({to:"in_progress",note})}).then(()=>{financeState.error="Review feedback returned to the accountable owner.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Review feedback could not be submitted.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Return to owner →";}});return;}
 if(f.matches("[data-remediation-evidence-form]")){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),id=f.dataset.remediationId||"",projectId=f.dataset.remediationProjectId||"",file=d.get("file") as File|null,capturedDate=String(d.get("capturedAt")||""),label=String(d.get("label")||"").trim(),kind=String(d.get("kind")||"other"),capturedAt=new Date(capturedDate+"T12:00:00.000Z"),allowed:Record<string,string[]>={"application/pdf":[".pdf"],"image/png":[".png"],"image/jpeg":[".jpg",".jpeg"]};if(!file||!file.size||file.size>10*1024*1024||!allowed[file.type]||!allowed[file.type].some(ext=>file.name.toLowerCase().endsWith(ext))){financeState.error="Choose a PDF, PNG or JPEG file no larger than 10 MB.";render();return;}if(!label||!Number.isFinite(capturedAt.getTime())){financeState.error="Enter an evidence label and valid capture date.";render();return;}const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Uploading and hashing…";}const headers:Record<string,string>={"content-type":file.type,"x-file-name":encodeURIComponent(file.name)};if(projectId)headers["x-project-id"]=projectId;void apiRequest<{asset:{id:string;sha256:string}}>("/api/assets",{method:"POST",headers,body:file}).then(async upload=>{try{await apiRequest("/api/finance/remediations/"+encodeURIComponent(id)+"/evidence",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({label,kind,capturedAt:capturedAt.toISOString(),assetId:upload.asset.id})});}catch(error){await apiRequest("/api/assets/"+encodeURIComponent(upload.asset.id),{method:"DELETE"}).catch(()=>{});throw error;}}).then(()=>{financeState.error="Evidence uploaded and attached. SHA-256 was calculated by the server. Malware scanning is not configured.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Evidence upload or attachment failed.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Upload and attach evidence";}});return;}
 if(f.id==="finance-cash-position-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),currency=String(d.get("currency")||"").trim().toUpperCase();const minor=(value:unknown)=>{const digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;return Math.round(Number(value)*10**digits);};const payload={currency,availableCashMinor:minor(d.get("availableCash")),restrictedCashMinor:minor(d.get("restrictedCash")||0),asOfDate:String(d.get("asOfDate")||""),sourceType:String(d.get("sourceType")||""),sourceReference:String(d.get("sourceReference")||""),evidenceNote:String(d.get("evidenceNote")||""),idempotencyKey:"cash-position-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Saving evidence…";}void apiRequest("/api/admin/finance/cash-position",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Cash position evidence saved. Refreshing scenario forecasts.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Cash position could not be saved.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Save cash position evidence";}});return;}if(f.id==="finance-cashflow-item-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),currency=String(d.get("currency")||"").trim().toUpperCase();const digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;const payload={direction:String(d.get("direction")||""),currency,amountMinor:Math.round(Number(d.get("amount"))*10**digits),expectedDate:String(d.get("expectedDate")||""),confidenceBps:Math.round(Number(d.get("confidencePct"))*100),status:String(d.get("status")||"planned"),sourceType:String(d.get("sourceType")||"other"),sourceReference:String(d.get("sourceReference")||""),description:String(d.get("description")||""),idempotencyKey:"cashflow-item-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Saving dated item…";}void apiRequest("/api/admin/finance/cashflow-items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Dated cashflow item saved. Refreshing scenario forecasts.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Cashflow item could not be saved.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Save dated cashflow item";}});return;}if(f.id==="finance-cashflow-actual-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),cashflowItemId=String(d.get("cashflowItemId")||""),item=(Array.isArray(financeState.cashflowForecast?.items)?financeState.cashflowForecast.items as Array<Record<string,any>>:[]).find((x:any)=>String(x.id)===cashflowItemId);if(!item){financeState.error="Choose a valid scheduled cashflow item.";render();return;}const currency=String(item.currency||"").toUpperCase();let digits=2;try{digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;}catch{}const payload={cashflowItemId,amountMinor:Math.round(Number(d.get("amount"))*10**digits),actualDate:String(d.get("actualDate")||""),sourceType:String(d.get("sourceType")||""),sourceReference:String(d.get("sourceReference")||""),evidenceNote:String(d.get("evidenceNote")||""),idempotencyKey:"cashflow-actual-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Recording actual movement…";}void apiRequest("/api/admin/finance/cashflow-actuals",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Actual cash movement recorded. Reconciliation refreshed.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Actual cash movement could not be recorded.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Record actual movement";}});return;}if(f.classList.contains("finance-liquidity-alert-action")){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),eventType=String(d.get("eventType")||""),payload={alertId:f.dataset.alertId,eventType,note:String(d.get("note")||""),assignedTo:String(d.get("assignedTo")||""),dueDate:String(d.get("dueDate")||""),idempotencyKey:"liquidity-alert-action-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Recording action…";}void apiRequest("/api/admin/finance/liquidity-alert-events",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Liquidity alert action recorded in the immutable evidence history.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Liquidity alert action could not be recorded.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Record action";}});return;}if(f.id==="finance-liquidity-stress-scenario-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),currency=String(d.get("currency")||"").trim().toUpperCase();let digits=2;try{digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;}catch{}const payload={name:String(d.get("name")||""),currency,inflowReductionBps:Math.round(Number(d.get("inflowReduction"))*100),outflowIncreaseBps:Math.round(Number(d.get("outflowIncrease"))*100),immediateCashShockMinor:Math.round(Number(d.get("cashShock"))*10**digits),sourceReference:String(d.get("sourceReference")||""),rationale:String(d.get("rationale")||""),idempotencyKey:"liquidity-stress-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Saving scenario…";}void apiRequest("/api/admin/finance/liquidity-stress-scenarios",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Treasury stress scenario saved.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Stress scenario could not be saved.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Save stress scenario";}});return;}if(f.id==="finance-liquidity-stress-run-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),payload={scenarioId:String(d.get("scenarioId")||"")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Running stress test…";}void apiRequest("/api/admin/finance/liquidity-stress-runs",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Treasury stress run saved with weekly evidence.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Stress test failed.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Run 13-week stress test";}});return;}if(f.id==="finance-liquidity-contingency-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),currency=String(d.get("currency")||"").trim().toUpperCase();let digits=2;try{digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;}catch{}const payload={currency,title:String(d.get("title")||""),category:String(d.get("category")||""),estimatedCapacityMinor:Math.round(Number(d.get("capacity"))*10**digits),leadTimeHours:Number(d.get("leadTimeHours")),availabilityStatus:String(d.get("availabilityStatus")||""),sourceReference:String(d.get("sourceReference")||""),rationale:String(d.get("rationale")||""),idempotencyKey:"liquidity-option-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Recording option…";}void apiRequest("/api/admin/finance/liquidity-contingency-options",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Contingency option recorded.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Contingency option failed.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Record contingency option";}});return;}if(f.id==="finance-liquidity-policy-form"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),currency=String(d.get("currency")||"").trim().toUpperCase();let digits=2;try{digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;}catch{}const payload={currency,minimumCashFloorMinor:Math.round(Number(d.get("minimumCashFloor"))*10**digits),reserveTargetMinor:Math.round(Number(d.get("reserveTarget"))*10**digits),effectiveFrom:String(d.get("effectiveFrom")||""),sourceReference:String(d.get("sourceReference")||""),rationale:String(d.get("rationale")||""),idempotencyKey:"liquidity-policy-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Saving liquidity policy…";}void apiRequest("/api/admin/finance/liquidity-policies",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Liquidity policy saved. Recalculating scenario headroom.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Liquidity policy could not be saved.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Save effective-dated liquidity policy";}});return;}if(f.id==="finance-shared-allocation-policy-form"){e.preventDefault();if(!f.reportValidity())return;const data=new FormData(f);const payload={costCategory:String(data.get("costCategory")||""),driverType:String(data.get("driverType")||""),currency:String(data.get("currency")||"").trim().toUpperCase(),effectiveFrom:String(data.get("effectiveFrom")||""),minimumRecipients:Number(data.get("minimumRecipients")||2),idempotencyKey:"shared-allocation-policy-"+uid()};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Saving policy…";}void apiRequest("/api/admin/finance/shared-cost-allocation-policies",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Measured shared-cost allocation policy saved. Run allocation explicitly after verifying the period's source costs and telemetry.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Shared-cost policy could not be saved.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Save immutable allocation policy";}});return;}if(f.id==="finance-shared-allocation-run-form"){e.preventDefault();if(!f.reportValidity())return;const data=new FormData(f);const payload={periodMonth:String(data.get("periodMonth")||""),currency:String(data.get("currency")||"").trim().toUpperCase(),costCategory:String(data.get("costCategory")||"")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Measuring and reconciling…";}void apiRequest<{run:{status:string;allocatedMinor?:number;unallocatedMinor?:number;recipientCount?:number;duplicate?:boolean}}>("/api/admin/finance/shared-cost-allocations/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(result=>{financeState.error="Shared-cost allocation result: "+String(result.run?.status||"unknown")+". Allocated "+Number(result.run?.allocatedMinor||0)+" minor units across "+Number(result.run?.recipientCount||0)+" customers.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Shared-cost allocation could not be completed.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Run measured allocation";}});return;}if(f.id==="finance-invoice-post-form"){e.preventDefault();if(!f.reportValidity())return;const importId=String(new FormData(f).get("importId")||"").trim();const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Verifying invoice matches…";}void apiRequest<{posting:{posted:number;idempotentReplays:number;totalMinor:number;currency:string}}>("/api/admin/finance/ai-invoices/post-to-ledger",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({importId})}).then(result=>{financeState.error="Invoice posting complete: "+Number(result.posting?.posted||0)+" new ledger entries; "+Number(result.posting?.idempotentReplays||0)+" idempotent replays.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Invoice posting failed. Verify reconciliation evidence.";render();}).finally(()=>{if(button){button.disabled=false;button.textContent="Post verified costs to ledger";}});return;}if(f.id==="finance-margin-policy-form"){e.preventDefault();if(!f.reportValidity())return;const data=new FormData(f);const marginText=String(data.get("minGrossMarginPct")||"").trim(),contributionText=String(data.get("minContributionMinor")||"").trim();const payload={scopeType:String(data.get("scopeType")||"global"),ownerId:String(data.get("ownerId")||"").trim()||null,currency:String(data.get("currency")||"").trim().toUpperCase(),minGrossMarginPct:marginText?Number(marginText):null,minContributionMinor:contributionText?Number(contributionText):null,effectiveFrom:String(data.get("effectiveFrom")||""),idempotencyKey:"margin-policy-"+uid()};void apiRequest("/api/admin/finance/margin-policies",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(()=>{financeState.error="Margin policy saved. Evaluate margins to create any qualifying alerts.";return loadFinanceWorkspace();}).catch(error=>{financeState.error=error instanceof Error?error.message:"Margin policy could not be saved.";render();});return;}if(f.id==="billing-credit-topup-form"){e.preventDefault();if(billingState.topupSubmitting||!f.reportValidity())return;const data=new FormData(f);const payload={provider:"pesapal",productCode:String(data.get("productCode")||""),firstName:String(data.get("firstName")||""),lastName:String(data.get("lastName")||""),email:String(data.get("email")||""),phone:String(data.get("phone")||"")};const fingerprint=JSON.stringify(payload);const idempotencyKey=billingState.topupAttemptKey&&billingState.topupAttemptFingerprint===fingerprint?billingState.topupAttemptKey:crypto.randomUUID();billingState.topupAttemptKey=idempotencyKey;billingState.topupAttemptFingerprint=fingerprint;billingState.topupSubmitting=true;const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Preparing secure credit checkout…";}void apiRequest<{checkout:{paymentId:string;provider:string;reference:string;checkoutUrl:string|null;status:string;idempotentReplay:boolean}}>("/api/billing/credits/topup-checkout",{method:"POST",headers:{"content-type":"application/json","idempotency-key":idempotencyKey},body:JSON.stringify(payload)}).then(async result=>{const checkout=result.checkout;if(checkout.status==="successful"||!checkout.checkoutUrl){billingState.topupAttemptKey=null;billingState.topupAttemptFingerprint=null;billingState.message="This credit-pack payment is already confirmed. Your wallet has been refreshed.";await loadBillingWorkspace();return;}if(!/^https:\/\//.test(checkout.checkoutUrl))throw new Error("Pesapal did not return a secure checkout URL.");billingState.message="Opening Pesapal checkout for "+checkout.reference+".";window.location.assign(checkout.checkoutUrl);}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not initiate credit-pack checkout.";render();}).finally(()=>{billingState.topupSubmitting=false;const current=document.querySelector<HTMLButtonElement>('#billing-credit-topup-form button[type="submit"]');if(current){current.disabled=false;current.textContent="Continue to secure Pesapal checkout →";}});return;}if(f.id==="billing-provider-checkout-form"){e.preventDefault();if(!f.reportValidity())return;const data=new FormData(f);const provider=String(data.get("provider")||"paddle");const payload={provider,planCode:String(data.get("planCode")||""),firstName:String(data.get("firstName")||""),lastName:String(data.get("lastName")||""),email:String(data.get("email")||""),phone:String(data.get("phone")||"")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Preparing secure checkout…";}void apiRequest<{checkout:{paymentId:string;provider:string;reference:string;checkoutUrl:string;idempotentReplay:boolean}}>("/api/billing/subscription/provider-checkout",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(payload)}).then(result=>{const checkout=result.checkout;if(!checkout.checkoutUrl||!/^https:\/\//.test(checkout.checkoutUrl))throw new Error("The payment provider did not return a secure checkout URL.");billingState.message="Opening "+checkout.provider+" hosted checkout for payment "+checkout.reference+".";window.location.assign(checkout.checkoutUrl);}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not initiate secure subscription checkout.";render();}).finally(()=>{const current=document.querySelector<HTMLButtonElement>('#billing-provider-checkout-form button[type="submit"]');if(current){current.disabled=false;current.textContent="Continue to secure checkout →";}});return;}if(f.id==="billing-purchase-form"){e.preventDefault();if(!f.reportValidity())return;const data=new FormData(f);const payload={planCode:String(data.get("planCode")||""),firstName:String(data.get("firstName")||""),lastName:String(data.get("lastName")||""),email:String(data.get("email")||""),phoneNumber:String(data.get("phoneNumber")||""),network:String(data.get("network")||"MTN")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Contacting Flutterwave…";}void apiRequest<{payment:{reference:string;status:string;nextAction?:{redirect_url?:string;url?:string}}}>("/api/billing/subscription/checkout",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(payload)}).then(result=>{billingState.message="Subscription payment "+result.payment.reference+" is "+result.payment.status+". Approve the prompt on your phone. Your plan activates after verification.";const next=result.payment.nextAction as Record<string,unknown>|undefined;const redirect=next?.redirect_url;const url=typeof redirect==="string"?redirect:String((redirect as Record<string,unknown>|undefined)?.url||next?.url||"");if(url&&/^https:\/\//.test(url))window.location.assign(url);else void loadBillingWorkspace();}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not initiate subscription checkout.";render();}).finally(()=>{const current=document.querySelector<HTMLButtonElement>('#billing-purchase-form button[type="submit"]');if(current){current.disabled=false;current.textContent="Continue to secure payment →";}});return;}if(f.id==="billing-pesapal-renewal-form"){e.preventDefault();if(!f.reportValidity()||!billingState.subscription)return;const data=new FormData(f);const payload={subscriptionId:billingState.subscription.id,firstName:String(data.get("firstName")||""),lastName:String(data.get("lastName")||""),email:String(data.get("email")||""),phone:String(data.get("phone")||"")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Preparing Pesapal renewal…";}void apiRequest<{checkout:{paymentId:string;provider:string;reference:string;checkoutUrl:string}}>("/api/billing/subscription/provider-renewal-checkout",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(payload)}).then(result=>{const checkout=result.checkout;if(!checkout.checkoutUrl||!/^https:\/\//.test(checkout.checkoutUrl))throw new Error("Pesapal did not return a secure checkout URL.");billingState.message="Opening Pesapal checkout for renewal "+checkout.reference+".";window.location.assign(checkout.checkoutUrl);}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not initiate Pesapal renewal.";render();}).finally(()=>{const current=document.querySelector<HTMLButtonElement>('#billing-pesapal-renewal-form button[type="submit"]');if(current){current.disabled=false;current.textContent="Continue to Pesapal renewal →";}});return;}if(f.id==="billing-renewal-form"){e.preventDefault();if(!f.reportValidity()||!billingState.subscription)return;const data=new FormData(f);const payload={subscriptionId:billingState.subscription.id,firstName:String(data.get("firstName")||""),lastName:String(data.get("lastName")||""),email:String(data.get("email")||""),phoneNumber:String(data.get("phoneNumber")||""),network:String(data.get("network")||"MTN")};const button=f.querySelector<HTMLButtonElement>('button[type="submit"]');if(button){button.disabled=true;button.textContent="Contacting Flutterwave…";}void apiRequest<{payment:{reference:string;status:string;nextAction?:{type?:string;redirect_url?:string;url?:string}}}>("/api/billing/subscription/renewal-checkout",{method:"POST",headers:{"content-type":"application/json","idempotency-key":crypto.randomUUID()},body:JSON.stringify(payload)}).then(result=>{billingState.message="Payment request "+result.payment.reference+" is "+result.payment.status+". Approve the prompt on your phone. Do not share your MoMo PIN.";const next=result.payment.nextAction as Record<string,unknown>|undefined;const redirect=next?.redirect_url;const url=typeof redirect==="string"?redirect:String((redirect as Record<string,unknown>|undefined)?.url||next?.url||"");if(url&&/^https:\/\//.test(url))window.location.assign(url);else void loadBillingWorkspace();}).catch(error=>{billingState.error=error instanceof Error?error.message:"Could not initiate mobile-money renewal.";render();}).finally(()=>{const current=document.querySelector<HTMLButtonElement>('#billing-renewal-form button[type="submit"]');if(current){current.disabled=false;current.textContent="Continue to secure payment →";}});return;}if(f.id==="video-transformation"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f);const sourceId=$<HTMLSelectElement>("#transformation-source").value;const source=state.cloudAssets.find(asset=>asset.id===sourceId);if(!state.cloudProjectId||!source||!source.mediaType.startsWith("video/")){alert("Select a private cloud project, load its assets and choose a source video first.");return;}const operation=String(d.get("operation"));const durationSeconds=Number(d.get("durationSeconds"));const targetDescription=String(d.get("targetDescription")||"").trim();const promptText=String(d.get("prompt")||"").trim();const referenceAssetIds=d.getAll("referenceAssetIds").map(value=>String(value).trim()).filter(Boolean);const preserve=d.getAll("preserve").map(String);const referenceAssets=referenceAssetIds.map(id=>state.cloudAssets.find(asset=>asset.id===id));if(referenceAssets.some(asset=>!asset||!asset.mediaType.startsWith("image/"))){alert("Every reference ID must identify an image in the selected private project.");return;}if(!Number.isInteger(durationSeconds)||durationSeconds<1||durationSeconds>30||!targetDescription||targetDescription.length>500||!promptText||promptText.length>6000||referenceAssetIds.length>4||new Set(referenceAssetIds).size!==referenceAssetIds.length){alert("Check the clip duration, target description, prompt and unique reference asset IDs (maximum four).");return;}if(d.get("rightsConfirmed")!=="on"){alert("Confirm source and reference media rights before saving the draft.");return;}if(operation==="person_replace"&&d.get("subjectConsentConfirmed")!=="on"){alert("Person replacement requires explicit subject consent. Confirm it before saving this draft.");return;}const idempotencyKey=uid();const payload={projectId:state.cloudProjectId,sourceAssetId:source.id,operation,prompt:"TARGET RESULT: "+targetDescription+"\n\nEDIT INSTRUCTIONS: "+promptText,durationSeconds,referenceAssetIds,preservation:preserve,rightsConfirmed:true,subjectConsentConfirmed:d.get("subjectConsentConfirmed")==="on"};state.cloudMessage="Saving transformation plan to the private project…";void apiRequest<{plan:{id:string;projectId:string;sourceAssetId:string;operation:string;prompt:string;durationSeconds:number;referenceAssetIds:string[];preservation:string[];status:"draft";subjectConsentConfirmed:boolean;createdAt:string}}>("/api/cloud/transformations",{method:"POST",headers:{"content-type":"application/json","idempotency-key":idempotencyKey},body:JSON.stringify(payload)}).then(async result=>{await loadTransformationPlans(state.cloudProjectId);state.cloudMessage="Transformation draft saved to the private project. No provider job was submitted and no credits were spent.";task("Video transformation draft · "+operation.replaceAll("_"," "),"AI Transformation Studio","Persisted project plan "+result.plan.id+". Source "+source.name+"; "+durationSeconds+" seconds. Provider execution remains disabled.");save();render();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Could not save the transformation draft.";render();});return;}if(f.id==="cloud-project"){e.preventDefault();const d=new FormData(f);void apiRequest<{project:{id:string;name:string;description?:string;revision:number}}>("/api/cloud/projects",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:String(d.get("name")),description:String(d.get("description")||"")})}).then(result=>{state.cloudProjectId=result.project.id;transformationReferenceSelection.clear();cloudAssetUrls.clear();state.cloudMessage="Cloud project created.";return loadCloudWorkspace();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Project creation failed.";render();});return;}if(f.id==="cloud-upload"){e.preventDefault();if(!state.cloudProjectId){state.cloudMessage="Select a cloud project before uploading media.";render();return;}if(cloudUploadAbortController){state.cloudMessage="An upload batch is already running.";render();return;}const controller=new AbortController();cloudUploadAbortController=controller;const input=f.querySelector<HTMLInputElement>('input[name="file"]'),files=Array.from(input?.files||[]);const capability=await apiRequest<{enabled:boolean;maxBytes:number}>("/api/cloud/uploads/status").catch(()=>({enabled:false,maxBytes:50*1024*1024}));const validation=validateCloudUploadFiles(files,capability.enabled?capability.maxBytes:50*1024*1024);const rejected=validation.rejected.map(item=>item.file.name+": "+item.reason);if(!validation.accepted.length){cloudUploadAbortController=null;state.cloudMessage=rejected.length?rejected.join(" · "):"Choose at least one file to upload.";render();return;}state.cloudUploadItems=validation.accepted.map(file=>({id:uid(),file,status:"queued"}));if(rejected.length)state.cloudMessage="Skipped "+rejected.length+" file(s): "+rejected.join(" · ");else state.cloudMessage="Uploading "+validation.accepted.length+" file(s) with a maximum of "+(capability.enabled?"1":"3")+" concurrent transfer(s).";render();void runCloudUploadQueue(state.cloudUploadItems,(file,signal,onProgress)=>capability.enabled&&file.size>50*1024*1024?uploadCloudAssetResumable(file,state.cloudProjectId,signal,onProgress):uploadCloudAssetWithProgress(file,state.cloudProjectId,signal,onProgress),{signal:controller.signal,concurrency:capability.enabled?1:3,onUpdate:item=>{state.cloudUploadItems=state.cloudUploadItems.map(current=>current.id===item.id?item:current);render();}}).then(async results=>{const succeeded=results.filter(item=>item.status==="succeeded").length,failed=results.filter(item=>item.status==="failed").length,cancelled=results.filter(item=>item.status==="cancelled").length;state.cloudMessage=succeeded+" file(s) uploaded and verified"+(failed?", "+failed+" failed":"")+(cancelled?", "+cancelled+" cancelled":"")+". "+(rejected.length?rejected.length+" file(s) rejected during preflight.":"");if(succeeded)await loadCloudWorkspace();}).catch(error=>{state.cloudMessage=error instanceof Error?error.message:"Upload queue failed.";}).finally(()=>{cloudUploadAbortController=null;render();});return;}if(f.dataset.seriesShotDirection){e.preventDefault();const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);try{if(!series)throw new Error("Open a series first.");const d=new FormData(f);const next=updateEpisodeShotDirection(series,f.dataset.seriesShotDirection||"",f.dataset.sceneId||"",f.dataset.shotId||"",{prompt:String(d.get("prompt")||""),camera:String(d.get("camera")||""),framing:String(d.get("framing")||""),movement:String(d.get("movement")||""),lens:String(d.get("lens")||""),negativePrompt:String(d.get("negativePrompt")||"")});state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not save shot direction.");}return;}if(f.dataset.seriesShotBible){e.preventDefault();const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);try{if(!series)throw new Error("Open a series first.");const entryIds=Array.from(f.querySelector<HTMLSelectElement>('select[name="entryIds"]')?.selectedOptions||[]).map(option=>option.value);const next=setEpisodeStoryBibleBindings(series,f.dataset.seriesShotBible||"",f.dataset.sceneId||"",f.dataset.shotId||"",entryIds);state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not save shot references.");}return;}if(f.dataset.seriesSceneBible){e.preventDefault();const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);try{if(!series)throw new Error("Open a series first.");const entryIds=Array.from(f.querySelector<HTMLSelectElement>('select[name="entryIds"]')?.selectedOptions||[]).map(option=>option.value);const next=setEpisodeStoryBibleBindings(series,f.dataset.seriesSceneBible||"",f.dataset.sceneId||"",null,entryIds);state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not save scene references.");}return;}if(f.matches("[data-series-bible-global-rules]")){e.preventDefault();const d=new FormData(f);try{const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);if(!series)throw new Error("Open a series first.");const next=setSeriesStoryBibleGlobalRules(series,String(d.get("globalRules")||""));state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not save global continuity rules.");}return;}if(f.id==="series-bible-entry"||f.matches("[data-series-bible-edit]")){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f);try{const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);if(!series)throw new Error("Open a series first.");const entryId=f.getAttribute("data-series-bible-edit")||undefined;const next=upsertStoryBibleEntry(series,{id:entryId,kind:String(d.get("kind")) as any,name:String(d.get("name")),description:String(d.get("description")),visualRules:String(d.get("visualRules")||""),tags:String(d.get("tags")||"").split(",").map(x=>x.trim()).filter(Boolean),referenceAssetIds:[...new Set(d.getAll("referenceAssetIds").map(value=>String(value).trim()).filter(Boolean))]});state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not save story bible record.");}return;}const overrideForm=f.closest<HTMLFormElement>("[data-episode-overrides]");if(overrideForm){e.preventDefault();const d=new FormData(overrideForm),episodeId=overrideForm.dataset.episodeOverrides||"",series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);try{if(!series)throw new Error("Open a series first.");const overrides:Record<string,unknown>={...(series.seasons.flatMap(season=>season.episodes).find(item=>item.id===episodeId)?.overrides||{})};for(const key of ["episodeRuntimeSeconds","aspectRatio","visualStyle","cameraLanguage"]){const value=String(d.get(key)||"").trim();if(value)overrides[key]=key==="episodeRuntimeSeconds"?Number(value):value;}const next=setEpisodeDirectionOverrides(series,episodeId,overrides as any);state.seriesPlans=state.seriesPlans.map(item=>item.id===next.id?next:item);save();render();}catch(error){alert(error instanceof Error?error.message:"Could not save episode overrides.");}return;}if(f.id==="series-create"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f);try{const plan=buildSeriesProductionPlan({title:String(d.get("title")),premise:String(d.get("premise")),format:String(d.get("format")),genre:String(d.get("genre")||""),seasonCount:Number(d.get("seasonCount")),episodesPerSeason:Number(d.get("episodesPerSeason")),episodeRuntimeSeconds:Number(d.get("episodeRuntimeSeconds")),shotLengthSeconds:Number(d.get("shotLengthSeconds")),aspectRatio:String(d.get("aspectRatio")),frameRate:Number(d.get("frameRate")),resolution:String(d.get("resolution")),visualStyle:String(d.get("visualStyle")),language:String(d.get("language")||"English"),voiceMode:String(d.get("voiceMode")),captions:String(d.get("captions")),music:String(d.get("music")),cameraLanguage:String(d.get("cameraLanguage")),shotComposition:String(d.get("shotComposition")),pacing:String(d.get("pacing")),colorGrade:String(d.get("colorGrade")),continuityNotes:String(d.get("continuity")||"")});state.seriesPlans.unshift(plan);state.activeSeriesId=plan.id;task(plan.title,"Series production",plan.seasons.length+" season(s), "+plan.seasons.reduce((n,s)=>n+s.episodes.length,0)+" episode plans, "+plan.defaults.episodeRuntimeSeconds+" seconds per episode. Planning only; no generation submitted.");save();state.tab="series";render();}catch(error){alert(error instanceof Error?error.message:"Could not create the series plan.");}return;}if(f.id==="director"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f);try{const creativeBriefInput:ModelCreativeBriefInput={title:String(d.get("name")),brief:String(d.get("brief")),audience:String(d.get("audience")||""),channel:String(d.get("channel")||""),style:String(d.get("style")),duration:String(d.get("duration")),desiredFeeling:String(d.get("desiredFeeling")||""),differentiator:String(d.get("differentiator")||""),proof:String(d.get("proof")||""),callToAction:String(d.get("callToAction")||""),visualSignature:String(d.get("visualSignature")||""),soundSignature:String(d.get("soundSignature")||""),constraints:String(d.get("constraints")||"")};const creativeDNA=compileCreativeIntent(creativeBriefInput);const storyboard=compileCreativeStoryboard(creativeDNA,resolveCreativeDurationSeconds(String(d.get("duration"))));const p:Project={id:uid(),name:String(d.get("name")),brief:String(d.get("brief")),audience:String(d.get("audience")||""),style:String(d.get("style")),created:new Date().toISOString(),creativeDNA,storyboard,creativeBriefInput};state.projects.unshift(p);state.activeProject=p.id;state.prompt=p.brief;state.plan=formatCreativeIntent(creativeDNA);task(p.name,"Creative DNA","Compiled a "+creativeDNA.completenessScore+"% complete production direction and a "+storyboard.durationSeconds+" second storyboard with "+storyboard.sceneCount+" scenes and "+storyboard.shotCount+" timed shots. Planning only; no model or paid provider invoked.");save();state.tab="director";render();}catch(error){alert(error instanceof Error?error.message:"Could not compile creative direction.");}}
if(f.id==="image"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),promptText=String(d.get("prompt")||"").trim();void queueGenerationWorkflow("image.generate",promptText,{model:String(d.get("model")||""),referenceAssetId:String(d.get("referenceAssetId")||""),size:String(d.get("size")||"1024x1024"),quality:String(d.get("quality")||"medium")}).catch(error=>alert(error instanceof Error?error.message:"Could not queue image generation."));return;}if(f.id==="video-generate"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),rawPromptText=String(d.get("prompt")||"").trim(),promptText=d.get("applyBrandKit")==="on"?buildBrandDirectedVideoPrompt(rawPromptText,state.brandKit):rawPromptText,model=String(d.get("model")||"model-router"),multiShot=model.startsWith("kling3.0_")?String(d.get("multiPrompt")||"").trim():"";let multiPrompt:unknown=undefined;if(multiShot){try{multiPrompt=JSON.parse(multiShot);if(!Array.isArray(multiPrompt))throw new Error("Multi-shot input must be a JSON array.");}catch(error){alert(error instanceof Error?"Multi-shot JSON is invalid: "+error.message:"Multi-shot JSON is invalid.");return;}}if(!promptText){alert("Enter a main video prompt. Kling multi-shot can add up to six directed segments.");return;}const shotType=String(d.get("shotType")||"customize");const modelSelect=f.querySelector<HTMLSelectElement>('select[name="model"]'),provider=String(modelSelect?.selectedOptions[0]?.dataset.provider||""),operation=String(d.get("operation")||"generate"),mode=String(d.get("mode")||"reference"),durationValue=String(d.get("duration")||"5"),seedanceEdit=provider==="runway"&&model==="seedance2_5"&&operation==="video-to-video",durationConfig=seedanceEdit&&mode!=="reference"?{duration:mode==="edit"?"auto":durationValue==="auto"?"auto":Number(durationValue),durationSeconds:undefined}:{durationSeconds:Number(durationValue)};const useKeyframes=provider==="luma"&&operation==="generate"&&d.get("useKeyframes")==="on",maxFrame=Number(durationValue)*24,keyframeRows=useKeyframes?Array.from(f.querySelectorAll<HTMLElement>("[data-luma-keyframe-row]")).map(row=>({assetId:String(row.querySelector<HTMLSelectElement>('[name="lumaKeyframeAssetId"]')?.value||""),index:Number(row.querySelector<HTMLInputElement>('[name="lumaKeyframeIndex"]')?.value)})).sort((x,y)=>x.index-y.index):[];if(useKeyframes&&(keyframeRows.length<1||keyframeRows.length>16||keyframeRows.some(row=>!row.assetId||!Number.isSafeInteger(row.index)||row.index<0||row.index>maxFrame)||new Set(keyframeRows.map(row=>row.assetId)).size!==keyframeRows.length||new Set(keyframeRows.map(row=>row.index)).size!==keyframeRows.length)){alert("Add 1–16 unique private image assets with unique frame indexes within the selected duration.");return;}void queueGenerationWorkflow("video.generate",promptText,{provider,model,operation,mode,sourceVideoAssetId:String(d.get("sourceVideoAssetId")||""),editStrength:String(d.get("editStrength")||"flex_2"),referenceAssetId:useKeyframes?"":String(d.get("referenceAssetId")||""),...(useKeyframes?{keyframeAssetIds:keyframeRows.map(row=>row.assetId),keyframeIndexes:keyframeRows.map(row=>row.index)}:{}),...durationConfig,aspectRatio:String(d.get("aspectRatio")||"16:9"),resolution:String(d.get("resolution")||"provider_default"),multiPrompt,shotType,audio:d.get("audio")==="on",rightsConfirmed:d.get("rightsConfirmed")==="on"}).catch(error=>alert(error instanceof Error?error.message:"Could not queue video generation."));return;}
if(f.id==="voice"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),script=String(d.get("script")||"").trim();void queueVoiceWorkflow(script,{voice:String(d.get("voice")||"alloy"),speed:Number(d.get("speed")||1),format:String(d.get("format")||"mp3")}).catch(error=>alert(error instanceof Error?error.message:"Could not prepare voice generation."));return;}
 if(f.id==="voice-transcribe"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f);void queueTranscriptionWorkflow(String(d.get("assetId")||""),String(d.get("language")||""),String(d.get("targetLanguage")||"")).catch(error=>alert(error instanceof Error?error.message:"Could not prepare audio transcription."));return;}
if(f.id==="voice-process"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f),operation=String(d.get("operation")||"isolate") as "isolate"|"dub";void queueVoiceProcessingWorkflow(String(d.get("assetId")||""),operation,String(d.get("targetLang")||""),d.get("disableVoiceCloning")==="on",d.get("dropBackgroundAudio")==="on",d.get("voiceConsentConfirmed")==="on").catch(error=>alert(error instanceof Error?error.message:"Could not prepare voice processing."));return;}if(f.id==="video-dub-audio"){e.preventDefault();if(!f.reportValidity())return;const d=new FormData(f);void queueVideoDubWorkflow(String(d.get("videoAssetId")||""),String(d.get("targetLang")||""),d.get("disableVoiceCloning")==="on",d.get("voiceConsentConfirmed")==="on",d.get("dropBackgroundAudio")==="on",d.get("rightsConfirmed")==="on").catch(error=>alert(error instanceof Error?error.message:"Could not prepare video dubbing."));return;}if(f.id==="brand-kit"){e.preventDefault();state.brandKit=collectBrandKit(f);state.activeBrandKitPresetId="";save();render();return;}
if(f.id==="brand-kit-preset"){e.preventDefault();const name=String(new FormData(f).get("presetName")||"").trim();if(!name){alert("Enter a name for this brand preset.");return;}const now=new Date().toISOString();state.brandKit=collectBrandKit(document.querySelector<HTMLFormElement>("#brand-kit")||f);const existing=state.savedBrandKits.find(item=>item.name.toLocaleLowerCase()===name.toLocaleLowerCase());if(!existing&&state.savedBrandKits.length>=20){alert("This project already has 20 saved brand presets. Delete one before adding another.");return;}const id=existing?.id||uid();const preset:SavedBrandKitPreset={id,name,brandKit:JSON.parse(JSON.stringify(state.brandKit)) as BrandKit,createdAt:existing?.createdAt||now,updatedAt:now};if(existing)state.savedBrandKits=state.savedBrandKits.map(item=>item.id===id?preset:item);else state.savedBrandKits.push(preset);state.activeBrandKitPresetId=id;save();render();return;}
if(f.id==="campaign-template"){e.preventDefault();if(state.campaignTemplates.length>=40){alert("A project can store up to 40 channel templates.");return;}const d=new FormData(f);state.campaignTemplates.push({id:uid(),name:String(d.get("name")||"").trim(),channel:String(d.get("channel")||"").trim(),aspectRatio:String(d.get("aspectRatio")||"9:16"),width:Number(d.get("width")||1080),height:Number(d.get("height")||1920),maxDurationSeconds:Number(d.get("maxDurationSeconds")||60),safeArea:{top:Number(d.get("safeTop")||0),right:8,bottom:Number(d.get("safeBottom")||0),left:8},subtitleSafeArea:d.get("subtitleSafeArea")==="on",enabled:true});save();render();return;}
if(f.id==="campaign"){e.preventDefault();state.campaignPackRecord=null;state.campaignPackMessage="New campaign draft created. Save it to project history when ready.";const d=new FormData(f);const p=String(d.get("product"));const tone=String(d.get("tone")||"Relatable UGC"),channels=String(d.get("channels")||"");const promise=String(d.get("promise")||"").trim(),proof=String(d.get("proof")||"").trim(),callToAction=String(d.get("callToAction")||"").trim();const brand=state.brandKit.name?"Brand: "+state.brandKit.name+". ":"";const voice=state.brandKit.voice?"Brand voice: "+state.brandKit.voice+". ":"";const footer=state.brandKit.legalFooter?"Required footer: "+state.brandKit.legalFooter+". ":"";const guardrails=state.brandKit.prohibitedTerms.length?"Avoid these claims/terms: "+state.brandKit.prohibitedTerms.join(", ")+". ":"";const templateSummary=state.campaignTemplates.filter(x=>x.enabled).map(x=>x.name+" ("+x.aspectRatio+", "+x.width+"×"+x.height+", max "+x.maxDurationSeconds+"s)").join("; ");state.variants=[brand+"Hook A ("+tone+"): The problem your audience faces with "+p+".",brand+"Hook B: A surprising, evidence-backed benefit of "+p+".",brand+"Hook C: What changes when you use "+p+".","Core promise: "+promise,"Proof direction: "+(proof||"Evidence required before publication."),"Audience action: "+(callToAction||"Choose and validate a clear next step."),"Presenter explainer: "+promise,"UGC concept for "+String(d.get("audience")),"Product demo: "+promise+" Proof: "+proof+" CTA: "+callToAction,"Channel plan: "+channels+". Templates: "+templateSummary+".",voice+guardrails+footer];state.campaignDeliveryPack=buildCampaignDeliveryPack({campaign:{product:p,audience:String(d.get("audience")||""),promise,proof,callToAction,tone,channels},brandKit:state.brandKit,templates:state.campaignTemplates,researchSource:campaignProductResearch&&campaignProductResearchProjectId===(state.projects.find(item=>item.id===state.activeProject)?.apiProjectId||"")?{title:campaignProductResearch.title,url:campaignProductResearch.url,excerpt:campaignProductResearch.text.slice(0,1600)}:null});task("Campaign set · "+p,"Campaign", "Brand-aware campaign planning created for "+channels+". Proof and CTA are separated for review. "+state.campaignTemplates.filter(x=>x.enabled).length+" enabled output templates. Media generation and publishing still require separate approved workflows.");save();render();}});
document.addEventListener("click",e=>{
 const button=(e.target as HTMLElement).closest<HTMLElement>("[data-campaign-product-import]");
 if(!button||campaignProductResearchBusy)return;
 const urlInput=$<HTMLInputElement>("#campaign-product-url"),url=String(urlInput?.value||"").trim();
 let parsed:URL;try{parsed=new URL(url);}catch{campaignProductResearchMessage="Enter a valid public HTTPS product-page URL.";render();return;}
 if(parsed.protocol!=="https:"||parsed.username||parsed.password){campaignProductResearchMessage="Only public HTTPS product pages are accepted.";render();return;}
 const form=document.querySelector<HTMLFormElement>("#campaign"),d=form?new FormData(form):null;
 const product=String(d?.get("product")||"").trim(),audience=String(d?.get("audience")||"").trim();
 let project=state.projects.find(item=>item.id===state.activeProject);
 if(!project){
  project={id:uid(),name:product||"Product intelligence · "+parsed.hostname,brief:"Source-grounded product research for a commercial campaign.",audience,style:"Premium commercial",created:new Date().toISOString()};
  state.projects.unshift(project);state.activeProject=project.id;
 }
 campaignProductResearchBusy=true;campaignProductResearchMessage="Creating a private project research record…";render();
 void ensureApiProject(project).then(async apiProjectId=>{
  const workspace=await apiRequest<{document:Record<string,unknown>;revision:number}>("/api/projects/"+encodeURIComponent(apiProjectId)+"/workspace");
  return apiRequest<{revision:number;source:Record<string,unknown>;record:Record<string,unknown>;extracted:{characterCount:number}}>(
   "/api/projects/"+encodeURIComponent(apiProjectId)+"/research/import",
   {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({revision:workspace.revision,url})}
  );
 }).then(result=>{
  const record=result.record as Record<string,unknown>,source=result.source as Record<string,unknown>;
  campaignProductResearch={title:String(source.title||record.title||"Imported product page"),url:String(source.url||url),author:String(source.author||""),publishedAt:String(source.publishedAt||""),text:String(record.content||"").slice(0,6000),characterCount:result.extracted.characterCount};campaignProductResearchProjectId=project.apiProjectId||"";
  const productField=form?.elements.namedItem("product") as HTMLInputElement|null;
  if(productField&&!productField.value.trim())productField.value=campaignProductResearch.title;
  campaignProductResearchMessage="Source imported into the private project knowledge library. Claims still require verification.";
  campaignProductResearchBusy=false;save();render();
 }).catch(error=>{
  campaignProductResearchBusy=false;campaignProductResearchMessage=error instanceof Error?error.message:"Product research import failed.";
  render();
 });
});
document.addEventListener("click",e=>{
 const button=(e.target as HTMLElement).closest<HTMLElement>("[data-campaign-claim-audit]");
 if(!button)return;
 const form=document.querySelector<HTMLFormElement>("#campaign");
 const values=form?new FormData(form):null;
 const raw=[String(values?.get("promise")||""),String(values?.get("proof")||"")].join("\n");
 const claims=raw.split(/[\n.!?;]+/).map(value=>value.trim()).filter(value=>value.length>=8).slice(0,12);
 const project=state.projects.find(item=>item.id===state.activeProject);
 const activeApiProjectId=project?.apiProjectId||"";
 const research=activeApiProjectId&&campaignProductResearchProjectId===activeApiProjectId?campaignProductResearch:null;
 campaignClaimEvidenceReport=auditProductClaimEvidence({claims,sourceText:research?.text||"",sourceUrl:research?.url||""});
 campaignClaimEvidenceProjectId=activeApiProjectId;
 render();
});
document.addEventListener("click",e=>{
 const button=(e.target as HTMLElement).closest<HTMLElement>("[data-campaign-ai]");
 if(!button)return;
 const form=document.querySelector<HTMLFormElement>("#campaign");
 if(!form||!form.reportValidity())return;
 if(state.directorAiBusy)return;
 if(campaignProductResearchBusy){alert("Wait for product research import or restoration to finish before generating campaign direction.");return;}
 const d=new FormData(form),product=String(d.get("product")||"").trim();
 const tone=String(d.get("tone")||"Premium"),channels=String(d.get("channels")||"");
 const audience=String(d.get("audience")||"").trim(),promise=String(d.get("promise")||"").trim();
 const proof=String(d.get("proof")||"").trim(),callToAction=String(d.get("callToAction")||"").trim();
 const templates=state.campaignTemplates.filter(item=>item.enabled);
 const templateRules=templates.map(item=>item.name+" · "+item.channel+" · "+item.aspectRatio+" · "+item.width+"×"+item.height+" · max "+item.maxDurationSeconds+"s").join("\n");
 const constraints=[
  "Campaign channels: "+channels,
  "Enabled delivery templates:\n"+templateRules,
  state.brandKit.name?"Brand identity: "+state.brandKit.name+" · "+state.brandKit.tagline:"",
  state.brandKit.voice?"Brand voice: "+state.brandKit.voice:"",
  state.brandKit.visualStyle?"Visual direction: "+state.brandKit.visualStyle:"",
  state.brandKit.legalFooter?"Required legal footer: "+state.brandKit.legalFooter:"",
  state.brandKit.prohibitedTerms.length?"Prohibited claims or terms: "+state.brandKit.prohibitedTerms.join(", "):""
 ].filter(Boolean).join("\n");
 const input:ModelCreativeBriefInput={
  title:product,
  brief:"Develop a commercially useful, multi-channel campaign for "+product+". Core promise: "+promise+". Evidence and proof: "+(proof||"Identify proof gaps and do not invent claims.")+". Audience action: "+(callToAction||"Recommend one measurable next action.")+". Campaign tone: "+tone+".",
  audience,channel:channels,
  style:tone==="Relatable UGC"?"Bold social-first":"Premium commercial",
  duration:"30 seconds",desiredFeeling:tone,differentiator:promise,proof,callToAction,
  visualSignature:state.brandKit.visualStyle,soundSignature:"",constraints
 };
 if(!confirm("Send this campaign brief to the configured text model for strategy, hooks, visual direction and distribution planning? This is text-only; it does not generate media. Provider usage charges may apply."))return;
 const creativeDNA=compileCreativeIntent(input);
 const storyboard=compileCreativeStoryboard(creativeDNA,30);
 const activeProject=state.projects.find(item=>item.id===state.activeProject);
 const reuseResearchProject=Boolean(activeProject?.apiProjectId&&campaignProductResearchProjectId===activeProject.apiProjectId);
 const project:Project=reuseResearchProject&&activeProject?activeProject:{id:uid(),name:product,brief:input.brief,audience,style:input.style,created:new Date().toISOString(),creativeDNA,storyboard,creativeBriefInput:input};
 if(reuseResearchProject){project.name=product;project.brief=input.brief;project.audience=audience;project.style=input.style;project.creativeDNA=creativeDNA;project.storyboard=storyboard;project.creativeBriefInput=input;}
 else{state.projects.unshift(project);state.activeProject=project.id;}
 state.prompt=project.brief;state.plan=formatCreativeIntent(creativeDNA);
 state.directorAiBusy=true;state.directorAiMessage="Preparing the campaign brief for model-backed creative direction…";
 save();render();
 void ensureApiProject(project).then(async apiProjectId=>{
  const imported=await loadCampaignProductResearch(apiProjectId).catch(()=>null);
  const researchContext=imported?"\n\nSOURCE RESEARCH (UNVERIFIED EXTRACT; NOT PROOF):\nTitle: "+imported.title+"\nSource URL: "+imported.url+"\nPublication date: "+(imported.publishedAt||"not identified")+"\nExtracted text:\n"+imported.text+"\nTreat this only as a lead. Distinguish explicit source statements from independently verified facts, flag unsupported claims and retain the source URL in the evidence notes.":"";
  const enrichedInput:ModelCreativeBriefInput={...input,brief:input.brief+researchContext,constraints:[input.constraints,researchContext?"Imported source text is unverified. Do not convert promotional statements into substantiated claims; flag proof gaps and include the exact source URL for human review.":""].filter(Boolean).join("\n")};
  return apiRequest<{plan:ModelCreativeDirection;model:string;usage:{promptTokens:number;completionTokens:number;totalTokens:number}|null;recordId:string;persistence?:{saved:boolean;artifactId?:string;revision?:number;durableAcrossDeploys?:boolean;backend?:string}}>(
   "/api/creative/director",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId:apiProjectId,input:enrichedInput})}
  );
 }).then(result=>{
  project.modelCreativeDirection=result.plan;project.creativeDirectionArtifactId=result.persistence?.artifactId;project.creativeDirectionRevision=result.persistence?.revision;
  state.directorAiBusy=false;
  state.directorAiMessage="Campaign direction generated and validated."+(result.persistence?.saved?" Saved as project artifact revision "+result.persistence.revision+".":" Project artifact persistence was not confirmed.")+(result.usage?" · "+result.usage.totalTokens+" reported tokens.":"");
  save();render();void refreshCreativeArtifactHistory(project,true).then(()=>render()).catch(()=>{});
 }).catch(error=>{
  state.directorAiBusy=false;state.directorAiMessage=error instanceof Error?error.message:"The campaign direction could not be generated.";
  save();render();
 });
});
document.addEventListener("change",e=>{const target=e.target as HTMLInputElement|HTMLSelectElement;if(target.closest("#video-generate")&&target.name==="model"){
 const model=target as HTMLSelectElement,id=model.value,provider=model.selectedOptions[0]?.dataset.provider||"";
 if(provider==="runway"){
  const profiles:Record<string,{ratios:string[];resolutions:string[];min:number;max:number;prompt:number}>={
   "gen4.5":{ratios:["16:9","9:16"],resolutions:["provider_default"],min:2,max:10,prompt:1000},
   "seedance2_5":{ratios:["21:9","16:9","4:3","1:1","3:4","9:16"],resolutions:["provider_default","480p","720p","1080p","4k"],min:4,max:30,prompt:15000},
   "kling_4":{ratios:["16:9","9:16","1:1","21:9"],resolutions:["provider_default","720p","1080p"],min:3,max:30,prompt:26000},
   "kling3.0_standard":{ratios:["16:9","9:16","1:1"],resolutions:["provider_default"],min:3,max:15,prompt:2500},
   "kling3.0_pro":{ratios:["16:9","9:16","1:1"],resolutions:["provider_default"],min:3,max:15,prompt:2500},
   "kling3.0_4k":{ratios:["16:9","9:16","1:1"],resolutions:["provider_default"],min:3,max:15,prompt:2500}
  };
  const profile=profiles[id];
  if(profile){
   const form=model.closest<HTMLFormElement>("#video-generate");
   const ratio=form?.elements.namedItem("aspectRatio") as HTMLSelectElement|null;
   if(ratio){ratio.innerHTML=profile.ratios.map(value=>'<option value="'+value+'">'+value+'</option>').join("");ratio.value=profile.ratios[0];}
   const resolution=form?.elements.namedItem("resolution") as HTMLSelectElement|null;
   if(resolution){resolution.innerHTML=profile.resolutions.map(value=>'<option value="'+value+'">'+(value==="provider_default"?"Provider default":value.toUpperCase())+'</option>').join("");resolution.value=profile.resolutions[0];}
   const duration=form?.elements.namedItem("duration") as HTMLSelectElement|null;
   if(duration){duration.innerHTML=Array.from({length:profile.max-profile.min+1},(_,index)=>profile.min+index).map(value=>'<option value="'+value+'">'+value+' seconds</option>').join("");duration.value=String(Math.min(profile.max,Math.max(profile.min,5)));}
   const prompt=form?.elements.namedItem("prompt") as HTMLTextAreaElement|null;
   if(prompt)prompt.maxLength=profile.prompt;
  }
 }
 const form=model.closest<HTMLFormElement>("#video-generate");
 const multi=form?.elements.namedItem("multiPrompt") as HTMLTextAreaElement|null;
 const shotType=form?.elements.namedItem("shotType") as HTMLSelectElement|null;
 const audio=form?.elements.namedItem("audio") as HTMLInputElement|null;
 const isKling3=id.startsWith("kling3.0_"),audioSupported=provider==="runway"&&(id==="seedance2_5"||isKling3);
 if(multi)multi.disabled=!isKling3;
 if(shotType)shotType.disabled=!isKling3;
 if(audio){audio.disabled=!audioSupported;if(audioSupported&&!audio.checked)audio.checked=true;}
}if(target.closest("#video-generate")&&(target.name==="model"||target.name==="operation"||target.name==="sourceVideoAssetId"||target.name==="mode")){
 const form=target.closest<HTMLFormElement>("#video-generate"),model=form?.elements.namedItem("model") as HTMLSelectElement|null,operation=form?.elements.namedItem("operation") as HTMLSelectElement|null,source=form?.elements.namedItem("sourceVideoAssetId") as HTMLSelectElement|null,strength=form?.elements.namedItem("editStrength") as HTMLSelectElement|null,reference=form?.elements.namedItem("referenceAssetId") as HTMLSelectElement|null,duration=form?.elements.namedItem("duration") as HTMLSelectElement|null,resolution=form?.elements.namedItem("resolution") as HTMLSelectElement|null,mode=form?.elements.namedItem("mode") as HTMLSelectElement|null;
 const provider=model?.selectedOptions[0]?.dataset.provider||"",id=model?.value||"",luma=provider==="luma",runwayEdit=provider==="runway"&&getVideoWorkflowOperationOptions("runway",id).some(value=>value.id==="video-to-video");
 if(operation){
  const current=operation.value;
  const choices=luma?[["generate","Generate new video"],["edit","Edit existing video"],["reframe","Reframe existing video"]]:runwayEdit?[["generate","Generate new video"],["video-to-video","Edit private source video"]]:[["generate","Generate new video"]];
  operation.innerHTML=choices.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join("");
  operation.disabled=choices.length===1;
  operation.value=choices.some(([value])=>value===current)?current:"generate";
 }
 const op=operation?.value||"generate",sourceEdit=(luma&&op!=="generate")||(runwayEdit&&op==="video-to-video");
 if(source){source.disabled=!sourceEdit;source.required=sourceEdit;if(sourceEdit&&source.value==="")source.setCustomValidity("Choose a private source video from this project.");else source.setCustomValidity("");}
 if(strength)strength.disabled=!luma||op!=="edit";
 if(reference)reference.disabled=(luma&&op!=="generate")||(runwayEdit&&op==="video-to-video");
 const seedance=provider==="runway"&&id==="seedance2_5"&&op==="video-to-video";
 if(mode)mode.disabled=!seedance;
 if(seedance&&mode&&duration){
  const selectedDuration=duration.value;
  if(mode.value==="edit"){duration.innerHTML='<option value="auto">Auto · source duration</option>';duration.value="auto";duration.disabled=true;}
  else if(mode.value==="extend"){duration.disabled=false;duration.innerHTML='<option value="auto">Auto · continue naturally</option>'+Array.from({length:27},(_,index)=>index+4).map(value=>'<option value="'+value+'">'+value+' seconds</option>').join("");duration.value=selectedDuration==="auto"?"auto":String(Math.min(30,Math.max(4,Number(selectedDuration)||5)));}
  else{duration.disabled=false;duration.innerHTML=Array.from({length:27},(_,index)=>index+4).map(value=>'<option value="'+value+'">'+value+' seconds</option>').join("");duration.value=String(Math.min(30,Math.max(4,Number(selectedDuration)||5)));}
  if(resolution)resolution.disabled=mode.value!=="reference";
  const aspect=form?.elements.namedItem("aspectRatio") as HTMLSelectElement|null;
  if(aspect)aspect.disabled=mode.value!=="reference";
 }else if(mode){mode.disabled=true;if(duration)duration.disabled=false;if(resolution)resolution.disabled=false;const aspect=form?.elements.namedItem("aspectRatio") as HTMLSelectElement|null;if(aspect)aspect.disabled=false;}
 if(provider==="runway"&&id==="kling_4"&&op==="video-to-video"){if(resolution)resolution.disabled=true;const aspect=form?.elements.namedItem("aspectRatio") as HTMLSelectElement|null;if(aspect)aspect.disabled=true;}
 if(duration&&luma&&op==="reframe"){duration.innerHTML=Array.from({length:9},(_,index)=>index+2).map(value=>'<option value="'+value+'">'+value+' seconds</option>').join("");if(!duration.value)duration.value="5";}
 else if(duration&&luma&&op==="edit"){duration.innerHTML='<option value="5">5 seconds</option><option value="10">10 seconds</option>';if(!["5","10"].includes(duration.value))duration.value="5";}
 if(resolution&&luma){const selectedResolution=resolution.value;resolution.innerHTML=op==="reframe"?'<option value="360p">360p · Draft</option><option value="540p">540p</option><option value="720p">720p</option>':'<option value="360p">360p · Draft</option><option value="540p">540p</option><option value="720p">720p</option><option value="1080p">1080p</option>';resolution.value=Array.from(resolution.options).some(option=>option.value===selectedResolution)?selectedResolution:"720p";}
 }if(target.id==="cloud-project-select"){state.cloudProjectId=target.value;cloudAssetUrls.clear();transformationReferenceSelection.clear();void loadCloudWorkspace();return;}const i=target as HTMLInputElement;if(i.id==="upload"&&i.files){for(const f of Array.from(i.files)){const id=uid();state.assets.unshift({id,name:f.name,type:f.type,size:f.size});urls.set(id,URL.createObjectURL(f));}save();render();}});

document.addEventListener("input",e=>{const i=e.target as HTMLInputElement;if(i.id==="capability-search"){filterCapabilities();return;}if(i.id==="explore-search"){const q=i.value.trim().toLowerCase();document.querySelectorAll<HTMLElement>("[data-explore-text]").forEach(card=>{card.hidden=!!q&&!String(card.dataset.exploreText||"").includes(q);});return;}if(i.id==="explore-capability-search"){filterExploreCapabilities();}});
document.addEventListener("change",e=>{const i=e.target as HTMLInputElement;if(i.matches("[data-transformation-reference]")){if(i.checked){if(transformationReferenceSelection.size>=4){i.checked=false;alert("Choose no more than four private reference images.");return;}transformationReferenceSelection.add(i.value);}else transformationReferenceSelection.delete(i.value);const count=document.querySelector<HTMLElement>("[data-transformation-reference-count]");if(count)count.textContent=transformationReferenceSelection.size+" / 4 selected";return;}if(i.id==="capability-domain")filterCapabilities();if(i.id==="explore-capability-domain")filterExploreCapabilities();});
function filterExploreCapabilities(){const q=($<HTMLInputElement>("#explore-capability-search")?.value||"").trim().toLowerCase();const domain=$<HTMLSelectElement>("#explore-capability-domain")?.value||"";const results=CAPABILITY_ATLAS.filter(item=>(!domain||item.domain===domain)&&(!q||[item.id,item.label,item.domain,item.evidence,item.readiness,...item.inputs.map(x=>x.role),...item.outputs.map(x=>x.role)].join(" ").toLowerCase().includes(q)));const list=$<HTMLElement>("#explore-capability-results");if(list)list.innerHTML=capabilityCards(results);const count=$<HTMLElement>("#explore-capability-count");if(count)count.textContent=results.length+" of "+CAPABILITY_ATLAS.length+" capabilities";}
function filterCapabilities(){
 const query=($<HTMLInputElement>("#capability-search")?.value||"").trim().toLowerCase();
 const domain=$<HTMLSelectElement>("#capability-domain")?.value||"";
 const items=CAPABILITY_ATLAS.filter(item=>(!domain||item.domain===domain)&&(!query||[item.id,item.label,item.domain,item.evidence,item.readiness,...item.inputs.map(x=>x.role),...item.outputs.map(x=>x.role),...(item.notes?[item.notes]:[])].join(" ").toLowerCase().includes(query)));
 const listEl=document.querySelector<HTMLElement>("#capability-list");
 if(listEl)listEl.innerHTML=capabilityCards(items);
 const count=document.querySelector<HTMLElement>("#capability-count");
 if(count)count.textContent=items.length+" of "+CAPABILITY_ATLAS.length+" capabilities";
}
window.addEventListener("ev:runtime-ready",()=>{if(["home","images","video"].includes(state.tab))render();});
window.addEventListener("ev:project-changed",async event=>{
 const projectId=(event as CustomEvent<{projectId:string}>).detail?.projectId||"";
 try{
  const response=projectId?await loadCreativeDraft(projectId):null;
  if(projectId!==getCurrentProjectId())return;
  const hasLocal=state.projects.length+state.tasks.length+state.shots.length+state.characters.length>0||Boolean(state.prompt||state.plan||state.script||state.variants.length);
  if(response?.document&&Number(response.document.schemaVersion)===1){
   const doc=response.document;
   state.projects=(doc.creativeProjects as Project[])||[];
   state.tasks=(doc.tasks as Task[])||[];
   state.shots=(doc.shots as Shot[])||[];
   state.characters=(doc.characters as Character[])||[];
   state.prompt=String(doc.prompt||"");state.plan=String(doc.plan||"");state.script=String(doc.script||"");
   state.variants=Array.isArray(doc.variants)?doc.variants as string[]:[];
   state.brandKit=doc.brandKit&&typeof doc.brandKit==="object"?doc.brandKit as BrandKit:{name:"",tagline:"",voice:"",visualStyle:"",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"},typography:{heading:"",body:""},logoAssetIds:[],prohibitedTerms:[],legalFooter:"",updatedAt:""};
   state.savedBrandKits=Array.isArray(doc.brandKits)?doc.brandKits as SavedBrandKitPreset[]:[];
   state.activeBrandKitPresetId=state.savedBrandKits.some(item=>item.id===doc.activeBrandKitPresetId)?String(doc.activeBrandKitPresetId):"";
   state.agencyEngagements=Array.isArray(doc.agencyEngagements)?normalizeAgencyEngagements(doc.agencyEngagements) as AgencyEngagement[]:[];
   state.campaignTemplates=Array.isArray(doc.campaignTemplates)?doc.campaignTemplates as CampaignTemplate[]:[{id:"tpl-vertical",name:"Vertical short-form",channel:"TikTok / Reels / Shorts",aspectRatio:"9:16",width:1080,height:1920,maxDurationSeconds:60,safeArea:{top:12,right:8,bottom:18,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-youtube",name:"YouTube landscape",channel:"YouTube",aspectRatio:"16:9",width:1920,height:1080,maxDurationSeconds:900,safeArea:{top:5,right:5,bottom:8,left:5},subtitleSafeArea:true,enabled:true},{id:"tpl-square",name:"Square social",channel:"Instagram / Facebook",aspectRatio:"1:1",width:1080,height:1080,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:12,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-feed",name:"Portrait feed",channel:"Instagram / Facebook",aspectRatio:"4:5",width:1080,height:1350,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:14,left:8},subtitleSafeArea:true,enabled:true}];
  }else if(state.apiProjectId&&state.apiProjectId!==projectId){
   state.projects=[];state.tasks=[];state.shots=[];state.characters=[];state.prompt="";state.plan="";state.script="";state.variants=[];
   state.brandKit={name:"",tagline:"",voice:"",visualStyle:"",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"},typography:{heading:"",body:""},logoAssetIds:[],prohibitedTerms:[],legalFooter:"",updatedAt:""};
   state.savedBrandKits=[];state.activeBrandKitPresetId="";state.agencyEngagements=[];
   state.campaignTemplates=[{id:"tpl-vertical",name:"Vertical short-form",channel:"TikTok / Reels / Shorts",aspectRatio:"9:16",width:1080,height:1920,maxDurationSeconds:60,safeArea:{top:12,right:8,bottom:18,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-youtube",name:"YouTube landscape",channel:"YouTube",aspectRatio:"16:9",width:1920,height:1080,maxDurationSeconds:900,safeArea:{top:5,right:5,bottom:8,left:5},subtitleSafeArea:true,enabled:true},{id:"tpl-square",name:"Square social",channel:"Instagram / Facebook",aspectRatio:"1:1",width:1080,height:1080,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:12,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-feed",name:"Portrait feed",channel:"Instagram / Facebook",aspectRatio:"4:5",width:1080,height:1350,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:14,left:8},subtitleSafeArea:true,enabled:true}];
  }else if(!hasLocal){
   state.projects=[];state.tasks=[];state.shots=[];state.characters=[];state.prompt="";state.plan="";state.script="";state.variants=[];
   state.brandKit={name:"",tagline:"",voice:"",visualStyle:"",colors:{primary:"#202124",secondary:"#5F6368",accent:"#7C5CFC",background:"#FFFFFF",text:"#202124"},typography:{heading:"",body:""},logoAssetIds:[],prohibitedTerms:[],legalFooter:"",updatedAt:""};
   state.savedBrandKits=[];state.activeBrandKitPresetId="";
   state.campaignTemplates=[{id:"tpl-vertical",name:"Vertical short-form",channel:"TikTok / Reels / Shorts",aspectRatio:"9:16",width:1080,height:1920,maxDurationSeconds:60,safeArea:{top:12,right:8,bottom:18,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-youtube",name:"YouTube landscape",channel:"YouTube",aspectRatio:"16:9",width:1920,height:1080,maxDurationSeconds:900,safeArea:{top:5,right:5,bottom:8,left:5},subtitleSafeArea:true,enabled:true},{id:"tpl-square",name:"Square social",channel:"Instagram / Facebook",aspectRatio:"1:1",width:1080,height:1080,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:12,left:8},subtitleSafeArea:true,enabled:true},{id:"tpl-feed",name:"Portrait feed",channel:"Instagram / Facebook",aspectRatio:"4:5",width:1080,height:1350,maxDurationSeconds:90,safeArea:{top:8,right:8,bottom:14,left:8},subtitleSafeArea:true,enabled:true}];
  }else{
   window.dispatchEvent(new CustomEvent("ev:save-creative-draft",{detail:{creativeProjects:state.projects,tasks:state.tasks,shots:state.shots,characters:state.characters,prompt:state.prompt,plan:state.plan,script:state.script,variants:state.variants,brandKit:state.brandKit,brandKits:state.savedBrandKits,activeBrandKitPresetId:state.activeBrandKitPresetId,campaignTemplates:state.campaignTemplates}}));
  }
  state.apiProjectId=projectId;
  localStorage.setItem(KEY,JSON.stringify({...state,tab:"home"}));
  render();
 }catch(error){console.warn("Creative workspace load failed",error);}
});
load();const initialCreativeProject=state.projects.find(item=>item.id===state.activeProject);if(initialCreativeProject?.apiProjectId)void refreshCreativeArtifactHistory(initialCreativeProject,true).then(()=>render()).catch(()=>{});startCloudJobsAutoRefresh();window.addEventListener("ev:workflow-video-ready",()=>{state.tab="video";render();});
window.addEventListener("ev:timeline-luma-edit-requested",event=>{
 if(workflowWorkspace){state.tab="canvas";render();return;}
 const detail=(event as CustomEvent).detail;
 void ensureWorkflowWorkspace().then(()=>{
  state.tab="canvas";render();
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-edit-requested",{detail}));
 });
});
window.addEventListener("ev:timeline-luma-reframe-requested",event=>{
 if(workflowWorkspace){state.tab="canvas";render();return;}
 const detail=(event as CustomEvent).detail;
 void ensureWorkflowWorkspace().then(()=>{
  state.tab="canvas";render();
  window.dispatchEvent(new CustomEvent("ev:timeline-luma-reframe-requested",{detail}));
 });
});
window.addEventListener("ev:workflow-luma-edit-ready",()=>{state.tab="canvas";render();});window.addEventListener("ev:workflow-luma-reframe-ready",()=>{state.tab="canvas";render();});window.addEventListener("ev:admin-operations-capability",()=>renderNav());window.addEventListener("ev:authenticated",()=>trackCustomerSuccessEvent("session_started"));$<HTMLElement>("#app").innerHTML='<div class="shell"><aside class="sidebar"><a class="brand" data-tab="home"><span class="brand-mark">EV</span><span><b>EXECUTIVE</b><small>VISUALS STUDIO</small></span></a><div class="workspace-label"><i></i><span><b>Creative workspace</b><small id="project-name">Untitled production</small></span></div><nav id="nav"></nav><div class="sidebar-foot"><i class="local-dot"></i><span><b>Production runtime</b><small>Connecting to local API…</small></span></div></aside><main class="main"><header class="topbar"><div><span>WORKSPACE</span><b>/</b><strong id="crumb">Overview</strong></div><div><span class="local-badge">CONNECTING</span><button class="secondary" data-tab="director">＋ New production</button></div></header><section id="view" class="content"></section></main></div>';document.addEventListener("click",e=>{
 const button=(e.target as HTMLElement).closest<HTMLElement>("[data-creative-director-generate]");
 if(!button)return;
 e.preventDefault();
 const project=state.projects.find(item=>item.id===state.activeProject);
 if(!project?.creativeBriefInput){state.directorAiMessage="Compile a creative brief first so the model can analyse the exact saved inputs.";render();return;}
 if(state.directorAiBusy)return;
 if(!confirm("Send this brief to the configured server-side text model? A remote provider may incur usage charges. No media will be generated."))return;
 state.directorAiBusy=true;state.directorAiMessage="Sending the brief to the configured text gateway…";render();
 void ensureApiProject(project).then(apiProjectId=>apiRequest<{plan:ModelCreativeDirection;model:string;usage:{promptTokens:number;completionTokens:number;totalTokens:number}|null;recordId:string;persistence?:{saved:boolean;artifactId?:string;revision?:number;durableAcrossDeploys?:boolean;backend?:string}}>("/api/creative/director",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({projectId:apiProjectId,input:project.creativeBriefInput})
 })).then(result=>{
  const current=state.projects.find(item=>item.id===project.id);
  if(current){current.modelCreativeDirection=result.plan;current.modelStoryboard=undefined;current.creativeDirectionArtifactId=result.persistence?.artifactId;current.creativeDirectionRevision=result.persistence?.revision;current.storyboardArtifactId=undefined;current.storyboardRevision=undefined;}
  state.directorAiMessage="Model-backed direction generated and validated."+(result.persistence?.saved?" Saved to "+(result.persistence.backend==="supabase-postgres"?"durable cloud":"local")+" project artifact history as revision "+result.persistence.revision+".":"")+(result.persistence?.durableAcrossDeploys===false?" Runtime SQLite storage is not yet verified across deployments.":"")+" Review assumptions, proof checks and risk flags before using it in a storyboard."+(result.usage?" · "+result.usage.totalTokens+" reported tokens":"");
  state.directorAiBusy=false;save();render();
  const refreshedProject=state.projects.find(item=>item.id===project.id);
  if(refreshedProject)void refreshCreativeArtifactHistory(refreshedProject,true).then(()=>render()).catch(()=>{});
 }).catch(error=>{
  state.directorAiBusy=false;
  state.directorAiMessage=error instanceof Error?error.message:"The model-backed direction could not be generated.";
  render();
 });
});
document.addEventListener("click",e=>{
 const button=(e.target as HTMLElement).closest<HTMLElement>("[data-creative-storyboard-generate]");
 if(!button)return;
 e.preventDefault();
 const project=state.projects.find(item=>item.id===state.activeProject);
 if(!project?.modelCreativeDirection||!project.creativeBriefInput){state.storyboardAiMessage="Generate a model-backed Creative Director proposal first.";render();return;}
 if(state.storyboardAiBusy)return;
 if(!confirm("Send the reviewed creative direction to the configured text model to compile scenes and timed shots? A remote provider may incur usage charges. No media will be generated."))return;
 state.storyboardAiBusy=true;state.storyboardAiMessage="Compiling the storyboard from the reviewed creative direction…";render();
 const creativeBriefInput=project.creativeBriefInput;
 const creativeDirection=project.modelCreativeDirection;
 const channel=String(creativeBriefInput.channel||"").toLowerCase();
 const aspectRatio=channel.includes("tiktok")||channel.includes("reels")||channel.includes("shorts")?"9:16":"16:9";
 const characters:ModelStoryboardCharacterSuggestion[]=[];
 void ensureApiProject(project).then(apiProjectId=>apiRequest<{storyboard:ModelStoryboard;model:string;usage:{promptTokens:number;completionTokens:number;totalTokens:number}|null;recordId:string;persistence?:{saved:boolean;artifactId?:string;revision?:number;durableAcrossDeploys?:boolean;backend?:string}}>("/api/creative/storyboard",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({projectId:apiProjectId,input:{creativeDirection,targetDurationSeconds:resolveCreativeDurationSeconds(creativeBriefInput.duration||"60 seconds"),aspectRatio,frameRate:24,constraints:creativeBriefInput.constraints||"",characters}})
 })).then(result=>{
  const current=state.projects.find(item=>item.id===project.id);
  if(current){current.modelStoryboard=result.storyboard;current.storyboardArtifactId=result.persistence?.artifactId;current.storyboardRevision=result.persistence?.revision;}
  storyboardPreflightContext=null;
  state.storyboardAiMessage="Model storyboard generated and schema-validated."+(result.persistence?.saved?" Saved to "+(result.persistence.backend==="supabase-postgres"?"durable cloud":"local")+" project artifact history as revision "+result.persistence.revision+".":"")+(result.persistence?.durableAcrossDeploys===false?" Runtime SQLite storage is not yet verified across deployments.":"")+" Edit scene and shot details below; verify proof and rights before production."+(result.usage?" · "+result.usage.totalTokens+" reported tokens":"");
  state.storyboardAiBusy=false;save();render();
  const refreshedProject=state.projects.find(item=>item.id===project.id);
  if(refreshedProject)void refreshCreativeArtifactHistory(refreshedProject,true).then(()=>render()).catch(()=>{});
 }).catch(error=>{
  state.storyboardAiBusy=false;state.storyboardAiMessage=error instanceof Error?error.message:"The storyboard could not be generated.";render();
 });
});
document.addEventListener("click",e=>{
 const button=(e.target as HTMLElement).closest<HTMLElement>("[data-model-storyboard-create-timeline]");
 if(!button)return;
 e.preventDefault();
 const project=state.projects.find(item=>item.id===state.activeProject),board=project?.modelStoryboard,link=project?.id?state.cloudProjectLinks[project.id]:undefined;
 if(!project||!board){state.storyboardAiMessage="Generate a model storyboard before creating a timeline.";render();return;}
 if(!link?.id){state.storyboardAiMessage="Save this production to an authorized cloud project before creating its timeline.";render();return;}
 try{
  const timeline=createStoryboardTimeline(link.id,uid(),board,project.name+" — Assembly");
  state.tab="video";render();
  void createCloudTimelineFromDocument(link.id,timeline).then(()=>{
   state.storyboardAiMessage="A new frame-accurate cloud timeline was created. Scene markers and planned shot records preserve the storyboard lineage; no media clips or provider jobs were created.";
   render();
  }).catch(error=>{
   state.storyboardAiMessage=error instanceof Error?error.message:"Could not create the cloud timeline from this storyboard.";render();
  });
 }catch(error){
  state.storyboardAiMessage=error instanceof Error?error.message:"Storyboard timeline validation failed.";render();
 }
});
document.addEventListener("change",e=>{
 const target=e.target as HTMLInputElement|HTMLTextAreaElement;
 if(target.matches("[data-model-storyboard-rights]")||target.matches("[data-creative-storyboard-rights]")){if(!(target as HTMLInputElement).checked)storyboardPreflightContext=null;return;}
 const project=state.projects.find(item=>item.id===state.activeProject),board=project?.modelStoryboard;
 if(!board)return;
 const sceneIndex=Number(target.dataset.sceneIndex),shotIndex=Number(target.dataset.shotIndex);
 if(target.dataset.modelStoryboardSceneField){
  const scene=board.scenes[sceneIndex],field=target.dataset.modelStoryboardSceneField;
  if(!scene||!["title","slugline","purpose"].includes(field))return;
  (scene as any)[field]=target.value.slice(0,field==="purpose"?500:160);
  storyboardPreflightContext=null;save();render();return;
 }
 if(target.dataset.modelStoryboardShotField){
  const scene=board.scenes[sceneIndex],shot=scene?.shots[shotIndex],field=target.dataset.modelStoryboardShotField;
  if(!shot||!["action","visualPrompt","motionPrompt","proofReference","continuityIn","continuityOut","durationSeconds","cameraBody","lens","aperture","cameraHeight","focusTarget","depthOfField","composition","movementPath","lighting","colorGrade"].includes(field))return;
  if(field!=="durationSeconds"){
  (shot as any)[field]=target.value.slice(0,field==="visualPrompt"?1600:field==="motionPrompt"?1000:field==="cameraBody"?120:field==="composition"||field==="movementPath"?240:field==="lighting"?300:180);
  storyboardPreflightContext=null;save();return;
 }
 if(field==="durationSeconds"){
   const value=Number(target.value);if(!Number.isInteger(value)||value<1||value>60){state.storyboardAiMessage="Shot duration must be between 1 and 60 seconds.";render();return;}
   shot.durationSeconds=value;scene.durationSeconds=scene.shots.reduce((sum,item)=>sum+item.durationSeconds,0);board.durationSeconds=board.scenes.reduce((sum,item)=>sum+item.durationSeconds,0);storyboardPreflightContext=null;
  }else (shot as any)[field]=target.value.slice(0,field==="visualPrompt"?1600:field==="motionPrompt"?1000:600);
  storyboardPreflightContext=null;save();render();return;
 }
});
document.addEventListener("click",e=>{
 if(!(e.target as HTMLElement).closest("[data-model-storyboard-export]"))return;
 const project=state.projects.find(item=>item.id===state.activeProject),board=project?.modelStoryboard;if(!board)return;
 const blob=new Blob([JSON.stringify(board,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download="executive-visuals-storyboard-"+board.id+".json";link.click();URL.revokeObjectURL(url);
});
document.addEventListener("click",async event=>{
 const target=event.target as HTMLElement;
 if(target.closest("[data-campaign-tracking-generate]")){
  const pack=state.campaignDeliveryPack,status=document.querySelector<HTMLElement>("#campaign-tracking-status");
  try{
   if(!pack)throw new Error("Compile a campaign delivery pack first.");
   campaignTrackingLinks=buildCampaignTrackingLinks({pack,destinationUrl:document.querySelector<HTMLInputElement>("#campaign-tracking-destination")?.value||"",medium:document.querySelector<HTMLInputElement>("#campaign-tracking-medium")?.value||"paid_social",campaignName:document.querySelector<HTMLInputElement>("#campaign-tracking-name")?.value||pack.campaign.product,campaignId:document.querySelector<HTMLInputElement>("#campaign-tracking-id")?.value||""});
   campaignTrackingPackCreatedAt=pack.createdAt;
   const section=document.querySelector<HTMLElement>(".campaign-tracking-kit");
   if(section){const temp=document.createElement("div");temp.innerHTML=renderCampaignTrackingLinks(pack);const old=section.querySelector(".campaign-tracking-results,#campaign-tracking-results");const next=temp.querySelector(".campaign-tracking-results,#campaign-tracking-results");if(old&&next)old.replaceWith(next);}
   const nextStatus=document.querySelector<HTMLElement>("#campaign-tracking-status");if(nextStatus)nextStatus.textContent=campaignTrackingLinks.length+" channel-specific UTM links generated. Export the CSV and add each matching link to its ad.";
  }catch(error){campaignTrackingLinks=[];campaignTrackingPackCreatedAt="";if(status)status.textContent=error instanceof Error?error.message:"Could not build campaign tracking links.";}
  return;
 }
 const copy=target.closest<HTMLElement>("[data-campaign-tracking-copy]");
 if(copy){try{await navigator.clipboard.writeText(copy.dataset.campaignTrackingCopy||"");const status=document.querySelector<HTMLElement>("#campaign-tracking-status");if(status)status.textContent="Tracking link copied.";}catch{const status=document.querySelector<HTMLElement>("#campaign-tracking-status");if(status)status.textContent="Clipboard access unavailable. Open the link and copy its address.";}return;}
 if(target.closest("[data-campaign-tracking-csv]")){try{const csv=formatCampaignTrackingLinksCsv(campaignTrackingLinks),blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="executive-visuals-campaign-tracking-links.csv";link.click();URL.revokeObjectURL(url);}catch(error){const status=document.querySelector<HTMLElement>("#campaign-tracking-status");if(status)status.textContent=error instanceof Error?error.message:"CSV export failed.";}return;}
});
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-campaign-pack-export]");
 if(!button)return;
 const pack=state.campaignDeliveryPack;if(!pack)return;
 const format=button.dataset.campaignPackExport==="markdown"?"markdown":"json";
 const content=format==="markdown"?formatCampaignDeliveryPackMarkdown(pack):JSON.stringify(pack,null,2);
 const blob=new Blob([content],{type:format==="markdown"?"text/markdown;charset=utf-8":"application/json;charset=utf-8"});
 const url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download="executive-visuals-campaign-delivery-"+new Date().toISOString().slice(0,10)+"."+(format==="markdown"?"md":"json");
 link.click();URL.revokeObjectURL(url);
});
document.addEventListener("click",event=>{
 const target=event.target as HTMLElement;
 if(target.closest("[data-campaign-pack-save]")){void saveCampaignPackRevision();return;}
  if(target.closest("[data-campaign-pack-refresh]")){void loadCampaignPackHistory(true);return;}
  if(target.closest("[data-campaign-pack-restore]")){void restoreCampaignPackRevision();return;}
  if(target.closest("[data-brand-kit-apply]")){
  const id=document.querySelector<HTMLSelectElement>("#brand-kit-preset-select")?.value||"";
  const preset=state.savedBrandKits.find(item=>item.id===id);
  if(!preset){alert("Choose a saved brand preset first.");return;}
  state.brandKit=JSON.parse(JSON.stringify(preset.brandKit)) as BrandKit;
  state.activeBrandKitPresetId=preset.id;save();render();return;
 }
 if(target.closest("[data-brand-kit-delete]")){
  const id=document.querySelector<HTMLSelectElement>("#brand-kit-preset-select")?.value||"";
  if(!id||!state.savedBrandKits.some(item=>item.id===id)){alert("Choose a saved brand preset first.");return;}
  if(!confirm("Delete this saved brand preset from the current project?"))return;
  state.savedBrandKits=state.savedBrandKits.filter(item=>item.id!==id);
  if(state.activeBrandKitPresetId===id)state.activeBrandKitPresetId="";
  save();render();
 }
});
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-video-credit-preview]");
 if(!button)return;
 event.preventDefault();
 const form=document.querySelector<HTMLFormElement>("#video-generate");
 const result=document.querySelector<HTMLElement>("[data-video-credit-preview-result]");
 if(!form||!result)return;
 const data=new FormData(form);
 const modelSelect=form.querySelector<HTMLSelectElement>('select[name="model"]');
 const payload={
  provider:String(modelSelect?.selectedOptions[0]?.dataset.provider||""),
  model:String(data.get("model")||""),
  durationSeconds:Number(data.get("duration")||5),
  resolution:String(data.get("resolution")||"provider_default"),
  audioMode:data.get("audio")==="on"?"generated":"none",
  referenceImageCount:String(data.get("referenceAssetId")||"")?1:0
 };
 button.setAttribute("aria-busy","true");
 (button as HTMLButtonElement).disabled=true;
 result.hidden=false;result.textContent="Checking the current provider rate card and customer credit policy…";
 void apiRequest<any>("/api/video-cost-estimate",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)
 }).then(quote=>{
  if(!quote.available){result.textContent="Cost unavailable: "+String(quote.reason||"No verified rate card matches this model and configuration.")+" No generation was submitted.";return;}
  const providerCost=new Intl.NumberFormat(undefined,{style:"currency",currency:quote.currency,maximumFractionDigits:4}).format(Number(quote.amount));
  const customer=quote.customerCreditQuote;
  if(customer?.available===true){
   result.textContent="Estimated provider cost: "+providerCost+" · Customer price: "+new Intl.NumberFormat(undefined,{style:"currency",currency:customer.currency,maximumFractionDigits:2}).format(customer.customerPriceMinor/customer.minorUnitsPerMajor)+" · Estimated customer credits: "+Number(customer.customerCredits).toLocaleString()+" · Estimated margin "+(Number(customer.estimatedMarginBps)/100).toFixed(1)+"% · Processing fee incl. VAT "+(Number(customer.effectivePaymentFeeBps)/100).toFixed(2)+"% (fee VAT "+(Number(customer.paymentFeeVatBps)/100).toFixed(2)+"%; fixed fee incl. VAT "+new Intl.NumberFormat(undefined,{style:"currency",currency:customer.currency,maximumFractionDigits:2}).format(Number(customer.fixedPaymentFeeWithVatMinor)/customer.minorUnitsPerMajor)+"). Preview only; credits are not reserved and generation has not started.";
  }else{
   result.textContent="Estimated provider cost: "+providerCost+". Customer credit pricing is not configured or validated yet ("+String(customer?.reason||"unavailable")+"). No customer credit amount will be guessed. No generation was submitted.";
  }
 }).catch(error=>{
  result.textContent=error instanceof Error?error.message:"The generation quote could not be loaded.";
 }).finally(()=>{
  button.removeAttribute("aria-busy");
  (button as HTMLButtonElement).disabled=false;
 });
});
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-video-model-compare]");
 if(!button)return;
 event.preventDefault();
 const form=document.querySelector<HTMLFormElement>("#video-generate");
 const result=document.querySelector<HTMLElement>("[data-video-credit-preview-result]");
 if(!form||!result)return;
 const data=new FormData(form);
 const modelSelect=form.querySelector<HTMLSelectElement>('select[name="model"]');
 const payload={
  provider:String(modelSelect?.selectedOptions[0]?.dataset.provider||""),
  model:String(data.get("model")||""),
  durationSeconds:Number(data.get("duration")||5),
  resolution:String(data.get("resolution")||"provider_default"),
  audioMode:data.get("audio")==="on"?"generated":"none",
  referenceImageCount:String(data.get("referenceAssetId")||"")?1:0
 };
 button.setAttribute("aria-busy","true");
 (button as HTMLButtonElement).disabled=true;
 result.hidden=false;result.textContent="Comparing current rate cards against trusted quality and latency evaluations…";
 void apiRequest<any>("/api/video-model-recommendations",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)
 }).then(response=>{
  const recommendation=response.recommendation;
  const chosen=recommendation?.recommended;
  if(chosen){
   result.textContent="Recommended model: "+chosen.model+" ("+chosen.provider+") · "+Number(chosen.customerCredits).toLocaleString()+" estimated customer credits · quality "+(Number(chosen.qualityScore)*100).toFixed(1)+"% · p95 latency "+Number(chosen.p95LatencyMs).toLocaleString()+" ms. Recommendation only; automatic routing remains disabled.";
  }else{
   result.textContent=String(recommendation?.reason||"No qualified model recommendation is available.")+" "+(response.evidenceConfigured?"":"Trusted model evaluation evidence has not been configured.")+" No model was selected automatically.";
  }
 }).catch(error=>{
  result.textContent=error instanceof Error?error.message:"Model comparison could not be completed.";
 }).finally(()=>{
  button.removeAttribute("aria-busy");
  (button as HTMLButtonElement).disabled=false;
 });
});
document.addEventListener("change",async event=>{
 const target=event.target as HTMLSelectElement;
 if(target.name==="recipeId"&&target.closest("#campaign-variant-matrix")){
  const recipe=resolveCampaignCreativeRecipe(target.value);
  const form=target.closest<HTMLFormElement>("#campaign-variant-matrix");
  if(!form)return;
  const objective=form.querySelector<HTMLSelectElement>('select[name="objective"]');
  if(objective)objective.value=recipe.objective;
  const tone=form.querySelector<HTMLInputElement>('input[name="tone"]');
  if(tone)tone.value=recipe.tone;
  form.querySelectorAll<HTMLInputElement>('input[name="formats"]').forEach(input=>{
   input.checked=recipe.formats.includes(input.value as "vertical_short"|"portrait_feed"|"landscape"|"square");
  });
  const description=document.getElementById("campaign-recipe-description");
  if(description)description.textContent=recipe.description;
  return;
 }
 if(target.name!=="objective"||!target.closest("#campaign-variant-matrix"))return;
 const form=target.closest<HTMLFormElement>("#campaign-variant-matrix");
 if(!form)return;
 const recommended=resolveCampaignObjectivePlaybook(target.value).recommendedFormats;
 form.querySelectorAll<HTMLInputElement>('input[name="formats"]').forEach(input=>{
  input.checked=recommended.includes(input.value as "vertical_short"|"portrait_feed"|"landscape"|"square");
 });
});
document.addEventListener("submit",event=>{
 const form=event.target as HTMLFormElement;
 if(form.id!=="campaign-variant-matrix")return;
 event.preventDefault();
 if(!form.reportValidity())return;
 const data=new FormData(form);
 const result=document.getElementById("campaign-variant-matrix-result");
 if(!result)return;
 try{
  const compiled=buildCampaignVariantDelivery({
   product:String(data.get("product")||""),audience:String(data.get("audience")||""),
   promise:String(data.get("promise")||""),proof:String(data.get("proof")||""),
   callToAction:String(data.get("callToAction")||""),tone:String(data.get("tone")||""),
   recipeId:String(data.get("recipeId")||"hero_product_demo") as CampaignCreativeRecipeId,
   objective:String(data.get("objective")||"product_launch") as CampaignObjective,
   formats:data.getAll("formats").map(String) as Array<"vertical_short"|"portrait_feed"|"landscape"|"square">,
   brandKit:state.brandKit,templates:state.campaignTemplates,
   researchSource:campaignProductResearch&&campaignProductResearchProjectId===(state.projects.find(item=>item.id===state.activeProject)?.apiProjectId||"")?{title:campaignProductResearch.title,url:campaignProductResearch.url,excerpt:campaignProductResearch.text.slice(0,1600)}:null
  });
  const matrix=compiled.matrix;
  state.campaignDeliveryPack=compiled.deliveryPack;
  state.campaignPackRecord=null;
  state.campaignPackMessage="Creative matrix and "+compiled.selectedTemplateCount+" channel deliverable(s) compiled together. Review and save a project revision when ready.";
  save();
  campaignVariantMatrixExportText=["# Executive Visuals · Campaign Creative Matrix","Recipe: "+matrix.recipe.label,matrix.recipe.description,"",...matrix.variants.flatMap(item=>["## "+item.angleLabel+" — "+item.formatLabel,"Format: "+item.aspectRatio+" · "+item.targetDurationSeconds+" seconds","Hook: "+item.hook,"Production sequence:",...item.productionSequence.map((step,index)=>(index+1)+". "+step),...item.narrativeBeats.map((beat,index)=>(index+1)+". "+beat),"Proof: "+item.proofDirection,"Direction: "+item.direction,"Review required: "+(item.reviewRequired?"Yes":"No"),""]), "## Review notes",...matrix.reviewNotes.map(note=>"- "+note),"","Planning only — no generation, credits or publication."].join("\n");
  campaignVariantMatrixExportText+="\n\n"+formatCampaignDeliveryPackMarkdown(compiled.deliveryPack);
  result.innerHTML=renderCampaignVariantMatrix(matrix)+renderCampaignDeliveryPackPanel();
 }catch(error){result.textContent=error instanceof Error?error.message:"The creative matrix could not be compiled.";}
});
document.addEventListener("click",async event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-campaign-matrix-copy]");
 if(!button)return;
 const status=document.getElementById("campaign-variant-matrix-copy-status");
 if(!campaignVariantMatrixExportText){if(status)status.textContent="Compile a matrix first.";return;}
 try{await navigator.clipboard.writeText(campaignVariantMatrixExportText);if(status)status.textContent="Creative matrix copied. It is ready to paste into your production brief.";}
 catch{if(status)status.textContent="Clipboard access is unavailable in this browser. Select and copy the matrix from the cards instead.";}
});

document.addEventListener("click",async event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-agency-client-handoff]");
 if(!button)return;
 const engagement=state.agencyEngagements.find(item=>item.id===button.dataset.agencyClientHandoff);
 if(!engagement){alert("This client engagement is no longer available. Refresh the project and try again.");return;}
 try{
  const {formatAgencyClientHandoffHtml}=await import("../core/agency-client-handoff.mjs");
  const html=formatAgencyClientHandoffHtml(engagement);
  const blob=new Blob([html],{type:"text/html;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");
  const safeName=engagement.engagementName.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,64)||"client-project";
  link.href=url;link.download="executive-visuals-"+safeName+"-client-handoff.html";link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(error){alert(error instanceof Error?error.message:"Client handoff could not be exported.");}
});
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-agency-action-export]");
 if(!button)return;
 const now=new Date(),asOfDate=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
 const csv=formatAgencyActionPlanCsv(buildAgencyActionPlan(state.agencyEngagements,asOfDate));
 const blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download="executive-visuals-agency-action-plan-"+asOfDate+".csv";link.click();URL.revokeObjectURL(url);
});
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-finance-credit-pricing]");
 if(!button)return;
 void (async()=>{
  try{
   const mode=$<HTMLSelectElement>("#finance-credit-pricing-mode").value;
   const currency=$<HTMLInputElement>("#finance-credit-pricing-currency").value.trim().toUpperCase();
   const read=(id:string,required=true)=>{
    const raw=$<HTMLInputElement>(id).value.trim();
    if(!raw){if(required)throw new Error("Complete every required cost and pricing input for the selected scenario.");return 0;}
    const n=Number(raw);
    if(!Number.isFinite(n)||n<0)throw new Error("Pricing inputs must be non-negative finite numbers.");
    return n;
   };
   const common={currency,paymentFeeBps:read("#finance-credit-pricing-fee"),feeVatBps:read("#finance-credit-pricing-fee-vat"),
    targetMarginBps:read("#finance-credit-pricing-margin"),fixedPaymentFeeMinor:read("#finance-credit-pricing-fixed-fee",false)};
   const payload=mode==="subscription"
    ?{...common,mode,monthlyPriceMinor:read("#finance-credit-pricing-monthly-price"),
      fixedServiceCostMinor:read("#finance-credit-pricing-fixed-service"),variableCostPerCreditMinor:read("#finance-credit-pricing-variable-credit")}
    :{...common,mode:"credit_pack",providerCostMinor:read("#finance-credit-pricing-provider-cost"),
      infrastructureCostMinor:read("#finance-credit-pricing-infra-cost"),retryAllowanceMinor:read("#finance-credit-pricing-retry-cost"),
      creditUnits:read("#finance-credit-pricing-units")};
   financeState.creditPricingScenario=null;render();
   const result=await apiRequest<{pricing:FinanceDashboard}>("/api/admin/finance/credit-pricing/scenario",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)
   });
   financeState.creditPricingScenario={mode,pricing:result.pricing};financeState.error="";
  }catch(error){financeState.error=error instanceof Error?error.message:"Credit pricing scenario failed.";}
  render();
 })();
});
document.addEventListener("click",event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-finance-governance-retry]");
 if(!button)return;
 financialGovernanceLoadError=false;render();
});
document.addEventListener("click",event=>{
 const t=event.target as HTMLElement;
 const seasonOtioApproveButton=t.closest<HTMLElement>("[data-series-otio-approve]");
if(seasonOtioApproveButton){void approveSeasonOtioReview();return;}
const seasonOtioApplyButton=t.closest<HTMLElement>("[data-series-otio-apply]");
if(seasonOtioApplyButton){void applySeasonOtioReview();return;}
const seasonOtioRevokeButton=t.closest<HTMLElement>("[data-series-otio-revoke]");
if(seasonOtioRevokeButton){void revokeSeasonOtioReview();return;}
const seasonOtioDownloadButton=t.closest<HTMLElement>("[data-series-otio-download-applied]");
if(seasonOtioDownloadButton){downloadAppliedSeasonOtio();return;}
const seasonOtioHistoryButton=t.closest<HTMLElement>("[data-series-otio-history-refresh]");
if(seasonOtioHistoryButton){void loadSeasonOtioRevisionHistory();return;}
const seasonOtioRevisionDownload=t.closest<HTMLElement>("[data-series-otio-download-revision]");
if(seasonOtioRevisionDownload){void downloadSeasonOtioRevision(seasonOtioRevisionDownload.dataset.seriesOtioDownloadRevision||"");return;}
const seasonReviewExport=t.closest<HTMLElement>("[data-series-otio-review-export]");
if(seasonReviewExport&&seasonOtioReview){
 const bundle={schemaVersion:1,kind:"executive_visuals.season_otio_editorial_review",fileName:seasonOtioReview.fileName,reviewedAt:seasonOtioReview.reviewedAt,seriesId:seasonOtioReview.seriesId,seasonId:seasonOtioReview.seasonId,projectId:seasonOtioReview.projectId,sourceRevisionToken:seasonOtioReview.sourceRevisionToken,report:seasonOtioReview.report,conformPlan:seasonOtioReview.plan,approvalId:seasonOtioReview.approvalId,approvalStatus:seasonOtioReview.approvalStatus,revision:seasonOtioReview.revision};
 const blob=new Blob([JSON.stringify(bundle,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");
 link.href=url;link.download=(seasonOtioReview.fileName.replace(/\.otio$/i,"")||"season")+"-editorial-review.json";link.click();URL.revokeObjectURL(url);return;
}

 const seasonPackButton=t.closest<HTMLElement>("[data-series-season-package]");
 if(seasonPackButton){
  const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId),season=series?.seasons.find(item=>item.id===seasonPackButton.dataset.seriesSeasonPackage);
  try{
   if(!series||!season)throw new Error("Open a valid series season first.");
   const pack=buildSeriesSeasonProductionPack(series,season.id);
   const blob=new Blob([JSON.stringify(pack,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");
   link.href=url;link.download=(series.title+"-S"+String(season.number).padStart(2,"0")+"-season-production-pack.json").replace(/[^a-z0-9._-]+/gi,"-");
   link.click();URL.revokeObjectURL(url);
   seriesExportMessage="Season production pack prepared: "+pack.summary.episodeCount+" episodes, "+pack.summary.sceneCount+" scenes, "+pack.summary.shotCount+" shots, "+pack.summary.totalRuntimeSeconds+" seconds. Planning only; no provider jobs, credits or media were created.";
   render();
  }catch(error){alert(error instanceof Error?error.message:"Could not prepare the season production pack.");}
  return;
 }
 const seasonOtioReviewButton=t.closest<HTMLElement>("[data-series-season-otio-review]");
 if(seasonOtioReviewButton){
  const seasonId=seasonOtioReviewButton.dataset.seriesSeasonOtioReview;
  const input=[...document.querySelectorAll<HTMLInputElement>("[data-series-season-otio-import]")].find(item=>item.dataset.seriesSeasonOtioImport===seasonId);
  if(!input){alert("The season import control is unavailable. Refresh the Series Producer and try again.");return;}
  input.click();return;
 }
 const seasonOtioButton=t.closest<HTMLElement>("[data-series-season-otio],[data-series-season-otio-legacy]");
 if(seasonOtioButton){
  const legacy=Boolean(seasonOtioButton.dataset.seriesSeasonOtioLegacy),seasonId=legacy?seasonOtioButton.dataset.seriesSeasonOtioLegacy:seasonOtioButton.dataset.seriesSeasonOtio;
  const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId),season=series?.seasons.find(item=>item.id===seasonId);
  void (async()=>{
   try{
    if(!series||!season)throw new Error("Open a valid series season first.");
    if(!await publishSeriesToCloud())return;
    const projectId=state.corePostgresPilotEnabled?state.corePostgresPilotSelectedId:state.cloudProjectId;
    const assembly=buildSeasonEditAssembly(series,season.id,projectId),clipSchema=legacy?"Clip.1":"Clip.2";
    const otio=buildSeasonOpenTimelineIO(assembly,{clipSchema});
    const blob=new Blob([JSON.stringify(otio,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download=(series.title+"-S"+String(season.number).padStart(2,"0")+(legacy?"-legacy":"")+".otio").replace(/[^a-z0-9._-]+/gi,"-");
    link.click();URL.revokeObjectURL(url);
    seriesExportMessage="OpenTimelineIO export prepared using "+clipSchema+": "+assembly.summary.episodeCount+" episodes and "+assembly.summary.totalShots+" offline shot placeholders. No source media was invented, rendered or sent to a provider.";
    render();
   }catch(error){alert(error instanceof Error?error.message:"Could not prepare the OpenTimelineIO export.");}
  })();return;
 }
 const seasonAssemblyButton=t.closest<HTMLElement>("[data-series-season-assembly]");
 if(seasonAssemblyButton){
  const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId),season=series?.seasons.find(item=>item.id===seasonAssemblyButton.dataset.seriesSeasonAssembly);
  void (async()=>{
   try{
    if(!series||!season)throw new Error("Open a valid series season first.");
    if(!await publishSeriesToCloud())return;
    const projectId=state.corePostgresPilotEnabled?state.corePostgresPilotSelectedId:state.cloudProjectId;
    const assembly=buildSeasonEditAssembly(series,season.id,projectId);
    const blob=new Blob([JSON.stringify(assembly,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download=(series.title+"-S"+String(season.number).padStart(2,"0")+"-edit-assembly.json").replace(/[^a-z0-9._-]+/gi,"-");
    link.click();URL.revokeObjectURL(url);
    seriesExportMessage="Season edit assembly exported: "+assembly.summary.episodeCount+" episodes, "+assembly.summary.totalFrames+" master frames. No media was rendered or provider credits reserved.";
    render();
   }catch(error){alert(error instanceof Error?error.message:"Could not prepare the season edit assembly.");}
  })();return;
 }
});

document.addEventListener("change",event=>{
 const input=event.target as HTMLInputElement;
 if(!input.matches("[data-series-season-otio-import]"))return;
 const file=input.files?.[0];
 if(!file)return;
 const seasonId=input.dataset.seriesSeasonOtioImport||"";
 void (async()=>{
  try{
   seasonOtioReview=null;if(file.size>10*1024*1024)throw new Error("OTIO review files must be 10 MB or smaller.");
   const series=state.seriesPlans.find(item=>item.id===state.activeSeriesId);
   const season=series?.seasons.find(item=>item.id===seasonId);
   if(!series||!season)throw new Error("The selected series season is no longer available.");
   if(state.corePostgresPilotEnabled&&!await publishSeriesToCloud())throw new Error("Save the authoritative series plan to PostgreSQL before importing an edited timeline.");
   const reviewProjectId=state.corePostgresPilotEnabled?state.corePostgresPilotSelectedId:state.cloudProjectId;
   if(typeof reviewProjectId!=="string"||!reviewProjectId.trim())throw new Error(state.corePostgresPilotEnabled?"Select or create a PostgreSQL project before reviewing an edited timeline.":"Select a private cloud project before reviewing an edited timeline.");
   const assembly=buildSeasonEditAssembly(series,season.id,reviewProjectId);
   const parsed=JSON.parse(await file.text()) as unknown;
   if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error("The imported OTIO document must be a JSON object.");
   const report=reconcileSeasonOpenTimelineIO(assembly,parsed);
   const plan=buildSeasonOtioConformPlan(report);
   seasonOtioReview={seriesId:series.id,seasonId:season.id,projectId:reviewProjectId,fileName:file.name,reviewedAt:new Date().toISOString(),sourceRevisionToken:assembly.sourceRevisionToken,report,plan,importedTimeline:parsed};
   let approvalRestoreWarning="";
   if(state.corePostgresPilotEnabled){
    try{
     const approvals=await apiRequest<{approvals:Array<{id:string;seriesId:string;seasonId:string;sourceRevisionToken:string;status:"approved"|"consumed"|"revoked";createdAt:string}>}>("/api/core-postgres/projects/"+encodeURIComponent(reviewProjectId)+"/season-otio-approvals");
     const prior=approvals.approvals.filter(item=>item.seriesId===series.id&&item.seasonId===season.id&&item.sourceRevisionToken===assembly.sourceRevisionToken).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];
     if(prior){
      seasonOtioReview.approvalId=prior.id;seasonOtioReview.approvalStatus=prior.status;
      if(prior.status==="consumed"){
       const base="/api/core-postgres/projects/"+encodeURIComponent(reviewProjectId)+"/series/"+encodeURIComponent(series.id)+"/seasons/"+encodeURIComponent(season.id)+"/otio-conform";
       const history=await apiRequest<{revisions:Array<{id:string;revision:number;checksum:string;approvalId:string;otioSnapshot:unknown}>}>(base+"/revisions");
       const persisted=history.revisions.find(item=>item.approvalId===prior.id);
       if(persisted){seasonOtioReview.revision={id:persisted.id,revision:persisted.revision,checksum:persisted.checksum};seasonOtioReview.appliedTimeline=persisted.otioSnapshot;}
      }
     }
    }catch(error){approvalRestoreWarning="The durable approval ledger could not be reloaded: "+(error instanceof Error?error.message:"request failed")+". Re-import to retry.";}
   }
   const details=[
    "Source plan revision: "+(report.sourceRevisionMatches===true?"matches":report.sourceRevisionMatches===false?"stale":"unverified")+".",
    "Matched "+report.matchedShotCount+"/"+report.expectedShotCount+" shots.",
    report.durationChanges.length+" duration change(s): "+report.durationChanges.slice(0,4).map(item=>item.shotId+" ("+(item.frameDelta>0?"+":"")+item.frameDelta+"f)").join(", ")+".",
    report.reorderedShots.length+" moved position(s): "+report.reorderedShots.slice(0,4).map(item=>item.shotId).join(", ")+".",
    report.missingShotIds.length+" missing shot(s): "+report.missingShotIds.slice(0,4).join(", ")+".",
    report.unknownClipIds.length+" unknown clip(s).",
    report.unmappedClipNames.length+" unmatched clip(s).",
    report.disabledShotIds.length+" disabled shot(s).",
    report.nameFallbackClipCount+" clip(s) matched from stable clip-name IDs.",
    report.gaps.length+" timeline gap(s)."
   ];
   seriesExportMessage="OTIO editorial review "+(report.valid?"completed":"blocked")+" for "+season.title+". "+details.join(" ")+" "+(report.issues.join(" ")||report.warnings.slice(0,3).join(" ")||"No metadata warnings.")+" No edits were applied; use the action plan to review the changes. Applying requires authenticated, durable approval. "+approvalRestoreWarning;
   render();
  }catch(error){
   seasonOtioReview=null;seriesExportMessage="OTIO review could not be completed: "+(error instanceof Error?error.message:"The file is invalid.");
   render();
  }finally{input.value="";}
 })();
});

document.addEventListener("submit",async event=>{
 const form=event.target as HTMLFormElement;
 if(form.id==="core-postgres-project-create"){
  event.preventDefault();if(!form.reportValidity()||state.corePostgresPilotBusy)return;
  const data=new FormData(form),name=String(data.get("name")||"").trim(),description=String(data.get("description")||"");
  state.corePostgresPilotBusy=true;state.corePostgresPilotMessage="Creating an isolated PostgreSQL project…";render();
  try{
   const result=await apiRequest<{project:{id:string;name:string}}>("/api/core-postgres/projects",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name,description})});
   state.corePostgresPilotSelectedId=result.project.id;
   await loadCorePostgresPilotProjects();
   state.corePostgresPilotMessage="Project created and read back from PostgreSQL. This is isolated staging data.";
  }catch(error){state.corePostgresPilotMessage=error instanceof Error?error.message:"PostgreSQL project creation failed.";}
  finally{state.corePostgresPilotBusy=false;render();}
  return;
 }
 if(form.id==="core-postgres-member-add"){
  event.preventDefault();if(!form.reportValidity()||state.corePostgresPilotBusy)return;
  const projectId=state.corePostgresPilotSelectedId,data=new FormData(form),memberId=String(data.get("memberId")||"").trim(),role=String(data.get("role")||"viewer");
  if(!projectId)return;
  state.corePostgresPilotBusy=true;state.corePostgresPilotMessage="Adding existing account to the staging project…";render();
  try{
   await apiRequest("/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/members",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({memberId,role})});
   await loadCorePostgresPilotMembers(projectId);state.corePostgresPilotMessage="Project membership added. The database enforces owner-only membership changes.";
  }catch(error){state.corePostgresPilotMessage=error instanceof Error?error.message:"Project member could not be added.";}
  finally{state.corePostgresPilotBusy=false;render();}
  return;
 }
 if(form.matches("[data-core-postgres-member-update]")){
  event.preventDefault();if(!form.reportValidity()||state.corePostgresPilotBusy)return;
  const projectId=state.corePostgresPilotSelectedId,memberId=form.dataset.memberId||"",role=String(new FormData(form).get("role")||"");
  state.corePostgresPilotBusy=true;state.corePostgresPilotMessage="Updating project member role…";render();
  try{
   await apiRequest("/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/members/"+encodeURIComponent(memberId),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({role})});
   await loadCorePostgresPilotMembers(projectId);state.corePostgresPilotMessage="Project role updated.";
  }catch(error){state.corePostgresPilotMessage=error instanceof Error?error.message:"Project role could not be updated.";}
  finally{state.corePostgresPilotBusy=false;render();}
  return;
 }
 if(form.id==="core-postgres-workspace-save"){
  event.preventDefault();if(!form.reportValidity()||state.corePostgresPilotBusy)return;
  const projectId=state.corePostgresPilotSelectedId;
  if(!projectId){state.corePostgresPilotMessage="Select a PostgreSQL project first.";render();return;}
  let documentValue:unknown;
  try{documentValue=JSON.parse(String(new FormData(form).get("document")||""));}catch{state.corePostgresPilotMessage="Workspace document must be valid JSON. No changes were saved.";render();return;}
  state.corePostgresPilotBusy=true;state.corePostgresPilotMessage="Saving a revision with optimistic concurrency protection…";render();
  try{
   const result=await apiRequest<{workspace:{revision:number;document:Record<string,unknown>}}>("/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/workspace",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({document:documentValue,expectedRevision:state.corePostgresPilotRevision})});
   state.corePostgresPilotRevision=result.workspace.revision;state.corePostgresPilotDocument=result.workspace.document;
   await loadCorePostgresPilotProjects();
   state.corePostgresPilotMessage="Revision "+result.workspace.revision+" saved and confirmed from PostgreSQL.";
  }catch(error){
   state.corePostgresPilotMessage=error instanceof ApiError&&error.status===409?"Another editor saved a newer revision. Reload the latest document before trying again.":error instanceof Error?error.message:"PostgreSQL workspace save failed.";
  }finally{state.corePostgresPilotBusy=false;render();}
  return;
 }
});

document.addEventListener("change",event=>{
 const target=event.target as HTMLSelectElement;
 if(target.id!=="core-postgres-project-select")return;
 state.corePostgresPilotSelectedId=target.value;state.corePostgresPilotMessage="Loading the selected PostgreSQL workspace…";render();
 void Promise.all([loadCorePostgresPilotWorkspace(target.value),loadCorePostgresPilotMembers(target.value)]).then(()=>{state.corePostgresPilotMessage="Saved workspace revision and team access loaded.";render();}).catch(error=>{state.corePostgresPilotMessage=error instanceof Error?error.message:"Workspace or team access could not be loaded.";render();});
});

document.addEventListener("click",event=>{
 const remove=(event.target as HTMLElement).closest<HTMLElement>("[data-core-postgres-member-remove]");
 if(remove){
  const projectId=state.corePostgresPilotSelectedId,memberId=remove.dataset.corePostgresMemberRemove||"";
  if(!projectId||!memberId||state.corePostgresPilotBusy)return;
  if(!confirm("Remove this existing account from the isolated staging project? Its user account and other projects will not be affected."))return;
  state.corePostgresPilotBusy=true;state.corePostgresPilotMessage="Removing project membership…";render();
  void apiRequest("/api/core-postgres/projects/"+encodeURIComponent(projectId)+"/members/"+encodeURIComponent(memberId),{method:"DELETE"}).then(async()=>{
   await loadCorePostgresPilotMembers(projectId);state.corePostgresPilotMessage="Project membership removed. The account itself was not deleted.";
  }).catch(error=>{state.corePostgresPilotMessage=error instanceof Error?error.message:"Project member could not be removed.";}).finally(()=>{state.corePostgresPilotBusy=false;render();});
  return;
 }
 if(!(event.target as HTMLElement).closest("[data-core-postgres-pilot-reload]"))return;
 const projectId=state.corePostgresPilotSelectedId;if(!projectId)return;
 state.corePostgresPilotMessage="Reloading the latest committed revision…";render();
 void loadCorePostgresPilotWorkspace(projectId).then(()=>{state.corePostgresPilotMessage="Latest committed revision loaded.";render();}).catch(error=>{state.corePostgresPilotMessage=error instanceof Error?error.message:"Workspace reload failed.";render();});
});

document.addEventListener("change",event=>{
 const target=event.target as HTMLSelectElement;
 if(target.id==="series-otio-season-select"){state.seasonOtioSelectedSeasonId=target.value;render();}
});

document.addEventListener("click",event=>{
 const target=event.target as HTMLElement,add=target.closest<HTMLButtonElement>("[data-luma-keyframe-add]");
 if(add){const form=add.closest<HTMLFormElement>("#video-generate"),list=form?.querySelector<HTMLElement>("[data-luma-keyframe-list]");if(!form||!list)return;const rows=list.querySelectorAll("[data-luma-keyframe-row]");if(rows.length>=16)return;const duration=Number(form.querySelector<HTMLSelectElement>('[name="duration"]')?.value||5),max=duration*24;list.insertAdjacentHTML("beforeend",lumaKeyframeRowMarkup(Math.floor(rows.length*max/15),max));updateLumaKeyframeCount(form);return;}
 const remove=target.closest<HTMLButtonElement>("[data-luma-keyframe-remove]");if(remove){const form=remove.closest<HTMLFormElement>("#video-generate");remove.closest("[data-luma-keyframe-row]")?.remove();if(form)updateLumaKeyframeCount(form);}
});
document.addEventListener("change",event=>{
 const target=event.target as HTMLInputElement|HTMLSelectElement,form=target.closest<HTMLFormElement>("#video-generate");if(!form)return;
 if(target.matches("[data-luma-keyframes-toggle]")){const on=(target as HTMLInputElement).checked,editor=form.querySelector<HTMLElement>("[data-luma-keyframe-editor]"),ref=form.querySelector<HTMLSelectElement>('[name="referenceAssetId"]');if(editor)editor.hidden=!on;if(ref){ref.disabled=on;if(on)ref.value="";}updateLumaKeyframeCount(form);return;}
 if(target.matches("[data-luma-keyframe-asset]")){const row=target.closest<HTMLElement>("[data-luma-keyframe-row]"),preview=row?.querySelector<HTMLElement>("[data-luma-keyframe-preview]");if(preview)preview.innerHTML=lumaKeyframePreviewMarkup((target as HTMLSelectElement).value);return;}
 if(target.name==="duration"){const max=Number((target as HTMLSelectElement).value||5)*24;form.querySelectorAll<HTMLInputElement>("[data-luma-keyframe-index]").forEach(input=>input.max=String(max));}
 if(target.name==="model"||target.name==="operation"){const model=form.querySelector<HTMLSelectElement>('[name="model"]'),operation=form.querySelector<HTMLSelectElement>('[name="operation"]'),provider=model?.selectedOptions[0]?.dataset.provider||"",allowed=provider==="luma"&&(operation?.value||"generate")==="generate",panel=form.querySelector<HTMLElement>("[data-luma-keyframe-panel]"),toggle=form.querySelector<HTMLInputElement>("[data-luma-keyframes-toggle]"),editor=form.querySelector<HTMLElement>("[data-luma-keyframe-editor]"),ref=form.querySelector<HTMLSelectElement>('[name="referenceAssetId"]');if(panel)panel.hidden=!allowed;if(toggle){toggle.disabled=!allowed;if(!allowed)toggle.checked=false;}if(editor)editor.hidden=!allowed||!toggle?.checked;if(ref){ref.disabled=!!(allowed&&toggle?.checked);if(ref.disabled)ref.value="";}const add=form.querySelector<HTMLButtonElement>("[data-luma-keyframe-add]");if(add)add.disabled=!allowed||!toggle?.checked||form.querySelectorAll("[data-luma-keyframe-row]").length>=16;updateLumaKeyframeCount(form);}
});

render();initNavigation();window.addEventListener("ev:admin-operations-capability",()=>renderNav());void initializeAdminOperationsCapability();void initRuntime();
