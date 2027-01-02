import { ChannelType, type Guild, PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';

import { PURGE_PERMISSIONS } from '@/constants/purge.js';
import {
  STAFF_CHANNEL_PERMISSIONS,
  TICKET_PERMISSIONS,
} from '@/constants/tickets.js';
import { db } from '@/db/index.js';
import { guildConfig } from '@/db/schema.js';
import {
  getMissingVoicePermissions,
  getVoiceHubId,
} from '@/services/temporaryVoice.js';
import { getCustomEmojiId } from '@/utils/emoji.js';

const STARBOARD_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AttachFiles,
  // For messages of bots, whose embeds are copied.
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ReadMessageHistory,
];

const MODLOG_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
];

const NO_AUDIT_LOG_NOTE =
  '\n⚠️ I need the View Audit Log permission to record bans, kicks and timeouts. Until then, only warnings are recorded.';

const getConfig = (guildId: string) =>
  db.select().from(guildConfig).where(eq(guildConfig.guildId, guildId)).get();

const getMissingPermissions = (
  guild: Guild,
  channelId: string,
  permissions: bigint[],
) => {
  const channel = guild.channels.cache.get(channelId);
  const { me } = guild.members;

  return channel === undefined || me === null
    ? []
    : channel.permissionsFor(me).missing(permissions);
};

export const getMissingModlogPermissions = (guild: Guild, channelId: string) =>
  getMissingPermissions(guild, channelId, MODLOG_PERMISSIONS);

export const getMissingStarboardPermissions = (
  guild: Guild,
  channelId: string,
) => getMissingPermissions(guild, channelId, STARBOARD_PERMISSIONS);

export const describeStarboard = (guild: Guild) => {
  const config = getConfig(guild.id);
  const channelId = config?.starboardChannelId ?? undefined;

  if (channelId === undefined) {
    return '❌ The starboard is off. Use `/config starboard channel` to choose where starred messages are posted.';
  }

  if (!guild.channels.cache.has(channelId)) {
    return '❌ The starboard channel was deleted. Use `/config starboard channel` to set another.';
  }

  const emojiId = getCustomEmojiId(config?.starboardEmoji ?? '');

  if (emojiId !== undefined && !guild.emojis.cache.has(emojiId)) {
    return '❌ The starboard emoji was deleted, so nobody can star messages. Use `/config starboard emoji` to set another.';
  }

  const missing = getMissingStarboardPermissions(guild, channelId);

  if (missing.length === 1 && missing[0] === 'EmbedLinks') {
    return `⚠️ Starred messages are posted in <#${channelId}>, except ones of bots with embeds: I need the EmbedLinks permission there.`;
  }

  return missing.length > 0
    ? `❌ I cannot post starred messages: I need these permissions in <#${channelId}>: ${missing.join(', ')}.`
    : `✅ Starred messages are posted in <#${channelId}>.`;
};

// A note for servers where the bot only knows about warnings.
export const getAuditLogNote = (guild: Guild) =>
  guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog) === false
    ? NO_AUDIT_LOG_NOTE
    : '';

export const describeModlog = (guild: Guild) => {
  const channelId = getConfig(guild.id)?.modlogChannelId ?? undefined;
  const note = getAuditLogNote(guild);

  if (channelId === undefined) {
    return `❌ Moderation actions are not posted anywhere. Use \`/config modlog channel\` to set a channel.${note}`;
  }

  if (!guild.channels.cache.has(channelId)) {
    return `❌ The channel for moderation actions was deleted. Use \`/config modlog channel\` to set another.${note}`;
  }

  const missing = getMissingModlogPermissions(guild, channelId);

  return missing.length > 0
    ? `❌ I cannot post moderation actions: I need these permissions in <#${channelId}>: ${missing.join(', ')}.${note}`
    : `✅ Moderation actions are posted in <#${channelId}>.${note}`;
};

export const getVoiceHubProblem = (guild: Guild, channelId: string) => {
  const hub = guild.channels.cache.get(channelId);
  const missing =
    hub?.type === ChannelType.GuildVoice ? getMissingVoicePermissions(hub) : [];

  return missing.length > 0
    ? `❌ I cannot make channels like <#${channelId}>. I need these permissions in this server, and in that channel and its category: ${missing.join(', ')}.`
    : undefined;
};

export const describeVoiceHub = (guild: Guild) => {
  const channelId = getVoiceHubId(guild.id);

  if (channelId === undefined) {
    return '❌ Temporary voice channels are off. Use `/config temporary-voice channel` to choose the channel that people join to get their own.';
  }

  if (!guild.channels.cache.has(channelId)) {
    return '❌ The channel that people join was deleted. Use `/config temporary-voice channel` to set another.';
  }

  return (
    getVoiceHubProblem(guild, channelId) ??
    `✅ People who join <#${channelId}> get their own voice channel, except during a lockdown.`
  );
};

export const getMissingTicketPermissions = (guild: Guild, channelId: string) =>
  getMissingPermissions(guild, channelId, TICKET_PERMISSIONS);

type StaffChannelTexts = { deleted: string; reason: string };

