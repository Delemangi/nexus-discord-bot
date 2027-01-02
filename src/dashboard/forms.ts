import { ChannelType } from 'discord.js';

import { IGNORABLE_CHANNEL_TYPES } from '@/constants/dashboard.js';
import {
  getEmojiProblem,
  getIgnoredChannelIds,
  getNewVoiceHubProblem,
  getSettings,
  ignoreChannels,
  MAX_EMOJI_INPUT_LENGTH,
  MAX_STARBOARD_THRESHOLD,
  MIN_STARBOARD_THRESHOLD,
  saveSettings,
  unignoreChannels,
} from '@/services/guildSettings.js';
import { setMessageLogChannel } from '@/services/messageLog.js';
import {
  getMessageLogProblem,
  getMissingModlogPermissions,
  getMissingStarboardPermissions,
} from '@/services/serverStatus.js';

import { type Access, getVisibleChannels } from './access.js';

type ChannelField = {
  current: null | string | undefined;
  getProblem: (channelId: string) => string | undefined;
  type: ChannelType.GuildText | ChannelType.GuildVoice;
};

// Saves a form, or returns why it cannot be saved.
type SaveForm = (access: Access, form: URLSearchParams) => string | undefined;

const describeMissing = (channelId: string, missing: string[]) =>
  missing.length > 0
    ? `❌ I need these permissions in <#${channelId}>: ${missing.join(', ')}.`
    : undefined;

// What was filled in, or null for nothing.
const readText = (form: URLSearchParams, name: string) => {
  const text = form.get(name)?.trim() ?? '';

  return text === '' ? null : text;
};

// A channel that was already set is fine, even if something is wrong with it
// by now: the page says so, and other settings can still be changed.
const getChannelProblem = (
  access: Access,
  channelId: null | string,
  { current, getProblem, type }: ChannelField,
) => {
  if (channelId === null || channelId === current) return undefined;

  return getVisibleChannels(access, [type]).some(({ id }) => id === channelId)
    ? getProblem(channelId)
    : '❌ Choose a channel from the list.';
};

const saveModlog: SaveForm = (access, form) => {
  const { guild } = access;
  const modlogChannelId = readText(form, 'channel');
  const problem = getChannelProblem(access, modlogChannelId, {
    current: getSettings(guild.id)?.modlogChannelId,
    getProblem: (id) =>
      describeMissing(id, getMissingModlogPermissions(guild, id)),
    type: ChannelType.GuildText,
  });

  if (problem === undefined) saveSettings(guild.id, { modlogChannelId });

  return problem;
};

const saveMessageLog: SaveForm = (access, form) => {
  const { guild } = access;
  const messageLogChannelId = readText(form, 'channel');
  const problem = getChannelProblem(access, messageLogChannelId, {
    current: getSettings(guild.id)?.messageLogChannelId,
    getProblem: (id) => getMessageLogProblem(guild, id),
    type: ChannelType.GuildText,
  });

  if (problem === undefined) {
    setMessageLogChannel(guild.id, messageLogChannelId);
  }

  return problem;
};

const saveVoice: SaveForm = (access, form) => {
  const { guild } = access;
  const voiceHubChannelId = readText(form, 'channel');
  const problem = getChannelProblem(access, voiceHubChannelId, {
    current: getSettings(guild.id)?.voiceHubChannelId,
    getProblem: (id) => getNewVoiceHubProblem(guild, id),
    type: ChannelType.GuildVoice,
  });

  if (problem === undefined) saveSettings(guild.id, { voiceHubChannelId });

  return problem;
};

// Channels that the person cannot see keep being ignored or not.
const saveIgnoredChannels = (access: Access, chosen: Set<string>) => {
  const { guild } = access;
  const visible = getVisibleChannels(access, IGNORABLE_CHANNEL_TYPES).map(
    ({ id }) => id,
  );
  const deleted = getIgnoredChannelIds(guild.id).filter(
    (id) => !guild.channels.cache.has(id),
  );

  unignoreChannels(guild.id, [
    ...deleted,
    ...visible.filter((id) => !chosen.has(id)),
  ]);
  ignoreChannels(
    guild.id,
    visible.filter((id) => chosen.has(id)),
  );
};

const saveStarboard: SaveForm = (access, form) => {
  const { guild } = access;
  const settings = getSettings(guild.id);
  const starboardChannelId = readText(form, 'channel');
  const starboardEmoji = readText(form, 'emoji');
  const starboardThreshold = Number(form.get('threshold'));

  if (
    !Number.isSafeInteger(starboardThreshold) ||
    starboardThreshold < MIN_STARBOARD_THRESHOLD ||
    starboardThreshold > MAX_STARBOARD_THRESHOLD
  ) {
    return `❌ The number of stars has to be from ${MIN_STARBOARD_THRESHOLD} to ${MAX_STARBOARD_THRESHOLD}.`;
  }

  const isNewEmoji =
    starboardEmoji !== null &&
    starboardEmoji !== (settings?.starboardEmoji ?? null);

  if (isNewEmoji && starboardEmoji.length > MAX_EMOJI_INPUT_LENGTH) {
    return '❌ That is not an emoji.';
  }

  const problem =
    (isNewEmoji ? getEmojiProblem(guild, starboardEmoji) : undefined) ??
    getChannelProblem(access, starboardChannelId, {
      current: settings?.starboardChannelId,
      getProblem: (id) =>
        describeMissing(id, getMissingStarboardPermissions(guild, id)),
      type: ChannelType.GuildText,
    });

  if (problem !== undefined) return problem;

  saveSettings(guild.id, {
    starboardChannelId,
    starboardEmoji,
    starboardThreshold,
  });
  saveIgnoredChannels(access, new Set(form.getAll('ignored')));

  return undefined;
};

export const SECTIONS = ['starboard', 'modlog', 'messages', 'voice'] as const;

export type Section = (typeof SECTIONS)[number];

export const FORMS: Record<Section, SaveForm> = {
  messages: saveMessageLog,
  modlog: saveModlog,
  starboard: saveStarboard,
  voice: saveVoice,
};
