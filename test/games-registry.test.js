/**
 * Games registry unit tests (#928): the catalogue law phase 1 ships on.
 * Fixtures register through the PRODUCTION entry point (registerGame), and
 * routing runs against a FAKE db (no SQLite in this file's hot path — the
 * service tests cover the persisted half). Phase 1's "ships dark" guarantee
 * is pinned too: with zero registrations, routing short-circuits BEFORE any
 * DB call (the fake would throw on contact).
 */
const { describe, it, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// CONTRACT: loadDb() above every src/ require (registry is DB-free at load,
// but the shared convention keeps the process off the root xpbot.sqlite).
const { loadDb } = require("./helpers/env");
const { cleanup } = loadDb();
after(cleanup);

const {
  registerGame,
  getGame,
  listGames,
  hasAnyGames,
  resolveGameForChannel,
  clearGamesForTests,
} = require("../src/features/games/registry");

beforeEach(() => clearGamesForTests());

const DEFINITION = {
  key: "counting",
  title: "Counting",
  summary: "Chain the numbers without stepping on each other.",
};

describe("games registry", () => {
  it("registers a valid definition and hands back a frozen entry", () => {
    const entry = registerGame(DEFINITION);
    assert.equal(entry.key, "counting");
    assert.equal(entry.title, "Counting");
    assert.equal(entry.onMessageCreate, null, "absent hooks normalize to null");
    assert.ok(Object.isFrozen(entry), "registrations are immutable");
    assert.equal(getGame("counting"), entry);
    assert.equal(getGame("word-chain"), null);
  });

  it("accepts optional hooks, rejects non-functions", () => {
    assert.doesNotThrow(() =>
      registerGame({ ...DEFINITION, onMessageCreate: () => {}, onRefreshTick: () => {}, validateSettings: () => {} }),
    );
    assert.throws(
      () => registerGame({ ...DEFINITION, onMessageCreate: "not-a-function" }),
      /onMessageCreate must be a function/,
    );
    assert.throws(
      () => registerGame({ ...DEFINITION, validateSettings: 42 }),
      /validateSettings must be a function/,
    );
  });

  it("rejects malformed definitions (key vocabulary, title, summary)", () => {
    assert.throws(() => registerGame(null), /definition object required/);
    for (const bad of ["", "  ", "Counting", "count_two", "-lead", "x".repeat(33), null]) {
      assert.throws(
        () => registerGame({ ...DEFINITION, key: bad }),
        /invalid game key/,
        `key ${JSON.stringify(bad)} refused`,
      );
    }
    assert.throws(() => registerGame({ ...DEFINITION, title: "  " }), /title must be a non-empty string/);
    assert.throws(() => registerGame({ ...DEFINITION, summary: "" }), /summary must be a non-empty string/);
  });

  it("duplicate keys REFUSE (load.js A2-10 shadow law)", () => {
    registerGame(DEFINITION);
    assert.throws(
      () => registerGame({ ...DEFINITION, title: "Other" }),
      /already registered — refusing to silently shadow/,
    );
  });

  it("listGames is key-sorted and stable for display", () => {
    registerGame(DEFINITION);
    registerGame({ key: "word-chain", title: "Word Chain", summary: "Slang on." });
    registerGame({ key: "coop-wordle", title: "Co-op Wordle", summary: "Six letters." });
    assert.deepEqual(
      listGames().map((g) => g.key),
      ["coop-wordle", "counting", "word-chain"],
    );
    assert.equal(hasAnyGames(), true);
  });

  it("empty registry (phase 1 DARK state): routing never touches the DB", () => {
    assert.equal(hasAnyGames(), false);
    const boomDb = {
      getGameSettings() {
        throw new Error("routing MUST short-circuit on the empty registry");
      },
    };
    assert.equal(resolveGameForChannel(1, "42", { db: boomDb }), null);
  });

  describe("channel routing", () => {
    const db = (rows) => ({ getGameSettings: (cid) => rows.filter((r) => r.community_id === cid) });

    it("resolves the enabled owner and skips disabled / foreign-channel rows", () => {
      registerGame(DEFINITION);
      registerGame({ key: "word-chain", title: "Word Chain", summary: "Slang on." });
      const fake = db([
        { community_id: 7, game_key: "counting", enabled: 1, channel_id: "42" },
        { community_id: 7, game_key: "word-chain", enabled: 0, channel_id: "43" },
      ]);
      const hit = resolveGameForChannel(7, "42", { db: fake });
      assert.equal(hit.game.key, "counting");
      assert.equal(hit.setting.channel_id, "42");
      assert.equal(resolveGameForChannel(7, "43", { db: fake }), null, "disabled never owns a channel");
      assert.equal(resolveGameForChannel(7, "99", { db: fake }), null, "unowned channel passes through");
      assert.equal(resolveGameForChannel(8, "42", { db: fake }), null, "config is community-scoped");
    });

    it("tolerates stale rows for keys retired from the registry", () => {
      registerGame(DEFINITION);
      const fake = db([
        { community_id: 7, game_key: "retired-game", enabled: 1, channel_id: "77" },
        { community_id: 7, game_key: "counting", enabled: 1, channel_id: "42" },
      ]);
      assert.equal(resolveGameForChannel(7, "77", { db: fake }), null, "ghost row is skipped, not fatal");
      assert.equal(resolveGameForChannel(7, "42", { db: fake }).game.key, "counting");
    });

    it("blank channel id resolves nothing (never matches a NULL row)", () => {
      registerGame(DEFINITION);
      const fake = db([{ community_id: 7, game_key: "counting", enabled: 1, channel_id: null }]);
      assert.equal(resolveGameForChannel(7, "", { db: fake }), null);
      assert.equal(resolveGameForChannel(7, null, { db: fake }), null);
    });
  });
});
