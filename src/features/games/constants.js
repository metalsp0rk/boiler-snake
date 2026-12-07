/**
 * Games subsystem constants (#928, epic #927).
 *
 * Phase 1 registers ZERO games — this file exists to reserve the component
 * namespace BEFORE any game ships, so a later phase can never claim a prefix
 * another feature already owns (D7). load.js's handler-collision guard
 * (applyFeaturesToRegistry, A2-10/#467) keeps ownership once the handlers
 * land; the constants here are the single-source names both the games
 * feature and any docs will cite.
 */

/**
 * Button customId prefix (D7). Reserved NOW with no handlers registered —
 * phase 2+ button ids must be `gm:<game_key>:<action>[:...]`.
 */
const CUSTOM_ID_BUTTON_PREFIX = "gm:";

/**
 * Modal customId prefix (D7). Reserved NOW with no handlers registered —
 * phase 2+ modal ids must be `gmm:<game_key>:<action>[:...]`.
 */
const CUSTOM_ID_MODAL_PREFIX = "gmm:";

/**
 * Safety ceiling for any games-configurable cooldown window (D9): a game
 * knob may never exceed the platform's configurable-cooldown ceiling —
 * the #429 law (the award-dedupe sweep horizon is defined past the max
 * configurable window; a games knob must never outlive it). Single-source:
 * core/cooldowns.js owns the value.
 */
const MAX_GAME_COOLDOWN_SEC = require("../../core/cooldowns").MAX_CONFIG_COOLDOWN_SEC;

/** Per-user guess-cooldown default once wordle lands (D8; unused in phase 1). */
const DEFAULT_GUESS_COOLDOWN_SEC = 10;

module.exports = {
  CUSTOM_ID_BUTTON_PREFIX,
  CUSTOM_ID_MODAL_PREFIX,
  MAX_GAME_COOLDOWN_SEC,
  DEFAULT_GUESS_COOLDOWN_SEC,
};
