const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");

const { loadDb, communityKey } = require("./helpers/env");

describe("db layer", () => {
  let api;
  let dbPath;
  let cleanup;

  before(() => {
    // Contract: loadDb() must run before any other `src/` require in this
    // file — it points DB_PATH at a fresh temp SQLite file, resets the src
    // require cache and only then loads src/db, so nothing ever opens the
    // project-root xpbot.sqlite (racy across parallel `node --test` files).
    ({ api, dbPath, cleanup } = loadDb());
  });

  // Closes the tracked DB handles and removes the temp dir (idempotent,
  // never throws).
  after(() => cleanup?.());

  it("opens DB and runs migrations (users table exists)", () => {
    const row = api.db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='users'`)
      .get();
    assert.ok(row);
    assert.ok(fs.existsSync(dbPath));
  });

  it("youtube_channels has composite primary key (community_id, id)", () => {
    const pk = api.db
      .prepare(`PRAGMA table_info(youtube_channels)`)
      .all()
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    assert.deepEqual(pk, ["community_id", "id"]);
  });

  it("addXp / getXp / topUsers round-trip", () => {
    const guildId = communityKey("g-test");
    const userId = "u-test";
    const xp = api.addXp(guildId, userId, 150);
    assert.equal(xp, 150);
    assert.equal(api.getXp(guildId, userId), 150);
    const top = api.topUsers(guildId, 5);
    assert.equal(top[0].user_id, userId);
    assert.equal(top[0].xp, 150);
  });

  it("getGuildSettings returns defaults and accepts patch", () => {
    const guildId = communityKey("g-settings");
    const s = api.getGuildSettings(guildId);
    assert.equal(s.msg_xp, 5);
    const updated = api.updateGuildSettings(guildId, { msg_xp: 10 });
    assert.equal(updated.msg_xp, 10);
  });

  it("#393 (DB-1): reading settings NEVER bumps updated_at — it is a change stamp again", () => {
    const guildId = communityKey("g-settings-nw");
    api.updateGuildSettings(guildId, { msg_xp: 7 });
    api.db
      .prepare(`UPDATE guild_settings SET updated_at = 1000 WHERE community_id=?`)
      .run(guildId);
    for (let i = 0; i < 5; i += 1) api.getGuildSettings(guildId);
    const row = api.db
      .prepare(`SELECT updated_at, msg_xp FROM guild_settings WHERE community_id=?`)
      .get(guildId);
    assert.equal(
      row.updated_at,
      1000,
      "reads must not refresh updated_at (pre-#393 every read made the config look just-edited)",
    );
    assert.equal(row.msg_xp, 7);
  });

  it("#393 (DB-1): repeated reads on an existing row execute ZERO write statements", () => {
    const guildId = communityKey("g-settings-zc");
    api.getGuildSettings(guildId); // materialize once — after this the hot path is pure read
    // Instrument the connection: better-sqlite3 flags every non-reader
    // statement (stmt.reader === false), so any write on the read path
    // is caught red-handed, not counted via side effects.
    const realPrepare = api.db.prepare.bind(api.db);
    const writes = [];
    api.db.prepare = (sql) => {
      const stmt = realPrepare(sql);
      if (stmt.reader === false) writes.push(String(sql).replace(/\s+/g, " ").slice(0, 80));
      return stmt;
    };
    try {
      for (let i = 0; i < 10; i += 1) api.getGuildSettings(guildId);
    } finally {
      api.db.prepare = realPrepare;
    }
    assert.deepEqual(
      writes,
      [],
      "the per-message read must not write (pre-#393 it was INSERT…DO UPDATE per call — WAL contention with the XP writer)",
    );
    const updated = api.updateGuildSettings(guildId, { msg_xp: 11 });
    assert.equal(updated.msg_xp, 11, "real writes still write");
  });

  it("#393 (DB-1): updateGuildSettings still stamps updated_at (the signal stays alive)", () => {
    const guildId = communityKey("g-settings-stamp");
    api.getGuildSettings(guildId);
    api.db
      .prepare(`UPDATE guild_settings SET updated_at = 1000 WHERE community_id=?`)
      .run(guildId);
    api.updateGuildSettings(guildId, { msg_xp: 12 });
    assert.ok(
      api.db
        .prepare(`SELECT updated_at FROM guild_settings WHERE community_id=?`)
        .get(guildId).updated_at > 1000,
      "a real config write must remain visible as an update",
    );
  });

  it("re-running migrations is safe (idempotent)", () => {
    const { runMigrations } = require("../src/db/migrate");
    api.db.pragma("user_version = 0"); // #202 guard: force the FULL replay, not the fast-skip
    assert.doesNotThrow(() => runMigrations());
    assert.equal(
      Number(api.db.pragma("user_version", { simple: true })),
      require("../src/db/migrate").LATEST_VERSION,
      "full replay must stamp the current registry version",
    );
  });

  describe("gork settings (migration 021 + clamps)", () => {
    before(() => {
      // 021 is not yet in the migrate.js registry; apply it directly so the
      // gork columns exist for this suite. addColumnIfMissing is idempotent,
      // so this stays a no-op once 021 is registered.
      const { addColumnIfMissing } = require("../src/db/connection");
      require("../src/db/migrations/021_gork").up(api.db, { addColumnIfMissing });
    });

    it("migration 021 adds the 5 gork columns to guild_settings", () => {
      const cols = new Set(
        api.db.prepare(`PRAGMA table_info(guild_settings)`).all().map((c) => c.name)
      );
      for (const name of [
        "gork_keyword",
        "gork_context_window",
        "gork_extra_rules",
        "gork_search_enabled",
        "gork_cooldown_sec",
      ]) {
        assert.ok(cols.has(name), `missing column: ${name}`);
      }
    });

    it("fresh guild row gets the gork column defaults", () => {
      const s = api.getGuildSettings(communityKey("g-gork-fresh"));
      assert.equal(s.gork_keyword, "@gork");
      assert.equal(s.gork_context_window, 10);
      assert.equal(s.gork_extra_rules, "");
      assert.equal(s.gork_search_enabled, 1);
      assert.equal(s.gork_cooldown_sec, 180);
    });

    it("gork_context_window clamps to 1-50 (invalid -> 10)", () => {
      const g = communityKey("g-gork-window");
      const expectWindow = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_context_window: value });
        assert.equal(s.gork_context_window, expected, `window ${value} -> ${expected}`);
      };
      expectWindow(0, 1);
      expectWindow(1, 1);
      expectWindow(25, 25);
      expectWindow(50, 50);
      expectWindow(51, 50);
      expectWindow(2.9, 2);
      expectWindow("abc", 10);
      expectWindow(null, 10);
    });

    it("gork_cooldown_sec clamps to 0-3600 (invalid -> 180)", () => {
      const g = communityKey("g-gork-cooldown");
      const expectCooldown = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_cooldown_sec: value });
        assert.equal(s.gork_cooldown_sec, expected, `cooldown ${value} -> ${expected}`);
      };
      expectCooldown(-5, 0);
      expectCooldown(0, 0);
      expectCooldown(180, 180);
      expectCooldown(3600, 3600);
      expectCooldown(3601, 3600);
      expectCooldown(90.5, 90);
      expectCooldown("soon", 180);
      expectCooldown(null, 180);
    });

    // #429 (audit XE-2): the XP cooldown windows backed unbounded admin
    // config while the award-dedupe maps swept at 6h — msgcooldown 86400
    // silently BEHAVED as 6h (entry evicted mid-window → double award).
    // The write path now clamps at the shared config max; the sweep
    // constant (core/cooldowns) is defined past it on purpose.
    it("msg_cooldown_sec clamps to 0-86400 (invalid -> 20) (#429)", () => {
      const g = communityKey("g-xp-msg-cooldown");
      const expectCd = (value, expected) => {
        const s = api.updateGuildSettings(g, { msg_cooldown_sec: value });
        assert.equal(s.msg_cooldown_sec, expected, `msgcooldown ${value} -> ${expected}`);
      };
      expectCd(-1, 0);
      expectCd(20, 20);
      expectCd(86_400, 86_400);
      expectCd(86_401, 86_400);
      expectCd(99_999_999, 86_400);
      expectCd("abc", 20);
    });

    it("reaction_cooldown_sec clamps to 0-86400 (invalid -> 10) (#429)", () => {
      const g = communityKey("g-xp-reaction-cooldown");
      const expectCd = (value, expected) => {
        const s = api.updateGuildSettings(g, { reaction_cooldown_sec: value });
        assert.equal(s.reaction_cooldown_sec, expected, `reactioncooldown ${value} -> ${expected}`);
      };
      expectCd(-1, 0);
      expectCd(10, 10);
      expectCd(100_000, 86_400);
      expectCd(null, 10);
    });

    it("gork_extra_rules is truncated at 500 chars", () => {
      const g = communityKey("g-gork-rules");
      const exact = api.updateGuildSettings(g, { gork_extra_rules: "r".repeat(500) });
      assert.equal(exact.gork_extra_rules, "r".repeat(500));
      const long = api.updateGuildSettings(g, {
        gork_extra_rules: "a".repeat(300) + "b".repeat(300),
      });
      assert.equal(long.gork_extra_rules, "a".repeat(300) + "b".repeat(200));
      const short = api.updateGuildSettings(g, { gork_extra_rules: "be nice" });
      assert.equal(short.gork_extra_rules, "be nice");
    });

    it("gork_keyword: empty/whitespace clears to NULL (disabled)", () => {
      const g = communityKey("g-gork-keyword-clear");
      const set = api.updateGuildSettings(g, { gork_keyword: "@gork" });
      assert.equal(set.gork_keyword, "@gork");
      const emptied = api.updateGuildSettings(g, { gork_keyword: "" });
      assert.equal(emptied.gork_keyword, null);
      const blanked = api.updateGuildSettings(g, { gork_keyword: "   " });
      assert.equal(blanked.gork_keyword, null);
      const nulled = api.updateGuildSettings(g, { gork_keyword: null });
      assert.equal(nulled.gork_keyword, null);
    });

    it("gork_keyword stores trimmed 1-50 char keywords; over-length keeps prior value", () => {
      const g = communityKey("g-gork-keyword");
      const kw50 = "k".repeat(50);
      const s50 = api.updateGuildSettings(g, { gork_keyword: kw50 });
      assert.equal(s50.gork_keyword, kw50);
      const trimmed = api.updateGuildSettings(g, { gork_keyword: " @gork2 " });
      assert.equal(trimmed.gork_keyword, "@gork2");
      const rejected = api.updateGuildSettings(g, { gork_keyword: "k".repeat(51) });
      assert.equal(rejected.gork_keyword, "@gork2");
      const single = api.updateGuildSettings(g, { gork_keyword: "?" });
      assert.equal(single.gork_keyword, "?");
    });

    it("gork_search_enabled coerces to 0/1", () => {
      const g = communityKey("g-gork-search");
      const expectSearch = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_search_enabled: value });
        assert.equal(s.gork_search_enabled, expected, `search ${value} -> ${expected}`);
      };
      expectSearch(1, 1);
      expectSearch(0, 0);
      expectSearch("on", 1);
      expectSearch("off", 0);
      expectSearch("1", 1);
      expectSearch("0", 0);
      expectSearch(true, 1);
      expectSearch(false, 0);
    });

    // Issue #174 (role-mention trigger): storage contract of gork_role_id.
    it("gork_role_id: NULL default, trimmed store, blank/null clear, over-length keeps prior", () => {
      const g = communityKey("g-gork-role");
      const fresh = api.getGuildSettings(g);
      assert.ok("gork_role_id" in fresh, "column exists after migrations");
      assert.equal(fresh.gork_role_id, null, "NULL = role path not configured");

      const set = api.updateGuildSettings(g, { gork_role_id: " 412345678901234567 " });
      assert.equal(set.gork_role_id, "412345678901234567", "trimmed on store");

      assert.equal(api.updateGuildSettings(g, { gork_role_id: "  " }).gork_role_id, null, "blank clears");
      const prior = api.updateGuildSettings(g, { gork_role_id: "412345678901234567" });
      assert.equal(prior.gork_role_id, "412345678901234567");
      const rejected = api.updateGuildSettings(g, { gork_role_id: "r".repeat(65) });
      assert.equal(rejected.gork_role_id, "412345678901234567", "over-length rejected — prior kept");
      const cleared = api.updateGuildSettings(g, { gork_role_id: null });
      assert.equal(cleared.gork_role_id, null, "explicit null clears");
    });

    it("all five gork keys round-trip in one patch", () => {
      const g = communityKey("g-gork-roundtrip");
      const s = api.updateGuildSettings(g, {
        gork_keyword: "@gork",
        gork_context_window: 20,
        gork_extra_rules: "keep it short",
        gork_search_enabled: 0,
        gork_cooldown_sec: 60,
      });
      assert.equal(s.gork_keyword, "@gork");
      assert.equal(s.gork_context_window, 20);
      assert.equal(s.gork_extra_rules, "keep it short");
      assert.equal(s.gork_search_enabled, 0);
      assert.equal(s.gork_cooldown_sec, 60);
    });
  });

  describe("gork access control (migration 022 + blocks repo)", () => {
    it("migration 022 is registered and adds gork_enabled + gork_user_blocks", () => {
      const { migrations } = require("../src/db/migrate");
      assert.ok(
        migrations.some((m) => m.id === "022_gork_access"),
        "022_gork_access must be registered in migrate.js"
      );
      const cols = api.db
        .prepare(`PRAGMA table_info(guild_settings)`)
        .all()
        .map((c) => c.name);
      assert.ok(cols.includes("gork_enabled"));
      const table = api.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='gork_user_blocks'`
        )
        .get();
      assert.ok(table, "gork_user_blocks table must exist");
    });

    it("re-running all migrations (incl. 022) stays safe", () => {
      const { runMigrations } = require("../src/db/migrate");
      api.db.pragma("user_version = 0"); // #202 guard: force the FULL replay
      assert.doesNotThrow(() => runMigrations());
    });

    it("fresh guild row defaults gork_enabled to 1", () => {
      const s = api.getGuildSettings(communityKey("g-gork-enabled-fresh"));
      assert.equal(s.gork_enabled, 1);
    });

    it("gork_enabled coerces to 0/1 and round-trips", () => {
      const g = communityKey("g-gork-enabled");
      const expectEnabled = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_enabled: value });
        assert.equal(s.gork_enabled, expected, `gork_enabled ${value} -> ${expected}`);
      };
      expectEnabled(1, 1);
      expectEnabled(0, 0);
      expectEnabled("on", 1);
      expectEnabled("off", 0);
      expectEnabled(true, 1);
      expectEnabled(false, 0);
      const s = api.getGuildSettings(g);
      assert.equal(s.gork_enabled, 0, "value must persist across reads");
    });

    it("adding a block preserves keyword and other settings", () => {
      const g = communityKey("g-gork-enable-preserves");
      api.updateGuildSettings(g, { gork_keyword: "@ask", gork_cooldown_sec: 45 });
      api.updateGuildSettings(g, { gork_enabled: 0 });
      const s = api.getGuildSettings(g);
      assert.equal(s.gork_enabled, 0);
      assert.equal(s.gork_keyword, "@ask", "disable must preserve the keyword");
      assert.equal(s.gork_cooldown_sec, 45, "disable must preserve the cooldown");
    });

    it("addGorkBlock / isGorkBlocked / listGorkBlocks / removeGorkBlock round-trip", () => {
      const g = communityKey("g-gork-blocks");
      const other = communityKey("g-gork-blocks-other");
      assert.equal(api.isGorkBlocked(g, "u1"), false);

      api.addGorkBlock(g, "u1", "staff-1");
      api.addGorkBlock(g, "u2", null);
      assert.equal(api.isGorkBlocked(g, "u1"), true);
      assert.equal(api.isGorkBlocked(other, "u1"), false, "blocks are per-guild");

      api.addGorkBlock(g, "u1", "staff-X"); // idempotent re-add keeps first row
      const rows = api.listGorkBlocks(g);
      assert.equal(rows.length, 2);
      const u1 = rows.find((r) => r.user_id === "u1");
      assert.equal(u1.created_by, "staff-1", "re-add must not clobber the audit fields");
      assert.ok(Number.isInteger(u1.created_at));

      assert.equal(api.removeGorkBlock(g, "u1"), true);
      assert.equal(api.removeGorkBlock(g, "u1"), false, "second remove is a no-op");
      assert.equal(api.isGorkBlocked(g, "u1"), false);
      assert.equal(api.listGorkBlocks(other).length, 0);
    });

    it("isGorkBlocked rejects a missing community id (PR 2 programmer-error contract)", () => {
      // Post-034: a missing/invalid community id is a programmer error and
      // throws (assertCommunityId); a missing USER id still degrades to false.
      assert.throws(
        () => api.isGorkBlocked(null, "u1"),
        /community id required, got object/
      );
      assert.equal(
        api.isGorkBlocked(communityKey("g-gork-blocks"), ""),
        false,
        "missing user id still degrades to false"
      );
    });
  });

  describe("gork memory settings (migration 023 + clamps)", () => {
    before(() => {
      // Mirror the 021 pattern above: apply 023.up directly so the memory
      // columns exist for this suite. 023 is registered in migrate.js too,
      // and every statement is idempotent, so this is a no-op there.
      const { addColumnIfMissing } = require("../src/db/connection");
      require("../src/db/migrations/023_gork_memory").up(api.db, { addColumnIfMissing });
    });

    it("023_gork_memory is registered and adds the table, index and columns", () => {
      const { migrations } = require("../src/db/migrate");
      assert.ok(
        migrations.some((m) => m.id === "023_gork_memory"),
        "023_gork_memory must be registered in migrate.js"
      );
      const cols = new Set(
        api.db.prepare(`PRAGMA table_info(guild_settings)`).all().map((c) => c.name)
      );
      assert.ok(cols.has("gork_memory_enabled"), "missing column: gork_memory_enabled");
      assert.ok(cols.has("gork_memory_chars"), "missing column: gork_memory_chars");
      const table = api.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='gork_memories'`
        )
        .get();
      assert.ok(table, "gork_memories table must exist");
      const index = api.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='index' AND name='idx_gork_memories_subject'`
        )
        .get();
      assert.ok(index, "idx_gork_memories_subject must exist");
    });

    it("fresh guild row defaults the memory keys to 0 / 12000", () => {
      const s = api.getGuildSettings(communityKey("g-gork-mem-fresh"));
      assert.equal(s.gork_memory_enabled, 0, "memory is default-OFF");
      assert.equal(s.gork_memory_chars, 12000);
    });

    it("gork_memory_enabled coerces to 0/1 and persists", () => {
      const g = communityKey("g-gork-mem-enabled");
      const expectEnabled = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_memory_enabled: value });
        assert.equal(
          s.gork_memory_enabled,
          expected,
          `gork_memory_enabled ${value} -> ${expected}`
        );
      };
      expectEnabled(1, 1);
      expectEnabled(0, 0);
      expectEnabled("on", 1);
      expectEnabled("off", 0);
      expectEnabled(true, 1);
      expectEnabled(false, 0);
      const s = api.getGuildSettings(g);
      assert.equal(s.gork_memory_enabled, 0, "value must persist across reads");
    });

    it("gork_memory_chars clamps 0-64000 with 0 VALID (garbage -> 12000)", () => {
      const g = communityKey("g-gork-mem-chars");
      const expectChars = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_memory_chars: value });
        assert.equal(s.gork_memory_chars, expected, `gork_memory_chars ${value} -> ${expected}`);
      };
      expectChars(5000, 5000);
      expectChars(0, 0); // 0 is VALID here: unlimited budget — never default-ify it
      expectChars(100000, 64000);
      expectChars(-5, 12000);
      expectChars("abc", 12000);
      expectChars(null, 12000);
    });

    it("memory keys round-trip alongside the other gork settings", () => {
      const g = communityKey("g-gork-mem-roundtrip");
      const s = api.updateGuildSettings(g, {
        gork_memory_enabled: 1,
        gork_memory_chars: 4000,
        gork_enabled: 1,
        gork_keyword: "@gork",
      });
      assert.equal(s.gork_memory_enabled, 1);
      assert.equal(s.gork_memory_chars, 4000);
      assert.equal(s.gork_enabled, 1);
      assert.equal(s.gork_keyword, "@gork");
    });
  });

  describe("gork summarize input token budget (migration 033)", () => {
    it("033_gork_summarize_input_tokens is registered and adds the column", () => {
      const { migrations } = require("../src/db/migrate");
      assert.ok(
        migrations.some((m) => m.id === "033_gork_summarize_input_tokens"),
        "033_gork_summarize_input_tokens must be registered in migrate.js"
      );
      const cols = new Set(
        api.db.prepare(`PRAGMA table_info(guild_settings)`).all().map((c) => c.name)
      );
      assert.ok(
        cols.has("gork_summarize_input_tokens"),
        "missing column: gork_summarize_input_tokens"
      );
    });

    it("fresh guild row defaults gork_summarize_input_tokens to 80000", () => {
      const s = api.getGuildSettings(communityKey("g-gork-sumtok-fresh"));
      assert.equal(s.gork_summarize_input_tokens, 80000);
    });

    it("gork_summarize_input_tokens clamps to 8000-200000 (garbage -> 80000)", () => {
      const g = communityKey("g-gork-sumtok");
      const expectTokens = (value, expected) => {
        const s = api.updateGuildSettings(g, { gork_summarize_input_tokens: value });
        assert.equal(
          s.gork_summarize_input_tokens,
          expected,
          `gork_summarize_input_tokens ${value} -> ${expected}`
        );
      };
      expectTokens(80000, 80000);
      expectTokens(8000, 8000);
      expectTokens(120000, 120000);
      expectTokens(0, 8000);
      expectTokens(-100, 8000);
      expectTokens(200000, 200000);
      expectTokens(200001, 200000);
      expectTokens(999999, 200000);
      expectTokens(45000.9, 45000);
      expectTokens("abc", 80000);
      expectTokens(null, 80000);
      const s = api.getGuildSettings(g);
      assert.equal(s.gork_summarize_input_tokens, 80000, "value persists across reads");
    });
  });

  describe("staff_roles added_by (migration 024)", () => {
    it("024_staff_roles_added_by is registered and adds the nullable column", () => {
      const { migrations } = require("../src/db/migrate");
      assert.ok(
        migrations.some((m) => m.id === "024_staff_roles_added_by"),
        "024_staff_roles_added_by must be registered in migrate.js"
      );
      const col = api.db
        .prepare(`PRAGMA table_info(staff_roles)`)
        .all()
        .find((c) => c.name === "added_by");
      assert.ok(col, "added_by column must exist");
      assert.equal(col.type, "TEXT");
      assert.equal(col.notnull, 0, "added_by is nullable");
      assert.equal(col.dflt_value, null, "no default — old rows stay NULL");
    });

    it("re-running all migrations (incl. 024) stays safe", () => {
      const { runMigrations } = require("../src/db/migrate");
      api.db.pragma("user_version = 0"); // #202 guard: force the FULL replay
      assert.doesNotThrow(() => runMigrations());
    });

    it("rows written before the column existed read back as NULL", () => {
      // Simulate a legacy row: raw insert that predates added_by entirely.
      api.db
        .prepare(
          `INSERT INTO staff_roles (community_id, role_id, created_at) VALUES (?, ?, ?)`
        )
        .run(communityKey("g-addedby-legacy"), "role-legacy", Date.now());
      const row = api.db
        .prepare(
          `SELECT added_by FROM staff_roles WHERE community_id=? AND role_id=?`
        )
        .get(communityKey("g-addedby-legacy"), "role-legacy");
      assert.equal(row.added_by, null);
    });

    it("repo round-trip: add stores added_by; reads expose it; NULL stays NULL", () => {
      const g = communityKey("g-addedby-repo");
      api.addStaffRole(g, "role-1", "senior", "admin-1");
      assert.equal(api.getStaffRole(g, "role-1").added_by, "admin-1");
      assert.equal(
        api
          .listStaffRoles(g)
          .find((r) => r.role_id === "role-1").added_by,
        "admin-1"
      );
      assert.equal(
        api
          .listSeniorStaffRoles(g)
          .find((r) => r.role_id === "role-1").added_by,
        "admin-1"
      );

      // Caller without an actor (e.g. the honeypot exempt wrapper) → NULL.
      api.addStaffRole(g, "role-2", "junior");
      assert.equal(api.getStaffRole(g, "role-2").added_by, null);
    });

    it("re-add refreshes provenance with the actor; actorless re-add preserves it", () => {
      const g = communityKey("g-addedby-upsert");
      api.addStaffRole(g, "role-1", "senior", "admin-1");

      api.addStaffRole(g, "role-1", "junior", "admin-2"); // re-add with actor
      const updated = api.getStaffRole(g, "role-1");
      assert.equal(updated.level, "junior", "level still upserts");
      assert.equal(updated.added_by, "admin-2", "re-add records the acting admin");

      api.addStaffRole(g, "role-1", "senior"); // actorless re-add
      assert.equal(
        api.getStaffRole(g, "role-1").added_by,
        "admin-2",
        "actorless re-add must not clobber provenance"
      );

      api.addStaffRole(g, "role-legacy", "senior");
      api.addStaffRole(g, "role-legacy", "senior", "admin-3");
      assert.equal(
        api.getStaffRole(g, "role-legacy").added_by,
        "admin-3",
        "a known actor back-fills a legacy NULL row"
      );
    });
  });

  describe("ban lifecycle notice toggles (migration 074 + #772)", () => {
    it("074_ban_lifecycle is registered and lands ban_records with both belts", () => {
      const { migrations } = require("../src/db/migrate");
      assert.ok(
        migrations.some((m) => m.id === "074_ban_lifecycle"),
        "074_ban_lifecycle must be registered in migrate.js"
      );
      const table = api.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='ban_records'`
        )
        .get();
      assert.ok(table, "ban_records table must exist");
      for (const idx of ["uq_ban_records_number", "uq_ban_records_active"]) {
        assert.ok(
          api.db
            .prepare(
              `SELECT name FROM sqlite_master WHERE type='index' AND name=?`
            )
            .get(idx),
          `${idx} must exist (B-n allocation belt / one-active-ban belt)`
        );
      }
      const cols = new Set(
        api.db.prepare(`PRAGMA table_info(guild_settings)`).all().map((c) => c.name)
      );
      assert.ok(cols.has("ban_dm"), "missing column: ban_dm");
      assert.ok(cols.has("welcome_back_dm"), "missing column: welcome_back_dm");
    });

    it("fresh guild row defaults both notice toggles to 1 (default ON)", () => {
      const s = api.getGuildSettings(communityKey("g-ban-notify-fresh"));
      assert.equal(s.ban_dm, 1);
      assert.equal(s.welcome_back_dm, 1);
    });

    it("ban_dm / welcome_back_dm coerce to 0/1, persist, and preserve siblings", () => {
      const g = communityKey("g-ban-notify-toggle");
      api.updateGuildSettings(g, { warn_dm_members: 0 });
      const expectFlag = (key, value, expected) => {
        const s = api.updateGuildSettings(g, { [key]: value });
        assert.equal(s[key], expected, `${key} ${String(value)} -> ${expected}`);
      };
      expectFlag("ban_dm", 0, 0);
      expectFlag("ban_dm", "off", 0);
      expectFlag("ban_dm", false, 0);
      expectFlag("ban_dm", 1, 1);
      expectFlag("ban_dm", "on", 1);
      expectFlag("welcome_back_dm", "off", 0);
      expectFlag("welcome_back_dm", true, 1);
      api.updateGuildSettings(g, { ban_dm: 0 });
      const s = api.getGuildSettings(g);
      assert.equal(s.ban_dm, 0, "value must persist across reads");
      assert.equal(
        s.warn_dm_members,
        0,
        "ban toggles must not clobber the warn DM sibling"
      );
    });
  });

  describe("ban appeals intake toggle + repo facade (migration 075 + #773)", () => {
    it("075_ban_appeals is registered and lands ban_appeals with the cycle belt", () => {
      const { migrations } = require("../src/db/migrate");
      assert.ok(
        migrations.some((m) => m.id === "075_ban_appeals"),
        "075_ban_appeals must be registered in migrate.js"
      );
      const table = api.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='ban_appeals'`
        )
        .get();
      assert.ok(table, "ban_appeals table must exist");
      assert.ok(
        api.db
          .prepare(
            `SELECT name FROM sqlite_master WHERE type='index' AND name='uq_ban_appeals_ban_record'`
          )
          .get(),
        "uq_ban_appeals_ban_record must exist (one appeal per ban cycle)"
      );
      const cols = new Set(
        api.db.prepare(`PRAGMA table_info(guild_settings)`).all().map((c) => c.name)
      );
      assert.ok(cols.has("ban_appeals"), "missing column: ban_appeals");
    });

    it("fresh guild row defaults ban_appeals to 1 (intake default-ON)", () => {
      const s = api.getGuildSettings(communityKey("g-ban-appeals-fresh"));
      assert.equal(s.ban_appeals, 1);
    });

    it("ban_appeals coerces to 0/1, persists, and preserves siblings", () => {
      const g = communityKey("g-ban-appeals-toggle");
      api.updateGuildSettings(g, { ban_dm: 0 });
      const expectFlag = (value, expected) => {
        const s = api.updateGuildSettings(g, { ban_appeals: value });
        assert.equal(s.ban_appeals, expected, `ban_appeals ${String(value)} -> ${expected}`);
      };
      expectFlag(0, 0);
      expectFlag("off", 0);
      expectFlag(false, 0);
      expectFlag(1, 1);
      expectFlag("on", 1);
      const s = api.getGuildSettings(g);
      assert.equal(s.ban_appeals, 1, "value must persist across reads");
      assert.equal(
        s.ban_dm,
        0,
        "the appeals toggle must not clobber the ban-DM sibling"
      );
    });

    it("banAppeals facade exports are reachable via the loadDb()/src/db.js path", () => {
      for (const name of [
        "fileAppeal",
        "getAppealById",
        "getAppealByTicketChannel",
        "attachAppealTicketChannel",
        "openAppeal",
        "claimAppealOutcome",
        "closeAppealOnBanEnd",
        "saveAppealCursor",
        "loadAppealCursor",
        "setAppealFerryPaused",
      ]) {
        assert.equal(typeof api[name], "function", `${name} must be a facade function`);
      }
      assert.deepEqual(
        [...api.BAN_APPEAL_STATUSES],
        ["filed", "open", "granted", "denied", "closed"],
      );
      assert.ok(Object.isFrozen(api.BAN_APPEAL_STATUSES), "code-side vocabulary is frozen");
      assert.deepEqual([...api.APPEAL_OUTCOMES], ["granted", "denied", "closed"]);
      assert.deepEqual([...api.APPEAL_FERRY_DIRECTIONS], ["user", "ticket"]);
      assert.equal(api.MAX_APPEAL_STATEMENT, 4000);
      assert.equal(api.MAX_DENIAL_REASON, 1000);
    });
  });

  describe("games repositories round-trips (migration 083 + #928)", () => {
    it("facade exports are reachable via the loadDb()/src/db.js path", () => {
      for (const name of [
        "getGameSettings",
        "getGameSetting",
        "upsertGameSetting",
        "recordGameScore",
        "getBestGameRecord",
        "getBestGameRecords",
        "listGameRecords",
        "loadGameSession",
        "saveGameSession",
        "clearGameSession",
      ]) {
        assert.equal(typeof api[name], "function", `${name} must be a facade function`);
      }
    });

    it("getGameSetting reads a synthesized OFF row WITHOUT writing (#393 law)", () => {
      const c = communityKey("g-games-read");
      const rowsBefore = api.db.prepare(`SELECT COUNT(*) AS n FROM game_settings`).get().n;
      const setting = api.getGameSetting(c, "counting");
      assert.equal(setting.enabled, 0);
      assert.equal(setting.channel_id, null);
      assert.equal(setting.defaulted, true, "marker proves the row never existed");
      assert.equal(
        api.db.prepare(`SELECT COUNT(*) AS n FROM game_settings`).get().n,
        rowsBefore,
        "the hot read never takes the write lock",
      );
      assert.deepEqual(api.getGameSettings(c), [], "absent config = empty list");
    });

    it("upsertGameSetting creates, patches-what-is-given, and stamps updated_at", () => {
      const c = communityKey("g-games-upsert");
      const created = api.upsertGameSetting(c, "counting", { enabled: true, channel_id: "42" });
      assert.equal(created.enabled, 1);
      assert.equal(created.channel_id, "42");
      assert.ok(Number.isSafeInteger(created.updated_at) && created.updated_at > 0);

      // Merge: a patch of ONLY channel keeps enabled and refreshes nothing else.
      const patched = api.upsertGameSetting(c, "counting", { channel_id: "43" });
      assert.equal(patched.enabled, 1, "unlisted patch keys keep their stored value");
      assert.equal(patched.channel_id, "43");

      // Explicit clear + falsy coercion.
      assert.equal(api.upsertGameSetting(c, "counting", { channel_id: null }).channel_id, null);
      assert.equal(api.upsertGameSetting(c, "counting", { enabled: 0 }).enabled, 0);

      // Tri-state guard: empty-string channel is a PROGRAMMING error, never a stored "".
      assert.throws(
        () => api.upsertGameSetting(c, "counting", { channel_id: "   " }),
        /channel id required/,
      );
      assert.throws(
        () => api.upsertGameSetting(c, "counting", { bogus: 1 }),
        /unsupported patch key "bogus"/,
      );

      // review #8: an explicit undefined is ABSENT, never a destructive
      // implicit clear/zero (only an explicit null clears the channel).
      api.upsertGameSetting(c, "counting", { channel_id: "44", enabled: 1 });
      const untouched = api.upsertGameSetting(c, "counting", {
        channel_id: undefined,
        enabled: undefined,
        settings_json: undefined,
      });
      assert.equal(untouched.enabled, 1, "undefined did not zero enabled");
      assert.equal(untouched.channel_id, "44", "undefined did NOT clear the channel");
      // ...while an explicit null STILL clears (the command layer's contract).
      assert.equal(api.upsertGameSetting(c, "counting", { channel_id: null }).channel_id, null);
    });

    it("recordGameScore validates and stores; readers aggregate correctly", () => {
      const c = communityKey("g-games-records");
      const row = api.recordGameScore(c, "counting", {
        kind: "streak",
        value: 12,
        channelId: "55",
        meta: { by: "u1" },
        achievedAt: 111,
      });
      assert.ok(Number.isSafeInteger(row.id), "AUTOINCREMENT id assigned");
      assert.equal(row.meta_json, '{"by":"u1"}', "object meta serializes");

      assert.throws(() => api.recordGameScore(c, "counting", { kind: " ", value: 1 }), /kind required/);
      assert.throws(() => api.recordGameScore(c, "counting", { kind: "k", value: 1.5 }), /finite integer/);
      assert.throws(() => api.recordGameScore(c, "counting", { kind: "k" }), /finite integer/);

      api.recordGameScore(c, "counting", { kind: "streak", value: 21, achievedAt: 222 });
      api.recordGameScore(c, "counting", { kind: "mistakes", value: 3, achievedAt: 333 });

      const best = api.getBestGameRecord(c, "counting", "streak");
      assert.equal(best.value, 21, "MAX wins");
      assert.equal(api.getBestGameRecord(c, "counting", "never"), null);

      assert.deepEqual(
        api.getBestGameRecords(c, "counting").map((r) => `${r.kind}:${r.value}`),
        ["mistakes:3", "streak:21"],
      );

      assert.deepEqual(
        api.listGameRecords(c, "counting", { limit: 2 }).map((r) => r.achieved_at),
        [333, 222],
        "history is newest-first and bounded",
      );
      assert.deepEqual(
        api.listGameRecords(c, "counting", { kind: "streak" }).map((r) => r.value),
        [21, 12],
      );
    });

    it("game_sessions save/load/clear round-trip keeps state_json opaque", () => {
      const c = communityKey("g-games-sessions");
      assert.equal(api.loadGameSession(c, "wordle"), null, "no puzzle before the first save");

      const saved = api.saveGameSession(c, "wordle", '{"answer":"crane","guesses":[]}');
      assert.equal(saved.state_json, '{"answer":"crane","guesses":[]}');
      assert.equal(api.loadGameSession(c, "wordle").state_json, saved.state_json);

      api.saveGameSession(c, "wordle", '{"answer":"crane","guesses":["slate"]}');
      assert.match(api.loadGameSession(c, "wordle").state_json, /slate/, "save replaces");

      assert.throws(() => api.saveGameSession(c, "wordle", ""), /state_json required/);

      assert.equal(api.clearGameSession(c, "wordle"), true);
      assert.equal(api.clearGameSession(c, "wordle"), false);
    });
  });

  describe("facade export shape (audit P2, #207)", () => {
    // The facade surface is repository functions plus this explicit set of
    // constants/handles. A typo'd mapping silently exports `undefined` —
    // the class of bug that shipped `allUsersInGuild` as undefined while
    // the repository had been renamed to allUsersInCommunity. Adding a
    // constant to the facade means adding it here deliberately.
    const NON_FUNCTION_EXPORTS = new Set([
      "db",
      "dbPath",
      "MAX_SAFE_XP",
      "USER_SEARCH_LIMIT",
      "IGNORE_KINDS",
      "BACKFILL_STATUSES",
      "EVENTSUB_TYPES",
      "STAFF_LEVELS",
      "MAX_NOTE_CONTENT",
      "MAX_WARN_REASON",
      "MAX_EVIDENCE_TEXT",
      "MAX_EXPIRY_DAYS",
      "MAX_TICKET_REASON",
      "MAX_SESSION_LIST_LIMIT",
      "AUDIT_ORIGINS",
      "MAX_AUDIT_LIST_LIMIT",
      "MAX_AUDIT_DETAILS_JSON",
      "BRIDGE_STATES",
      "BRIDGE_DIRECTIONS",
      "BRIDGE_RELAY_DIRECTIONS",
      "BRIDGE_OUTBOX_STATES",
      "BRIDGE_CODE_LIFETIME_MS",
      "BRIDGE_CONNECT_MISS_LIMIT",
      "BRIDGE_CONNECT_WINDOW_MS",
      "BRIDGE_OUTBOX_MAX_ATTEMPTS",
      "LINK_MIRROR_DIRECTIONS",
      "USER_LINK_CODE_LIFETIME_MS",
      "ARCHIVE_CLAIM_LEASE_MS",
      "ERASED_NOTE_CONTENT", // #469 (F2-11): the delete-tombstone marker string
      "RSS_SEEN_CAP", // #305: the bounded per-feed rss_seen cap
      "REPORT_KINDS", // #745: ticket_reports kind enum ('message' | 'user')
      "AUTOMOD_ACTIONS", // #725: auto-mod action ids for the per-action mode gate
      "AUTOMOD_MODES", // #725: off | suggest | auto
      "AUTOMOD_RULES_MAX_LEN", // #725: guild rules text cap (4000)
      "AUTOMOD_CASE_STATUSES", // #726: automod_cases status vocabulary (068)
      "AUTOMOD_REFER_NOTE_MAX_LEN", // #726: referrer-note cap (1000)
      "AUTOMOD_CASE_RESOLUTIONS", // #771: case-level resolution vocabulary (071)
      "AUTOMOD_REFER_CONTEXT_MAX_LEN", // #771: required-context cap (1000)
      "AUTOMOD_ACTION_STATES", // #729: automod_case_actions row state machine
      "AUTOMOD_CONSIDERED_STATES", // #731: every recorded state counts as considered
      "BAN_RECORD_STATUSES", // #772: ban_records status vocabulary (074) — append-only machine
      "BAN_SOURCES", // #772: staff | automod ban provenance
      "MAX_BAN_REASON", // #772: ban reason cap (1000)
      "UNBAN_CLAIM_LEASE_MS", // #772: steal window for a crashed auto-unban claim
      "EXPIRY_MAX_ATTEMPTS", // #810: winner-side attempts before the quarantine lands
      "BAN_APPEAL_STATUSES", // #773: ban_appeals status vocabulary (075) — append-only machine
      "APPEAL_OUTCOMES", // #773: the three claimable decided endings (granted | denied | closed)
      "APPEAL_FERRY_DIRECTIONS", // #773: user | ticket — keys the per-direction cursor columns
      "MAX_APPEAL_STATEMENT", // #773: appeal statement cap (4000 = Discord modal hard limit)
      "MAX_DENIAL_REASON", // #773: denial reason cap (1000, the case-explanation family)
      "APPEAL_BAN_END_DECIDER", // #811: system attribution marker for a ban-ended auto-close
    ]);

    it("exports no undefined value", () => {
      const undefinedKeys = Object.keys(api).filter(
        (k) => api[k] === undefined
      );
      assert.deepEqual(undefinedKeys, [], "typo'd or dead facade mappings ship undefined");
    });

    it("every export is an allow-listed constant/handle or a function", () => {
      const offenders = Object.entries(api)
        .filter(
          ([key, value]) =>
            !NON_FUNCTION_EXPORTS.has(key) && typeof value !== "function"
        )
        .map(([key]) => key);
      assert.deepEqual(offenders, []);
    });

    it("allow-list names all exist on the facade", () => {
      const missing = [...NON_FUNCTION_EXPORTS].filter(
        (key) => !(key in api) || api[key] === undefined
      );
      assert.deepEqual(missing, [], "allow-list is stale for removed exports");
    });

    it("retired allUsersInGuild mapping is gone from the facade", () => {
      assert.equal("allUsersInGuild" in api, false);
    });

    it("voice-session + cleanupOldNotifications mappings retired (audit #204)", () => {
      // The voice_sessions table is dropped by migration 040 (its repository
      // had zero writers wired) and cleanupOldNotifications was an armed,
      // un-wired youtube_channels data-deleter. Both mappings must STAY gone
      // (same retirement contract as allUsersInGuild above).
      for (const name of [
        "upsertVoiceSession",
        "getVoiceSession",
        "deleteVoiceSession",
        "cleanupOldNotifications",
      ]) {
        assert.equal(name in api, false, `${name} must not resurface on the facade`);
      }
    });
  });
});
