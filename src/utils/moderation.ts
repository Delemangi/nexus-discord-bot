import {
  AuditLogEvent,
  escapeMarkdown,
  type GuildAuditLogsEntry,
  time,
  TimestampStyles,
} from 'discord.js';

import type { ModerationAction, NewModerationAction } from '@/db/schema.js';

import {
  MODERATION_LABELS,
  MODERATION_TYPE,
  type ModerationType,
} from '@/constants/moderation.js';
import { SELF_TIMEOUT_REASON } from '@/constants/timeout.js';
import { truncateText } from '@/utils/messages.js';

const isAction = <Action extends AuditLogEvent>(
  entry: GuildAuditLogsEntry,
  action: Action,
): entry is GuildAuditLogsEntry<Action> => entry.action === action;

const SIMPLE_ACTIONS = new Map<AuditLogEvent, ModerationType>([
  [AuditLogEvent.MemberBanAdd, MODERATION_TYPE.BAN],
  [AuditLogEvent.MemberBanRemove, MODERATION_TYPE.UNBAN],
  [AuditLogEvent.MemberKick, MODERATION_TYPE.KICK],
]);

type ActionDetails = Pick<
  NewModerationAction,
  'expiresAt' | 'moderatorId' | 'reason' | 'type'
>;

const getDetails = (
  entry: GuildAuditLogsEntry,
  botId: string,
): ActionDetails | undefined => {
  const base = { moderatorId: entry.executorId, reason: entry.reason };
  const simpleType = SIMPLE_ACTIONS.get(entry.action);

  if (simpleType !== undefined) return { ...base, type: simpleType };

  if (isAction(entry, AuditLogEvent.AutoModerationUserCommunicationDisabled)) {
    // The entry names the member as the one who did it.
    return {
      moderatorId: null,
      reason: `AutoMod: ${entry.extra.autoModerationRuleName}`,
      type: MODERATION_TYPE.TIMEOUT,
    };
  }

  if (!isAction(entry, AuditLogEvent.MemberUpdate)) return undefined;

  const change = entry.changes.find(
    ({ key }) => key === 'communication_disabled_until',
  );

  if (change === undefined) return undefined;

  // Not a punishment: the member asked for it with /timeout.
  if (entry.executorId === botId && entry.reason === SELF_TIMEOUT_REASON) {
    return undefined;
  }

  const expiresAt =
    typeof change.new === 'string' ? new Date(change.new) : undefined;

  // A time in the past ends a timeout too.
  return expiresAt !== undefined && expiresAt > entry.createdAt
    ? { ...base, expiresAt, type: MODERATION_TYPE.TIMEOUT }
    : { ...base, type: MODERATION_TYPE.TIMEOUT_REMOVED };
};

// The moderation action that an audit log entry is about, if any.
export const parseAuditLogEntry = (
  entry: GuildAuditLogsEntry,
  guildId: string,
  botId: string,
): NewModerationAction | undefined => {
  if (entry.targetId === null) return undefined;

  const details = getDetails(entry, botId);

  return (
    details && {
      ...details,
      auditLogId: entry.id,
      createdAt: entry.createdAt,
      guildId,
      userId: entry.targetId,
    }
  );
};

// A reason on one line, without formatting that could affect the text around it.
export const formatReason = (reason: string) =>
  escapeMarkdown(reason.replaceAll(/\s+/gu, ' ').trim(), { maskedLink: true });

// What happened, optionally to whom, by whom and why, on two lines.
export const formatAction = (
  action: ModerationAction,
  {
    maxReasonLength,
    subject,
  }: { maxReasonLength: number; subject?: string | undefined },
) => {
  const parts = [
    `**${MODERATION_LABELS[action.type]}**`,
    // To tell warnings apart when deleting one.
    action.type === MODERATION_TYPE.WARNING && `#${action.id}`,
    subject,
    action.moderatorId !== null && `by <@${action.moderatorId}>`,
    time(action.createdAt, TimestampStyles.LongDateShortTime),
    action.expiresAt !== null &&
      `until ${time(action.expiresAt, TimestampStyles.LongDateShortTime)}`,
  ].filter(Boolean);
  const reason = formatReason(action.reason ?? '');

  return `${parts.join(' · ')}\n> ${
    reason === '' ? '*No reason given*' : truncateText(reason, maxReasonLength)
  }`;
};
