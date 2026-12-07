/**
 * Games subsystem core (#928, epic #927 D2): three community-scoped tables
 * for the shared channel-games engine — one core migration, zero games
 * registered (phase 1 ships dark).
 *
 * - `game_settings`: one row per (community, game_key) — the multi-row
 *   config pattern of `event_channels`, NOT a guild_settings column family.
 *   `game_key` is validated against the in-code registry
 *   (src/features/games/registry.js) by the SERVICE layer before a row ever
 *   exists; the schema deliberately does not CHECK its vocabulary (the
 *   registry is code, a CHECK would be a second, drift-prone source of
 *   truth). `enabled` defaults 0 everywhere (D3: opt-in per game per
 *   community); `channel_id` NULL means "enabled but idling" (the game
 *   reacts only in its configured channel); `settings_json` carries
 *   per-game knobs with per-game validation + clamps (D9).
 * - `game_sessions`: persistent live state for games that must survive a
 *   restart (wordle's puzzle, D6). Counting/word-chain keep live state in
 *   memory instead — this table is for the one phase-4 consumer.
 * - `game_records`: high scores / streaks / history, append-only.
 *   `(community_id, game_key, kind)` lookup index matches the repository's
 *   read predicates exactly (best-per-kind aggregate + recent history).
 *
 * FK posture: plain `REFERENCES communities(id)` per the epic record — snow
 * flakes never cross the repository boundary and a row must never exist
 * unscoped (034 law). No CASCADE: the epic schema is quoted verbatim, and
 * deleting a community with game rows is a deliberate admin cleanup today
 * (no shipped flow deletes communities).
 *
 * @param {import("better-sqlite3").Database} db
 * @param {{ tableExists: Function }} helpers
 */

const CREATE_GAMES_SQL = `
CREATE TABLE IF NOT EXISTS game_settings (
  community_id INTEGER NOT NULL REFERENCES communities(id),
  game_key     TEXT NOT NULL,
  enabled      INTEGER NOT NULL DEFAULT 0,
  channel_id   TEXT,
  settings_json TEXT,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (community_id, game_key)
);

CREATE TABLE IF NOT EXISTS game_sessions (
  community_id INTEGER NOT NULL REFERENCES communities(id),
  game_key     TEXT NOT NULL,
  state_json   TEXT NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (community_id, game_key)
);

CREATE TABLE IF NOT EXISTS game_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id INTEGER NOT NULL REFERENCES communities(id),
  game_key     TEXT NOT NULL,
  channel_id   TEXT,
  kind         TEXT NOT NULL,
  value        INTEGER NOT NULL,
  achieved_at  INTEGER NOT NULL,
  meta_json    TEXT
);

CREATE INDEX IF NOT EXISTS idx_game_records_lookup
  ON game_records(community_id, game_key, kind);
`;

/**
 * @param {import("better-sqlite3").Database} db
 * @param {{ tableExists: Function }} helpers
 * @returns {boolean} true when this pass created the tables
 */
function up(db, { tableExists }) {
  if (!tableExists("communities")) {
    throw new Error(
      "083_games: the 'communities' table is missing — migration 034_communities must run first; " +
        "game rows are community-scoped and must never be created unscoped",
    );
  }

  const fresh = !tableExists("game_settings");
  // CREATE IF NOT EXISTS on every object: full-replay idempotency contract
  // (migrate.js #202) — replaying this up() on an applied DB is a no-op.
  db.exec(CREATE_GAMES_SQL);
  if (fresh) {
    console.log(
      "[db] Migration 083_games: created game_settings + game_sessions + game_records (#928)",
    );
  }
  return fresh;
}

module.exports = { id: "083_games", up };
