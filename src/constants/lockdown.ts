import { ChannelType, type PermissionOverwriteOptions } from 'discord.js';

import type {
  AllowedLockdownChannelType,
  LockdownType,
  LockdownTypeData,
} from '@/types/lockdown.js';

export const LOCKDOWN_CUSTOM_ID = {
  CancelButton: 'lockdown-cancel',
  CategorySelect: 'lockdown-category-select',
  ChannelSelect: 'lockdown-channel-select',
  ConfirmButton: 'lockdown-confirm',
  ReasonButton: 'lockdown-reason',
  ReasonInput: 'lockdown-reason-input',
  ReasonModal: 'lockdown-reason-modal',
  RoleSelect: 'lockdown-role-select',
  TypeSelect: 'lockdown-type-select',
} as const satisfies Record<string, string>;

export const LOCKDOWN_TYPE = {
  NoAccess: 'no-access',
  ReadOnly: 'read-only',
} as const satisfies Record<string, string>;

export const LOCKDOWN_TYPES = {
  [LOCKDOWN_TYPE.NoAccess]: {
    description: 'Members cannot view channels',
    label: 'No access',
  },
  [LOCKDOWN_TYPE.ReadOnly]: {
    description: 'Members can view channels but cannot send messages',
    label: 'Read-only',
  },
} as const satisfies Record<LockdownType, LockdownTypeData>;

export const ALLOWED_LOCKDOWN_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
] as const satisfies readonly ChannelType[];

// Creating a post in a forum or media channel requires SendMessages, and
// replying to one requires SendMessagesInThreads.
const READ_ONLY_POST_CHANNEL = {
  CreatePublicThreads: false,
  SendMessages: false,
  SendMessagesInThreads: false,
} as const satisfies PermissionOverwriteOptions;

// SendMessages covers the text chat of voice and stage channels.
const READ_ONLY_VOICE_CHANNEL = {
  SendMessages: false,
  Speak: false,
  Stream: false,
} as const satisfies PermissionOverwriteOptions;

export const LOCKDOWN_PERMISSIONS = {
  [LOCKDOWN_TYPE.NoAccess]: {
    [ChannelType.GuildAnnouncement]: { ViewChannel: false },
    [ChannelType.GuildForum]: { ViewChannel: false },
    [ChannelType.GuildMedia]: { ViewChannel: false },
    [ChannelType.GuildStageVoice]: { ViewChannel: false },
    [ChannelType.GuildText]: { ViewChannel: false },
    [ChannelType.GuildVoice]: { ViewChannel: false },
  },
  [LOCKDOWN_TYPE.ReadOnly]: {
    [ChannelType.GuildAnnouncement]: READ_ONLY_POST_CHANNEL,
    [ChannelType.GuildForum]: READ_ONLY_POST_CHANNEL,
    [ChannelType.GuildMedia]: READ_ONLY_POST_CHANNEL,
    [ChannelType.GuildStageVoice]: READ_ONLY_VOICE_CHANNEL,
    [ChannelType.GuildText]: {
      CreatePrivateThreads: false,
      CreatePublicThreads: false,
      SendMessages: false,
      SendMessagesInThreads: false,
    },
    [ChannelType.GuildVoice]: READ_ONLY_VOICE_CHANNEL,
  },
} as const satisfies Record<
  LockdownType,
  Record<AllowedLockdownChannelType, PermissionOverwriteOptions>
>;

export const IDLE_LIMIT = 5 * 60 * 1_000;

export const LOCKDOWN_DURATIONS = [
  { label: '30 minutes', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '2 hours', minutes: 120 },
  { label: '4 hours', minutes: 240 },
  { label: '8 hours', minutes: 480 },
  { label: '12 hours', minutes: 720 },
  { label: '1 day', minutes: 1_440 },
  { label: '3 days', minutes: 4_320 },
  { label: '1 week', minutes: 10_080 },
] as const;

export const END_CHECK_INTERVAL = 10_000;

// Servers whose lockdowns are ended at the same time.
export const MAX_PARALLEL_ENDS = 5;

// Lockdowns that fail to end are tried again after a minute, then after twice
// as long each time, up to an hour.
export const END_RETRY_BASE_DELAY = 60_000;
export const END_RETRY_MAX_DELAY = 60 * 60 * 1_000;
