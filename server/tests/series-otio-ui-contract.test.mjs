import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../../src/platform/app.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../../src/platform/style.css", import.meta.url), "utf8");
const server = readFileSync(new URL("../index.mjs", import.meta.url), "utf8");
const projectApi = readFileSync(new URL("../core-postgres-project-api.mjs", import.meta.url), "utf8");
const executionService = readFileSync(new URL("../season-otio-conform-execution-service.mjs", import.meta.url), "utf8");

test("Series Producer exposes the feature-gated PostgreSQL workspace and membership controls", () => {
  assert.match(app, /corePostgresPilotEnabled=health\.corePostgresProjects\?\.enabled===true/);
  assert.match(app, /renderCorePostgresPilot\(\)/);
  assert.match(app, /id="core-postgres-project-create"/);
  assert.match(app, /id="core-postgres-member-add"/);
  assert.match(app, /data-core-postgres-member-update/);
  assert.match(app, /data-core-postgres-member-remove/);
  assert.match(projectApi, /repository\.listProjectMembers/);
  assert.match(projectApi, /repository\.addProjectMember/);
  assert.match(projectApi, /repository\.updateProjectMember/);
  assert.match(projectApi, /repository\.removeProjectMember/);
});

test("Series Producer can export and import OTIO without triggering generation", () => {
  assert.match(app, /data-series-season-otio-import/);
  assert.match(app, /data-series-season-otio-review/);
  assert.match(app, /buildSeasonOpenTimelineIO/);
  assert.match(app, /reconcileSeasonOpenTimelineIO/);
  assert.match(app, /buildSeasonOtioConformPlan/);
  assert.match(app, /Save the authoritative series plan to PostgreSQL before importing an edited timeline/);
  assert.match(app, /data-series-otio-approve/);
  assert.match(app, /data-series-otio-apply/);
  assert.match(app, /data-series-otio-revoke/);
  assert.match(app, /data-series-otio-download-applied/);
  assert.match(app, /data-series-otio-history-refresh/);
  assert.match(app, /data-series-otio-download-revision/);
  assert.match(app, /loadSeasonOtioRevisionHistory/);
  assert.match(app, /seasonOtioReview\.revisionHistory=history\.revisions\.map/);
  assert.match(app, /\/revisions\/"\+encodeURIComponent\(persisted\.id\)/);
  assert.match(app, /review\.revisionHistory=\[\{id:verifiedRevision\.id/);
  assert.match(app, /downloadSeasonOtioRevision/);
  assert.match(app, /function validateSeasonOtioRevisionDetail/);
  assert.match(app, /async function validateSeasonOtioRevisionDetail/);
  assert.match(app, /subtle\.digest\("SHA-256",new TextEncoder\(\)\.encode\(canonical\)\)/);
  assert.match(app, /actualChecksum!==revision\.checksum/);
  assert.match(app, /const verifiedRevision=await validateSeasonOtioRevisionDetail/);
  assert.match(app, /function canonicalSeasonOtioJson/);
  assert.match(app, /planSnapshot:unknown/);
  assert.match(app, /canonicalSeasonOtioJson\(item\.planSnapshot\)===currentPlanFingerprint/);
  assert.match(app, /revision\.checksum!==expected\.checksum/);
  assert.match(app, /lastConform\?\.persisted!==true/);
  assert.match(app, /consumed approval has no matching immutable revision receipt/);
  assert.match(app, /const revision=await validateSeasonOtioRevisionDetail\(result,expected\)/);
  assert.match(app, /data-series-otio-review-export/);
  assert.doesNotMatch(executionService, /submitProviderJob|reserveCredits|createRenderJob|publishAsset/);
});

test("OTIO and PostgreSQL routes are wired into the authenticated server", () => {
  assert.match(server, /corePostgresSeriesProductionApi\.handle/);
  assert.match(server, /corePostgresTimelineApi\.handle/);
  assert.match(server, /corePostgresSeasonOtioExecutionApi\.handle/);
  assert.match(server, /corePostgresSeasonOtioApprovalApi\.handle/);
});

test("the new workspace and review controls have responsive product styling", () => {
  assert.match(styles, /\.core-postgres-pilot\{/);
  assert.match(styles, /\.core-postgres-pilot-members\{/);
  assert.match(styles, /\.season-otio-review\{/);
});
