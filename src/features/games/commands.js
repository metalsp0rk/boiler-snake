/**
 * `/games` slash surface (#928, epic #927 D4): staff-tier config for the
 * shared channel-games subsystem — list, enable, disable, channel assign/
 * clear. Playing itself is unrestricted in the configured channel; these
 * commands only own config.
 *
 * SHAPE mirrors src/features/rss/commands.js (the handleSetRss choreography
 * precedent): ManageGuild defaultMemberPermissions on the builder PAIRED in
 * the same commit with `games: TIERS.staff` in src/core/commandVisibility.js
 * (picker posture: staff_roles allow-overwrites after /staff
 * syncpermissions), requireStaffFromContext in the handler as the SECURITY
 * source of truth, and every write landing recordSlashAudit (previous value
 * in details) → logConfigChange (detached .catch) → ephemeral
 * `sensitive: true` reply in **Label:** value copy (#471 H2-13).
 *
 * Channel values are validated through commandCtx.outbound.fetchChannel
 * (the /setcommandchannel idiom): a channel the bot cannot resolve in THIS
 * guild is refused with actionable copy — never stored to idle silently.
 *
 * `game:` is a plain string option (no autocomplete yet): phase 1 registers
 * ZERO games, so every arm answers with the registry's known-keys list on an
 * unknown key (service.unknownKeyError path). The picker autocomplete lands
 * with the first live game (phase 2).
 *
 * Error law (AGENTS.md): the service answers { ok:false, error } with the
 * cause; handlers log with ids and embed the cause in the reply.
 */

const { SlashCommandBuilder, PermissionFlagsBits } = require("discord.js");
const { requireStaffFromContext } = require("../../core/permissions");
const { recordSlashAudit } = require("../../core/auditTrail");
const { joinCapped } = require("../../core/text");
const { logConfigChange } = require("../logs/auditLog");
const service = require("./service");
const sessions = require("./sessions");

const staffPerms = PermissionFlagsBits.ManageGuild;

const commands = [
  new SlashCommandBuilder()
    .setName("games")
    .setDescription("Configure channel mini-games (staff).")
    .setDefaultMemberPermissions(staffPerms)
    .addSubcommand((sc) =>
      sc.setName("list").setDescription("Show every game: enabled, channel, best records."),
    )
    .addSubcommand((sc) =>
      sc
        .setName("enable")
        .setDescription("Enable one game for this server.")
        .addStringOption((opt) =>
          opt
            .setName("game")
            .setDescription("Game key (see /games list)")
            .setRequired(true),
        ),
    )
    .addSubcommand((sc) =>
      sc
        .setName("disable")
        .setDescription("Disable one game (ends its live round).")
        .addStringOption((opt) =>
          opt
            .setName("game")
            .setDescription("Game key (see /games list)")
            .setRequired(true),
        ),
    )
    .addSubcommand((sc) =>
      sc
        .setName("channel")
        .setDescription("Set the channel a game reacts in (omit channel to clear).")
        .addStringOption((opt) =>
          opt
            .setName("game")
            .setDescription("Game key (see /games list)")
            .setRequired(true),
        )
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Channel to assign (leave empty to clear)")
            .setRequired(false),
        ),
    ),
];

// ---------------------------------------------------------------------------
// Shared render helpers (**Label:** value copy, #471 H2-13)
// ---------------------------------------------------------------------------

function enabledLabel(setting) {
  return setting.enabled ? "yes" : "no";
}

function channelLabel(setting) {
  return setting.channel_id ? `<#${setting.channel_id}>` : "_not set_";
}

/** Best-per-kind roll-up: `streak 42 · words 100` or `_none yet_`. */
function recordsLabel(records) {
  if (!records?.length) return "_none yet_";
  return records.map((r) => `\`${r.kind}\` ${r.value}`).join(" · ");
}

/** `/games enable|disable` refusal: log with ids + embed the cause (rules 2+3).
 * The raw option string enters BOTH sinks — cap + quote it in the log so a
 * crafted value can neither forge a log line (newline) nor balloon the line. */
async function refuse(commandCtx, verb, communityId, gameKey, error) {
  console.error(
    `[games] /games ${verb} refused (community=${communityId} game=${JSON.stringify(
      String(gameKey).slice(0, 64),
    )}): ${error}`,
  );
  await commandCtx.reply({
    content: `Could not ${verb}: ${error}`,
    sensitive: true,
  });
}

// ---------------------------------------------------------------------------
// /games
// ---------------------------------------------------------------------------

/**
 * @param {import("../../platform/context").CommandContext} commandCtx
 */
