import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { Pool } from "pg";
import { createSupabasePostgresSessionStore } from "../supabase-postgres-session-store.mjs";

const key = Buffer.alloc(32, 37).toString("hex");
const hash = value => createHash("sha256").update(value, "utf8").digest("hex");
const connectionString = process.env.CORE_POSTGRES_TEST_URL;

test("PostgreSQL Supabase session store encrypts, rotates, expires and revokes under RLS", { skip: !connectionString }, async () => {
  let clock = 1_800_000_000_000;
  const pool = new Pool({ connectionString, max: 1, ssl: false });
  const store = createSupabasePostgresSessionStore({ pool, encryptionKey: key, now: () => clock });
  const userId = "supabase-session-" + randomUUID();
  const email = userId + "@example.invalid";
  try {
    const created = await store.create({
      userId, email, accessToken: "access-token-secret", refreshToken: "refresh-token-secret", expiresIn: 900
    });
    assert.match(created.token, /^[A-Za-z0-9_-]{40,64}$/);
    assert.notEqual(hash(created.token), created.token);
    const stored = await store.get(created.token);
    assert.equal(stored.userId, userId);
    assert.equal(stored.accessToken, "access-token-secret");
    assert.equal(stored.refreshToken, "refresh-token-secret");

    const rotated = await store.rotate(created.token, {
      accessToken: "rotated-access-secret", refreshToken: "rotated-refresh-secret", expiresIn: 1800
    });
    assert.equal(rotated, true);
    const afterRotation = await store.get(created.token);
    assert.equal(afterRotation.accessToken, "rotated-access-secret");
    assert.equal(afterRotation.refreshToken, "rotated-refresh-secret");

    assert.equal(await store.get("not-a-session"), null);
    assert.equal(await store.delete(created.token), true);
    assert.equal(await store.get(created.token), null);

    const expiring = await store.create({ userId, email, accessToken: "expiring-access", refreshToken: "expiring-refresh" });
    clock += 31 * 24 * 60 * 60 * 1000;
    assert.equal(await store.get(expiring.token), null);

    const cleanupUser = "supabase-cleanup-" + randomUUID();
    const cleanupEmail = cleanupUser + "@example.invalid";
    const cleanupSession = await store.create({ userId: cleanupUser, email: cleanupEmail, accessToken: "cleanup-access", refreshToken: "cleanup-refresh" });
    clock += 31 * 24 * 60 * 60 * 1000;
    assert.equal(await store.cleanup(cleanupUser), 1);
    assert.equal(await store.get(cleanupSession.token), null);

    const context = await pool.query(
      "SELECT current_setting('app.current_user_id', true) AS actor, current_setting('app.current_session_token_hash', true) AS session_hash"
    );
    assert.ok(context.rows[0].actor === null || context.rows[0].actor === "");
    assert.ok(context.rows[0].session_hash === null || context.rows[0].session_hash === "");
  } finally {
    await pool.end();
  }
});

test("PostgreSQL session store rejects invalid encryption keys and missing pools", () => {
  assert.throws(() => createSupabasePostgresSessionStore({ pool: { connect() {} }, encryptionKey: "short" }), /exactly 32 random bytes/);
  assert.throws(() => createSupabasePostgresSessionStore({ encryptionKey: key }), /PostgreSQL pool/);
});
