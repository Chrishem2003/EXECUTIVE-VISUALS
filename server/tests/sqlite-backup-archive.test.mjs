import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createSqliteBackupArchiveStream, sqliteBackupArchiveNames } from "../sqlite-backup-archive.mjs";

async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function parseTar(buffer) {
  const files = new Map();
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const size = Number.parseInt(header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim(), 8);
    const checksumText = header.subarray(148, 156).toString("ascii").replace(/\0.*$/, "").trim();
    const expectedChecksum = Number.parseInt(checksumText, 8);
    const copy = Buffer.from(header);
    copy.fill(0x20, 148, 156);
    assert.equal(copy.reduce((sum, byte) => sum + byte, 0), expectedChecksum);
    assert.equal(header.subarray(257, 263).toString("ascii"), "ustar\0");
    offset += 512;
    files.set(name, Buffer.from(buffer.subarray(offset, offset + size)));
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

test("SQLite backup archive streams database and manifest without loading files into a buffer", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ev-sqlite-tar-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const database = join(dir, "snapshot.sqlite");
  const manifest = join(dir, "snapshot.manifest.json");
  const databaseBytes = Buffer.from("SQLite database fixture bytes\0\x01\x02");
  const manifestBytes = Buffer.from(JSON.stringify({ method: "sqlite-online-backup-api", tableCount: 27 }));
  await writeFile(database, databaseBytes);
  await writeFile(manifest, manifestBytes);

  const gzip = await collect(createSqliteBackupArchiveStream([
    { path: database, name: "snapshot.sqlite" },
    { path: manifest, name: "snapshot.manifest.json" }
  ]));
  const files = parseTar(gunzipSync(gzip));
  assert.deepEqual([...files.keys()], ["snapshot.sqlite", "snapshot.manifest.json"]);
  assert.deepEqual(files.get("snapshot.sqlite"), databaseBytes);
  assert.deepEqual(files.get("snapshot.manifest.json"), manifestBytes);
});

test("SQLite backup archive rejects missing, duplicate or unsafe entries", () => {
  assert.throws(() => createSqliteBackupArchiveStream([]), /exactly a database and its manifest/);
  assert.throws(() => createSqliteBackupArchiveStream([
    { path: "/tmp/a", name: "snapshot.sqlite" },
    { path: "/tmp/b", name: "snapshot.sqlite" }
  ]), /distinct names/);
  assert.throws(() => createSqliteBackupArchiveStream([
    { path: "/tmp/a", name: "../snapshot.sqlite" },
    { path: "/tmp/b", name: "snapshot.manifest.json" }
  ]), /Tar entry name is invalid/);
});

test("SQLite backup archive filenames use stable UTC timestamps", () => {
  assert.deepEqual(sqliteBackupArchiveNames(new Date("2026-11-30T21:07:08.123Z")), {
    database: "executive-visuals-staging-20261130T210708Z.sqlite",
    manifest: "executive-visuals-staging-20261130T210708Z.sqlite.manifest.json",
    archive: "executive-visuals-staging-20261130T210708Z.tar.gz"
  });
});
