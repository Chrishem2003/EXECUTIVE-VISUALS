import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source=await readFile(new URL("../../src/platform/workflow-workspace.ts",import.meta.url),"utf8");

test("Veo inspector exposes private project image selection and documented person-generation safety choices",()=>{
 assert.match(source,/name="veoReferenceImageAssetIds" multiple size="3"/);
 assert.match(source,/selectedVeoReferences\.has\(asset\.id\)/);
 assert.match(source,/name="videoPersonGeneration"/);
 assert.match(source,/value="allow_adult"/);
 assert.match(source,/value="disallow"/);
});

test("Veo inspector saves no more than three unique private image asset IDs behind the rights confirmation",()=>{
 assert.match(source,/data\.getAll\("veoReferenceImageAssetIds"\)/);
 assert.match(source,/referenceImageAssetIds.length>3/);
 assert.ok(source.includes("new Set(referenceImageAssetIds).size!==referenceImageAssetIds.length"),"reference asset IDs must be deduplicated before persistence");
 assert.match(source,/Confirm rights to use every Veo reference image before saving/);
 assert.match(source,/config.referenceImageAssetIds=referenceImageAssetIds/);
});

test("provider switching disables Veo-only reference and safety controls and clears them for other providers",()=>{
 assert.match(source,/veoReferences.disabled=!veo/);
 assert.match(source,/veoPersonGeneration.disabled=!veo/);
 assert.match(source,/delete config.referenceImageAssetIds;delete config.personGeneration/);
});
