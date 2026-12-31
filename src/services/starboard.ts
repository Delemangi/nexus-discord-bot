import {
  type Attachment,
  DiscordAPIError,
  EmbedType,
  escapeMarkdown,
  type Guild,
  type GuildTextBasedChannel,
  HTTPError,
  hyperlink,
  type Message,
  type MessageReaction,
  type PartialMessage,
  type PartialMessageReaction,
  RESTJSONErrorCodes,
} from 'discord.js';
import { and, eq, inArray } from 'drizzle-orm';

import { MAX_EMBEDS, MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { STAR_EMOJI } from '@/constants/starboard.js';
import { db } from '@/db/index.js';
import {
  type GuildConfig,
  guildConfig,
  starboardIgnoredChannels,
  starboardMessages,
} from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { isPrivateFrom } from '@/utils/channels.js';
import { isSameEmoji } from '@/utils/emoji.js';
import { truncateText } from '@/utils/messages.js';

type SyncOptions = {
  // Whether a post may be created once the threshold is reached.
  canCreate: boolean;
  // Whether the message was edited, so its post is out of date.
  isEdited: boolean;
};

// Messages being processed, so that reactions arriving at the same time cannot
// post the same message twice. A reaction that arrives meanwhile is recorded
// here and handled once the current run finishes, so no count is lost.
const pendingMessageIds = new Set<string>();
const rerunMessageIds = new Map<string, SyncOptions>();
// Messages deleted while being processed; their entry is removed afterwards.
const deletedMessageIds = new Set<string>();

const getConfig = (guildId: string) =>
  db.select().from(guildConfig).where(eq(guildConfig.guildId, guildId)).get();

const getEmoji = (config: GuildConfig | undefined) =>
  config?.starboardEmoji ?? STAR_EMOJI;

// Stars on the message, not counting one from its author.
const countStars = async (message: Message, emoji: string) => {
  const reaction = message.reactions.cache.find((candidate) =>
    isSameEmoji(candidate.emoji, emoji),
  );

  if (reaction === undefined) {
    return 0;
  }

  // Reaction users are returned in ascending ID order, so asking for the first
  // user after (author ID - 1) tells whether the author reacted, without
  // paging through every user.
  const users = await reaction.users.fetch({
    after: String(BigInt(message.author.id) - 1n),
    limit: 1,
  });

  return users.has(message.author.id) ? reaction.count - 1 : reaction.count;
};

const isDiscordError = (error: unknown, ...codes: RESTJSONErrorCodes[]) =>
  error instanceof DiscordAPIError && codes.some((code) => code === error.code);

const isGoneError = (error: unknown) =>
  isDiscordError(
    error,
    RESTJSONErrorCodes.UnknownChannel,
    RESTJSONErrorCodes.UnknownMessage,
  );

const isTooLargeError = (error: unknown) =>
  isDiscordError(error, RESTJSONErrorCodes.RequestEntityTooLarge) ||
  (error instanceof HTTPError && error.status === 413);

const isNsfwChannel = (channel: GuildTextBasedChannel) =>
  channel.isThread()
    ? (channel.parent?.nsfw ?? false)
    : 'nsfw' in channel && channel.nsfw;

const getEntry = (guildId: string, messageId: string) =>
  db
    .select()
    .from(starboardMessages)
    .where(
      and(
        eq(starboardMessages.guildId, guildId),
        eq(starboardMessages.originalMessageId, messageId),
      ),
    )
    .get();

// Whether the reaction counts for the starboard: the server's emoji, or the
// emoji an existing post was created with.
export const isStarReaction = (
  reaction: MessageReaction | PartialMessageReaction,
) => {
  const { guildId, id } = reaction.message;

  if (guildId === null) return false;

  if (isSameEmoji(reaction.emoji, getEmoji(getConfig(guildId)))) return true;

  const entry = getEntry(guildId, id);

  return (
    entry !== undefined &&
    isSameEmoji(reaction.emoji, entry.emoji ?? STAR_EMOJI)
  );
};

// Whether the channel, or the channel a thread is in, is ignored.
const isIgnoredChannel = (
  message: Message | PartialMessage,
  guildId: string,
) => {
  const channelIds = [message.channelId];

  if (message.channel.isThread() && message.channel.parentId !== null) {
    channelIds.push(message.channel.parentId);
  }

  return (
    db
      .select()
      .from(starboardIgnoredChannels)
      .where(
        and(
          eq(starboardIgnoredChannels.guildId, guildId),
          inArray(starboardIgnoredChannels.channelId, channelIds),
        ),
      )
      .get() !== undefined
  );
};

// What a message shows: forwards have no content of their own, only a copy of
// the original message.
const getSource = (message: Message) =>
  message.messageSnapshots.first() ?? message;

const getPollText = ({ poll }: Message) =>
  poll === null
    ? ''
    : [
        `📊 **${escapeMarkdown(poll.question.text ?? '')}**`,
        ...poll.answers
          .values()
          .map(({ emoji, text }) =>
            ['-', emoji?.toString(), escapeMarkdown(text ?? '')]
              .filter(Boolean)
              .join(' '),
          ),
      ].join('\n');

const buildContent = (message: Message, starCount: number, emoji: string) => {
  const header = `${emoji} **${starCount}** | ${message.author.toString()} in <#${message.channelId}> (${hyperlink('jump', message.url)})`;
  const source = getSource(message);
  const text = [source.content, getPollText(message)]
    .filter(Boolean)
    .join('\n');
  const quote = text ? `> ${text.replaceAll('\n', '\n> ')}` : '';
  const forwarded = source === message ? '' : '-# Forwarded';
  // Bots cannot send other servers' stickers, so name them instead. They go
  // before the quote, so cutting the post to fit only shortens the quote.
  const stickers = source.stickers.map(
    (sticker) => `-# Sticker: ${escapeMarkdown(sticker.name)}`,
  );

  return truncateText(
    [header, forwarded, ...stickers, quote].filter(Boolean).join('\n'),
    MAX_MESSAGE_LENGTH,
  );
};

// Embeds sent by bots carry their content; link previews are regenerated from
// the quoted text, so only rich embeds are copied.
const getRichEmbeds = (message: Message) =>
  getSource(message)
    .embeds.filter((embed) => embed.data.type === EmbedType.Rich)
    .slice(0, MAX_EMBEDS);

// Whether the message may be shown in the starboard channel. Checked for every
// update too, as channels may have changed since the message was posted.
const canShow = async (
  message: Message<true>,
  starboardChannel: GuildTextBasedChannel,
) => {
  // Keep NSFW content out of a starboard channel that is not NSFW.
  const isUnmarkedNsfw =
    isNsfwChannel(message.channel) && !isNsfwChannel(starboardChannel);

  // Keep messages from private channels away from people who cannot see them.
  return (
    !isUnmarkedNsfw && !(await isPrivateFrom(message.channel, starboardChannel))
  );
};

// The files of the post that the message still has. The post has copies of
// them, so they are matched by size, and by name where possible.
const getKeptFiles = (message: Message, starboardMessage: Message) => {
  const remaining = getSource(message).attachments.values().toArray();
  const take = (matches: (file: Attachment) => boolean) => {
    const index = remaining.findIndex((file) => matches(file));

    if (index === -1) return false;

    remaining.splice(index, 1);

    return true;
  };
  const files = starboardMessage.attachments.values().toArray();
  const exact = new Set(
    files.filter(({ name, size }) =>
      take((file) => file.name === name && file.size === size),
    ),
  );
  const renamed = new Set(
    files.filter(
      (file) => !exact.has(file) && take(({ size }) => size === file.size),
    ),
  );

  return files.filter((file) => exact.has(file) || renamed.has(file));
};

type StarboardEntryUpdate = {
  emoji: string;
  entryId: number;
  isEdited: boolean;
  message: Message<true>;
  starboardChannelId: string;
  starboardMessageId: string;
  starCount: number;
};

const updateEntry = async ({
  emoji,
  entryId,
  isEdited,
  message,
  starboardChannelId,
  starboardMessageId,
  starCount,
}: StarboardEntryUpdate) => {
  db.update(starboardMessages)
    // Also records the author of posts created before authors were stored.
    .set({ authorId: message.author.id, starCount })
    .where(eq(starboardMessages.id, entryId))
    .run();

  let starboardMessage: Message;

  try {
    const channel = await message.guild.channels.fetch(starboardChannelId);

    if (!channel?.isTextBased() || !(await canShow(message, channel))) return;

    // Edits compare the post with the message, so they need its latest state.
    starboardMessage = await channel.messages.fetch({
      force: isEdited,
      message: starboardMessageId,
    });
  } catch (error) {
    // The post was deleted (by a moderator, whose removal should stick), on its
    // own or with its channel: nothing to update.
    if (isGoneError(error)) return;

    throw error;
  }

  const embeds = getRichEmbeds(message);
  const keptFiles = getKeptFiles(message, starboardMessage);

  await starboardMessage.edit({
    allowedMentions: { parse: [] },
    content: buildContent(message, starCount, emoji),
    // Left out when there are none on either side, to keep link previews.
    ...((embeds.length > 0 || getRichEmbeds(starboardMessage).length > 0) && {
      embeds,
    }),
    // Files removed from the message are removed from the post too.
    ...(isEdited &&
      keptFiles.length < starboardMessage.attachments.size && {
        attachments: keptFiles.map(({ id }) => ({ id })),
      }),
  });
};

const createEntry = async (
  message: Message<true>,
  { emoji, starboardChannelId }: { emoji: string; starboardChannelId: string },
  starCount: number,
) => {
  const channel = await message.guild.channels.fetch(starboardChannelId);

  if (!channel?.isSendable()) {
    logger.error(`Starboard channel ${starboardChannelId} is not sendable`);
    return;
  }

  if (!(await canShow(message, channel))) return;

  const content = buildContent(message, starCount, emoji);
  const files = getSource(message).attachments.map(
    (attachment) => attachment.url,
  );
  const embeds = getRichEmbeds(message);
  let starboardMessage: Message;

  try {
    starboardMessage = await channel.send({
      allowedMentions: { parse: [] },
      content,
      embeds,
      files,
    });
  } catch (error) {
    // Attachments over the bot's upload limit would otherwise keep the
    // message off the starboard for good; post it without them instead.
    if (files.length === 0 || !isTooLargeError(error)) throw error;

    starboardMessage = await channel.send({
      allowedMentions: { parse: [] },
      content,
      embeds,
    });
  }

  let inserted = false;

  try {
    const result = db
      .insert(starboardMessages)
      .values({
        authorId: message.author.id,
        emoji,
        guildId: message.guildId,
        originalChannelId: message.channelId,
        originalMessageId: message.id,
        starboardChannelId,
        starboardMessageId: starboardMessage.id,
        starCount,
      })
      .onConflictDoNothing()
      .run();

    inserted = result.changes > 0;
  } finally {
    // Without a row the post would be orphaned and the next star would post
    // the message again, so remove it.
    if (!inserted) {
      await starboardMessage.delete();
    }
  }

  if (!inserted) return;

  logger.info(
    `Created starboard entry for message ${message.id} in guild ${message.guildId}`,
  );
};

type StarboardSync = SyncOptions & {
  emoji: string;
  starboardChannelId: string;
  target: Message | PartialMessage;
  threshold: number;
};

const syncStarboard = async ({
  canCreate,
  emoji,
  isEdited,
  starboardChannelId,
  target,
  threshold,
}: StarboardSync) => {
  // Fetching the message also refreshes its reactions, which covers partials
  // and reactions removed down to zero.
  const message = await target.fetch();

  if (!message.inGuild()) return;

  const entry = getEntry(message.guildId, message.id);

  if (entry !== undefined) {
    // Existing posts keep counting the emoji they were created with.
    const entryEmoji = entry.emoji ?? STAR_EMOJI;
    const entryStars = await countStars(message, entryEmoji);

    if (isEdited || entry.starCount !== entryStars) {
      await updateEntry({
        emoji: entryEmoji,
        entryId: entry.id,
        isEdited,
        message,
        starboardChannelId: entry.starboardChannelId ?? starboardChannelId,
        starboardMessageId: entry.starboardMessageId,
        starCount: entryStars,
      });
    }

    return;
  }

  if (!canCreate) return;

  const starCount = await countStars(message, emoji);

  if (starCount >= threshold) {
    await createEntry(message, { emoji, starboardChannelId }, starCount);
  }
};

// Removes the starboard post and its row once the original message is deleted.
export const removeStarboardEntry = async (guild: Guild, messageId: string) => {
  // A post may be being created right now; remove it once that finishes.
  if (pendingMessageIds.has(messageId)) {
    deletedMessageIds.add(messageId);
    return;
  }

  const entry = db
    .select()
    .from(starboardMessages)
    .where(
      and(
        eq(starboardMessages.guildId, guild.id),
        eq(starboardMessages.originalMessageId, messageId),
      ),
    )
    .get();

  if (entry === undefined) return;

  db.delete(starboardMessages).where(eq(starboardMessages.id, entry.id)).run();

  const starboardChannelId =
    entry.starboardChannelId ?? getConfig(guild.id)?.starboardChannelId;

  if (!starboardChannelId) return;

  try {
    const channel = await guild.channels.fetch(starboardChannelId);

    if (!channel?.isTextBased()) return;

    await channel.messages.delete(entry.starboardMessageId);
  } catch (error) {
    // Already deleted, on its own or with its channel.
    if (isGoneError(error)) return;

    logger.error(
      `Failed to delete starboard post for message ${messageId}:`,
      error,
    );
  }
};

// Creates the starboard post once the threshold is reached (only when
// `canCreate` is set) and keeps an existing post up to date.
export const updateStarboard = async (
  target: Message | PartialMessage,
  canCreate: boolean,
  isEdited = false,
): Promise<void> => {
  if (!target.inGuild()) {
    return;
  }

  const config = getConfig(target.guildId);

  if (!config?.starboardChannelId) return;

  const { starboardChannelId, starboardThreshold } = config;

  const messageId = target.id;
  const isInStarboard = target.channelId === starboardChannelId;

  // Messages in the starboard channel get no posts, but may have one from
  // before it became the starboard.
  if (isInStarboard && getEntry(target.guildId, messageId) === undefined) {
    return;
  }

  if (pendingMessageIds.has(messageId)) {
    const queued = rerunMessageIds.get(messageId);

    rerunMessageIds.set(messageId, {
      canCreate: canCreate || queued?.canCreate === true,
      isEdited: isEdited || queued?.isEdited === true,
    });
    return;
  }

  pendingMessageIds.add(messageId);

  try {
    // Preserve the fallback for explicitly null values stored in the database.
    await syncStarboard({
      // Ignored channels get no new posts; existing ones keep updating.
      canCreate:
        canCreate &&
        !isInStarboard &&
        !isIgnoredChannel(target, target.guildId),
      emoji: getEmoji(config),
      isEdited,
      starboardChannelId,
      target,
      threshold: starboardThreshold ?? 3,
    });
  } catch (error) {
    logger.error(`Failed to update starboard for message ${messageId}:`, error);
  } finally {
    pendingMessageIds.delete(messageId);
  }

  if (deletedMessageIds.delete(messageId)) {
    rerunMessageIds.delete(messageId);
    await removeStarboardEntry(target.guild, messageId);
    return;
  }

  const rerun = rerunMessageIds.get(messageId);

  if (rerun === undefined) return;

  rerunMessageIds.delete(messageId);
  await updateStarboard(target, rerun.canCreate, rerun.isEdited);
};

// Updates the post of a message that was edited, if it has one or is just
// getting one.
export const refreshStarboardEntry = async (
  message: Message | PartialMessage,
) => {
  if (
    message.guildId === null ||
    (!pendingMessageIds.has(message.id) &&
      getEntry(message.guildId, message.id) === undefined)
  ) {
    return;
  }

  await updateStarboard(message, false, true);
};
