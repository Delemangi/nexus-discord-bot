import {
  ChannelType,
  type Client,
  type Guild,
  type Message,
  type MessageCreateOptions,
  MessageFlags,
  type PartialMessage,
} from 'discord.js';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  MAX_PENDING_POSTS,
  MESSAGE_LOG_SWEEP_INTERVAL,
} from '@/constants/messageLog.js';
import { logger } from '@/logger/index.js';
import { getSettings } from '@/services/guildSettings.js';
import { getMessageLogProblem } from '@/services/serverStatus.js';
import { startLoop } from '@/utils/loop.js';
import {
  createMessageMemory,
  type RememberedMessage,
} from '@/utils/messageMemory.js';

const memory = createMessageMemory();

// How many changes of each server wait to be posted, and how many were not
// posted because there were too many.
const pending = new Map<string, number>();
const skipped = new Map<string, number>();

// Where changes are posted, if that is on and works.
const getLogChannel = (guild: Guild) => {
  const channelId = getSettings(guild.id)?.messageLogChannelId ?? undefined;

  if (
    channelId === undefined ||
    getMessageLogProblem(guild, channelId) !== undefined
  ) {
    return undefined;
  }

  const channel = guild.channels.cache.get(channelId);

  return channel?.type === ChannelType.GuildText ? channel : undefined;
};

const toRemembered = (message: Message): RememberedMessage => ({
  authorId: message.author.id,
  authorName: message.author.username,
  channelId: message.channelId,
  content: message.content,
  files: message.attachments.map(({ name }) => name),
  id: message.id,
  sentAt: message.createdTimestamp,
});

// Keeps what a message says, in case it is edited or deleted soon.
export const rememberMessage = (message: Message) => {
  const { author, channel, channelId, guild } = message;

  if (
    guild === null ||
    author.bot ||
    message.system ||
    // Private threads, such as tickets, are not for everyone who sees the log.
    channel.type === ChannelType.PrivateThread
  ) {
    return;
  }

  const logChannel = getLogChannel(guild);

  if (logChannel === undefined || logChannel.id === channelId) return;

  memory.add(guild.id, toRemembered(message));
};

const quote = (text: string) => `> ${text.replaceAll('\n', '\n> ')}`;

const describeContent = ({ content, files }: RememberedMessage) =>
  [
    ...(content === '' ? [] : [content]),
    ...files.map((name) => `File: ${name}`),
  ].join('\n') || '(no text)';

const describeAuthor = ({ authorId, authorName }: RememberedMessage) =>
  `<@${authorId}> (\`${authorName}\`, \`${authorId}\`)`;

type Part = { text: string; title?: string };

// The parts are a file when they are too long for a message.
const makePost = (heading: string, parts: Part[]): MessageCreateOptions => {
  const content = [
    heading,
    ...parts.map(({ text, title }) =>
      title === undefined ? quote(text) : `**${title}**\n${quote(text)}`,
    ),
  ].join('\n');

  if (content.length <= MAX_MESSAGE_LENGTH) return { content };

  const file = parts
    .map(({ text, title }) =>
      title === undefined ? text : `${title}:\n${text}`,
    )
    .join('\n\n');

  return {
    content: heading,
    files: [{ attachment: Buffer.from(`${file}\n`), name: 'message.txt' }],
  };
};

// Never throws, as nobody is waiting for an answer.
const post = async (guild: Guild, options: MessageCreateOptions) => {
  const channel = getLogChannel(guild);

  if (channel === undefined) return;

  const waiting = pending.get(guild.id) ?? 0;

  if (waiting >= MAX_PENDING_POSTS) {
    skipped.set(guild.id, (skipped.get(guild.id) ?? 0) + 1);
    return;
  }

  pending.set(guild.id, waiting + 1);

  try {
    await channel.send({
      ...options,
      allowedMentions: { parse: [] },
      flags: [MessageFlags.SuppressEmbeds],
    });
  } catch (error) {
    logger.warn(`Failed to post in the message log of ${guild.id}:`, error);
  } finally {
    const left = (pending.get(guild.id) ?? 1) - 1;

    if (left === 0) pending.delete(guild.id);
    else pending.set(guild.id, left);
  }

  const missed = skipped.get(guild.id);

  if (missed === undefined || pending.has(guild.id)) {
    return;
  }

  skipped.delete(guild.id);
  await post(guild, {
    content: `⚠️ ${missed} more changes are not shown, as there were too many at once.`,
  });
};

// Messages that were not remembered are left out, as there is nothing to show:
// the log was off, the bot was offline, or they are too old.
export const logEdit = async (message: Message | PartialMessage) => {
  const { guild } = message;

  if (guild === null) return;

  const before = memory.get(guild.id, message.id);

  if (before === undefined || message.partial) return;

  const after = toRemembered(message);
  const [oldText, newText] = [before, after].map(describeContent);

  // Discord also sends updates for link previews and pins.
  if (oldText === undefined || newText === undefined || oldText === newText) {
    return;
  }

  memory.add(guild.id, after);

  await post(
    guild,
    makePost(
      `✏️ ${describeAuthor(before)} edited a [message](${message.url}) in <#${before.channelId}>`,
      [
        { text: oldText, title: 'Before' },
        { text: newText, title: 'After' },
      ],
    ),
  );
};

export const logDeletion = async (guild: Guild, messageId: string) => {
  const message = memory.get(guild.id, messageId);

  if (message === undefined) return;

  memory.remove(guild.id, messageId);

  await post(
    guild,
    makePost(
      `🗑️ A message of ${describeAuthor(message)} in <#${message.channelId}> was deleted`,
      [{ text: describeContent(message) }],
    ),
  );
};

const describeForFile = (message: RememberedMessage) =>
  `[${new Date(message.sentAt).toISOString().slice(0, 16).replace('T', ' ')} UTC] ${message.authorName} (${message.authorId})\n${describeContent(message)}`;

// Messages that were deleted together, such as with `/purge`, are one file.
export const logBulkDeletion = async (
  guild: Guild,
  channelId: string,
  messageIds: string[],
) => {
  const messages = messageIds
    .map((id) => memory.get(guild.id, id))
    .filter((message) => message !== undefined)
    .toSorted((a, b) => a.sentAt - b.sentAt);

  for (const { id } of messages) memory.remove(guild.id, id);

  if (messages.length === 0) return;

  const unknown = messageIds.length - messages.length;
  const note =
    unknown === 0 ? '' : `. I do not know what ${unknown} of them said`;

  await post(guild, {
    content: `🗑️ ${messageIds.length} messages in <#${channelId}> were deleted at once${note}`,
    files: [
      {
        attachment: Buffer.from(
          `${messages.map(describeForFile).join('\n\n')}\n`,
        ),
        name: 'messages.txt',
      },
    ],
  });
};

// Forgets messages that are too old, and those of servers without the log.
export const startMessageLogCleanup = (client: Client) =>
  startLoop(
    () => {
      memory.sweep((guildId) => {
        const guild = client.guilds.cache.get(guildId);

        return guild !== undefined && getLogChannel(guild) !== undefined;
      });
    },
    MESSAGE_LOG_SWEEP_INTERVAL,
    'Failed to forget old messages:',
  );
