export const MODERATION_TYPE = {
  BAN: 'ban',
  KICK: 'kick',
  TIMEOUT: 'timeout',
  TIMEOUT_REMOVED: 'untimeout',
  UNBAN: 'unban',
  WARNING: 'warning',
} as const;

export type ModerationType =
  (typeof MODERATION_TYPE)[keyof typeof MODERATION_TYPE];

export const MODERATION_LABELS: Record<ModerationType, string> = {
  ban: '🔨 Ban',
  kick: '👢 Kick',
  timeout: '🔇 Timeout',
  unban: '🕊️ Unban',
  untimeout: '🔊 Timeout removed',
  warning: '⚠️ Warning',
};

// The same as Discord allows for reasons in the audit log.
export const MAX_REASON_LENGTH = 512;

// Reasons are cut in lists, so that a page always fits in one message.
export const MAX_LISTED_REASON_LENGTH = 200;
export const HISTORY_PAGE_SIZE = 5;
