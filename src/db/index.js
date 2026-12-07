/**
 * Database facade — opens SQLite, runs migrations, re-exports repositories.
 *
 * Callers may continue to `require("../db")` or `require("./db")`; the root
 * `src/db.js` re-exports this module for a stable public path.
 */

const { db, now, dbPath } = require("./connection");
const { runMigrations } = require("./migrate");
const { MAX_SAFE_XP } = require("../core/xpMath");

// Apply schema + migrations once on load (same timing as legacy db.js).
runMigrations();

const users = require("./repositories/users");
const guildSettings = require("./repositories/guildSettings");
const activity = require("./repositories/activity");
const levelRoles = require("./repositories/levelRoles");
const commandChannels = require("./repositories/commandChannels");
const youtube = require("./repositories/youtube");
const honeypot = require("./repositories/honeypot");
const reactionRoles = require("./repositories/reactionRoles");
const eventReminders = require("./repositories/eventReminders");
const staffRoles = require("./repositories/staffRoles");
const staffNotes = require("./repositories/staffNotes");
const warnings = require("./repositories/warnings");
const tickets = require("./repositories/tickets");
const ticketReports = require("./repositories/ticketReports");
const userChannelActivity = require("./repositories/userChannelActivity");
const commandPermissionOauth = require("./repositories/commandPermissionOauth");
const twitch = require("./repositories/twitch");
const twitchEventsub = require("./repositories/twitchEventsub");
const rss = require("./repositories/rss");
const githubWatches = require("./repositories/githubWatches");
const gorkAccess = require("./repositories/gorkAccess");
const gorkMemory = require("./repositories/gorkMemory");
const gorkBudget = require("./repositories/gorkBudget");
const automodSettings = require("./repositories/automodSettings");
const automodCases = require("./repositories/automodCases");
const automodCaseActions = require("./repositories/automodCaseActions");
const gorkInteractions = require("./repositories/gorkInteractions");
const webSessions = require("./repositories/webSessions");
const adminAudit = require("./repositories/adminAudit");
const fluxerOAuthTransactions = require("./repositories/fluxerOAuthTransactions");
const bridges = require("./repositories/bridges");
const userLinks = require("./repositories/userLinks");
const events = require("./repositories/events");
const banRecords = require("./repositories/banRecords");
const banAppeals = require("./repositories/banAppeals");
const gameSettings = require("./repositories/gameSettings");

