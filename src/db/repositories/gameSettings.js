/**
 * Games repositories (#928, epic #927 D2): `game_settings` (config rows,
 * multi-row pattern like event_channels), `game_sessions` (persistent live
 * state — wordle's puzzle), and `game_records` (append-only best/history).
 *
 * Boundary law: every function takes the INTEGER internal `community_id`
 * (034: snowflakes never cross the repository boundary; `channel_id` stays a
 * TEXT snowflake because it is carried, not joined). `game_key` vocabulary
 * belongs to the in-code registry (src/features/games/registry.js) — the
 * SERVICE validates keys before reaching this file; the repository only
 * normalizes and refuses empties.
 *
 * #393 (DB-1) read law, mirrored from guildSettings: `getGameSetting` reads
 * FIRST and returns a synthesized OFF row on absence — a hot read (the games
 * pipeline seam asks on every message once games exist) must never take the
 * write lock. Rows are materialized only by `upsertGameSetting`, where the
 * `updated_at` stamp means "config really changed".
 */

const { db, now } = require("../connection");

// src/platform/community.js requires the db facade (src/db/index.js), so a
// top-level require here would be a load-time cycle (partial exports). The
// lazy require resolves after boot; assertCommunityId stays single-source.
const assertCommunityId = (id) => require("../../platform/community").assertCommunityId(id);

/**
 * A game key is the registry's code identifier: trim, require non-empty,
 * store EXACTLY what the service validated (the PK match must be byte-exact
 * against the registry — no lowercasing surprises like the rss-url lesson in
 * repositories/rss.js).
 */
function normalizeGameKey(gameKey) {
  const s = String(gameKey ?? "").trim();
  if (!s) throw new Error("game key required");
  return s;
}

/** Tri-state channel helper: NULL clears, anything else must be non-empty. */
function normalizeChannelIdOrNull(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) throw new Error("channel id required (or null to clear)");
  return s;
}

/** The synthesized OFF row for an unmaterialized (community, game) pair. */
function defaultGameSetting(communityId, gameKey) {
  return {
    community_id: communityId,
    game_key: gameKey,
    enabled: 0,
    channel_id: null,
    settings_json: null,
    updated_at: null,
    // Marker (not a column): callers/tests can prove the row never existed
    // without reading the DB again. Never leaks past a write path.
    defaulted: true,
  };
}

// ────────────────────────────────────────────────────────────────────────────
// game_settings
// ────────────────────────────────────────────────────────────────────────────

/**
 * Every settings row for a community (the `/games list` + pipeline-routing
 * read). Read-only by contract: absent config is an empty list, no defaults
 * are materialized (#393).
 *
 * @param {number} communityId
 * @returns {object[]} stored rows (may be empty)
 */
function getGameSettings(communityId) {
  assertCommunityId(communityId);
  return db
    .prepare(`SELECT * FROM game_settings WHERE community_id=? ORDER BY game_key`)
    .all(communityId);
}

/**
 * The (community, game) setting row — or a synthesized OFF row (channel NULL,
 * `defaulted: true`) when nothing was ever stored. NEVER writes (#393).
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @returns {object} stored row, or the defaulted-off row
 */
function getGameSetting(communityId, gameKey) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  const row = db
    .prepare(`SELECT * FROM game_settings WHERE community_id=? AND game_key=?`)
    .get(communityId, key);
  return row ?? defaultGameSetting(communityId, key);
}

/**
 * Create-or-patch the (community, game) settings row. Merge semantics: only
 * keys PRESENT with a DEFINED value change; everything else keeps its stored
 * value (an INSERT starts from the schema defaults). `undefined` reads as
 * ABSENT — never as an implicit "clear" (only an explicit null clears the
 * channel; a destructively-broad `{ enabled: undefined } must not zero the
 * flag). `updated_at` is stamped on every real write — the staff-facing
 * "when did config change" signal (#393: the read path must not refresh it).
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {{ enabled?: boolean|number, channel_id?: string|null, settings_json?: string|null }} [patch]
 * @returns {object} the stored row after the write
 */
