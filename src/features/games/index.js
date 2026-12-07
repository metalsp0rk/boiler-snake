/**
 * Games subsystem feature (#928, epic #927 phase 1): core config
 * (game_settings), registry, /games command surface, live-session +
 * rate-limit state, and the MessageCreate routing entry.
 *
 * SHIPS DARK: phase 1 registers ZERO games — `/games` answers honestly, the
 * pipeline seam short-circuits, and no user-facing docs ship yet (the docs
 * obligation is discharged with phase 2 / #929, stated in the PR body).
 * Counting lands in #929, word-chain in #930, co-op wordle in #931; each
 * registers itself through src/features/games/registry.js and (if needed)
 * extends this module's boot hooks.
 *
 * load.js contract: { name, commands, handlers, handlerApi, start }.
 * No registerEvents — the MessageCreate seam lives in the ordered pipeline
 * (src/bot/pipelines.js step 11), not in a per-feature listener.
 */

const { commands, handlers, handlerApi } = require("./commands");

/**
 * Boot hook (guarded per-feature by load.js): NO-OP in phase 1 — there is
 * nothing to schedule until a game ships (load.js idempotency contract).
 * PHASE-2 OBLIGATION (epic #927 ticker seam): the first live game must
 * register the shared core/scheduler job that (a) drives wordle's rotation
 * via onRefreshTick (phase 4) AND (b) runs the memory bounds exported by
 * sessions.js — sweepLiveSessions() + sweepGameRateLimits(). Until a game
 * registers, both maps stay empty and nothing may be scheduled here.
 * @param {object|null} supervisor
 * @param {object} [featureCtx]
 */
function start(supervisor, featureCtx) {
  void supervisor;
  void featureCtx;
}

module.exports = {
  name: "games",
  commands,
  handlers,
  handlerApi,
  start,
};
