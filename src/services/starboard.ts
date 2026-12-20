import {
  hyperlink,
  type Message,
  type MessageReaction,
  type PartialMessageReaction,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';

import { MAX_QUOTE_LENGTH, STAR_EMOJI } from '@/constants/starboard.js';
import { db } from '@/db/index.js';
import { guildConfig, starboardMessages } from '@/db/schema.js';
import { logger } from '@/logger/index.js';

// Messages being processed, so that reactions arriving at the same time cannot
// post the same message twice. A reaction that arrives meanwhile is recorded
// here and handled once the current run finishes, so no count is lost.
const pendingMessageIds = new Set<string>();
const rerunMessageIds = new Map<string, boolean>();

// Stars on the message, not counting one from its author.
const countStars = async (message: Message) => {
  const reaction = message.reactions.resolve(STAR_EMOJI);

  if (reaction === null) {
    return 0;
  }

  const users = await reaction.users.fetch();

  return users.has(message.author.id) ? reaction.count - 1 : reaction.count;
};

const buildContent = (message: Message, starCount: number) => {
  const header = `${STAR_EMOJI} **${starCount}** | ${message.author.toString()} in <#${message.channelId}> (${hyperlink('jump', message.url)})`;
  const text =
    message.content.length > MAX_QUOTE_LENGTH
      ? `${message.content.slice(0, MAX_QUOTE_LENGTH - 1)}…`
      : message.content;
  const quote = text ? `> ${text.replaceAll('\n', '\n> ')}` : '';

  return [header, quote].filter(Boolean).join('\n');
};

type StarboardEntryUpdate = {
  entryId: number;
  message: Message<true>;
  starboardChannelId: string;
  starboardMessageId: string;
  starCount: number;
};

const updateEntry = async ({
  entryId,
  message,
  starboardChannelId,
  starboardMessageId,
  starCount,
}: StarboardEntryUpdate) => {
  db.update(starboardMessages)
    .set({ starCount })
    .where(eq(starboardMessages.id, entryId))
    .run();

  const channel = await message.guild.channels.fetch(starboardChannelId);

  if (!channel?.isTextBased()) {
    return;
  }

  const starboardMessage = await channel.messages.fetch(starboardMessageId);
  await starboardMessage.edit({
    allowedMentions: { parse: [] },
    content: buildContent(message, starCount),
  });
};

const createEntry = async (
  message: Message<true>,
  starboardChannelId: string,
  starCount: number,
) => {
  const channel = await message.guild.channels.fetch(starboardChannelId);

  if (!channel?.isSendable()) {
    logger.error(`Starboard channel ${starboardChannelId} is not sendable`);
    return;
  }

  const starboardMessage = await channel.send({
    allowedMentions: { parse: [] },
    content: buildContent(message, starCount),
    files: message.attachments.map((attachment) => attachment.url),
  });

  db.insert(starboardMessages)
    .values({
      guildId: message.guildId,
      originalChannelId: message.channelId,
      originalMessageId: message.id,
      starboardMessageId: starboardMessage.id,
      starCount,
    })
    .onConflictDoNothing()
    .run();

  logger.info(
    `Created starboard entry for message ${message.id} in guild ${message.guildId}`,
  );
};

type StarboardSync = {
  canCreate: boolean;
  reaction: MessageReaction | PartialMessageReaction;
  starboardChannelId: string;
  threshold: number;
};

const syncStarboard = async ({
  canCreate,
  reaction,
  starboardChannelId,
  threshold,
}: StarboardSync) => {
  // Fetching the message also refreshes its reactions, which covers partials
  // and reactions removed down to zero.
  const message = await reaction.message.fetch();

  if (!message.inGuild()) return;

  const starCount = await countStars(message);

  const entry = db
    .select()
    .from(starboardMessages)
    .where(
      and(
        eq(starboardMessages.guildId, message.guildId),
        eq(starboardMessages.originalMessageId, message.id),
      ),
    )
    .get();

  if (entry !== undefined) {
    if (entry.starCount !== starCount) {
      await updateEntry({
        entryId: entry.id,
        message,
        starboardChannelId,
        starboardMessageId: entry.starboardMessageId,
        starCount,
      });
    }

    return;
  }

  if (canCreate && starCount >= threshold) {
    await createEntry(message, starboardChannelId, starCount);
  }
};

// Creates the starboard post once the threshold is reached (only when
// `canCreate` is set) and keeps the star count of an existing post up to date.
export const handleStarReaction = async (
  reaction: MessageReaction | PartialMessageReaction,
  canCreate: boolean,
): Promise<void> => {
  if (reaction.emoji.name !== STAR_EMOJI || !reaction.message.inGuild()) {
    return;
  }

  const config = db
    .select()
    .from(guildConfig)
    .where(eq(guildConfig.guildId, reaction.message.guildId))
    .get();

  if (!config?.starboardChannelId) return;

  const { starboardChannelId, starboardThreshold } = config;

  if (reaction.message.channelId === starboardChannelId) return;

  const messageId = reaction.message.id;

  if (pendingMessageIds.has(messageId)) {
    rerunMessageIds.set(
      messageId,
      canCreate || (rerunMessageIds.get(messageId) ?? false),
    );
    return;
  }

  pendingMessageIds.add(messageId);

  try {
    // Preserve the fallback for explicitly null values stored in the database.
    await syncStarboard({
      canCreate,
      reaction,
      starboardChannelId,
      threshold: starboardThreshold ?? 3,
    });
  } catch (error) {
    logger.error(`Failed to update starboard for message ${messageId}:`, error);
  } finally {
    pendingMessageIds.delete(messageId);
  }

  const rerunCanCreate = rerunMessageIds.get(messageId);

  if (rerunCanCreate === undefined) return;

  rerunMessageIds.delete(messageId);
  await handleStarReaction(reaction, rerunCanCreate);
};
