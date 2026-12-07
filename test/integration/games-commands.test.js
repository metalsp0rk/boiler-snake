/**
 * Integration tests for /games (#928, epic #927 phase 1) — the FULL-STACK
 * command surface: real migrated SQLite + mock Discord I/O via
 * createIntegrationEnv, FIXTURE games registered through the production
 * registry AFTER env creation (same module instance the handlers resolved
 * post-cache-reset). Phase 1 ships dark (zero games in production); the
 * fixtures exercise the exact code path phase 2 will light up.
 *
 * Choreography law pinned per arm (handleSetRss precedent): staff gate
 * denial with zero writes, registry-key validation, channel validation via
 * outbound.fetchChannel (cross-guild/unknown ids refused with actionable
 * copy, never stored), recordSlashAudit carrying the PREVIOUS value, the
 * detached logConfigChange post to the audit channel, and the ephemeral
 * **Label:** value reply (#471 H2-13).
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createIntegrationEnv } = require("../helpers/harness");
const {
  assertEphemeralReply,
  assertReplyContains,
} = require("../helpers/assert");
const { exactlyOneSend } = require("../helpers/sendShape");
const { IDS } = require("../helpers/fixtures");

// #609-class hygiene: this file requires src/db-bound modules only AFTER
// env creation (loadDb inside createIntegrationEnv rebinds DB_PATH + the
// require cache).
describe("integration: /games command surface", () => {
  /** @type {Awaited<ReturnType<typeof createIntegrationEnv>>} */
  let env;
  let registry;
  let sessions;

  /** Id unknown to the harness guild (outbound.fetchChannel resolves null). */
  const GHOST_CHANNEL = "900000000000000009";

  const auditRows = (action) =>
    env.db.db
      .prepare(
        `SELECT * FROM admin_audit WHERE community_id=? AND action=? ORDER BY id`,
      )
      .all(env.communityId, action);

  const setting = (key) => env.db.getGameSetting(env.communityId, key);

  const registerFixtures = () => {
    registry.registerGame({ key: "counting", title: "Counting", summary: "Count up together." });
    registry.registerGame({ key: "word-chain", title: "Word Chain", summary: "Slang on." });
  };

  before(async () => {
    env = await createIntegrationEnv();
    // Required AFTER env creation (loadDb cache reset) so the registry +
    // sessions bind to the SAME module instances the handlers resolved.
    registry = require("../../src/features/games/registry");
    sessions = require("../../src/features/games/sessions");
    registerFixtures();
    // Route config-change posts into the harness log channel so the
    // logConfigChange leg is OBSERVABLE (audit_log_channel_id is its target).
    env.db.updateGuildSettings(env.communityId, { audit_log_channel_id: IDS.channelLog });
  });

  after(() => {
    registry?.clearGamesForTests();
    env?.cleanup();
  });

  it("denies a member who is neither staff nor ManageGuild — zero writes", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "list",
      admin: false,
    });
    assertEphemeralReply(interaction, "don't have permission");
    assert.equal(
      env.db.db
        .prepare(`SELECT COUNT(*) AS n FROM admin_audit WHERE action LIKE 'games.%'`)
        .get().n,
      0,
      "denied command left no audit",
    );
    assert.equal(
      env.db.db.prepare(`SELECT COUNT(*) AS n FROM game_settings`).get().n,
      0,
      "denied command wrote no config",
    );
  });

  it("dark registry: /games list answers honestly when no games are registered", async () => {
    registry.clearGamesForTests();
    try {
      const interaction = await env.runCommand({
        commandName: "games",
        subcommand: "list",
        admin: true,
      });
      assertEphemeralReply(interaction, "none registered yet");
    } finally {
      registerFixtures();
    }
  });

  it("enable refuses an unknown game key with the known-keys list", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "enable",
      options: { game: "ghost" },
      admin: true,
    });
    assertEphemeralReply(interaction, /Could not enable/);
    assertReplyContains(interaction, /Unknown game "ghost"/);
    assertReplyContains(interaction, /counting, word-chain/);
    assert.equal(setting("ghost").defaulted, true, "refusal never materialized a row");
  });

  it("channel arm also refuses unknown keys", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "channel",
      options: { game: "ghost", channel: env.channels.notify },
      admin: true,
    });
    assertEphemeralReply(interaction, /Could not set channel/);
    assertReplyContains(interaction, /Unknown game "ghost"/);
  });

  it("enable lands row + audit(previous) + config-change post + ephemeral copy", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "enable",
      options: { game: "counting" },
      admin: true,
    });
    assertEphemeralReply(interaction, "**Enabled:** yes");
    assertReplyContains(interaction, "idles until `/games channel`");

    const row = setting("counting");
    assert.equal(row.enabled, 1);
    assert.equal(row.defaulted, undefined, "the row is REAL now");

    const audit = auditRows("games.enable");
    assert.equal(audit.length, 1);
    assert.equal(audit[0].target_type, "game");
    assert.equal(audit[0].target_id, "counting");
    assert.equal(audit[0].actor_user_id, env.users.adminUser.id);
    assert.deepEqual(JSON.parse(audit[0].details_json), { previous_enabled: 0 });

    const send = exactlyOneSend(env.channels.log.sent, "config-change");
    assert.match(JSON.stringify(send), /Game `counting`: disabled → \*\*enabled\*\*/);
  });

  it("channel arm stores a validated channel and reports it", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "channel",
      options: { game: "counting", channel: env.channels.notify },
      admin: true,
    });
    assertEphemeralReply(interaction, `**Channel:** <#${IDS.channelNotify}>`);
    assert.equal(setting("counting").channel_id, IDS.channelNotify);

    const audit = auditRows("games.channel_set");
    assert.equal(audit.length, 1);
    assert.deepEqual(JSON.parse(audit[0].details_json), {
      channel_id: IDS.channelNotify,
      previous_channel_id: null,
    });
  });

  it("channel arm refuses a channel the guild cannot resolve (never stored)", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "channel",
      options: { game: "counting", channel: { id: GHOST_CHANNEL } },
      admin: true,
    });
    assertEphemeralReply(interaction, "couldn't find");
    assertReplyContains(interaction, GHOST_CHANNEL);
    assert.equal(
      setting("counting").channel_id,
      IDS.channelNotify,
      "the stored channel is untouched by the refused write",
    );
  });

  it("channel arm CLEARS when the channel option is omitted", async () => {
    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "channel",
      options: { game: "counting" },
      admin: true,
    });
    assertEphemeralReply(interaction, "**Channel:** _not set_");
    assertReplyContains(interaction, "idles with no channel");
    assert.equal(setting("counting").channel_id, null);

    const audit = auditRows("games.channel_clear");
    assert.equal(audit.length, 1);
    assert.deepEqual(JSON.parse(audit[0].details_json), {
      channel_id: null,
      previous_channel_id: IDS.channelNotify,
    });
  });

  it("junior staff (staff_roles) passes the handler gate without ManageGuild", async () => {
    env.db.addStaffRole(env.communityId, IDS.roleExempt, "junior", env.users.adminUser.id);
    env.members.member2.roles.cache.set(IDS.roleExempt, { id: IDS.roleExempt });

    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "enable",
      options: { game: "word-chain" },
      user: env.users.member2User,
      admin: false,
    });
    assertEphemeralReply(interaction, "**Enabled:** yes");
    assert.equal(setting("word-chain").enabled, 1);
    assert.equal(auditRows("games.enable").length, 2);
  });

  it("disable ends the live session and records the previous value", async () => {
    sessions.beginLiveSession(env.communityId, "counting", { count: 41 });

    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "disable",
      options: { game: "counting" },
      admin: true,
    });
    assertEphemeralReply(interaction, "**Enabled:** no");
    assert.equal(setting("counting").enabled, 0);
    assert.equal(sessions.getLiveSession(env.communityId, "counting"), null, "live round ended");

    const audit = auditRows("games.disable");
    assert.equal(audit.length, 1);
    assert.deepEqual(JSON.parse(audit[0].details_json), { previous_enabled: 1 });
  });

  it("list renders every game with config + best records", async () => {
    env.db.recordGameScore(env.communityId, "counting", { kind: "streak", value: 42 });
    env.db.recordGameScore(env.communityId, "counting", { kind: "streak", value: 57 });

    const interaction = await env.runCommand({
      commandName: "games",
      subcommand: "list",
      admin: true,
    });
    assertEphemeralReply(interaction);
    const content = env.lastReplyContent(interaction);
    assert.match(content, /\*\*Counting\*\* \(`counting`\)/);
    assert.match(content, /\*\*Word Chain\*\* \(`word-chain`\)/);
    assert.match(content, /`streak` 57/, "best (MAX) per kind");
    assert.match(content, /_none yet_/u, "word-chain has no records");
  });
});
