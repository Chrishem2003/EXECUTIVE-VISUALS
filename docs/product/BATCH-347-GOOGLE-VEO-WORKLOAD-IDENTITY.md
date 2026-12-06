# Batch 347 — Google Veo workload identity and private GCS output signing

## Purpose

Remove the requirement to inject hand-written Google access-token and GCS signing callbacks into the Neon staging worker. Use the attached Google Cloud workload identity and IAM Credentials API instead of service-account key files.

## Delivered

- Adds a Google metadata-server access-token resolver requesting the Cloud Platform scope.
- Resolves the attached service-account email from the metadata server, or accepts a server-owned configured service-account email.
- Creates short-lived Cloud Storage V4 read URLs by calling IAM Credentials `serviceAccounts.signBlob`.
- Restricts signed objects to the exact configured `GOOGLE_VEO_OUTPUT_GCS_URI` bucket and prefix.
- Uses 15-minute signed URLs by default, with a bounded 1–60 minute configuration range.
- Integrates the identity provider into Neon staging provider composition behind `GOOGLE_CLOUD_WORKLOAD_IDENTITY_ENABLED=true`.
- Preserves the existing injected-resolver path for deployments that already supply workload identity externally.
- Performs no metadata-server, IAM, storage or provider network requests during composition.
- Adds unit tests for metadata identity, token retrieval, signing, prefix isolation, invalid identities and composition without network calls.

## Required cloud-side setup

The workload must run on Google Cloud with an attached service account. The service account needs the permissions required to write Veo outputs to the configured GCS prefix and `iam.serviceAccounts.signBlob` permission on the signing identity. The Service Account Credentials API must be enabled. No JSON private key is stored in Render, Neon or the repository.

Set the following only after reviewing the Google Cloud project and exact service account:
- `GOOGLE_CLOUD_WORKLOAD_IDENTITY_ENABLED=true`
- `GOOGLE_CLOUD_PROJECT_ID`
- `GOOGLE_CLOUD_LOCATION`
- `GOOGLE_VEO_OUTPUT_GCS_URI=gs://BUCKET/PREFIX/`
- `GOOGLE_VEO_VIDEO_ENABLED=true`
- `GOOGLE_VEO_VIDEO_ALLOW_REMOTE=true`

The exact provider rate card, commercial margin policy, private output ingestion and job-cost settlement remain required. This batch does not enable Veo spending, create cloud resources, grant IAM roles, deploy a worker, or change production.

## Evidence

- https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-text
- https://docs.cloud.google.com/storage/docs/access-control/signing-urls-with-helpers
- https://docs.cloud.google.com/iam/docs/create-short-lived-credentials-direct
- https://docs.cloud.google.com/storage/docs/authentication
