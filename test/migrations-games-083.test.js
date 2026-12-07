/**
 * Migration 083 guard (#928 games core): the schema law the games
 * repositories and the subsystem lean on. Pins — the three tables' exact
 * column shape, the composite (community_id, game_key) PRIMARY KEYs of
 * game_settings + game_sessions (exercised via REAL duplicate violations),
 * the enabled DEFAULT 0 opt-in law (D3), the NOT NULL law on
 * game_sessions.state_json / game_records.value, the exact
 * idx_game_records_lookup index, the 034 "never unscoped" FK posture
 * (INSERT outside a community fails), the epic's NO-CASCADE posture
 * (deleting a community that still owns game rows is refused — game data
 * never vanishes implicitly), the missing-communities boot guard, and
 * idempotent up() replay (direct AND full runMigrations()).
 * Naming precedent: migrations-ban-lifecycle-074.
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");

// CONTRACT: loadDb() before any src/ require (temp DB + require-cache reset).
const { loadDb, communityKey } = require("./helpers/env");
const { api: db, cleanup } = loadDb();
after(cleanup);

const { id, up } = require("../src/db/migrations/083_games");
const { tableExists } = require("../src/db/connection");
const { runMigrations, migrations } = require("../src/db/migrate");

const columns = (table) =>
  db.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

const indexNames = (table) =>
  db.db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=? ORDER BY name`,
    )
    .all(table)
    .map((r) => r.name);

describe("migration 083_games (schema law, #928)", () => {
  it("registered last under the exact id (registry is append-only)", () => {
    assert.equal(id, "083_games");
    assert.equal(migrations[migrations.length - 1].id, "083_games");
  });

  it("fresh DB carries all three tables + the lookup index", () => {
    for (const t of ["game_settings", "game_sessions", "game_records"]) {
      assert.ok(tableExists(t), `${t} exists on the migrated DB`);
    }
    assert.ok(
      indexNames("game_records").includes("idx_game_records_lookup"),
      `lookup index present, got ${JSON.stringify(indexNames("game_records"))}`,
    );
  });

  it("exact column shapes (epic #927 schema, verbatim)", () => {
    assert.deepEqual(columns("game_settings"), [
      "community_id",
      "game_key",
      "enabled",
      "channel_id",
      "settings_json",
      "updated_at",
    ]);
    assert.deepEqual(columns("game_sessions"), [
      "community_id",
      "game_key",
      "state_json",
      "updated_at",
    ]);
    assert.deepEqual(columns("game_records"), [
      "id",
      "community_id",
      "game_key",
      "channel_id",
      "kind",
      "value",
      "achieved_at",
      "meta_json",
    ]);
  });

  it("enabled takes the schema DEFAULT 0 (D3 opt-in lives in SQL)", () => {
    const cid = communityKey("928-default-off");
    db.db
      .prepare(
        `INSERT INTO game_settings (community_id, game_key, updated_at) VALUES (?, 'counting', 1)`,
      )
      .run(cid);
    const row = db.db
      .prepare(`SELECT * FROM game_settings WHERE community_id=?`)
      .get(cid);
    assert.equal(row.enabled, 0, "row absent config means OFF without any writer");
    assert.equal(row.channel_id, null, "channel defaults NULL = idling");
    assert.equal(row.settings_json, null);
    db.db.prepare(`DELETE FROM game_settings WHERE community_id=?`).run(cid);
  });

  it("composite PRIMARY KEYs refuse duplicate (community, game) rows", () => {
    const cid = communityKey("928-dup-pk");
    const insert = (table, extra) =>
      db.db.prepare(`INSERT INTO ${table} (community_id, game_key, updated_at ${extra.cols}) VALUES (?, 'counting', 1 ${extra.vals})`).run(cid);
    insert("game_settings", { cols: ", enabled", vals: ", 0" });
    assert.throws(
      () => insert("game_settings", { cols: ", enabled", vals: ", 1" }),
      /UNIQUE constraint failed: game_settings\.community_id, game_settings\.game_key/,
    );
    db.db
      .prepare(`INSERT INTO game_sessions (community_id, game_key, state_json, updated_at) VALUES (?, 'wordle', '{}', 1)`)
      .run(cid);
    assert.throws(
      () =>
        db.db
          .prepare(`INSERT INTO game_sessions (community_id, game_key, state_json, updated_at) VALUES (?, 'wordle', '{}', 2)`)
          .run(cid),
      /UNIQUE constraint failed: game_sessions\.community_id, game_sessions\.game_key/,
    );
    db.db.prepare(`DELETE FROM game_settings WHERE community_id=?`).run(cid);
    db.db.prepare(`DELETE FROM game_sessions WHERE community_id=?`).run(cid);
  });

  it("NOT NULL law: state_json and value reject NULL", () => {
    const cid = communityKey("928-not-null");
    assert.throws(
      () =>
        db.db
          .prepare(`INSERT INTO game_sessions (community_id, game_key, state_json, updated_at) VALUES (?, 'wordle', NULL, 1)`)
          .run(cid),
      /NOT NULL constraint failed: game_sessions\.state_json/,
    );
    assert.throws(
      () =>
        db.db
          .prepare(`INSERT INTO game_records (community_id, game_key, kind, achieved_at) VALUES (?, 'counting', 'streak', 1)`)
          .run(cid),
      /NOT NULL constraint failed: game_records\.value/,
    );
  });

  it("FK posture: rows never exist unscoped (034 law, all three tables)", () => {
    const orphan = 999_999;
    assert.equal(db.db.prepare(`SELECT id FROM communities WHERE id=?`).get(orphan), undefined);
    assert.throws(
      () =>
        db.db
          .prepare(`INSERT INTO game_settings (community_id, game_key, updated_at) VALUES (?, 'counting', 1)`)
          .run(orphan),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(
      () =>
        db.db
          .prepare(`INSERT INTO game_sessions (community_id, game_key, state_json, updated_at) VALUES (?, 'wordle', '{}', 1)`)
          .run(orphan),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(
      () =>
        db.db
          .prepare(`INSERT INTO game_records (community_id, game_key, kind, value, achieved_at) VALUES (?, 'counting', 'streak', 1, 1)`)
          .run(orphan),
      /FOREIGN KEY constraint failed/,
    );
  });

  it("epic posture: NO CASCADE — a community owning game rows cannot vanish implicitly", () => {
    const cid = communityKey("928-no-cascade");
    db.upsertGameSetting(cid, "counting", { enabled: true });
    db.saveGameSession(cid, "counting", "{}");
    db.recordGameScore(cid, "counting", { kind: "streak", value: 7 });

    // The epic schema quotes plain REFERENCES — no CASCADE: deleting the
    // parent with children alive is REFUSED (admin cleanup is explicit).
    assert.throws(
      () => db.db.prepare(`DELETE FROM communities WHERE id=?`).run(cid),
      /FOREIGN KEY constraint failed/,
    );

    // Explicit child-first cleanup succeeds (documents the escape hatch).
    for (const t of ["game_settings", "game_sessions", "game_records"]) {
      db.db.prepare(`DELETE FROM ${t} WHERE community_id=?`).run(cid);
    }
    db.db.prepare(`DELETE FROM communities WHERE id=?`).run(cid);
  });

  it("up() is replay-idempotent, direct and through full runMigrations()", () => {
    const cid = communityKey("928-replay");
    db.upsertGameSetting(cid, "counting", { enabled: true, channel_id: "42" });

    const helpers = { tableExists };
    assert.doesNotThrow(() => up(db.db, helpers));
    assert.doesNotThrow(() => up(db.db, helpers));
    assert.doesNotThrow(() => runMigrations());

    const row = db.getGameSetting(cid, "counting");
    assert.equal(row.enabled, 1, "replay never rewrites or wipes config");
    assert.equal(row.channel_id, "42");
  });

  it("boot guard: refuses to run before migration 034 (fresh DB, no communities)", () => {
    const { createTempDbPath } = require("./helpers/env");
    const BetterSqlite3 = require("better-sqlite3");
    const { tmpDir, dbPath, cleanup: clean2 } = createTempDbPath();
    void tmpDir;
    const fresh = new BetterSqlite3(dbPath);
    try {
      const localTableExists = (name) =>
        !!fresh.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(name);
      assert.throws(
        () => up(fresh, { tableExists: localTableExists }),
        /083_games: the 'communities' table is missing — migration 034_communities must run first/,
      );
    } finally {
      fresh.close();
      clean2();
    }
  });
});
