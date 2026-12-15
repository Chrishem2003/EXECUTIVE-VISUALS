import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
test("runtime Docker stage copies source modules required by server imports", async () => {
  const dockerfile = await readFile(path.join(root, "Dockerfile"), "utf8");
  assert.match(dockerfile, /COPY --from=build \/app\/server \.\/server/);
  assert.match(dockerfile, /COPY --from=build \/app\/src \.\/src/);
  const sourceModule = await readFile(path.join(root, "src/core/agency-engagements.mjs"), "utf8");
  assert.match(sourceModule, /export function normalizeAgencyEngagements/);
});
