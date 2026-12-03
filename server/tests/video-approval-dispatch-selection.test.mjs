import test from "node:test";
import assert from "node:assert/strict";
import { selectVideoApprovalDispatch } from "../video-approval-dispatch-selection.mjs";

const neonDispatch = { submit() {} };
const cloudDispatch = { submit() {} };

test("uses Neon approval dispatch only after the worker release gate is true", () => {
  assert.equal(selectVideoApprovalDispatch({
    neonStagingApprovalRuntime: { enabled: true, dispatch: neonDispatch },
    cloudVideoGenerationDispatch: cloudDispatch,
    neonWorkerReleaseReady: true
  }), neonDispatch);
});

test("fails closed when Neon application dispatch is enabled but the worker is not released", () => {
  assert.equal(selectVideoApprovalDispatch({
    neonStagingApprovalRuntime: { enabled: true, dispatch: neonDispatch },
    cloudVideoGenerationDispatch: cloudDispatch,
    neonWorkerReleaseReady: false
  }), null);
});

test("does not silently fall back to the cloud queue when Neon is enabled but not ready", () => {
  assert.equal(selectVideoApprovalDispatch({
    neonStagingApprovalRuntime: { enabled: true, dispatch: neonDispatch },
    cloudVideoGenerationDispatch: cloudDispatch
  }), null);
});

test("uses the existing cloud dispatch only when Neon staging is disabled", () => {
  assert.equal(selectVideoApprovalDispatch({
    neonStagingApprovalRuntime: { enabled: false, dispatch: null },
    cloudVideoGenerationDispatch: cloudDispatch
  }), cloudDispatch);
});

test("returns disabled when neither verified dispatch path is available", () => {
  assert.equal(selectVideoApprovalDispatch({
    neonStagingApprovalRuntime: { enabled: false, dispatch: null },
    cloudVideoGenerationDispatch: null
  }), null);
});
