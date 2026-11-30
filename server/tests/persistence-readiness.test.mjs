import test from "node:test";
import assert from "node:assert/strict";
import { describePersistenceReadiness } from "../../src/platform/persistence-readiness.ts";

test("ephemeral app storage is an explicit critical blocker", () => {
  const result = describePersistenceReadiness({ dataDirectory: "ephemeral", database: "sqlite", storage: "local-disk" });
  assert.equal(result.level, "critical");
  assert.match(result.title, /temporary storage/i);
  assert.match(result.message, /restart or redeploy may remove/i);
  assert.equal(result.details.length, 2);
});

test("unverified persistence remains a warning even with cloud database hints", () => {
  const result = describePersistenceReadiness({ dataDirectory: "unverified", database: "postgres", storage: "object-storage" });
  assert.equal(result.level, "warning");
  assert.match(result.message, /independent backups/i);
});

test("operator-confirmed volume with local backends requires backup and restore evidence", () => {
  const result = describePersistenceReadiness({ dataDirectory: "operator-confirmed-volume", database: "sqlite", storage: "local-disk" });
  assert.equal(result.level, "caution");
  assert.match(result.message, /backup.*restore/i);
  assert.equal(result.details.length, 2);
});

test("only verified cloud database and object storage reach ready", () => {
  const result = describePersistenceReadiness({ dataDirectory: "operator-confirmed-volume", database: "postgres", storage: "object-storage" });
  assert.equal(result.level, "ready");
  assert.deepEqual(result.details, []);
});

test("mixed staging reports durable cloud repositories without claiming local SQLite and disk are durable", () => {
  const result = describePersistenceReadiness({
    dataDirectory: "unverified",
    database: "sqlite",
    storage: "local-disk",
    cloudProjectsDurable: true,
    creativeArtifactsDurable: true,
    cloudMediaReady: true,
    cloudMediaStorageProvider: "neon"
  });
  assert.equal(result.level, "warning");
  assert.equal(result.title, "Core application persistence is still mixed");
  assert.match(result.message, /does not make every application record or local temporary file durable/i);
  assert.match(result.details.join(" "), /verified durable PostgreSQL repository/);
  assert.match(result.details.join(" "), /private media API and bucket: startup readiness passed \(neon\)/i);
  assert.match(result.details.join(" "), /tenant-isolation and upload\/download acceptance is still required/i);
});

test("missing cloud readiness never claims a private media backend is durable", () => {
  const result = describePersistenceReadiness({
    dataDirectory: "unverified",
    database: "sqlite",
    storage: "local-disk",
    cloudProjectsDurable: true,
    creativeArtifactsDurable: false,
    cloudMediaReady: false
  });
  assert.doesNotMatch(result.details.join(" "), /private media API and bucket/);
  assert.doesNotMatch(result.details.join(" "), /Creative direction and storyboard artifacts: verified/);
});
