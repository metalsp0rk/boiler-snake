/**
 * Games config service (#928, epic #927 D11): the ONLY writer path for
 * `game_settings` outside tests. Commands compose over it; it composes over
 * the repository + registry.
 *
 * Law (AGENTS.md rule 6 / D11): every operation returns
 * `{ ok:true, … }` or `{ ok:false, error }` with the SPECIFIC cause — this
 * module never replies to Discord and never throws past its boundary. The
 * `game_key` vocabulary is validated against the in-code registry FIRST:
 * config for an unknown game is refused with the known-keys list (the schema
 * deliberately has no CHECK vocabulary — code is the source of truth).
 */

const registry = require("./registry");

function unknownKeyError(gameKey) {
  const known = registry
    .listGames()
    .map((g) => g.key)
    .join(", ");
  return (
    `Unknown game "${gameKey}" — ${
      known ? `registered games: ${known}` : "no games are registered yet"
    }.`
  );
}

function depsDb(deps = {}) {
  return deps.db ?? require("../../db");
}

/** Snapshot of the stored (pre-write) config for the audit `previous_*` fields. */
function previousSnapshot(setting) {
  return {
    enabled: setting.enabled ? 1 : 0,
    channel_id: setting.channel_id ?? null,
  };
}

/**
 * Enable/disable one game for the community (D3: opt-in; enabling without a
 * channel is legal — the game idles until `/games channel` assigns one).
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {boolean} enabled
 * @param {{ db?: object }} [deps]
 * @returns {{ ok: true, setting: object, previous: object, game: object }
 *          | { ok: false, error: string }}
 */
function setGameEnabled(communityId, gameKey, enabled, deps = {}) {
  const game = registry.getGame(gameKey);
  if (!game) return { ok: false, error: unknownKeyError(gameKey) };
  try {
    const db = depsDb(deps);
    const previous = previousSnapshot(db.getGameSetting(communityId, game.key));
    const setting = db.upsertGameSetting(communityId, game.key, {
      enabled: Boolean(enabled),
    });
    return { ok: true, setting, previous, game };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/**
 * Assign — or CLEAR (channelId null) — the channel a game reacts in. Channel
 * EXISTENCE validation (fetchChannel against the guild) belongs to the
 * command layer, which owns the outbound client; this service owns the
 * key vocabulary and the write.
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {string|null} channelId
 * @param {{ db?: object }} [deps]
 * @returns {{ ok: true, setting: object, previous: object, game: object }
 *          | { ok: false, error: string }}
 */
function setGameChannel(communityId, gameKey, channelId, deps = {}) {
  const game = registry.getGame(gameKey);
  if (!game) return { ok: false, error: unknownKeyError(gameKey) };
  try {
    const db = depsDb(deps);
    const previous = previousSnapshot(db.getGameSetting(communityId, game.key));
    const setting = db.upsertGameSetting(communityId, game.key, {
      channel_id: channelId === null || channelId === undefined ? null : String(channelId),
    });
    return { ok: true, setting, previous, game };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/**
 * The `/games list` read: every REGISTERED game with its stored config and
 * best-per-kind records. Games with no row show the defaulted-off view
 * (#393 — reading never materializes rows). A read failure is named honestly
 * per D11 (the caller surfaces the cause) — never a silently empty listing.
 *
 * @param {number} communityId
 * @param {{ db?: object }} [deps]
 * @returns {{ ok: true, games: Array<{ game: object, setting: object, records: object[] }> }
 *          | { ok: false, error: string }}
 */
function listGameStates(communityId, deps = {}) {
  try {
    const db = depsDb(deps);
    const games = registry.listGames().map((game) => ({
      game,
      setting: db.getGameSetting(communityId, game.key),
      records: db.getBestGameRecords(communityId, game.key),
    }));
    return { ok: true, games };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}

module.exports = {
  setGameEnabled,
  setGameChannel,
  listGameStates,
};
