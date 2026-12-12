import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

function octal(value, width) {
  const text = Math.max(0, Number(value) || 0).toString(8);
  if (text.length > width - 1) throw new RangeError("Tar archive field exceeds its supported width.");
  return text.padStart(width - 1, "0") + "\0";
}

function tarHeader(name, size, mtimeSeconds) {
  if (typeof name !== "string" || !/^[a-zA-Z0-9._-]{1,100}$/.test(name) || name === "." || name === "..") {
    throw new TypeError("Tar entry name is invalid.");
  }
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write(octal(0o600, 8), 100, 8, "ascii");
  header.write(octal(0, 8), 108, 8, "ascii");
  header.write(octal(0, 8), 116, 8, "ascii");
  header.write(octal(size, 12), 124, 12, "ascii");
  header.write(octal(mtimeSeconds, 12), 136, 12, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return header;
}

/**
 * Stream a small, standards-compliant TAR archive through gzip without
 * buffering the SQLite database in application memory.
 */
export function createSqliteBackupArchiveStream(entries) {
  if (!Array.isArray(entries) || entries.length !== 2) {
    throw new TypeError("A SQLite backup archive must contain exactly a database and its manifest.");
  }
  const normalized = entries.map(entry => {
    if (!entry || typeof entry.path !== "string" || typeof entry.name !== "string") {
      throw new TypeError("Tar archive entries require a source path and safe archive name.");
    }
    // Validate names eagerly so callers cannot defer unsafe paths into a live stream.
    tarHeader(entry.name, 0, 0);
    return { path: entry.path, name: entry.name };
  });
  if (new Set(normalized.map(entry => entry.name)).size !== normalized.length ||
      !normalized.some(entry => entry.name.endsWith(".sqlite")) ||
      !normalized.some(entry => entry.name.endsWith(".manifest.json"))) {
    throw new TypeError("Archive entries must contain one SQLite file and one manifest with distinct names.");
  }

  async function* tarBytes() {
    for (const entry of normalized) {
      const info = await stat(entry.path);
      if (!info.isFile()) throw new TypeError("Archive source must be a regular file.");
      yield tarHeader(entry.name, info.size, Math.floor(info.mtimeMs / 1000));
      let transferred = 0;
      for await (const chunk of createReadStream(entry.path)) {
        transferred += chunk.length;
        yield chunk;
      }
      if (transferred !== info.size) throw new Error("Archive source changed while it was being streamed.");
      const padding = (512 - (info.size % 512)) % 512;
      if (padding) yield Buffer.alloc(padding);
    }
    yield Buffer.alloc(1024);
  }

  const archive = new PassThrough();
  void pipeline(Readable.from(tarBytes()), createGzip({ level: 6 }), archive)
    .catch(error => archive.destroy(error));
  return archive;
}

export function sqliteBackupArchiveNames(timestamp = new Date()) {
  const iso = timestamp instanceof Date ? timestamp.toISOString() : new Date(timestamp).toISOString();
  const stamp = iso.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return Object.freeze({
    database: "executive-visuals-staging-" + stamp + ".sqlite",
    manifest: "executive-visuals-staging-" + stamp + ".sqlite.manifest.json",
    archive: "executive-visuals-staging-" + stamp + ".tar.gz"
  });
}