// Why something for staff cannot be posted in a channel, if so. Never in one
// that the whole server can see.
const getStaffChannelProblem = (
  guild: Guild,
  channelId: string,
  { deleted, reason }: StaffChannelTexts,
) => {
  const channel = guild.channels.cache.get(channelId);

  if (channel === undefined) return deleted;

  if (
    channel
      .permissionsFor(guild.roles.everyone)
      .has(PermissionFlagsBits.ViewChannel)
  ) {
    return `❌ Everyone in this server can see <#${channelId}>. ${reason}, so choose a channel that only staff can see.`;
  }

  const missing = getMissingPermissions(
    guild,
    channelId,
    STAFF_CHANNEL_PERMISSIONS,
  );

  return missing.length > 0
    ? `❌ I need these permissions in <#${channelId}>: ${missing.join(', ')}.`
    : undefined;
};

export const getTranscriptProblem = (guild: Guild, channelId: string) =>
  getStaffChannelProblem(guild, channelId, {
    deleted:
      '❌ The channel for conversations was deleted. Use `/config tickets transcripts` to set another.',
    reason: 'Conversations of tickets are private',
  });

export const getMessageLogProblem = (guild: Guild, channelId: string) =>
  getStaffChannelProblem(guild, channelId, {
    deleted:
      '❌ The channel for edited and deleted messages was deleted. Use `/config message-log channel` to set another.',
    reason: 'Deleted messages are not for everyone',
  });

export const describeMessageLog = (guild: Guild) => {
  const channelId = getConfig(guild.id)?.messageLogChannelId ?? undefined;

  return channelId === undefined
    ? '❌ Edited and deleted messages are not posted anywhere. Use `/config message-log channel` to set a channel.'
    : (getMessageLogProblem(guild, channelId) ??
        `✅ Edited and deleted messages are posted in <#${channelId}>.`);
};

// Why people cannot open tickets, if so.
export const getTicketProblem = (guild: Guild) => {
  const config = getConfig(guild.id);
  const channelId = config?.ticketChannelId ?? undefined;

  if (channelId === undefined) {
    return '❌ Tickets are off. Use `/config tickets channel` to choose where people open them, and who answers.';
  }

  if (!guild.channels.cache.has(channelId)) {
    return '❌ The channel for tickets was deleted. Use `/config tickets channel` to set another.';
  }

  if (!guild.roles.cache.has(config?.ticketRoleId ?? '')) {
    return '❌ The role that answers tickets was deleted. Use `/config tickets channel` to set another.';
  }

  const missing = getMissingTicketPermissions(guild, channelId);

  return missing.length > 0
    ? `❌ People cannot open tickets: I need these permissions in <#${channelId}>: ${missing.join(', ')}.`
    : undefined;
};

// Only roles that the bot may mention are added to tickets.
export const getTicketRoleNote = (
  guild: Guild,
  channelId: string,
  roleId: string,
) => {
  const canMention =
    guild.roles.cache.get(roleId)?.mentionable === true ||
    getMissingPermissions(guild, channelId, [
      PermissionFlagsBits.MentionEveryone,
    ]).length === 0;

  return canMention
    ? ''
    : '\n⚠️ I cannot mention the role that answers, so only people with the Manage Threads permission will see tickets. Allow anyone to mention the role, or give me the Mention Everyone permission in that channel.';
};

export const describeTickets = (guild: Guild) => {
  const problem = getTicketProblem(guild);

  if (problem !== undefined) return problem;

  const config = getConfig(guild.id);
  const channelId = config?.ticketChannelId ?? '';
  const transcriptId = config?.ticketTranscriptChannelId ?? undefined;
  const transcripts =
    transcriptId === undefined
      ? 'Conversations of closed tickets are not posted anywhere, and stay in their threads.'
      : (getTranscriptProblem(guild, transcriptId) ??
        `Conversations of closed tickets are posted in <#${transcriptId}>.`);

  return `✅ People can open tickets in <#${channelId}>.\n${transcripts}${getTicketRoleNote(guild, channelId, config?.ticketRoleId ?? '')}`;
};

// What commands refuse to run without.
const COMMAND_PERMISSIONS: Array<[command: string, permissions: bigint[]]> = [
  ['/lockdown', [PermissionFlagsBits.Administrator]],
  ['/purge', PURGE_PERMISSIONS],
  ['/timeout', [PermissionFlagsBits.ModerateMembers]],
];

const CHANNEL_NOTE =
  '\n-# Permissions of a channel can still allow or refuse `/purge` there.';

export const describeCommands = (guild: Guild) => {
  const { me } = guild.members;
  const problems = COMMAND_PERMISSIONS.map(([command, permissions]) => ({
    command,
    missing: me?.permissions.missing(permissions) ?? [],
  }))
    .filter(({ missing }) => missing.length > 0)
    .map(({ command, missing }) => `\`${command}\` (${missing.join(', ')})`);

  return problems.length > 0
    ? `⚠️ These need server permissions that I do not have: ${problems.join(', ')}.${CHANNEL_NOTE}`
    : `✅ I have the server permissions that all commands need.${CHANNEL_NOTE}`;
};
