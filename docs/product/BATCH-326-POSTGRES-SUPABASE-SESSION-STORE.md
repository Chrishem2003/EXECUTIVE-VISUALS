# Batch 326 — Encrypted Supabase sessions in core PostgreSQL

## Problem closed

The SQLite runtime creates a `supabase_sessions` table dynamically after opening the local database. The core PostgreSQL schema previously omitted that table, which meant a full SQLite snapshot containing encrypted Supabase sessions could not be imported into the target schema. It also meant the authenticated PostgreSQL project pilot still depended on SQLite for opaque browser-session lookup and refresh-token rotation.

## Implementation

- Adds `supabase_sessions` to the isolated core PostgreSQL schema with the same eight text columns and indexes as the SQLite session store.
- Enables row-level security and four explicit policies:
  - insert is restricted to the authenticated actor;
  - select/update/delete by the opaque session token hash require a transaction-local token-hash capability; actor-scoped reads/deletes are limited to that actor's own rows for expired-session cleanup;
  - cleanup can delete only expired sessions owned by the authenticated actor.
- Adds an asynchronous PostgreSQL session store that preserves the existing AES-256-GCM token encryption, session-hash-only storage, expiry, rotation and revocation semantics.
- Uses a single pooled connection and transaction for each operation. Actor and token-hash context are transaction-local and cannot leak to the next pooled request.
- Updates the refresh coordinator and authenticated request handlers to await either the existing SQLite adapter or the PostgreSQL adapter.
- When `CORE_POSTGRES_PROJECTS_ENABLED=true`, the session store uses the same TLS Neon pool as the isolated PostgreSQL project repository. With the flag off, the existing SQLite store remains unchanged.
- Adds disposable PostgreSQL integration coverage for create/read/decrypt, refresh rotation, expiry, revocation, actor-scoped cleanup and pooled context reset.
- Extends schema/RLS verification to 28 protected application tables (29 base tables including the migration ledger).

## Safety boundary

This is code and disposable-CI coverage only. The feature flag remains disabled in Render. No Neon migration was applied to a hosted branch, no existing SQLite session was copied, no user was signed out, no session encryption key was changed, no Render environment was edited, and no production deployment or provider spending occurred.

Before enabling the pilot, apply the reviewed core schema and RLS migrations to the isolated staging database, verify the exact database role is non-owner and has no `BYPASSRLS`, then run authenticated browser login/refresh/logout and tenant-isolation acceptance. The broader application still uses SQLite for other persistence paths; this batch does not claim a complete application database cutover.
