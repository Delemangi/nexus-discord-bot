import type { Guild } from 'discord.js';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db/index.js';
import {
  guildConfig,
  type NewGuildConfig,
  starboardIgnoredChannels,
  starboardMessages,
} from '@/db/schema.js';
import { getVoiceHubProblem } from '@/services/serverStatus.js';
import { getTemporaryChannel } from '@/services/temporaryVoice.js';
import { getCustomEmojiId, isEmoji } from '@/utils/emoji.js';

// Limits of the starboard settings, wherever they are changed.
export const MIN_STARBOARD_THRESHOLD = 1;
export const MAX_STARBOARD_THRESHOLD = 50;
// Long enough for <a:name:id> with a 32-character name.
export const MAX_EMOJI_INPUT_LENGTH = 64;

type Settings = Partial<
  Omit<NewGuildConfig, 'createdAt' | 'guildId' | 'updatedAt'>
>;

export const getSettings = (guildId: string) =>
  db.select().from(guildConfig).where(eq(guildConfig.guildId, guildId)).get();

export const saveSettings = (guildId: string, settings: Settings) => {
  db.transaction((tx) => {
    tx.insert(guildConfig)
      .values({ ...settings, guildId })
      .onConflictDoUpdate({
        set: { ...settings, updatedAt: new Date() },
        target: guildConfig.guildId,
      })
      .run();

    if (!settings.starboardChannelId) return;

    // Posts from before their channel was recorded, in servers whose starboard
    // was disabled at the time, are assumed to be in this channel.
    tx.update(starboardMessages)
      .set({ starboardChannelId: settings.starboardChannelId })
      .where(
        and(
          eq(starboardMessages.guildId, guildId),
          isNull(starboardMessages.starboardChannelId),
        ),
      )
      .run();
  });
};

export const getIgnoredChannelIds = (guildId: string) =>
  db
    .select()
    .from(starboardIgnoredChannels)
    .where(eq(starboardIgnoredChannels.guildId, guildId))
    .all()
    .map(({ channelId }) => channelId);

export const ignoreChannels = (guildId: string, channelIds: string[]) => {
  if (channelIds.length === 0) return;

  db.insert(starboardIgnoredChannels)
    .values(channelIds.map((channelId) => ({ channelId, guildId })))
    .onConflictDoNothing()
    .run();
};

// Returns how many of them were ignored.
export const unignoreChannels = (guildId: string, channelIds: string[]) =>
  Number(
    db
      .delete(starboardIgnoredChannels)
      .where(
        and(
          eq(starboardIgnoredChannels.guildId, guildId),
          inArray(starboardIgnoredChannels.channelId, channelIds),
        ),
      )
      .run().changes,
  );

// Why an emoji cannot be used for the starboard, if so.
export const getEmojiProblem = (guild: Guild, emoji: string) => {
  if (!isEmoji(emoji)) {
    return '❌ That is not an emoji. Use a single emoji, or a custom emoji from this server.';
  }

  const customId = getCustomEmojiId(emoji);

  // The bot can only show custom emojis it has access to.
  return customId === undefined || guild.emojis.cache.has(customId)
    ? undefined
    : '❌ Custom emojis have to be from this server.';
};

// Why a voice channel cannot be the one that people join, if so.
export const getNewVoiceHubProblem = (guild: Guild, channelId: string) =>
  getTemporaryChannel(channelId) === undefined
    ? getVoiceHubProblem(guild, channelId)
    : `❌ <#${channelId}> is a temporary channel itself. Choose one that stays.`;
