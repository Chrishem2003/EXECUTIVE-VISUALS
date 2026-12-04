# Batch 159 — Optional embedded Neon staging worker

## Purpose

Provide an opt-in staging-only way to run the existing Neon provider worker inside the already provisioned staging API web service. This avoids creating a new Render background-worker resource while the user is restricted to free infrastructure.

## Startup gates

The embedded worker remains off unless all four variables are explicitly true:

- `NEON_STAGING_WORKER_IN_PROCESS_ENABLED`
- `NEON_STAGING_RUNTIME_ENABLED`
- `NEON_STAGING_APPLICATION_DISPATCH_ENABLED`
- `NEON_STAGING_WORKER_PROCESS_ENABLED`

It delegates to the existing `startNeonStagingWorkerProcess`, so database identity, storage readiness, provider adapters, customer credit quote policy and worker readiness remain shared with the dedicated-worker implementation.

The API host owns process signal handling and graceful shutdown. The embedded worker does not register duplicate signal handlers. Startup failures fail the API startup rather than leaving an apparently healthy API with a silently dead worker.

## Release gate

Starting the embedded worker does not set `NEON_STAGING_WORKER_RELEASE_READY`. Video approval submission remains blocked until an operator separately sets that release gate after observing worker startup and readiness.

## Limits

This is for isolated staging and low-volume evaluation only. It is not a substitute for a dedicated production background worker. Render's free web services can spin down after 15 minutes without inbound traffic and have ephemeral filesystems; Render does not offer free background-worker instances. Do not use this mode to promise always-on commercial generation or durable local media.

## Run tests

```sh
npm run test:embedded-neon-staging-worker
npm run test:video-approval-dispatch-selection
```

No Render configuration, secrets, production services, database schema or provider credentials are changed by this PR.