function upsertGameSetting(communityId, gameKey, patch = {}) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);

  const has = (name) =>
    Object.prototype.hasOwnProperty.call(patch, name) && patch[name] !== undefined;
  for (const name of Object.keys(patch)) {
    if (!["enabled", "channel_id", "settings_json"].includes(name)) {
      throw new Error(`upsertGameSetting: unsupported patch key "${name}"`);
    }
  }

  const current = getGameSetting(communityId, key);
  const next = {
    enabled: has("enabled") ? (patch.enabled ? 1 : 0) : current.enabled ? 1 : 0,
    channel_id: has("channel_id")
      ? normalizeChannelIdOrNull(patch.channel_id)
      : current.channel_id,
    settings_json: has("settings_json")
      ? patch.settings_json === null || patch.settings_json === undefined
        ? null
        : String(patch.settings_json)
      : current.settings_json,
  };

  db.prepare(`
  INSERT INTO game_settings
    (community_id, game_key, enabled, channel_id, settings_json, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(community_id, game_key) DO UPDATE SET
    enabled = excluded.enabled,
    channel_id = excluded.channel_id,
    settings_json = excluded.settings_json,
    updated_at = excluded.updated_at
  `).run(communityId, key, next.enabled, next.channel_id, next.settings_json, now());

  const row = db
    .prepare(`SELECT * FROM game_settings WHERE community_id=? AND game_key=?`)
    .get(communityId, key);
  if (!row) {
    throw new Error(
      `upsertGameSetting: row absent immediately after upsert for community ${communityId} game ${key} — schema invariant broken`,
    );
  }
  return row;
}

// ────────────────────────────────────────────────────────────────────────────
// game_records
// ────────────────────────────────────────────────────────────────────────────

/**
 * Append one record (score / streak / completion). Data hygiene lives here
 * as the last gate before SQL: `kind` non-empty, `value` a finite safe
 * integer (a NaN/float would poison MAX() aggregates and JS readers alike).
 * Services translate these throws into `{ ok:false, error }` per D11 —
 * the schema has no CHECKs for them because the vocabulary is code-side.
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {{ kind: string, value: number, channelId?: string|null, meta?: object|string|null, achievedAt?: number }} rec
 * @returns {object} the stored row
 */
