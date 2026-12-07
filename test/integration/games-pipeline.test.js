/**
 * Integration tests for the games MessageCreate seam (#928, epic #927
 * D5/D12): real migrated SQLite + mock Discord I/O, FIXTURE games registered
 * through the production registry AFTER env creation. Pins the seam law:
 * no config = cheap pass-through; games react ONLY in their configured
 * channel (D3); the step runs AFTER XP so game messages earn XP normally
 * (D5) and a CRASHING game cannot undo the award or stall the pipeline
 * (gork-posture detached, logged with ids); Discord lane only — fluxer
 * normalized traffic never reaches game logic (D12); the empty (dark)
 * registry short-circuits before any DB read.
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createIntegrationEnv } = require("../helpers/harness");
const { IDS } = require("../helpers/fixtures");

describe("integration: games pipeline seam", () => {
  /** @type {Awaited<ReturnType<typeof createIntegrationEnv>>} */
  let env;
  let registry;
  let onMessageCreate;
  let getDiscordOutbound;
  let handleGamesMessage;

  /** Recorder: every fixture-game invocation lands here. */
  const gameCalls = [];

  // Two ticks: one flushes promise jobs (microtasks) after the hook call, the
  // second flushes jobs queued BY those — resilient if the runtime gains an
  // await ahead of routing someday (review #12).
  const settle = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };

  const enable = (gameKey, channelId) =>
    env.db.upsertGameSetting(env.communityId, gameKey, {
      enabled: true,
      channel_id: channelId,
    });

  /** Contract-clean fluxer NormalizedMessage naming the notify channel. */
  const makeFluxerMessage = (overrides = {}) => ({
    platform: "fluxer",
    instanceKey: "fluxer",
    communityId: env.communityId,
    externalGuildId: "700000000000000001",
    id: "fluxer-msg-928",
    channelId: IDS.channelNotify,
    authorId: IDS.member,
    authorBot: false,
    content: "1",
    mentions: { users: [], roles: [], channels: [] },
    attachments: [],
    createdAt: new Date(),
    webhookId: null,
    authorDisplayName: "fluxer-friend",
    type: 0,
    messageSnapshots: [],
    stickers: [],
    parsePrefix: null,
    ...overrides,
  });

  before(async () => {
    env = await createIntegrationEnv();
    registry = require("../../src/features/games/registry");
    ({ onMessageCreate } = require("../../src/bot/pipelines"));
    ({ handleGamesMessage } = require("../../src/features/games/runtime"));
    ({ getDiscordOutbound } = require("../../src/platform/discord/outbound"));
    // Predictable XP + no cooldown (message-pipeline convention) so the D5
    // assertions have clean signal.
    env.db.updateGuildSettings(env.communityId, { msg_xp: 5, msg_cooldown_sec: 0 });
  });

  after(() => {
    registry?.clearGamesForTests();
    env?.cleanup();
  });

  it("no config: message passes through untouched", async () => {
    gameCalls.length = 0;
    registry.clearGamesForTests();
    registry.registerGame({
      key: "counting",
      title: "Counting",
      summary: "Count up.",
      onMessageCreate: (ctx) => {
        gameCalls.push(ctx);
      },
    });
    // Registry armed, community has ZERO settings rows.
    await env.emitMessage({ content: "hello?" });
    await settle();
    assert.deepEqual(gameCalls, [], "absent config = pass-through");
  });

  it("routes ONLY the owning channel and the message still earns XP (D5/D3)", async () => {
    gameCalls.length = 0;
    enable("counting", IDS.channelNotify);

    // Another channel: ignored.
    await env.emitMessage({ content: "1", channel: env.channels.general });
    await settle();
    assert.deepEqual(gameCalls, [], "only the configured channel feeds the game");

    // The configured channel: routed, with full context — and XP lands too.
    const xpBefore = env.db.getXp(env.communityId, IDS.member);
    await env.emitMessage({ content: "1", channel: env.channels.notify });
    await settle();

    assert.equal(gameCalls.length, 1);
    const ctx = gameCalls[0];
    assert.equal(ctx.communityId, env.communityId);
    assert.equal(ctx.guildId, env.guildId);
    assert.equal(ctx.channelId, IDS.channelNotify);
    assert.equal(ctx.userId, IDS.member);
    assert.equal(ctx.game.key, "counting");
    assert.equal(ctx.setting.enabled, 1);

    assert.equal(
      env.db.getXp(env.communityId, IDS.member),
      xpBefore + 5,
      "game messages earn XP normally (D5)",
    );
  });

  it("a CRASHING game is caught + logged with ids; the XP already landed", async () => {
    registry.registerGame({
      key: "boom",
      title: "Boom",
      summary: "Fails on purpose.",
      onMessageCreate: () => {
        throw new Error("simulated game crash");
      },
    });
    enable("boom", IDS.channelCmds);

    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    try {
      const xpBefore = env.db.getXp(env.communityId, IDS.member2);
      // The pipeline must RESOLVE (detached step, last-resort catch intact).
      await env.emitMessage({
        author: env.users.member2User,
        content: "trigger",
        channel: env.channels.cmds,
      });
      await settle();

      assert.equal(
        env.db.getXp(env.communityId, IDS.member2),
        xpBefore + 5,
        "the XP step ran BEFORE the game and survived its crash",
      );
      assert.match(
        logs.join("\n"),
        /\[games\] message step failed \(guild=\S+ channel=\S*\).*simulated game crash/,
        "logged with ids + cause (rule 2)",
      );
    } finally {
      console.error = original;
    }
  });

  it("fluxer-normalized traffic never feeds games (D12, Discord lane only)", async () => {
    gameCalls.length = 0;
    // counting owns the notify channel (armed in the earlier test) — the
    // exact channel a fluxer message will name.
    const fluxerMessage = makeFluxerMessage();
    // POSITIVE liveness signal (review #6): the same author+channel earns
    // XP, proving the payload reached the TAIL of the pipeline — step 11
    // gated it on platform, no upstream drop made it invisible for free.
    const xpBefore = env.db.getXp(env.communityId, IDS.member);
    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    try {
      await onMessageCreate(getDiscordOutbound(env.client), fluxerMessage, {});
      await settle();
    } finally {
      console.error = original;
    }
    assert.deepEqual(gameCalls, [], "bridge/Fluxer traffic never feeds games (D12)");
    assert.equal(
      env.db.getXp(env.communityId, IDS.member),
      xpBefore + 5,
      "the message ran the FULL pipeline (XP step ran) — games was gated at step 11, not skipped upstream",
    );
    assert.match(
      logs.join("\n"),
      /^(?!.*contract violation).*$/s,
      "the payload passed the contract gate — it reached step 11 and was gated there, not dropped upstream",
    );
  });

  it("runtime second lock: handleGamesMessage refuses non-discord payloads called DIRECTLY (review #2)", async () => {
    gameCalls.length = 0;
    // counting still owns the notify channel — a phase-2 Fluxer seam that
    // called the "ONE entry" directly would feed games UNLESS the runtime
    // itself holds the platform lock (its header claims it does).
    await handleGamesMessage(makeFluxerMessage(), null);
    await settle();
    assert.deepEqual(gameCalls, [], "the runtime is Discord-lane only at its own boundary (D12)");
  });

  it("dark registry (phase 1): emit costs nothing and touches no config", async () => {
    gameCalls.length = 0;
    registry.clearGamesForTests();
    const logs = [];
    const original = console.error;
    console.error = (...args) => logs.push(args.join(" "));
    try {
      await env.emitMessage({ content: "dark message", channel: env.channels.notify });
      await settle();
      assert.match(logs.join("\n"), /^(?!.*\[games\]).*$/s, "no [games] diagnostics at all");
    } finally {
      console.error = original;
    }
  });
});