async function handleGames(commandCtx) {
  if (!(await requireStaffFromContext(commandCtx))) return;

  const communityId = commandCtx.communityId;
  const guildId = commandCtx.externalGuildId;
  const sub = commandCtx.subcommand;

  if (sub === "list") {
    const res = service.listGameStates(communityId);
    if (!res.ok) {
      console.error(
        `[games] /games list failed (community=${communityId}): ${res.error}`,
      );
      await commandCtx.reply({
        content: `Could not read game settings: ${res.error}`,
        sensitive: true,
      });
      return;
    }
    if (res.games.length === 0) {
      // Phase-1 dark state: the registry is empty until games ship.
      await commandCtx.reply({
        content:
          "**Games:** none registered yet — the games subsystem is armed and waiting. " +
          "Games arrive in upcoming releases.",
        sensitive: true,
      });
      return;
    }
    const lines = res.games.map(({ game, setting, records }) =>
      [
        `**${game.title}** (\`${game.key}\`) — ${game.summary}`,
        `**Enabled:** ${enabledLabel(setting)} · **Channel:** ${channelLabel(setting)}`,
        `**Best:** ${recordsLabel(records)}`,
      ].join("\n"),
    );
    // Messages die above 2000 chars — cap the listing itself, keep the
    // count honest with "(+N more)" (the #446 setcommandchannel law). The
    // per-game BLOCK is the unit: no block is ever sliced in half.
    const header = "**Games**\n\n";
    await commandCtx.reply({
      content: header + joinCapped(lines, 2000 - header.length, "\n\n"),
      sensitive: true,
    });
    return;
  }

  if (sub === "enable" || sub === "disable") {
    const enabling = sub === "enable";
    const gameKey = String(commandCtx.options.getString("game", true) ?? "").trim();
    const res = service.setGameEnabled(communityId, gameKey, enabling);
    if (!res.ok) {
      await refuse(commandCtx, `${sub} \`${gameKey}\``, communityId, gameKey, res.error);
      return;
    }
    const { game, setting, previous } = res;
    // Disabling ends the live round immediately (D6: in-memory live state —
    // a disabled game must not keep reacting from a stale session).
    if (!enabling) sessions.endLiveSession(communityId, game.key);

    recordSlashAudit({
      communityId,
      actorUserId: commandCtx.userId,
      action: enabling ? "games.enable" : "games.disable",
      targetType: "game",
      targetId: game.key,
      details: { previous_enabled: previous.enabled },
    });
    await logConfigChange(commandCtx.outbound, guildId, {
      title: `Game ${enabling ? "enabled" : "disabled"}`,
      command: `/games ${sub}`,
      actor: commandCtx.user,
      changes: [
        `Game \`${game.key}\`: ${previous.enabled ? "enabled" : "disabled"} → **${
          enabling ? "enabled" : "disabled"
        }**`,
      ],
    }).catch(() => {});

    const channelHint =
      enabling && !setting.channel_id
        ? "\nNo channel is set yet — the game idles until `/games channel` assigns one."
        : "";
    await commandCtx.reply({
      content:
        `**Game:** ${game.title} (\`${game.key}\`)\n` +
        `**Enabled:** ${enabledLabel(setting)} · **Channel:** ${channelLabel(setting)}` +
        channelHint,
      sensitive: true,
    });
    return;
  }

  if (sub === "channel") {
    const gameKey = String(commandCtx.options.getString("game", true) ?? "").trim();
    const ch = commandCtx.options.getChannel("channel", false);

    // Validate the picked channel against THIS guild before storing
    // (/setcommandchannel idiom): a null handle means the bot cannot resolve
    // it — storing it would leave the game dead in a channel nobody can use.
    if (ch) {
      const channelHandle = await commandCtx.outbound.fetchChannel(communityId, ch.id);
      if (!channelHandle) {
        await commandCtx.reply({
          content:
            `I couldn't find <#${ch.id}> (\`${ch.id}\`) in this server — ` +
            "pick a channel from the picker and make sure the bot can view it.",
          sensitive: true,
        });
        return;
      }
    }

    const res = service.setGameChannel(communityId, gameKey, ch ? ch.id : null);
    if (!res.ok) {
      await refuse(
        commandCtx, `set channel for \`${gameKey}\``,
        communityId, gameKey, res.error,
      );
      return;
    }
    const { game, setting, previous } = res;
    // The channel MOVED or cleared: the old round's live state is orphaned —
    // end it so the game restarts clean in the new (or no) channel.
    sessions.endLiveSession(communityId, game.key);

    const afterLabel = setting.channel_id ? `<#${setting.channel_id}>` : "*none*";
    const beforeLabel = previous.channel_id ? `<#${previous.channel_id}>` : "*none*";
    recordSlashAudit({
      communityId,
      actorUserId: commandCtx.userId,
      action: setting.channel_id ? "games.channel_set" : "games.channel_clear",
      targetType: "game",
      targetId: game.key,
      details: {
        channel_id: setting.channel_id,
        previous_channel_id: previous.channel_id,
      },
    });
    await logConfigChange(commandCtx.outbound, guildId, {
      title: `Game channel ${setting.channel_id ? "set" : "cleared"}`,
      command: "/games channel",
      actor: commandCtx.user,
      changes: [`Game \`${game.key}\` channel: ${beforeLabel} → **${afterLabel}**`],
    }).catch(() => {});

    await commandCtx.reply({
      content:
        `**Game:** ${game.title} (\`${game.key}\`)\n` +
        `**Enabled:** ${enabledLabel(setting)} · **Channel:** ${channelLabel(setting)}` +
        (setting.enabled && !setting.channel_id
          ? "\nThe game stays enabled but idles with no channel."
          : ""),
      sensitive: true,
    });
    return;
  }
}

module.exports = {
  commands,
  handlers: {
    games: handleGames,
  },
  // Router API flag: the handler receives a CommandContext (rss precedent).
  handlerApi: {
    games: "context",
  },
};
