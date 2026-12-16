import test from "node:test";
import assert from "node:assert/strict";
import { createTranscriptionCaptionWorkflow, createVideoCaptionLocalizationWorkflow, createMultilingualDubbingWorkflow, createDubbingTranscriptRegenerationWorkflow } from "../../src/core/workflow-templates.ts";
import { validateWorkflow, planWorkflowExecution } from "../../src/core/workflow.ts";

test("transcription and caption template is a valid connected graph with a human approval ancestor",()=>{
 const graph=createTranscriptionCaptionWorkflow({id:"workflow-template-1",projectId:"project-1"});
 const validation=validateWorkflow(graph);
 assert.equal(validation.valid,true,JSON.stringify(validation.issues));
 assert.equal(planWorkflowExecution(graph,{kind:"all"}).valid,true);
 assert.equal(graph.projectId,"project-1");
 assert.equal(graph.name,"Audio transcription and captions");
 assert.equal(graph.nodes.length,4);
 assert.equal(graph.edges.length,7);
 assert.ok(graph.edges.some(edge=>edge.sourcePortId==="words"&&edge.targetPortId==="words"));
 const source=graph.nodes.find(node=>node.id==="source-audio");
 assert.equal(source.config.assetId,"");
 assert.ok(source.outputs.some(port=>port.id==="audio"&&port.type==="audio"));
 const approval=graph.nodes.find(node=>node.id==="human-review");
 assert.equal(approval.kind,"approval");
 const transcribe=graph.nodes.find(node=>node.id==="transcribe-audio");
 assert.ok(transcribe.inputs.some(port=>port.id==="approval"));
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="human-review"&&edge.targetNodeId==="transcribe-audio"));
});

test("template requires an explicit workflow ID and never selects an arbitrary source asset",()=>{
 assert.throws(()=>createTranscriptionCaptionWorkflow({id:""}),/workflow ID/i);
 const graph=createTranscriptionCaptionWorkflow({id:"workflow-template-2"});
 assert.equal(graph.nodes.find(node=>node.id==="source-audio").config.assetId,"");
});


test("video caption localization is a valid review-first graph with private source selection and two approval gates",()=>{
 const graph=createVideoCaptionLocalizationWorkflow({id:"workflow-localize-1",projectId:"project-1"});
 const validation=validateWorkflow(graph);
 assert.equal(validation.valid,true,JSON.stringify(validation.issues));
 assert.equal(planWorkflowExecution(graph,{kind:"all"}).valid,true);
 assert.equal(graph.name,"Review-first video caption localization");
 assert.equal(graph.nodes.length,8);
 assert.equal(graph.edges.length,12);
 const source=graph.nodes.find(node=>node.id==="source-video");
 assert.equal(source.config.assetId,"");
 assert.ok(source.outputs.some(port=>port.id==="media"&&port.type==="media"));
 const transcription=graph.nodes.find(node=>node.id==="transcribe-audio");
 const translation=graph.nodes.find(node=>node.id==="translate-captions");
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="approve-transcription"&&edge.targetNodeId==="transcribe-audio"&&edge.targetPortId==="approval"));
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="review-transcript"&&edge.targetNodeId==="translate-captions"&&edge.targetPortId==="approval"));
 assert.equal(translation.config.targetLanguage,"");
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="create-captions"&&edge.targetNodeId==="export-captions"));
 assert.ok(transcription.inputs.some(port=>port.id==="approval"));
 assert.ok(transcription.outputs.some(port=>port.id==="words"&&port.type==="structured-data"));
});

test("video caption localization requires an explicit workflow ID",()=>{
 assert.throws(()=>createVideoCaptionLocalizationWorkflow({id:""}),/workflow ID/i);
});

test("multilingual dubbing template is a valid review-first graph with separately planned language nodes",()=>{
 const graph=createMultilingualDubbingWorkflow({id:"workflow-dubbing-1",projectId:"project-1",targetLanguages:["es","fr","de"]});
 const validation=validateWorkflow(graph);
 assert.equal(validation.valid,true,JSON.stringify(validation.issues));
 assert.equal(planWorkflowExecution(graph,{kind:"all"}).valid,true);
 assert.equal(graph.name,"Multilingual dubbing production");
 assert.equal(graph.nodes.filter(node=>node.kind==="audio.dubbing.create").length,1);
 assert.equal(graph.nodes.filter(node=>node.kind==="audio.dubbing.add_language").length,2);
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="approve-dubbing"&&edge.targetNodeId==="create-dubbing-project"));
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="create-dubbing-project"&&edge.sourcePortId==="languageId"&&edge.targetPortId==="providerLanguageId"));
 assert.throws(()=>createMultilingualDubbingWorkflow({id:"bad",targetLanguages:["es","es"]}),/unique/);
 assert.throws(()=>createMultilingualDubbingWorkflow({id:"bad",targetLanguages:Array(11).fill("es")}),/one and ten/);
});

test("dubbing transcript review and regeneration template is a valid tenant-scoped approval workflow",()=>{
 const graph=createDubbingTranscriptRegenerationWorkflow({id:"workflow-dubbing-regen-1",projectId:"project-1",
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",
  sourceAssetId:"11111111-1111-4111-8111-111111111111",sourceAudioSeconds:60,targetLanguage:"fr",
  segmentId:"segment-1",translation:"Bonjour"});
 const validation=validateWorkflow(graph);
 assert.equal(validation.valid,true,JSON.stringify(validation.issues));
 assert.equal(planWorkflowExecution(graph,{kind:"all"}).valid,true);
 assert.equal(graph.name,"Review, edit and regenerate dubbing language");
 assert.equal(graph.nodes.filter(node=>node.kind==="audio.dubbing.get_language_transcript").length,1);
 assert.equal(graph.nodes.filter(node=>node.kind==="audio.dubbing.update_translation").length,1);
 assert.equal(graph.nodes.filter(node=>node.kind==="approval").length,2);
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="approve-translation-edit"&&edge.targetNodeId==="edit-language-translation"));
 assert.equal(graph.nodes.filter(node=>node.kind==="audio.dubbing.regenerate_language").length,1);
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="approve-language-regeneration"&&edge.targetNodeId==="regenerate-language-output"));
 assert.ok(graph.edges.some(edge=>edge.sourceNodeId==="select-dubbing-source"&&edge.targetPortId==="sourceDurationSeconds"));
 assert.equal(new Set(graph.edges.map(edge=>edge.id)).size,graph.edges.length);
 assert.equal(graph.edges.filter(edge=>edge.targetNodeId==="regenerate-language-output"&&edge.targetPortId==="sourceDurationSeconds").length,1);
 assert.throws(()=>createDubbingTranscriptRegenerationWorkflow({id:"bad",providerProjectId:"bad",providerLanguageId:"bad",
  sourceAssetId:"bad",sourceAudioSeconds:60,targetLanguage:"fr"}),/Dubbing project ID is invalid/);
});

test("blank dubbing review template remains editable before a project is selected",()=>{
 const graph=createDubbingTranscriptRegenerationWorkflow({id:"workflow-dubbing-regen-draft"});
 const validation=validateWorkflow(graph);
 assert.equal(validation.valid,true,JSON.stringify(validation.issues));
 assert.ok(graph.nodes.some(node=>node.kind==="upload"&&node.id==="select-dubbing-source"));
 assert.ok(graph.nodes.some(node=>node.kind==="audio.dubbing.regenerate_language"));
});
