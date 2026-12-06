# Batch 339 — Explicitly approved OTIO conform application

## Purpose

Batch 338 created a deterministic, preview-only editorial decision plan. This batch adds the next safe step: apply an approved, still-current conform to a detached in-memory copy of the imported OTIO document.

## Implemented

- Re-runs reconciliation and rebuilds the conform plan immediately before application.
- Rejects stale source revisions, changed imported timelines, blocked plans, duplicate action IDs and unsupported manual-reconstruction actions.
- Requires a complete approval record and an exact, duplicate-free approval for every action in the plan.
- Restores missing planned shots from the canonical season export, preserving source sequence order.
- Corrects shot duration and ordering while preserving each existing clip's media reference and source in-point.
- Applies changes only to a detached JSON copy; the caller's imported timeline remains unchanged.
- Adds six tests for restoration, timing/order correction, preserved media links, approval completeness, stale revisions, blocked plans and approval identity.

## Security and persistence boundary

This is a pure domain operation, not an authorization endpoint. The calling server must authenticate the actor, verify the durable approval record and authorize the project before invoking it. This function does not persist the result, import media, upload assets, reserve credits, submit providers, render or publish. Its result explicitly reports `persisted: false` and `sourceMutated: false`.
