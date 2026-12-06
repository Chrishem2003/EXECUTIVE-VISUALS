import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{40,64}$/;

function keyBytes(value) {
  const input = String(value || "").trim();
  const key = /^[a-f0-9]{64}$/i.test(input) ? Buffer.from(input, "hex") : Buffer.from(input, "base64url");
  if (key.length !== 32) throw new Error("SUPABASE_SESSION_ENCRYPTION_KEY must encode exactly 32 random bytes (64 hex characters or base64url).");
  return key;
}
function digest(value) { return createHash("sha256").update(value, "utf8").digest("hex"); }
function seal(value, key, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}
function unseal(value, key, aad) {
  const [ivPart, tagPart, dataPart] = String(value || "").split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("Encrypted Supabase session material is malformed.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
}
function requireText(value, label, maxLength = 512) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) throw new TypeError(label + " must be a non-empty string of at most " + maxLength + " characters.");
  return value.trim();
}
async function withTransaction(pool, operation) {
  const client = await pool.connect();
  let open = false;
  try {
    await client.query("BEGIN");
    open = true;
    const result = await operation(client);
    await client.query("COMMIT");
    open = false;
    return result;
  } catch (error) {
    if (open) {
      try { await client.query("ROLLBACK"); }
      catch (rollbackError) { if (error && typeof error === "object") error.rollbackError = rollbackError; }
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Async PostgreSQL equivalent of the SQLite Supabase session store.
 * Provider tokens remain AES-256-GCM encrypted; browser session IDs are
 * random opaque values and only their SHA-256 hashes are persisted.
 *
 * The database role must be a non-owner role with no BYPASSRLS. Every access
 * is scoped by transaction-local actor or token-hash context from migration
 * 0002; the store never keeps identity context on a pooled connection.
 */
export function createSupabasePostgresSessionStore({ pool, encryptionKey, now = () => Date.now(), ttlSeconds = SESSION_TTL_SECONDS } = {}) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool with connect() is required.");
  const key = keyBytes(encryptionKey);
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 300 || ttlSeconds > SESSION_TTL_SECONDS) throw new TypeError("Supabase session lifetime is invalid.");

  return Object.freeze({
    async create({ userId, email, accessToken, refreshToken, expiresIn = 3600 } = {}) {
      const actor = requireText(userId, "userId", 256);
      const safeEmail = requireText(email || actor + "@supabase.invalid", "email", 320);
      if (typeof accessToken !== "string" || !accessToken || typeof refreshToken !== "string" || !refreshToken) throw new TypeError("A complete Supabase identity session is required.");
      const token = randomBytes(32).toString("base64url");
      const tokenHash = digest(token);
      const timestamp = now();
      const createdAt = new Date(timestamp).toISOString();
      const accessExpiresAt = new Date(timestamp + Math.max(60, Number(expiresIn) || 3600) * 1000).toISOString();
      const expiresAt = new Date(timestamp + ttlSeconds * 1000).toISOString();
      await withTransaction(pool, async client => {
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [actor]);
        await client.query(
          `INSERT INTO executive_visuals_core.users (id, email, auth_source)
           VALUES ($1, $2, 'supabase')
           ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, auth_source = 'supabase'`,
          [actor, safeEmail]
        );
        await client.query(
          `INSERT INTO executive_visuals_core.supabase_sessions
             (token_hash, user_id, access_token_ciphertext, refresh_token_ciphertext, access_expires_at, expires_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [
            tokenHash, actor,
            seal(accessToken, key, tokenHash + ":" + actor + ":access"),
            seal(refreshToken, key, tokenHash + ":" + actor + ":refresh"),
            accessExpiresAt, expiresAt, createdAt
          ]
        );
      });
      return { token, expiresIn: ttlSeconds };
    },

    async get(token) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
      const tokenHash = digest(token);
      const row = await withTransaction(pool, async client => {
        await client.query("SELECT set_config('app.current_session_token_hash', $1, true)", [tokenHash]);
        const result = await client.query(
          `SELECT token_hash, user_id, access_token_ciphertext, refresh_token_ciphertext, access_expires_at, expires_at
           FROM executive_visuals_core.supabase_sessions WHERE token_hash = $1 LIMIT 1`,
          [tokenHash]
        );
        const found = result.rows[0];
        if (!found) return null;
        if (Date.parse(found.expires_at) <= now()) {
          await client.query("DELETE FROM executive_visuals_core.supabase_sessions WHERE token_hash = $1", [tokenHash]);
          return null;
        }
        return found;
      });
      if (!row) return null;
      try {
        return {
          userId: row.user_id,
          accessToken: unseal(row.access_token_ciphertext, key, row.token_hash + ":" + row.user_id + ":access"),
          refreshToken: unseal(row.refresh_token_ciphertext, key, row.token_hash + ":" + row.user_id + ":refresh"),
          accessExpiresAt: row.access_expires_at,
          expiresAt: row.expires_at
        };
      } catch {
        await this.delete(token);
        return null;
      }
    },

    async rotate(token, { accessToken, refreshToken, expiresIn = 3600 } = {}) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token) || typeof accessToken !== "string" || !accessToken || typeof refreshToken !== "string" || !refreshToken) return false;
      const timestamp = now();
      const iso = new Date(timestamp).toISOString();
      const tokenHash = digest(token);
      return withTransaction(pool, async client => {
        await client.query("SELECT set_config('app.current_session_token_hash', $1, true)", [tokenHash]);
        const existing = await client.query(
          "SELECT user_id FROM executive_visuals_core.supabase_sessions WHERE token_hash = $1 AND expires_at > $2 LIMIT 1",
          [tokenHash, iso]
        );
        const userId = existing.rows[0]?.user_id;
        if (!userId) return false;
        const result = await client.query(
          `UPDATE executive_visuals_core.supabase_sessions
           SET access_token_ciphertext = $1, refresh_token_ciphertext = $2,
               access_expires_at = $3, updated_at = $4
           WHERE token_hash = $5 AND expires_at > $4`,
          [
            seal(accessToken, key, tokenHash + ":" + userId + ":access"),
            seal(refreshToken, key, tokenHash + ":" + userId + ":refresh"),
            new Date(timestamp + Math.max(60, Number(expiresIn) || 3600) * 1000).toISOString(),
            iso, tokenHash
          ]
        );
        return result.rowCount === 1;
      });
    },

    async delete(token) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return false;
      const tokenHash = digest(token);
      return withTransaction(pool, async client => {
        await client.query("SELECT set_config('app.current_session_token_hash', $1, true)", [tokenHash]);
        const result = await client.query("DELETE FROM executive_visuals_core.supabase_sessions WHERE token_hash = $1", [tokenHash]);
        return result.rowCount === 1;
      });
    },

    async cleanup(userId) {
      const actor = requireText(userId, "userId", 256);
      const nowIso = new Date(now()).toISOString();
      return withTransaction(pool, async client => {
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [actor]);
        const result = await client.query(
          "DELETE FROM executive_visuals_core.supabase_sessions WHERE user_id = $1 AND expires_at <= $2",
          [actor, nowIso]
        );
        return result.rowCount || 0;
      });
    }
  });
}
