/**
 * Games MessageCreate runtime (#928, epic #927 D5/D12): the ONE entry the
 * pipeline seam calls per Discord message.
 *
 * Posture mirrors the gork hook (pipelines.js step 8): the pipeline runs
 * this DETACHED — one failure can never stall the loop, and the message
 * still earns XP normally (D5). This module adds its own try/catch so the
 * log line carries the identifying ids (rule 2); the pipeline's `.catch`
 * stays the last-resort guard.
 *
 * Discord lane ONLY (D12): bridge-relayed/Fluxer messages never feed games
 * in v1 (explicit no-parity, stated in the epic). The loop gate at the top
 * of the pipeline already kills relay copies; the platform check here is the
 * second lock for native Fluxer traffic.
 *
 * Phase 1 registers zero games, so the FIRST line short-circuits on the
 * empty registry before any DB read — the shipped-dark cost is one Map
 * size check per message.
 */

const registry = require("./registry");
const facadeDb = require("../../db");

/**
 * Route one normalized Discord message to the enabled game that owns its
 * channel. Never rejects: every internal fault is logged with ids and
 * swallowed (games are ambient fun — nothing downstream may depend on them).
 *
 * @param {object} message NormalizedMessage (communityId resolved at the edge)
 * @param {object} outbound OutboundClient for the message's community
 * @param {{ db?: object }} [deps] injectable facade (tests)
 * @returns {Promise<void>}
 */
async function handleGamesMessage(message, outbound, deps = {}) {
  if (!registry.hasAnyGames()) return; // ships-dark cheap pass-through
  if (message?.platform !== "discord") return; // D12 second lock (see header)
  try {
    const communityId = message.communityId;
    if (!Number.isSafeInteger(communityId)) return; // unresolvable scope: no games
    const route = registry.resolveGameForChannel(communityId, message.channel?.id ?? message.channelId, {
      db: deps.db ?? facadeDb,
    });
    if (!route || !route.game.onMessageCreate) return;
    await route.game.onMessageCreate({
      message,
      outbound,
      communityId,
      guildId: message.externalGuildId,
      channelId: message.channel?.id ?? message.channelId,
      userId: message.author?.id != null ? String(message.author.id) : null,
      setting: route.setting,
      game: route.game,
    });
  } catch (e) {
    // Rule 2+3 shape for a fire-and-forget step: ids in the log; there is no
    // user-facing surface here (games reply themselves or stay silent).
    console.error(
      `[games] message step failed (guild=${message?.externalGuildId ?? "?"} ` +
        `channel=${message?.channel?.id ?? message?.channelId ?? "?"}): ${e?.message || e}`,
    );
  }
}

module.exports = { handleGamesMessage };
