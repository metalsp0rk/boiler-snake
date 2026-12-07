/**
 * Games service unit tests (#928): the config-write law over REAL SQLite
 * (loadDb temp DB) with FIXTURE games in the registry. Pins — unknown keys
 * refused against the registry vocabulary (with the known-keys list, and the
 * honest "no games are registered yet" dark copy), the { ok:false, error }
 * contract (D11 — no throws past the boundary), previous_* snapshots for the
 * audit trail, and the #393 read law (listing settings writes NOTHING).
 */
const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// CONTRACT: loadDb() above every src/ require.
const { loadDb, communityKey } = require("./helpers/env");
const { api: db, cleanup } = loadDb();
after(cleanup);

const registry = require("../src/features/games/registry");
const service = require("../src/features/games/service");

const { registerGame, clearGamesForTests } = registry;

let cid;

before(() => {
  cid = communityKey("928-service");
});

beforeEach(() => {
  clearGamesForTests();
  db.db.prepare(`DELETE FROM game_settings`).run();
  db.db.prepare(`DELETE FROM game_records`).run();
});

describe("games service (config writes, real DB)", () => {
  it("unknown game_key → { ok:false, error } naming the known keys", () => {
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    const res = service.setGameEnabled(cid, "ghost", true);
    assert.equal(res.ok, false);
    assert.match(res.error, /Unknown game "ghost"/);
    assert.match(res.error, /registered games: counting/);
    assert.equal(
      db.db.prepare(`SELECT COUNT(*) AS n FROM game_settings`).get().n,
      0,
      "refused key never lands a row",
    );
  });

  it("dark registry: refusal says no games are registered yet", () => {
    const res = service.setGameChannel(cid, "counting", "42");
    assert.equal(res.ok, false);
    assert.match(res.error, /no games are registered yet/);
  });

  it("enable materializes the row with previous_* from the defaulted view", () => {
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    const res = service.setGameEnabled(cid, "counting", true);
    assert.equal(res.ok, true);
    assert.equal(res.setting.enabled, 1);
    assert.deepEqual(res.previous, { enabled: 0, channel_id: null });
    const stored = db.db
      .prepare(`SELECT * FROM game_settings WHERE community_id=? AND game_key='counting'`)
      .get(cid);
    assert.equal(stored.enabled, 1, "row materialized by the WRITE (never the read)");
    assert.ok(Number.isSafeInteger(stored.updated_at) && stored.updated_at > 0);
  });

  it("disable reports previous_enabled=1 and keeps the channel", () => {
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    service.setGameEnabled(cid, "counting", true);
    service.setGameChannel(cid, "counting", "42");
    const res = service.setGameEnabled(cid, "counting", false);
    assert.equal(res.ok, true);
    assert.equal(res.previous.enabled, 1);
    assert.equal(res.setting.enabled, 0);
    assert.equal(res.setting.channel_id, "42", "toggling never drops the channel");
  });

  it("channel set then clear round-trips previous_channel_id", () => {
    registerGame({ key: "word-chain", title: "Word Chain", summary: "Slang on." });
    const set = service.setGameChannel(cid, "word-chain", "55");
    assert.equal(set.ok, true);
    assert.deepEqual(set.previous, { enabled: 0, channel_id: null });
    assert.equal(set.setting.channel_id, "55");

    const clear = service.setGameChannel(cid, "word-chain", null);
    assert.equal(clear.setting.channel_id, null, "omitted channel CLEARS (issue spec)");
    assert.deepEqual(clear.previous, { enabled: 0, channel_id: "55" });
  });

  it("listGameStates: registered games (sorted) + best-per-kind records", () => {
    registerGame({ key: "word-chain", title: "Word Chain", summary: "Slang on." });
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    db.recordGameScore(cid, "counting", { kind: "streak", value: 12 });
    db.recordGameScore(cid, "counting", { kind: "streak", value: 21 });
    db.recordGameScore(cid, "counting", { kind: "mistakes", value: 2 });

    const res = service.listGameStates(cid);
    assert.equal(res.ok, true);
    assert.deepEqual(
      res.games.map((g) => g.game.key),
      ["counting", "word-chain"],
    );
    const counting = res.games[0];
    assert.equal(counting.setting.defaulted, true, "never-configured reads the defaulted-off row");
    assert.deepEqual(
      counting.records.map((r) => `${r.kind}:${r.value}`),
      ["mistakes:2", "streak:21"],
      "best per kind, kind-sorted",
    );
    assert.deepEqual(res.games[1].records, [], "no records = empty list");
  });

  it("shared-channel tiebreak: the key-sorted row wins deterministically (review #7)", () => {
    registerGame({ key: "word-chain", title: "Word Chain", summary: "Slang on." });
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    // Write the LATER key first: only the SQL ORDER BY game_key (BINARY)
    // can then put counting first — dropping it flips this assertion.
    service.setGameChannel(cid, "word-chain", "66");
    service.setGameEnabled(cid, "word-chain", true);
    service.setGameChannel(cid, "counting", "66");
    service.setGameEnabled(cid, "counting", true);

    assert.deepEqual(
      db.getGameSettings(cid).map((r) => r.game_key),
      ["counting", "word-chain"],
      "getGameSettings is key-sorted (the routing tiebreak depends on it)",
    );
    const hit = registry.resolveGameForChannel(cid, "66", { db });
    assert.equal(hit.game.key, "counting", "first key-sorted enabled owner wins");
  });

  it("#393 read law: listGameStates on fresh communities writes NOTHING", () => {
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    const before = db.db.prepare(`SELECT COUNT(*) AS n FROM game_settings`).get().n;
    const res = service.listGameStates(communityKey("928-read-only"));
    assert.equal(res.ok, true);
    const after = db.db.prepare(`SELECT COUNT(*) AS n FROM game_settings`).get().n;
    assert.equal(after, before, "hot reads never materialize rows");
  });

  it("repository throws surface as { ok:false, error } (never past the boundary)", () => {
    registerGame({ key: "counting", title: "Counting", summary: "Count up." });
    const orphan = 999_999;
    const res = service.setGameEnabled(orphan, "counting", true);
    assert.equal(res.ok, false);
    assert.match(res.error, /FOREIGN KEY constraint failed/, "unscoped write refused with the cause");
  });
});