module.exports = {
  db,
  now,
  dbPath,
  MAX_SAFE_XP,

  // guild settings
  getGuildSettings: guildSettings.getGuildSettings,
  updateGuildSettings: guildSettings.updateGuildSettings,

  // users / XP
  addXp: users.addXp,
  applyDecay: users.applyDecay,
  getXp: users.getXp,
  getUser: users.getUser,
  searchUsers: users.searchUsers,
  USER_SEARCH_LIMIT: users.SEARCH_LIMIT,
  topUsers: users.topUsers,
  // allUsersInGuild retired (audit P2, #207): the repository function was
  // renamed to allUsersInCommunity and this mapping shipped `undefined`.
  // Community-scoped enumeration callers require the repository directly
  // (see src/features/decay) — the guild-flavored name is what invited
  // cross-community stale-snapshot bugs (#191).

  // activity (XP / decay)
  logActivity: activity.logActivity,
  countMessagesInWindow: activity.countMessagesInWindow,

  // user channel activity (staff analytics — not XP-gated)
  IGNORE_KINDS: userChannelActivity.IGNORE_KINDS,
  BACKFILL_STATUSES: userChannelActivity.BACKFILL_STATUSES,
  utcDayKey: userChannelActivity.utcDayKey,
  utcDayKeyDaysAgo: userChannelActivity.utcDayKeyDaysAgo,
  normalizeIgnoreKind: userChannelActivity.normalizeIgnoreKind,
  ensureGuildActivitySettings: userChannelActivity.ensureGuildActivitySettings,
  getGuildActivitySettings: userChannelActivity.getGuildActivitySettings,
  patchGuildActivitySettings: userChannelActivity.patchGuildActivitySettings,
  incrementDaily: userChannelActivity.incrementDaily,
  addActivityIgnore: userChannelActivity.addActivityIgnore,
  removeActivityIgnore: userChannelActivity.removeActivityIgnore,
  listActivityIgnore: userChannelActivity.listActivityIgnore,
  isActivityIgnored: userChannelActivity.isActivityIgnored,
  getActivityIgnoreSets: userChannelActivity.getActivityIgnoreSets,
  sumByChannel: userChannelActivity.sumByChannel,
  totalPosts: userChannelActivity.totalPosts,
  totalChannelPosts: userChannelActivity.totalPosts,
  earliestTrackedDay: userChannelActivity.earliestTrackedDay,
  guildActivityStats: userChannelActivity.guildActivityStats,
  guildDailyMessageTotals: userChannelActivity.guildDailyMessageTotals,
  getUserActivityMeta: userChannelActivity.getUserActivityMeta,
  upsertUserActivityMeta: userChannelActivity.upsertUserActivityMeta,
  getBackfillCursor: userChannelActivity.getBackfillCursor,
  upsertBackfillCursor: userChannelActivity.upsertBackfillCursor,
  guildHasActiveBackfill: userChannelActivity.guildHasActiveBackfill,
  getGuildChannelBackfillCursor: userChannelActivity.getGuildChannelBackfillCursor,
  upsertGuildChannelBackfillCursor:
    userChannelActivity.upsertGuildChannelBackfillCursor,
  guildChannelBackfillProgress: userChannelActivity.guildChannelBackfillProgress,

  // voice sessions repository + facade entries retired (audit-2026-10 #204):
  // no feature ever wrote voice_sessions (migration 040 drops the dead table).

  // level roles
  upsertLevelRole: levelRoles.upsertLevelRole,
  deleteLevelRole: levelRoles.deleteLevelRole,
  listLevelRoles: levelRoles.listLevelRoles,
  getRoleDropState: levelRoles.getRoleDropState,
  setRoleBelowSince: levelRoles.setRoleBelowSince,
  listPendingRoleDrops: levelRoles.listPendingRoleDrops,
  listCommunityIdsWithPendingRoleDrops:
    levelRoles.listCommunityIdsWithPendingRoleDrops,

  // command channel restriction
  addAllowedCommandChannel: commandChannels.addAllowedCommandChannel,
  removeAllowedCommandChannel: commandChannels.removeAllowedCommandChannel,
  listAllowedCommandChannels: commandChannels.listAllowedCommandChannels,

  // YouTube
  normalizeYoutubeName: youtube.normalizeYoutubeName,
  getYoutubeChannels: youtube.getYoutubeChannels,
  getAllYoutubeChannels: youtube.getAllYoutubeChannels,
  getYoutubeChannelById: youtube.getYoutubeChannelById,
  addYoutubeChannel: youtube.addYoutubeChannel,
  removeYoutubeChannel: youtube.removeYoutubeChannel,
  updateYoutubeChannelLastChecked: youtube.updateYoutubeChannelLastChecked,
  markYoutubeLiveNotified: youtube.markYoutubeLiveNotified,
  bumpYoutubeNotifyFailures: youtube.bumpYoutubeNotifyFailures,
  resetYoutubeNotifyFailures: youtube.resetYoutubeNotifyFailures,
  markYoutubeChannelCheckedAt: youtube.markYoutubeChannelCheckedAt,
  // cleanupOldNotifications retired (audit-2026-10 #204): an un-wired
  // data-deleter over youtube_channels; nothing ever called it.
  cleanupMalformedYoutubeChannels: youtube.cleanupMalformedYoutubeChannels,

  // Twitch
  normalizeTwitchLogin: twitch.normalizeTwitchLogin,
  getTwitchChannels: twitch.getTwitchChannels,
  getAllTwitchChannels: twitch.getAllTwitchChannels,
  getTwitchChannel: twitch.getTwitchChannel,
  getTwitchSubsByBroadcaster: twitch.getTwitchSubsByBroadcaster,
  addTwitchChannel: twitch.addTwitchChannel,
  removeTwitchChannel: twitch.removeTwitchChannel,
  updateTwitchChannelLiveState: twitch.updateTwitchChannelLiveState,
  claimTwitchStream: twitch.claimTwitchStream,
  releaseTwitchStreamClaim: twitch.releaseTwitchStreamClaim,
  claimTwitchOffline: twitch.claimTwitchOffline,
  releaseTwitchOfflineClaim: twitch.releaseTwitchOfflineClaim,
  recordTwitchOfflineAnnouncement: twitch.recordTwitchOfflineAnnouncement,
  setTwitchChannelOfflineFlag: twitch.setTwitchChannelOfflineFlag,
  setTwitchChannelMediaFlags: twitch.setTwitchChannelMediaFlags,
  setTwitchChannelNotifyTargets: twitch.setTwitchChannelNotifyTargets,
  updateTwitchChannelClipState: twitch.updateTwitchChannelClipState,
  updateTwitchChannelVideoState: twitch.updateTwitchChannelVideoState,
  // Twitch EventSub subscription state
  EVENTSUB_TYPES: twitchEventsub.EVENTSUB_TYPES,
  isValidEventsubType: twitchEventsub.isValidEventsubType,
  getTwitchEventsubSubs: twitchEventsub.getTwitchEventsubSubs,
  getTwitchEventsubSubsForBroadcaster:
    twitchEventsub.getTwitchEventsubSubsForBroadcaster,
  getTwitchEventsubSub: twitchEventsub.getTwitchEventsubSub,
  upsertTwitchEventsubSub: twitchEventsub.upsertTwitchEventsubSub,
  markTwitchEventsubSubStatus: twitchEventsub.markTwitchEventsubSubStatus,
  deleteTwitchEventsubSub: twitchEventsub.deleteTwitchEventsubSub,

  // RSS feed notifications (issue #305: rss_feeds + bounded rss_seen; the
  // youtube repository shape, facade names carry the Rss prefix)
  RSS_SEEN_CAP: rss.SEEN_CAP,
  addRssFeed: rss.addFeed,
  removeRssFeed: rss.removeFeed,
  getRssFeed: rss.getFeed,
  rssFeedExists: rss.feedExists,
  listRssFeedsForCommunity: rss.listFeedsForCommunity,
  listAllRssFeeds: rss.listAllFeeds,
  countRssFeedsForCommunity: rss.countFeedsForCommunity,
  updateRssFeedWatermark: rss.updateFeedWatermark,
  recordRssFeedSuccess: rss.recordFeedSuccess,
  recordRssFeedFailure: rss.recordFeedFailure,
  addRssSeenEntry: rss.addSeenEntry,
  isRssSeen: rss.isSeenEntry,
  listRssSeenKeysForFeed: rss.listSeenKeysForFeed,
  pruneRssSeenForFeed: rss.pruneSeenForFeed,
  clearRssSeenForFeed: rss.clearSeenForFeed,

  // GitHub releases
  normalizeGithubRepo: githubWatches.normalizeGithubRepo,
  getGithubWatches: githubWatches.getGithubWatches,
  getAllGithubWatches: githubWatches.getAllGithubWatches,
  getGithubWatch: githubWatches.getGithubWatch,
  addGithubWatch: githubWatches.addGithubWatch,
  removeGithubWatch: githubWatches.removeGithubWatch,
  updateGithubWatch: githubWatches.updateGithubWatch,
  updateGithubWatchReleaseState: githubWatches.updateGithubWatchReleaseState,
  bumpGithubNotifyFailures: githubWatches.bumpGithubNotifyFailures,
  resetGithubNotifyFailures: githubWatches.resetGithubNotifyFailures,

  // staff roles (generalized from honeypot_exempt_roles; junior | senior)
  STAFF_LEVELS: staffRoles.STAFF_LEVELS,
  normalizeStaffLevel: staffRoles.normalizeStaffLevel,
  addStaffRole: staffRoles.addStaffRole,
  insertStaffRoleIfMissing: staffRoles.insertStaffRoleIfMissing,
  setStaffRoleLevel: staffRoles.setStaffRoleLevel,
  removeStaffRole: staffRoles.removeStaffRole,
  listStaffRoles: staffRoles.listStaffRoles,
  listSeniorStaffRoles: staffRoles.listSeniorStaffRoles,
  memberHasStaffRole: staffRoles.memberHasStaffRole,
  memberHasSeniorStaffRole: staffRoles.memberHasSeniorStaffRole,
  getStaffRole: staffRoles.getStaffRole,

  // command permission OAuth (slash visibility sync)
  getCommandPermissionOauth: commandPermissionOauth.getCommandPermissionOauth,
  getCommandPermissionOauthStatus:
    commandPermissionOauth.getCommandPermissionOauthStatus,
  upsertCommandPermissionOauth:
    commandPermissionOauth.upsertCommandPermissionOauth,
  updateCommandPermissionAccessToken:
    commandPermissionOauth.updateCommandPermissionAccessToken,
  setCommandPermissionSyncResult:
    commandPermissionOauth.setCommandPermissionSyncResult,
  deleteCommandPermissionOauth:
    commandPermissionOauth.deleteCommandPermissionOauth,
  hasCommandPermissionOauth: commandPermissionOauth.hasCommandPermissionOauth,

  // honeypot (exempt-role aliases → same table as staff_roles)
  addHoneypotChannel: honeypot.addHoneypotChannel,
  getHoneypotChannel: honeypot.getHoneypotChannel,
  setHoneypotWarningMessage: honeypot.setHoneypotWarningMessage,
  removeHoneypotChannel: honeypot.removeHoneypotChannel,
  listHoneypotChannels: honeypot.listHoneypotChannels,
  isHoneypotChannel: honeypot.isHoneypotChannel,
  isHoneypotWarningMessage: honeypot.isHoneypotWarningMessage,
  listAllHoneypotWarnings: honeypot.listAllHoneypotWarnings,
  addHoneypotExemptRole: staffRoles.addStaffRole,
  removeHoneypotExemptRole: staffRoles.removeStaffRole,
  listHoneypotExemptRoles: staffRoles.listStaffRoles,
  memberHasHoneypotExemptRole: staffRoles.memberHasStaffRole,
  // #469 (F2-11): moderation-PII erasure primitives
  deleteVoidedWarningsOlderThan: warnings.deleteVoidedWarningsOlderThan,
  deleteErasedNotesOlderThan: staffNotes.deleteErasedNotesOlderThan,
  ERASED_NOTE_CONTENT: staffNotes.ERASED_NOTE_CONTENT,
  // #822 (audit r3): the post-#469 moderation-PII family joins the erasure
  // bus (four opt-in knobs; automod_case_actions rides the cases knob).
  deleteTerminalAutomodCasesOlderThan:
    automodCases.deleteTerminalAutomodCasesOlderThan,
  deleteAutomodCaseActionsOlderThan:
    automodCaseActions.deleteAutomodCaseActionsOlderThan,
  deleteSettledBanRecordsOlderThan: banRecords.deleteSettledBanRecordsOlderThan,
  deleteSettledBanAppealsOlderThan: banAppeals.deleteSettledBanAppealsOlderThan,
  deleteTicketReportsOlderThan: ticketReports.deleteTicketReportsOlderThan,
  addHoneypotBanRole: honeypot.addHoneypotBanRole,
  removeHoneypotBanRole: honeypot.removeHoneypotBanRole,
  listHoneypotBanRoles: honeypot.listHoneypotBanRoles,
  isHoneypotBanRole: honeypot.isHoneypotBanRole,
  findHoneypotBanRolesAmong: honeypot.findHoneypotBanRolesAmong,

  // reaction roles
  createReactionRolePanel: reactionRoles.createReactionRolePanel,
  getReactionRolePanel: reactionRoles.getReactionRolePanel,
  listReactionRolePanels: reactionRoles.listReactionRolePanels,
  updateReactionRolePanelText: reactionRoles.updateReactionRolePanelText,
  deleteReactionRolePanel: reactionRoles.deleteReactionRolePanel,
  isReactionRolePanel: reactionRoles.isReactionRolePanel,
  upsertReactionRoleOption: reactionRoles.upsertReactionRoleOption,
  deleteReactionRoleOption: reactionRoles.deleteReactionRoleOption,
  listReactionRoleOptions: reactionRoles.listReactionRoleOptions,
  getReactionRoleOption: reactionRoles.getReactionRoleOption,
  countReactionRoleOptions: reactionRoles.countReactionRoleOptions,
  listReactionRoleLevelRequirements: reactionRoles.listReactionRoleLevelRequirements,
  recordReactionRoleClaim: reactionRoles.recordReactionRoleClaim,
  deleteReactionRoleClaim: reactionRoles.deleteReactionRoleClaim,
  countReactionRoleClaimsForRole: reactionRoles.countReactionRoleClaimsForRole,
  // #466 (E2-11): the deferred-grant sweep's backlog query.
  listResumableReactionRoleClaims: reactionRoles.listResumableReactionRoleClaims,

  // scheduled event reminders
  getEventReminderSettings: eventReminders.getEventReminderSettings,
  createEventReminderConfig: eventReminders.createEventReminderConfig,
  getEventReminderConfigById: eventReminders.getEventReminderConfigById,
  getConfigByScheduledEventId: eventReminders.getConfigByScheduledEventId,
  getAnyConfigByScheduledEventId: eventReminders.getAnyConfigByScheduledEventId,
  getConfigByShortname: eventReminders.getConfigByShortname,
  listEventReminderConfigs: eventReminders.listEventReminderConfigs,
  listAllActiveEventReminderConfigs: eventReminders.listAllActiveEventReminderConfigs,
  updateEventReminderConfig: eventReminders.updateEventReminderConfig,
  clearEventReminderConfig: eventReminders.clearEventReminderConfig,
  clearEventReminderConfigById: eventReminders.clearEventReminderConfigById,
  setOffsetFireTimes: eventReminders.setOffsetFireTimes,
  claimDueReminders: eventReminders.claimDueReminders,
  markReminderSent: eventReminders.markReminderSent,
  retireReminderOffset: eventReminders.retireReminderOffset,
  markReminderRetry: eventReminders.markReminderRetry,
  reminderRetryDelayMs: eventReminders.reminderRetryDelayMs,
  isEventReminderOptedOut: eventReminders.isEventReminderOptedOut,
  setEventReminderOptOut: eventReminders.setEventReminderOptOut,
  clearEventReminderOptOut: eventReminders.clearEventReminderOptOut,
  isEventReminderMuted: eventReminders.isEventReminderMuted,
  setEventReminderMute: eventReminders.setEventReminderMute,
  clearEventReminderMute: eventReminders.clearEventReminderMute,
  listEventReminderMutes: eventReminders.listEventReminderMutes,
  clearEventReminderMutesForEvent: eventReminders.clearEventReminderMutesForEvent,
  isUserBlockedFromEventReminders: eventReminders.isUserBlockedFromEventReminders,
  listActiveEventReminderRoleIds: eventReminders.listActiveEventReminderRoleIds,

  // staff notes
  MAX_NOTE_CONTENT: staffNotes.MAX_NOTE_CONTENT,
  normalizeNoteContent: staffNotes.normalizeNoteContent,
  createStaffNote: staffNotes.createStaffNote,
  getStaffNoteById: staffNotes.getStaffNoteById,
  getStaffNote: staffNotes.getStaffNote,
  listStaffNotes: staffNotes.listStaffNotes,
  listRecentStaffNotes: staffNotes.listRecentStaffNotes,
  countStaffNotes: staffNotes.countStaffNotes,
  updateStaffNote: staffNotes.updateStaffNote,
  softDeleteStaffNote: staffNotes.softDeleteStaffNote,

  // warnings
  MAX_WARN_REASON: warnings.MAX_WARN_REASON,
  MAX_EVIDENCE_TEXT: warnings.MAX_EVIDENCE_TEXT,
  MAX_EXPIRY_DAYS: warnings.MAX_EXPIRY_DAYS,
  normalizeWarnReason: warnings.normalizeWarnReason,
  normalizeEvidenceText: warnings.normalizeEvidenceText,
  normalizeEvidenceMessageUrl: warnings.normalizeEvidenceMessageUrl,
  normalizeExpiryDays: warnings.normalizeExpiryDays,
  expiresAtFromDays: warnings.expiresAtFromDays,
  resolveExpiryDays: warnings.resolveExpiryDays,
  createWarning: warnings.createWarning,
  getWarningById: warnings.getWarningById,
  getWarning: warnings.getWarning,
  listWarnings: warnings.listWarnings,
  countWarnings: warnings.countWarnings,
  listGuildWarnings: warnings.listGuildWarnings,
  countGuildWarnings: warnings.countGuildWarnings,
  normalizeWarnState: warnings.normalizeWarnState,
  countActiveWarnings: warnings.countActiveWarnings,
  listExpiredActiveWarnings: warnings.listExpiredActiveWarnings,
  voidWarning: warnings.voidWarning,

  // tickets
  MAX_TICKET_REASON: tickets.MAX_TICKET_REASON,
  normalizeTicketReason: tickets.normalizeTicketReason,
  getTicketSettings: tickets.getTicketSettings,
  canUserCreateTicket: tickets.canUserCreateTicket,
  claimTicketCreateSlot: tickets.claimTicketCreateSlot,
  releaseTicketCreateSlot: tickets.releaseTicketCreateSlot,
  createTicket: tickets.createTicket,
  getTicketById: tickets.getTicketById,
  getTicketByChannel: tickets.getTicketByChannel,
  getTicketByNumber: tickets.getTicketByNumber,
  getTicketByTranscriptToken: tickets.getTicketByTranscriptToken,
  claimTicket: tickets.claimTicket,
  transferTicket: tickets.transferTicket,
  addTicketStaff: tickets.addTicketStaff,
  removeTicketStaff: tickets.removeTicketStaff,
  setTicketSensitive: tickets.setTicketSensitive,
  setTicketUnsensitive: tickets.setTicketUnsensitive,
  addTicketMember: tickets.addTicketMember,
  removeTicketMember: tickets.removeTicketMember,
  listTicketMembers: tickets.listTicketMembers,
  listTicketStaff: tickets.listTicketStaff,
  listOpenTickets: tickets.listOpenTickets,
  listTickets: tickets.listTickets,
  listArchivedTickets: tickets.listArchivedTickets,
  countArchivedTickets: tickets.countArchivedTickets,
  listArchivedTicketsForGuilds: tickets.listArchivedTicketsForGuilds,
  listArchivedTicketsForUser: tickets.listArchivedTicketsForUser,
  countArchivedTicketsForUser: tickets.countArchivedTicketsForUser,
  countArchivedTicketsForGuilds: tickets.countArchivedTicketsForGuilds,
  hasTicketMember: tickets.hasTicketMember,
  hasTicketStaff: tickets.hasTicketStaff,
  hasTicketMessageAuthor: tickets.hasTicketMessageAuthor,
  markTicketClosed: tickets.markTicketClosed,
  closeTicketSensitive: tickets.closeTicketSensitive,
  closeTicketArchived: tickets.closeTicketArchived,
  claimTicketArchive: tickets.claimTicketArchive,
  releaseTicketArchiveClaim: tickets.releaseTicketArchiveClaim,
  ARCHIVE_CLAIM_LEASE_MS: tickets.ARCHIVE_CLAIM_LEASE_MS,
  listTicketTranscriptTokens: tickets.listTicketTranscriptTokens,
  markTicketClosedByChannelDelete: tickets.markTicketClosedByChannelDelete,
  saveTicketMessages: tickets.saveTicketMessages,
  listTicketMessages: tickets.listTicketMessages,
  generateTranscriptToken: tickets.generateTranscriptToken,
  setTicketArchiveMessageId: tickets.setTicketArchiveMessageId,

  // ticket reports (#745: Report Post / Report User side table; the nudge
  // query + read accessor — writers get { ok:false, error }, never a throw)
  REPORT_KINDS: ticketReports.REPORT_KINDS,
  insertTicketReport: ticketReports.insertTicketReport,
  getTicketReport: ticketReports.getTicketReport,
  findOpenReportForMessage: ticketReports.findOpenReportForMessage,

  // gork access control (per-guild user blocks)
  addGorkBlock: gorkAccess.addGorkBlock,
  removeGorkBlock: gorkAccess.removeGorkBlock,
  isGorkBlocked: gorkAccess.isGorkBlocked,
  listGorkBlocks: gorkAccess.listGorkBlocks,

  // gork community memory (per-person memory rows, roadmap §7.16)
  gorkMemoryUpsert: gorkMemory.upsertMemory,
  gorkMemoryListForSubjects: gorkMemory.listForSubjects,
  gorkMemoryListForSubject: gorkMemory.listForSubject,
  gorkMemoryListForGuild: gorkMemory.listForGuild,
  gorkMemoryGetById: gorkMemory.getById,
  gorkMemoryDeleteById: gorkMemory.deleteById,
  gorkMemoryDeleteForSubject: gorkMemory.deleteForSubject,
  gorkMemoryDeleteForGuild: gorkMemory.deleteForGuild,
  gorkMemoryCountForGuild: gorkMemory.countForGuild,
  gorkMemoryTouch: gorkMemory.touchMemories,

  // gork daily usage budget (per-scope, roadmap §7.17)
  resolveGorkBudget: gorkBudget.resolveBudget,
  clampGorkDailyLimit: gorkBudget.clampDailyLimit,
  upsertGorkBudgetRule: gorkBudget.upsertGorkBudgetRule,
  deleteGorkBudgetRule: gorkBudget.deleteGorkBudgetRule,
  listGorkBudgetRules: gorkBudget.listGorkBudgetRules,
  getGorkUsage: gorkBudget.getGorkUsage,
  incrementGorkUsage: gorkBudget.incrementGorkUsage,

  // auto-moderation guild settings + daily case budget (#725, epic #723 —
  // SEPARATE from the gork budget; day-rollover counter, consume-on-accept).
  // Constants/clamps are re-exported from the repository for the feature
  // module and later automod issues (#726 referral gate, #728 harness).
  AUTOMOD_ACTIONS: automodSettings.AUTOMOD_ACTIONS,
  AUTOMOD_MODES: automodSettings.AUTOMOD_MODES,
  AUTOMOD_RULES_MAX_LEN: automodSettings.AUTOMOD_RULES_MAX_LEN,
  automodModeColumn: automodSettings.automodModeColumn,
  normalizeAutomodMode: automodSettings.normalizeAutomodMode,
  getAutomodBudget: automodSettings.getAutomodBudget,
  consumeAutomodCase: automodSettings.consumeAutomodCase,
  setAutomodPause: automodSettings.setAutomodPause,
  clearAutomodPause: automodSettings.clearAutomodPause,
  isAutomodPaused: automodSettings.isAutomodPaused,

  // auto-moderation case intake (#726, epic #723). Staff referral writes a
  // `recorded` row (per-community A-n, the N-n note precedent); #727/#728 read
  // it and move status through processing → complete/failed.
  AUTOMOD_CASE_STATUSES: automodCases.AUTOMOD_CASE_STATUSES,
  AUTOMOD_CASE_RESOLUTIONS: automodCases.AUTOMOD_CASE_RESOLUTIONS,
  AUTOMOD_REFER_NOTE_MAX_LEN: automodCases.AUTOMOD_REFER_NOTE_MAX_LEN,
  AUTOMOD_REFER_CONTEXT_MAX_LEN: automodCases.AUTOMOD_REFER_CONTEXT_MAX_LEN,
  nextAutomodCaseNumber: automodCases.nextCaseNumber,
  createAutomodCase: automodCases.createAutomodCase,
  getAutomodCaseById: automodCases.getAutomodCaseById,
  getAutomodCase: automodCases.getAutomodCase,
  listAutomodCases: automodCases.listAutomodCases,
  setAutomodCaseStatus: automodCases.setAutomodCaseStatus,
  setAutomodCaseIncidentSummary: automodCases.setAutomodCaseIncidentSummary,
  revealAutomodCaseReporter: automodCases.revealAutomodCaseReporter,
  resolveAutomodCase: automodCases.resolveAutomodCase,

  // auto-moderation case-action ledger (#729, epic #723 — automod_case_actions,
  // migration 069). Atomic claim/commit primitives for the executor + reads
  // for the card (#730) and the staff-note commit (#731: every recorded row is
  // a considered subject, AUTOMOD_CONSIDERED_STATES).
  AUTOMOD_ACTION_STATES: automodCaseActions.AUTOMOD_ACTION_STATES,
  AUTOMOD_CONSIDERED_STATES: automodCaseActions.AUTOMOD_CONSIDERED_STATES,
  insertAutomodActionSuggestion: automodCaseActions.insertAutomodActionSuggestion,
  claimAutomodActionSlot: automodCaseActions.claimAutomodActionSlot,
  recordAutomodActionRefusal: automodCaseActions.recordAutomodActionRefusal,
  claimAutomodSuggestion: automodCaseActions.claimAutomodSuggestion,
  dismissAutomodSuggestion: automodCaseActions.dismissAutomodSuggestion,
  recordAutomodActionResult: automodCaseActions.recordAutomodActionResult,
  settleInterruptedAutomodActions: automodCaseActions.settleInterruptedAutomodActions,
  settleOrphanedSuggestionsUnderResolvedCases:
    automodCaseActions.settleOrphanedSuggestionsUnderResolvedCases,
  getAutomodAction: automodCaseActions.getAutomodAction,
  getAutomodActionBySlot: automodCaseActions.getAutomodActionBySlot,
  listAutomodActionsForCase: automodCaseActions.listAutomodActionsForCase,
  parseAutomodActionParams: automodCaseActions.parseAutomodActionParams,

  // gork interaction logging (full request/response capture)
  insertGorkInteraction: gorkInteractions.insertGorkInteraction,
  listGorkInteractions: gorkInteractions.listGorkInteractions,
  getGorkInteractionByUid: gorkInteractions.getGorkInteractionByUid,
  countGorkInteractions: gorkInteractions.countGorkInteractions,
  pruneGorkInteractions: gorkInteractions.pruneGorkInteractions,
  deleteGorkInteractionsForGuild: gorkInteractions.deleteGorkInteractionsForGuild,

  // web admin sessions (roadmap/web-admin.md §8.3/§8.5)
  createWebSession: webSessions.createWebSession,
  getWebSession: webSessions.getWebSession,
  touchWebSession: webSessions.touchWebSession,
  destroyWebSession: webSessions.destroyWebSession,
  pruneWebSessions: webSessions.pruneWebSessions,
  setWebSessionAuth: webSessions.setWebSessionAuth,
  getWebSessionAuth: webSessions.getWebSessionAuth,
  MAX_SESSION_LIST_LIMIT: webSessions.MAX_SESSION_LIST_LIMIT,
  listWebSessionsByUser: webSessions.listWebSessionsByUser,
  listAllWebSessions: webSessions.listAllWebSessions,
  deleteWebSessionById: webSessions.deleteWebSessionById,

  // admin audit trail (roadmap/web-admin.md §8.5; consumed by phases 0b–3)
  AUDIT_ORIGINS: adminAudit.AUDIT_ORIGINS,
  MAX_AUDIT_LIST_LIMIT: adminAudit.MAX_AUDIT_LIST_LIMIT,
  MAX_AUDIT_DETAILS_JSON: adminAudit.MAX_AUDIT_DETAILS_JSON,
  normalizeAuditOrigin: adminAudit.normalizeAuditOrigin,
  // serializeAuditDetails mapping retired (#207 smoke test): the repository
  // never exported it, so this shipped `undefined`; it is internal to
  // insertAdminAudit and has no facade callers.
  insertAdminAudit: adminAudit.insertAdminAudit,
  getAdminAuditById: adminAudit.getAdminAuditById,
  listAdminAudit: adminAudit.listAdminAudit,
  countAdminAudit: adminAudit.countAdminAudit,

  // ticket panels (stored registry)
  createTicketPanel: tickets.createTicketPanel,
  getTicketPanel: tickets.getTicketPanel,
  listTicketPanels: tickets.listTicketPanels,
  updateTicketPanelText: tickets.updateTicketPanelText,
  deleteTicketPanel: tickets.deleteTicketPanel,

  // Fluxer web-login OAuth transactions (roadmap/fluxer.md § PKCE and state)
  createOAuthTransaction: fluxerOAuthTransactions.createOAuthTransaction,
  consumeOAuthTransaction: fluxerOAuthTransactions.consumeOAuthTransaction,
  // retention sweeps (audit-2026-10 #192): bounded batched delete primitives
  // consumed by src/features/retention/sweeps.js — NOT a delete policy here.
  deleteExpiredOAuthTransactions: fluxerOAuthTransactions.deleteExpiredOAuthTransactions,
  deleteActivityLogOlderThan: activity.deleteActivityLogOlderThan,
  deleteAdminAuditOlderThan: adminAudit.deleteAdminAuditOlderThan,
  deleteDailyAggregatesBeforeDay:
    userChannelActivity.deleteDailyAggregatesBeforeDay,

  // channel bridge (roadmap/bridge.md PR 2: schema + repo + credential helpers;
  // the service/relay/commands land in PRs 4-7)
  BRIDGE_STATES: bridges.BRIDGE_STATES,
  BRIDGE_DIRECTIONS: bridges.BRIDGE_DIRECTIONS,
  BRIDGE_RELAY_DIRECTIONS: bridges.BRIDGE_RELAY_DIRECTIONS,
  BRIDGE_OUTBOX_STATES: bridges.BRIDGE_OUTBOX_STATES,
  BRIDGE_CODE_LIFETIME_MS: bridges.BRIDGE_CODE_LIFETIME_MS,
  BRIDGE_CONNECT_MISS_LIMIT: bridges.BRIDGE_CONNECT_MISS_LIMIT,
  BRIDGE_CONNECT_WINDOW_MS: bridges.BRIDGE_CONNECT_WINDOW_MS,
  BRIDGE_OUTBOX_MAX_ATTEMPTS: bridges.BRIDGE_OUTBOX_MAX_ATTEMPTS,
  generateBridgeCode: bridges.generateConnectCode,
  generateBridgeHandle: bridges.generatePublicId,
  createBridge: bridges.createBridge,
  getBridgeById: bridges.getBridgeById,
  getBridgeByPublicId: bridges.getBridgeByPublicId,
  getBridgeByCodeHash: bridges.getBridgeByCodeHash,
  getBridgeForChannel: bridges.getBridgeForChannel,
  listBridgesForCommunity: bridges.listBridgesForCommunity,
  listBridgeEnds: bridges.listBridgeEnds,
  getBridgeEndForChannel: bridges.getBridgeEndForChannel,
  addBridgeEnd: bridges.addBridgeEnd,
  setBridgeEndWebhook: bridges.setBridgeEndWebhook,
  setBridgeEndFlags: bridges.setBridgeEndFlags,
  enqueueBridgeOutbox: bridges.enqueueBridgeOutbox,
  enqueueBridgeDeleteOutbox: bridges.enqueueBridgeDeleteOutbox,
  listActiveEndWebhookRows: bridges.listActiveEndWebhookRows,
  listEchoDestinationRows: bridges.listEchoDestinationRows,
  getLatestOutboxPayloadJson: bridges.getLatestOutboxPayloadJson,
  hasBlockingDeleteRow: bridges.hasBlockingDeleteRow,
  clearTerminalEditRows: bridges.clearTerminalEditRows,
  updateOutboxPayloadIfPending: bridges.updateOutboxPayloadIfPending,
  annotateOutboxError: bridges.annotateOutboxError,
  setOutboxDestMessageId: bridges.setOutboxDestMessageId,
  listPendingOutboxPairs: bridges.listPendingOutboxPairs,
  hasLiveOutboxRows: bridges.hasLiveOutboxRows,
  getBridgeOutboxById: bridges.getBridgeOutboxById,
  claimNextOutboxRow: bridges.claimNextOutboxRow,
  markOutboxDone: bridges.markOutboxDone,
  recordOutboxFailure: bridges.recordOutboxFailure,
  requeueStaleOutbox: bridges.requeueStaleOutbox,
  deleteSettledBridgeOutboxOlderThan: bridges.deleteSettledBridgeOutboxOlderThan,
  deleteBridgeMessageLinksOlderThan: bridges.deleteBridgeMessageLinksOlderThan,
  countOutboxDepth: bridges.countOutboxDepth,
  addBridgeMessageLink: bridges.addBridgeMessageLink,
  listBridgeMessageLinks: bridges.listBridgeMessageLinks,
  // #411 (BRG-5): delete-relay prune (links + snapshot of a gone message)
  countOutboxFailed: bridges.countOutboxFailed,
  retryBridgeOutbox: bridges.retryBridgeOutbox,
  deleteBridgeMessageLink: bridges.deleteBridgeMessageLink,
  pruneBridgeMessageRelay: bridges.pruneBridgeMessageRelay,
  getBridgeLinkByDestination: bridges.getBridgeLinkByDestination,
  upsertBridgeSrcSnapshot: bridges.upsertBridgeSrcSnapshot,
  getBridgeSrcSnapshot: bridges.getBridgeSrcSnapshot,
  recordBridgeConnectMiss: bridges.recordBridgeConnectMiss,
  getBridgeConnectState: bridges.getBridgeConnectState,
  clearBridgeConnectAttempts: bridges.clearBridgeConnectAttempts,
  markBridgeBroken: bridges.markBridgeBroken,
  setBridgeLastError: bridges.setBridgeLastError,
  findExpiredPendingBridges: bridges.findExpiredPendingBridges,
  deleteBridgeCascade: bridges.deleteBridgeCascade,

  // account linking (roadmap/account-linking.md T1: user_links schema + repo;
  // the linking service/commands land in T2/T3)
  LINK_MIRROR_DIRECTIONS: userLinks.LINK_MIRROR_DIRECTIONS,
  USER_LINK_CODE_LIFETIME_MS: userLinks.LINK_CODE_LIFETIME_MS,
  createUserLink: userLinks.createLink,
  getUserLinkFor: userLinks.getLinkFor,
  getUserLinkById: userLinks.getLinkById,
  listUserLinksForCommunity: userLinks.listLinksForCommunity,
  removeUserLink: userLinks.removeLink,
  createLinkCode: userLinks.createLinkCode,
  getLinkCodeByHash: userLinks.getLinkCodeByHash,
  consumeLinkCode: userLinks.consumeLinkCode,
  purgeExpiredLinkCodes: userLinks.purgeExpiredLinkCodes,
  deletePendingLinkCodesFor: userLinks.deletePendingLinkCodesFor,
  hasActiveBridgeBetween: userLinks.hasActiveBridgeBetween,
  setUserLinkMirrorPct: userLinks.setMirrorPct,
  setUserLinkMirrorMemory: userLinks.setMirrorMemory,

  // community events (epic #218: roadmap/community-events.md). Constants
  // (MAX_OPTIONS_PER_EVENT, claim TTLs, …) stay on the repository module —
  // consumers require src/db/repositories/events directly (db-layer facade
  // shape rule).
  getEventGuildSettings: events.getEventGuildSettings,
  updateEventGuildSettings: events.updateEventGuildSettings,

  createEvent: events.createEvent,
  getEventById: events.getEventById,
  getEventForCommunity: events.getEventForCommunity,
  getEventByMessage: events.getEventByMessage,
  listEvents: events.listEvents,
  listUpcomingEvents: events.listUpcomingEvents,
  updateEvent: events.updateEvent,
  markEventPosted: events.markEventPosted,
  setEventThread: events.setEventThread,
  claimDueScheduledPosts: events.claimDueScheduledPosts,
  recordEventPostFailure: events.recordEventPostFailure,
  deleteEventCascade: events.deleteEventCascade,
  listExpiredDrafts: events.listExpiredDrafts,
  listEventsToAutoArchive: events.listEventsToAutoArchive,
  listDigestSettings: events.listDigestSettings,
  setEventDigestLastSent: events.setEventDigestLastSent,

  listEventOptions: events.listEventOptions,
  getEventOptionById: events.getEventOptionById,
  countEventOptions: events.countEventOptions,
  createEventOption: events.createEventOption,
  replaceEventOptions: events.replaceEventOptions,
  updateEventOption: events.updateEventOption,
  deleteEventOption: events.deleteEventOption,
  reorderEventOptions: events.reorderEventOptions,
  deleteEventActivityOlderThan: events.deleteEventActivityOlderThan,
  deleteEventNotificationsOlderThan: events.deleteEventNotificationsOlderThan,

  getEventSignup: events.getSignup,
  listEventUserSignups: events.listUserSignups,
  listEventSignups: events.listEventSignups,
  countEventSignups: events.countEventSignups,
  listEventAttendingUserIds: events.listAttendingUserIds,
  listEventRoleIdsUserStillHolds: events.listEventRoleIdsUserStillHolds,
  applyEventSignupChoice: events.applySignupChoice,
  removeEventSignupRow: events.removeSignupRow,
  forceEventSignup: events.forceSignup,
  listUserEventsAcrossCommunity: events.listUserEventsAcrossCommunity,

  createEventReminders: events.createEventReminders,
  listEventReminders: events.listEventReminders,
  getEventReminderById: events.getEventReminderById,
  deleteEventReminder: events.deleteEventReminder,
  rescheduleUnsentEventReminders: events.rescheduleUnsentEventReminders,
  retireAllUnsentEventReminders: events.retireAllUnsentEventReminders,
  claimDueEventReminders: events.claimDueEventReminders,
  markEventReminderSent: events.markEventReminderSent,
  retireEventReminder: events.retireEventReminder,
  markEventReminderRetry: events.markEventReminderRetry,

  setEventMute: events.setEventMute,
  clearEventMute: events.clearEventMute,
  isEventMuted: events.isEventMuted,
  listEventMutes: events.listEventMutes,
  clearEventMutesForEvent: events.clearEventMutesForEvent,

  logEventActivity: events.logEventActivity,
  listEventActivity: events.listEventActivity,

  createEventSeries: events.createEventSeries,
  getEventSeries: events.getEventSeries,
  getEventSeriesForCommunity: events.getEventSeriesForCommunity,
  listEventSeries: events.listEventSeries,
  updateEventSeries: events.updateEventSeries,
  stopEventSeries: events.stopEventSeries,
  dissolveEventSeries: events.dissolveEventSeries,
  listDueEventSeries: events.listDueEventSeries,

  createEventPreset: events.createEventPreset,
  getEventPreset: events.getEventPreset,
  getEventPresetByName: events.getEventPresetByName,
  listEventPresets: events.listEventPresets,
  deleteEventPreset: events.deleteEventPreset,

  markEventChannel: events.markEventChannel,
  unmarkEventChannel: events.unmarkEventChannel,
  isEventChannel: events.isEventChannel,
  listEventChannels: events.listEventChannels,
  setEventChannelPurge: events.setEventChannelPurge,

  getEventWizard: events.getEventWizard,
  upsertEventWizard: events.upsertEventWizard,
  deleteEventWizard: events.deleteEventWizard,
  listUserOpenWizards: events.listUserOpenWizards,
  deleteStaleEventWizards: events.deleteStaleEventWizards,

  upsertEventGoogleLink: events.upsertEventGoogleLink,
  getEventGoogleLink: events.getEventGoogleLink,
  updateEventGoogleLinkTokens: events.updateEventGoogleLinkTokens,
  disableEventGoogleLink: events.disableEventGoogleLink,
  deleteEventGoogleLink: events.deleteEventGoogleLink,

  inviteEventCrosspost: events.inviteEventCrosspost,
  getEventCrosspostById: events.getEventCrosspostById,
  getEventCrosspostByCode: events.getEventCrosspostByCode,
  getEventCrosspostByPair: events.getEventCrosspostByPair,
  approveEventCrosspost: events.approveEventCrosspost,
  revokeEventCrosspost: events.revokeEventCrosspost,
  listEventCrosspostsForCommunity: events.listEventCrosspostsForCommunity,
  listActiveCrosspostsForSource: events.listActiveCrosspostsForSource,
  updateEventCrosspost: events.updateEventCrosspost,
  recordEventCrosspostMessage: events.recordEventCrosspostMessage,
  listEventCrosspostMessagesForEvent: events.listEventCrosspostMessagesForEvent,
  deleteEventCrosspostMessagesForEvent: events.deleteEventCrosspostMessagesForEvent,

  // ban lifecycle (#772, migration 074: ban_records + ban_dm/welcome_back_dm
  // toggles). One row per ban cycle; the expiry ticker claims unbans, the
  // unban/rejoin events settle them. Append-only status machine — #773 keys
  // appeals `appeal:<record.id>` on these stable ids.
  BAN_RECORD_STATUSES: banRecords.BAN_RECORD_STATUSES,
  BAN_SOURCES: banRecords.BAN_SOURCES,
  MAX_BAN_REASON: banRecords.MAX_BAN_REASON,
  UNBAN_CLAIM_LEASE_MS: banRecords.UNBAN_CLAIM_LEASE_MS,
  EXPIRY_MAX_ATTEMPTS: banRecords.EXPIRY_MAX_ATTEMPTS,
  nextBanNumber: banRecords.nextBanNumber,
  createBanRecord: banRecords.createBanRecord,
  getBanRecord: banRecords.getBanRecord,
  findActiveBanRecord: banRecords.findActiveBanRecord,
  listDueExpiredBans: banRecords.listDueExpiredBans,
  listReconcilableActiveBans: banRecords.listReconcilableActiveBans,
  claimUnban: banRecords.claimUnban,
  finalizeUnban: banRecords.finalizeUnban,
  markUnbannedManual: banRecords.markUnbannedManual,
  markExpiryHeld: banRecords.markExpiryHeld,
  noteExpiryAttempt: banRecords.noteExpiryAttempt,
  markExpiryFailed: banRecords.markExpiryFailed,
  markCommunityReconciled: banRecords.markCommunityReconciled,
  claimWelcome: banRecords.claimWelcome,
  markPendingRejoin: banRecords.markPendingRejoin,
  markWelcomed: banRecords.markWelcomed,
  recordBanDmSent: banRecords.recordBanDmSent,
  recordWelcomeDmSent: banRecords.recordWelcomeDmSent,

  // ban appeals (#773, migration 075: ban_appeals + the clemency_granted
  // CHECK extension + the ban_appeals intake toggle). One appeal per ban
  // cycle keyed on the stable record id; the outcome claim is first-decision-
  // wins; cursors persist per ferry direction, pause is relay-only.
  BAN_APPEAL_STATUSES: banAppeals.BAN_APPEAL_STATUSES,
  APPEAL_OUTCOMES: banAppeals.APPEAL_OUTCOMES,
  APPEAL_FERRY_DIRECTIONS: banAppeals.FERRY_DIRECTIONS,
  MAX_APPEAL_STATEMENT: banAppeals.MAX_APPEAL_STATEMENT,
  MAX_DENIAL_REASON: banAppeals.MAX_DENIAL_REASON,
  fileAppeal: banAppeals.fileAppeal,
  getAppealById: banAppeals.getAppealById,
  getAppealByBanRecord: banAppeals.getAppealByBanRecord,
  getAppealByTicketChannel: banAppeals.getAppealByTicketChannel,
  attachAppealTicketChannel: banAppeals.attachAppealTicketChannel,
  openAppeal: banAppeals.openAppeal,
  claimAppealOutcome: banAppeals.claimAppealOutcome,
  reopenAppealAfterFailedExecution: banAppeals.reopenAppealAfterFailedExecution,
  closeAppealOnBanEnd: banAppeals.closeAppealOnBanEnd,
  APPEAL_BAN_END_DECIDER: banAppeals.APPEAL_BAN_END_DECIDER,
  saveAppealCursor: banAppeals.saveAppealCursor,
  loadAppealCursor: banAppeals.loadAppealCursor,
  setAppealFerryPaused: banAppeals.setAppealFerryPaused,
  listOpenAppeals: banAppeals.listOpenAppeals,
  listFiledAppealsWithoutTicket: banAppeals.listFiledAppealsWithoutTicket,
  listOpenAppealsByUser: banAppeals.listOpenAppealsByUser,

  // games (#928, epic #927 D2) — game_settings / game_sessions / game_records
  getGameSettings: gameSettings.getGameSettings,
  getGameSetting: gameSettings.getGameSetting,
  upsertGameSetting: gameSettings.upsertGameSetting,
  recordGameScore: gameSettings.recordGameScore,
  getBestGameRecord: gameSettings.getBestGameRecord,
  getBestGameRecords: gameSettings.getBestGameRecords,
  listGameRecords: gameSettings.listGameRecords,
  loadGameSession: gameSettings.loadGameSession,
  saveGameSession: gameSettings.saveGameSession,
  clearGameSession: gameSettings.clearGameSession,
};
