# Batch 340 — Season OTIO review workspace

## Purpose

Connect the season-level OTIO reconciliation and conform-plan engine to the Series Producer so editors can inspect the exact consequences of an exported timeline edit without leaving the product.

## Implemented

- Builds a conform plan immediately after a user imports an OTIO file for season review.
- Adds an in-product review panel with source-revision status, matched shot totals, duration changes, ordering changes, missing shots and approval blockers.
- Displays up to 40 editorial actions and identifies when the complete action list is larger.
- Exports a complete JSON review bundle containing the reconciliation report and conform plan for handoff or audit.
- Retains the existing 10 MiB import limit and private-project/season checks.
- Clears stale review state when a new file fails to parse.

## Safety

The workspace remains read-only. It does not apply a conform, alter the imported file, persist the corrected timeline, import media, call providers, reserve credits, render or publish. The UI explicitly states that application requires a separately authenticated and durable approval workflow. This preserves the distinction between editorial review, approval and execution.
