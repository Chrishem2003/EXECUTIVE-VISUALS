import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../db.mjs";

test("SQLite authentication access controls exist and default to enabled access", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ev-user-access-controls-"));
  const db = openDatabase(join(directory, "application.sqlite"));
  try {
    db.prepare("INSERT INTO users(id,email) VALUES(?,?)").run(
      "user-access-control-test",
      "user-access-control-test@example.test"
    );

    // No override row means the account remains enabled.
    const defaultControl = db.prepare(
      "SELECT is_disabled FROM user_access_controls WHERE user_id=?"
    ).get("user-access-control-test");
    assert.equal(defaultControl, undefined);

    db.prepare(
      "INSERT INTO user_access_controls(user_id,is_disabled) VALUES(?,?)"
    ).run("user-access-control-test", 1);

    const disabledControl = db.prepare(
      "SELECT is_disabled FROM user_access_controls WHERE user_id=?"
    ).get("user-access-control-test");
    assert.equal(disabledControl.is_disabled, 1);

    db.prepare("DELETE FROM users WHERE id=?").run("user-access-control-test");
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM user_access_controls WHERE user_id=?")
        .get("user-access-control-test").count,
      0,
      "deleting the account cascades its access-control override"
    );
  } finally {
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
