import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("runtime Docker image includes source modules imported by server code", async () => {
  const dockerfile = await readFile(new URL("../../Dockerfile", import.meta.url), "utf8");
  const serverEntry = await readFile(new URL("../cloud-timeline-api.mjs", import.meta.url), "utf8");

  assert.match(serverEntry, /from ["']\.\.\/src\/core\/revision-impact-graph\.ts["']/);
  assert.match(
    dockerfile,
    /COPY --from=build \/app\/src \.\/src/,
    "runtime stage must copy /app/src because server runtime imports revision-impact-graph.ts"
  );
});