function recordGameScore(communityId, gameKey, rec = {}) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  const kind = String(rec.kind ?? "").trim();
  if (!kind) throw new Error("game record kind required");
  const value = Number(rec.value);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`game record value must be a finite integer, got ${rec.value}`);
  }
  const channelId = normalizeChannelIdOrNull(
    rec.channelId === undefined ? null : rec.channelId,
  );
  let metaJson = null;
  if (rec.meta !== null && rec.meta !== undefined) {
    metaJson = typeof rec.meta === "string" ? rec.meta : JSON.stringify(rec.meta);
  }
  const achievedAt = Number.isSafeInteger(rec.achievedAt) ? rec.achievedAt : now();

  const info = db
    .prepare(`
    INSERT INTO game_records
      (community_id, game_key, channel_id, kind, value, achieved_at, meta_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(communityId, key, channelId, kind, value, achievedAt, metaJson);

  return db
    .prepare(`SELECT * FROM game_records WHERE id=?`)
    .get(info.lastInsertRowid);
}

/**
 * Best (MAX value) record for one kind — newest wins the tie (id DESC). The
 * read walks idx_game_records_lookup (community, game, kind) and stops at
 * the first row.
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {string} kind
 * @returns {object|null}
 */
function getBestGameRecord(communityId, gameKey, kind) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  const k = String(kind ?? "").trim();
  if (!k) throw new Error("game record kind required");
  return (
    db
      .prepare(`
      SELECT * FROM game_records
      WHERE community_id=? AND game_key=? AND kind=?
      ORDER BY value DESC, id DESC
      LIMIT 1
    `)
      .get(communityId, key, k) ?? null
  );
}

/**
 * Best-per-kind roll-up for one game (the `/games list` record lines).
 * Single-MAX bare-column rule (sibling columns come from the winning row);
 * one row per distinct kind, kind-sorted (mirrors getGameSettings' stable
 * display order).
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @returns {object[]}
 */
function getBestGameRecords(communityId, gameKey) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  return db
    .prepare(`
    SELECT kind, MAX(value) AS value, channel_id, achieved_at, meta_json, id
    FROM game_records
    WHERE community_id=? AND game_key=?
    GROUP BY kind
    ORDER BY kind
  `)
    .all(communityId, key);
}

/**
 * Recent history for one game (bounded). `achieved_at` then `id` DESC — the
 * id tiebreak keeps replayed-same-ms records in insert order.
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {{ kind?: string|null, limit?: number }} [opts]
 * @returns {object[]}
 */
function listGameRecords(communityId, gameKey, { kind = null, limit = 10 } = {}) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  const cap = Math.min(Math.max(Number(limit) || 1, 1), 100);
  const k = kind === null || kind === undefined ? null : String(kind).trim() || null;
  if (k) {
    return db
      .prepare(`
      SELECT * FROM game_records
      WHERE community_id=? AND game_key=? AND kind=?
      ORDER BY achieved_at DESC, id DESC
      LIMIT ?
    `)
      .all(communityId, key, k, cap);
  }
  return db
    .prepare(`
    SELECT * FROM game_records
    WHERE community_id=? AND game_key=?
    ORDER BY achieved_at DESC, id DESC
    LIMIT ?
  `)
    .all(communityId, key, cap);
}

// ────────────────────────────────────────────────────────────────────────────
// game_sessions
// ────────────────────────────────────────────────────────────────────────────

/**
 * The persistent live-state row (wordle's puzzle), or null. The repository
 * keeps `state_json` OPAQUE (raw string) — parsing is the game module's
 * call, so a corrupt blob never crashes this layer.
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @returns {object|null}
 */
function loadGameSession(communityId, gameKey) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  return (
    db
      .prepare(`SELECT * FROM game_sessions WHERE community_id=? AND game_key=?`)
      .get(communityId, key) ?? null
  );
}

/**
 * Create-or-replace the live-state row. `stateJson` must be a non-empty
 * string (the caller serializes; empty is refused because state_json is
 * NOT NULL — a silent "" would corrupt the reader).
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {string} stateJson
 * @returns {object} the stored row
 */
function saveGameSession(communityId, gameKey, stateJson) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  const text = String(stateJson ?? "");
  if (!text) throw new Error("game session state_json required");

  db.prepare(`
  INSERT INTO game_sessions (community_id, game_key, state_json, updated_at)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(community_id, game_key) DO UPDATE SET
    state_json = excluded.state_json,
    updated_at = excluded.updated_at
  `).run(communityId, key, text, now());

  return db
    .prepare(`SELECT * FROM game_sessions WHERE community_id=? AND game_key=?`)
    .get(communityId, key);
}

/**
 * Drop the live-state row (puzzle rotation / reset).
 * @returns {boolean} true when a row was removed
 */
function clearGameSession(communityId, gameKey) {
  assertCommunityId(communityId);
  const key = normalizeGameKey(gameKey);
  return (
    db
      .prepare(`DELETE FROM game_sessions WHERE community_id=? AND game_key=?`)
      .run(communityId, key).changes > 0
  );
}

module.exports = {
  getGameSettings,
  getGameSetting,
  upsertGameSetting,
  recordGameScore,
  getBestGameRecord,
  getBestGameRecords,
  listGameRecords,
  loadGameSession,
  saveGameSession,
  clearGameSession,
};
