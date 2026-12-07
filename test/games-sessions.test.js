/**
 * Games live-session + rate-limit unit tests (#928): the in-memory half of
 * the runtime seam. Pins — the #370 monotonic-token clobber guard (stale
 * in-flight owners can never end/touch a session they do not own), lazy
 * expiry + sweep bounds, and the #894 reserve-first rate-limit discipline
 * (burst denied, failed work restores the window, worked keeps it).
 */
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// sessions.js is DB-free (core/cooldowns only) — no loadDb contract needed,
// but state is module-level: reset between tests via the test seam.
const sessions = require("../src/features/games/sessions");

const {
  beginLiveSession,
  getLiveSession,
  touchLiveSession,
  endLiveSessionIfToken,
  endLiveSession,
  sweepLiveSessions,
  tryReserveGameRate,
  settleGameRate,
  resetGameStateForTests,
} = sessions;

const CID = 7;

beforeEach(() => resetGameStateForTests());

describe("games live sessions (#370 guard)", () => {
  it("begin stamps a fresh monotonic token on every session", () => {
    const a = beginLiveSession(CID, "counting", { count: 1 });
    const b = beginLiveSession(CID, "counting", { count: 2 });
    assert.ok(b.token > a.token, "replacement is a NEW session (higher token)");
    assert.equal(getLiveSession(CID, "counting").count, 2);
  });

  it("terminal ops are token-guarded: stale owners lose, owners win", () => {
    const mine = beginLiveSession(CID, "counting");
    assert.equal(touchLiveSession(CID, "counting", mine.token + 999, 5000), false);
    assert.equal(endLiveSessionIfToken(CID, "counting", mine.token + 999), false);
    assert.ok(getLiveSession(CID, "counting"), "wrong token leaves the session alone");

    // The clobber scenario itself: begin a replacement, then try to end with
    // the OLD token — the live game survives.
    const theirs = beginLiveSession(CID, "counting");
    assert.equal(endLiveSessionIfToken(CID, "counting", mine.token), false);
    assert.equal(getLiveSession(CID, "counting").token, theirs.token);

    assert.equal(endLiveSessionIfToken(CID, "counting", theirs.token), true);
    assert.equal(getLiveSession(CID, "counting"), null);
  });

  it("touch extends the window only for the owning token", () => {
    const s = beginLiveSession(CID, "word-chain", {}, { ttlMs: 1000, nowMs: 0 });
    assert.equal(touchLiveSession(CID, "word-chain", s.token, 1000, 900), true);
    assert.equal(getLiveSession(CID, "word-chain", 1500) !== null, true, "extended past the old expiry");
    assert.equal(getLiveSession(CID, "word-chain", 1901), null, "expires at the extended horizon");
  });

  it("expiry is lazy on read AND bounded by the sweep", () => {
    beginLiveSession(CID, "counting", {}, { ttlMs: 100, nowMs: 0 });
    beginLiveSession(CID, "word-chain", {}, { ttlMs: 10_000, nowMs: 0 });
    assert.equal(getLiveSession(CID, "counting", 101), null, "expired = gone on read");
    assert.ok(getLiveSession(CID, "word-chain", 101));

    // The sweep covers entries NO read ever touched (memory bound between events).
    beginLiveSession(CID, "ghost", {}, { ttlMs: 10, nowMs: 0 });
    assert.equal(sweepLiveSessions(101), 1, "sweep removed exactly the expired unread entry");
    assert.equal(getLiveSession(CID, "ghost"), null, "and it is really gone");
    assert.equal(sweepLiveSessions(101), 0, "second sweep is a no-op");
  });

  it("endLiveSession is the unconditional staff-path exit", () => {
    beginLiveSession(CID, "counting");
    assert.equal(endLiveSession(CID, "counting"), true);
    assert.equal(endLiveSession(CID, "counting"), false);
    assert.equal(endLiveSessionIfToken(CID, "counting", 1), false, "nothing left to clobber");
  });

  it("sessions are scoped per (community, game)", () => {
    beginLiveSession(CID, "counting", { marker: "a" });
    beginLiveSession(99, "counting", { marker: "b" });
    beginLiveSession(CID, "word-chain", { marker: "c" });
    assert.equal(getLiveSession(CID, "counting").marker, "a");
    assert.equal(getLiveSession(99, "counting").marker, "b");
    assert.equal(getLiveSession(CID, "word-chain").marker, "c");
  });
});

describe("games rate limits (#894 discipline)", () => {
  const T0 = 1_700_000_000_000;

  it("first unit passes, the burst inside the window is denied", () => {
    const first = tryReserveGameRate(CID, "coop-wordle", "u1", 10, T0);
    assert.equal(first.allowed, true);
    const burst = tryReserveGameRate(CID, "coop-wordle", "u1", 10, T0 + 9_000);
    assert.equal(burst.allowed, false, "in-flight burst cannot re-enter (reserve-first)");
    assert.equal(
      tryReserveGameRate(CID, "coop-wordle", "u1", 10, T0 + 10_001).allowed,
      true,
      "window elapses normally",
    );
  });

  it("cooldownSec 0 is no gate at all — and never stamps (review #3)", () => {
    const first = tryReserveGameRate(CID, "counting", "u1", 0, T0);
    assert.equal(first.allowed, true);
    assert.equal(first.held, undefined, "ungated allowance carries no reservation to settle");
    assert.doesNotThrow(() => settleGameRate(first.mapKey, first.held, true));
    assert.equal(tryReserveGameRate(CID, "counting", "u1", 0, T0).allowed, true);

    // A gated ask at the SAME instant must pass: had the cd-0 calls stamped
    // the key (the bug), isOnCooldown would deny this.
    const gated = tryReserveGameRate(CID, "counting", "u1", 10, T0);
    assert.equal(
      gated.allowed,
      true,
      "cd-0 wrote nothing — a stamp would deny this same-instant gated ask",
    );
  });

  it("failed work restores the window; worked work keeps it (XE-7)", () => {
    const failed = tryReserveGameRate(CID, "coop-wordle", "u2", 10, T0);
    settleGameRate(failed.mapKey, failed.held, false);
    assert.equal(
      tryReserveGameRate(CID, "coop-wordle", "u2", 10, T0 + 1).allowed,
      true,
      "refused/failed guess does not burn the user's window",
    );

    const worked = tryReserveGameRate(CID, "coop-wordle", "u2", 10, T0 + 2);
    settleGameRate(worked.mapKey, worked.held, true);
    assert.equal(
      tryReserveGameRate(CID, "coop-wordle", "u2", 10, T0 + 3).allowed,
      false,
      "worked guess holds the full window",
    );
  });

  it("rate keys are scoped per community + game + user", () => {
    const held = tryReserveGameRate(CID, "coop-wordle", "u3", 10, T0);
    settleGameRate(held.mapKey, held.held, true);
    assert.equal(tryReserveGameRate(99, "coop-wordle", "u3", 10, T0).allowed, true);
    assert.equal(tryReserveGameRate(CID, "counting", "u3", 10, T0).allowed, true);
    assert.equal(tryReserveGameRate(CID, "coop-wordle", "u4", 10, T0).allowed, true);
  });
});
