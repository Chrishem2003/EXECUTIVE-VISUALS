import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("runtime Docker image includes the server modules used by the API entrypoint", async () => {
  const dockerfile = await readFile(new URL("../../Dockerfile", import.meta.url), "utf8");
  const serverEntry = await readFile(new URL("../index.mjs", import.meta.url), "utf8");
  const timelineApi = await readFile(new URL("../cloud-timeline-api.mjs", import.meta.url), "utf8");

  assert.match(serverEntry, /from ["']\.\/cloud-timeline-api\.mjs["']/);
  assert.match(timelineApi, /from ["']\.\/cloud-timeline-service\.mjs["']/);
  assert.match(
    dockerfile,
    /COPY --from=build \/app\/server \.\/server/,
    "runtime stage must copy /app/server because the API entrypoint imports server modules"
  );
});
