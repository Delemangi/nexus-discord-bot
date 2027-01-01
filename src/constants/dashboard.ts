import { ChannelType, PermissionFlagsBits } from 'discord.js';

export const DASHBOARD_PORT = 3_000;

// People have to log in again after this long, or when the bot restarts.
export const SESSION_LIFETIME = 24 * 60 * 60 * 1_000;
export const MAX_SESSIONS = 10_000;
export const MAX_SESSIONS_PER_PERSON = 5;

// How long someone can take to log in at Discord.
export const LOGIN_LIFETIME = 10 * 60 * 1_000;

// Every page asks Discord who the visitor is in a server, and every login asks
// it for their account. Logins are limited for each address, so that nobody can
// use them up for everyone, and together, as addresses can be made up. Pages are
// limited for each person, and together, as Discord lets the bot send about 50
// requests a second, which it needs for everything else too.
export const MAX_PAGES_PER_MINUTE = 60;
export const MAX_TOTAL_PAGES_PER_MINUTE = 1_200;
export const MAX_LOGINS_PER_MINUTE = 10;
export const MAX_TOTAL_LOGINS_PER_MINUTE = 600;

export const DISCORD_TIMEOUT = 10_000;

// Enough for a server's 500 channels to all be ignored.
export const MAX_FORM_SIZE = 64 * 1_024;

export const IGNORABLE_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
] as const;

// What the bot asks for when it is added from the dashboard: enough for
// everything but lockdowns, which need Administrator.
export const INVITE_PERMISSIONS = [
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.ViewAuditLog,
  PermissionFlagsBits.ViewChannel,
];
