/**
 * Games registry (#928, epic #927 D2/D3): the in-code catalogue of games the
 * subsystem knows how to run. A game module is behavior only — the subsystem
 * owns config, routing, rate-limits, records, and the MessageCreate seam.
 *
 * Phase 1 registers ZERO games (ships dark): production lookup calls see an
 * empty catalogue and the pipeline seam short-circuits before touching the
 * DB. Unit tests register FIXTURES through the same registerGame entry point,
 * and the test-only reset seam lets each fixture life start clean.
 *
 * The registry is the SINGLE SOURCE OF TRUTH for the `game_key` vocabulary:
 * game_settings rows are never CHECKed in SQL (a schema CHECK would be a
 * drift-prone copy of code), and the service layer refuses config writes for
 * keys this map does not know. Stale rows for keys a future code removal
 * retires are tolerated on READ (routing ignores rows whose key vanished) —
 * config data must never crash the hot path.
 */

/** Code identifiers are kebab-case, bounded: `counting`, `word-chain`, … */
const GAME_KEY_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** @type {Map<string, object>} key → registered game definition */
const games = new Map();

function assertGameKey(key) {
  const k = String(key ?? "").trim();
  if (!GAME_KEY_RE.test(k)) {
    throw new Error(
      `registerGame: invalid game key ${JSON.stringify(key)} — expected kebab-case ` +
        "(lowercase letters/digits, optional internal hyphens, 1-32 chars)",
    );
  }
  return k;
}

/**
 * Register a game module. THROWS on a bad definition or a duplicate key —
 * both are boot-time programming errors, exactly like load.js's handler
 * collision guard (A2-10: a silent shadow would run the WRONG game tree).
 *
 * @param {{ key: string, title: string, summary: string,
 *   onMessageCreate?: Function, onRefreshTick?: Function, validateSettings?: Function }} def
 * @returns {object} the frozen registration entry
 */
function registerGame(def) {
  if (!def || typeof def !== "object") {
    throw new Error("registerGame: definition object required");
  }
  const key = assertGameKey(def.key);
  for (const field of ["title", "summary"]) {
    if (typeof def[field] !== "string" || !def[field].trim()) {
      throw new Error(`registerGame("${key}"): ${field} must be a non-empty string`);
    }
  }
  for (const hook of ["onMessageCreate", "onRefreshTick", "validateSettings"]) {
    if (def[hook] !== undefined && typeof def[hook] !== "function") {
      throw new Error(`registerGame("${key}"): ${hook} must be a function when present`);
    }
  }
  if (games.has(key)) {
    throw new Error(
      `registerGame: game key "${key}" is already registered — refusing to silently shadow (same law as load.js A2-10)`,
    );
  }
  const entry = Object.freeze({
    key,
    title: def.title.trim(),
    summary: def.summary.trim(),
    onMessageCreate: def.onMessageCreate ?? null,
    onRefreshTick: def.onRefreshTick ?? null,
    validateSettings: def.validateSettings ?? null,
  });
  games.set(key, entry);
  return entry;
}

/**
 * @param {string} key
 * @returns {object|null} the registered definition
 */
function getGame(key) {
  const k = String(key ?? "").trim();
  return games.get(k) ?? null;
}

/** @returns {object[]} every registered definition, key-sorted (stable display).
 * BYTE comparison (not localeCompare): matches the SQL `ORDER BY game_key`
 * BINARY collation the routing tiebreak reads from, on every ICU build. */
function listGames() {
  return [...games.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Cheap emptiness probe — the pipeline seam short-circuits on it (#928). */
function hasAnyGames() {
  return games.size > 0;
}

/**
 * Route a channel message: the ENABLED game that OWNS (communityId,
 * channelId), or null. Read-only over game_settings (rows only exist after
 * staff config; absent config = empty list, #393). Rows whose key vanished
 * from the registry are skipped — stale config must never crash routing, and
 * at most ONE game can own a channel per row (a shared channel id is
 * possible across games; first key-sorted owner wins, deterministically).
 *
 * @param {number} communityId
 * @param {string} channelId
 * @param {{ db?: object }} [deps] injectable facade (unit tests)
 * @returns {{ game: object, setting: object }|null}
 */
function resolveGameForChannel(communityId, channelId, deps = {}) {
  if (!hasAnyGames()) return null;
  const db = deps.db ?? require("../../db");
  const ch = String(channelId ?? "").trim();
  if (!ch) return null;
  for (const setting of db.getGameSettings(communityId)) {
    if (!setting.enabled || setting.channel_id !== ch) continue;
    const game = getGame(setting.game_key);
    if (game) return { game, setting };
  }
  return null;
}

/**
 * Test-only: drop every registration so fixture games cannot leak across
 * test files (module state lives in the require cache, which the loadDb()
 * contract resets — this seam covers resets within one process).
 */
function clearGamesForTests() {
  games.clear();
}

module.exports = {
  registerGame,
  getGame,
  listGames,
  hasAnyGames,
  resolveGameForChannel,
  clearGamesForTests,
};
