/**
 * Games live-session + rate-limit state (#928, epic #927 § Runtime seams).
 *
 * In-memory per process, keyed `${communityId}:${gameKey}`: counting and
 * word-chain live games live HERE (D6: a restart resets the live game;
 * records persist). Wordle's puzzle is the exception — it persists through
 * `game_sessions` via the repository, and this map only caches its hot state.
 *
 * #370 clobber guard, the reactionRoles pending-capture idiom: every `begin`
 * stamps a MONOTONIC session token; terminal/touch ops after an await must
 * carry the token, so a stale in-flight unit can never clobber a session
 * begun after it consumed the previous one (the CI-observed class: slow
 * capture clearing the NEXT pending op with zero logs).
 *
 * Rate-limits ride core/cooldowns.js (#894 reserve-first + release
 * settlement): a game's per-user guess cooldown (wordle, D8) asks
 * `tryReserveGameRate` BEFORE the awaited work and settles it with
 * `settleGameRate(worked)` — a refused/failed guess does not burn the
 * window, and a burst cannot slip through while the first handling is in
 * flight.
 */

const {
  sweepCooldownMap,
  isOnCooldown,
  reserveCooldown,
  releaseCooldownReservation,
  COOLDOWN_SWEEP_MAX_AGE_MS,
} = require("../../core/cooldowns");

/** Default live-session idle horizon; a game may pass a shorter/longer ttl. */
const DEFAULT_LIVE_SESSION_TTL_MS = 60 * 60 * 1000;

/** communityId:gameKey → live session (in-memory, D6). */
const liveSessions = new Map();

/** Monotonic session token source (#370 — see module header). */
let sessionSeq = 0;

function liveSessionKey(communityId, gameKey) {
  return `${communityId}:${String(gameKey).trim()}`;
}

/**
 * Begin (or replace) the live session for a game. EVERY set stamps a fresh
 * token — replacing a live session is a new game, and any in-flight unit
 * holding the old token is fenced out of terminal ops.
 *
 * @param {number} communityId
 * @param {string} gameKey
 * @param {object} [session] game-shaped fields (state, counters, …)
 * @param {{ ttlMs?: number, nowMs?: number }} [opts]
 * @returns {object} the stored session (carries `token` + `expiresAt`)
 */
function beginLiveSession(communityId, gameKey, session = {}, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const ttl = Number.isFinite(opts.ttlMs) && opts.ttlMs > 0
    ? opts.ttlMs
    : DEFAULT_LIVE_SESSION_TTL_MS;
  const stored = {
    ...session,
    token: ++sessionSeq,
    expiresAt: nowMs + ttl,
  };
  liveSessions.set(liveSessionKey(communityId, gameKey), stored);
  return stored;
}

/**
 * The live session when present and unexpired; an expired entry is dropped
 * on read (lazy expiry — the sweep only bounds memory between events).
 */
function getLiveSession(communityId, gameKey, nowMs = Date.now()) {
  const k = liveSessionKey(communityId, gameKey);
  const session = liveSessions.get(k);
  if (!session) return null;
  if (nowMs > session.expiresAt) {
    liveSessions.delete(k);
    return null;
  }
  return session;
}

/**
 * Push expiry forward — ONLY while the caller's token still owns the slot
 * (#370: a stale unit must not extend a session it does not own).
 * @returns {boolean} true when the touch landed
 */
function touchLiveSession(communityId, gameKey, token, ttlMs, nowMs = Date.now()) {
  const session = liveSessions.get(liveSessionKey(communityId, gameKey));
  if (!session || session.token !== token) return false;
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_LIVE_SESSION_TTL_MS;
  session.expiresAt = nowMs + ttl;
  return true;
}

/**
 * End the live session — ONLY while the caller's token still owns it
 * (#370). Replaces the naive delete for every post-await terminal op.
 * @returns {boolean} true when THIS session was removed
 */
function endLiveSessionIfToken(communityId, gameKey, token) {
  const k = liveSessionKey(communityId, gameKey);
  const session = liveSessions.get(k);
  if (session && session.token === token) {
    liveSessions.delete(k);
    return true;
  }
  return false;
}

/** Unconditional end (sync config paths: staff disable, tests). */
function endLiveSession(communityId, gameKey) {
  return liveSessions.delete(liveSessionKey(communityId, gameKey));
}

/**
 * Drop expired sessions so the map stays bounded between lazy reads.
 * @returns {number} entries removed
 */
function sweepLiveSessions(nowMs = Date.now()) {
  let removed = 0;
  for (const [k, session] of liveSessions.entries()) {
    if (nowMs > session.expiresAt) {
      liveSessions.delete(k);
      removed += 1;
    }
  }
  return removed;
}

// ────────────────────────────────────────────────────────────────────────────
// Per-user rate-limits (core/cooldowns wrapper, #894 discipline)
// ────────────────────────────────────────────────────────────────────────────

/** (community, game, user) rate-limit windows. */
const gameRateLimits = new Map();

function gameRateKey(communityId, gameKey, userId) {
  return `${communityId}:${String(gameKey).trim()}:${String(userId).trim()}`;
}

/**
 * Ask to run one unit of rate-limited game work for a user.
 * Pair with settleGameRate EXACTLY like reserveCooldown/releaseCooldown-
 * Reservation (module header). cooldownSec 0 (or non-positive) ⇒ always
 * allowed, NEVER stamped (no map churn for ungated games).
 *
 * @returns {{ allowed: boolean, held?: { stamp: number, previous: number|undefined }, mapKey: string }}
 */
function tryReserveGameRate(communityId, gameKey, userId, cooldownSec, nowMs = Date.now()) {
  const mapKey = gameRateKey(communityId, gameKey, userId);
  if (Math.max(0, Number(cooldownSec) || 0) <= 0) {
    return { allowed: true, mapKey }; // no gate, no stamp
  }
  if (isOnCooldown(gameRateLimits, mapKey, cooldownSec, nowMs)) {
    return { allowed: false, mapKey };
  }
  const held = reserveCooldown(gameRateLimits, mapKey, nowMs);
  return { allowed: true, held, mapKey };
}

/**
 * Settle a reservation: worked=true keeps the window; failed work restores
 * the previous stamp (never a newer winner's — core/cooldowns rule). An
 * ungated (cooldownSec ≤ 0) allowance carries no reservation: nothing to do.
 */
function settleGameRate(mapKey, held, worked) {
  if (!held) return;
  releaseCooldownReservation(gameRateLimits, mapKey, held, Boolean(worked));
}

/**
 * Bound the rate-limit map (#429 law: never evict inside a legitimate
 * configurable window — the shared horizon already clears that bar).
 */
function sweepGameRateLimits(nowMs = Date.now()) {
  void nowMs; // sweepCooldownMap reads its own clock (shared helper)
  sweepCooldownMap(gameRateLimits, COOLDOWN_SWEEP_MAX_AGE_MS);
}

/** Test-only: full in-memory reset (loadDb resets module state per file;
 * this seam covers resets within one process). */
function resetGameStateForTests() {
  liveSessions.clear();
  gameRateLimits.clear();
  sessionSeq = 0;
}

module.exports = {
  DEFAULT_LIVE_SESSION_TTL_MS,
  beginLiveSession,
  getLiveSession,
  touchLiveSession,
  endLiveSessionIfToken,
  endLiveSession,
  sweepLiveSessions,
  tryReserveGameRate,
  settleGameRate,
  sweepGameRateLimits,
  resetGameStateForTests,
};
