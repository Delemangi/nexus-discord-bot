import { ChannelType, type Guild, PermissionFlagsBits } from 'discord.js';
import { eq } from 'drizzle-orm';

import { PURGE_PERMISSIONS } from '@/constants/purge.js';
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
