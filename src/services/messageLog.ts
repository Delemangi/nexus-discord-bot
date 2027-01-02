import {
  ChannelType,
  type Client,
  escapeMarkdown,
  type Guild,
  type Message,
  type MessageCreateOptions,
  MessageFlags,
  type PartialMessage,
} from 'discord.js';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  MAX_MESSAGE_LOG_FILE_SIZE,
  MAX_SINGLE_POSTS,
  MAX_WAITING_MESSAGES,
  MESSAGE_LOG_SWEEP_INTERVAL,
} from '@/constants/messageLog.js';
import { logger } from '@/logger/index.js';
import { getSettings, saveSettings } from '@/services/guildSettings.js';
import { getMessageLogProblem } from '@/services/serverStatus.js';
import { isNsfwChannel, isPrivateFrom } from '@/utils/channels.js';
import { startLoop } from '@/utils/loop.js';
import {
  createMessageMemory,
  type RememberedMessage,
} from '@/utils/messageMemory.js';

// A change that waits to be posted.
type Change = {
  // For when it is posted together with others, in a file.
  fileText: string;
  isEdit: boolean;
  makePost: () => MessageCreateOptions;
  // How many messages it is about.
  messageCount: number;
  sourceId: string;
};

// `dropped` is how many changes were not posted as too many waited.
type Queue = { changes: Change[]; dropped: number };

const memory = createMessageMemory();

// The changes of each server that has some.
const queues = new Map<string, Queue>();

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

  // Text channels can be turned into announcement channels.
  return channel?.type === ChannelType.GuildText ||
    channel?.type === ChannelType.GuildAnnouncement
    ? channel
    : undefined;
};

// Forgets messages when the channel changes, as they were kept for the other
// one, and waiting changes too.
export const setMessageLogChannel = (
  guildId: string,
  channelId: null | string,
) => {
  if ((getSettings(guildId)?.messageLogChannelId ?? null) !== channelId) {
    memory.removeGuild(guildId);
    queues.delete(guildId);
  }

  saveSettings(guildId, { messageLogChannelId: channelId });
};

const describeContent = (message: Message) => {
  // Forwards have no content of their own, only a copy of the message.
  const forward = message.messageSnapshots.first();
  const { attachments, content, stickers } = forward ?? message;
  const { poll } = message;

  return (
    [
      ...(forward === undefined ? [] : ['Forwarded:']),
      ...(content === '' ? [] : [content]),
      ...(poll === null
        ? []
        : [
            `Poll: ${poll.question.text ?? ''}`,
            ...poll.answers.map(({ text }) => `- ${text ?? ''}`),
          ]),
      ...attachments.map(({ name }) => `File: ${name}`),
      ...stickers.map(({ name }) => `Sticker: ${name}`),
    ].join('\n') || '(no text)'
  );
};

const toRemembered = (message: Message): RememberedMessage => {
  const { author, channel, channelId, createdTimestamp, id } = message;

  return {
    authorId: author.id,
    authorName: author.username,
    channelId,
    id,
    sentAt: createdTimestamp,
    sourceId: channel.isThread() ? (channel.parentId ?? channelId) : channelId,
    text: describeContent(message),
  };
};

// Keeps what a message says, in case it is edited or deleted soon.
export const rememberMessage = (message: Message) => {
  const { author, channel, channelId, guild } = message;

  if (
    guild === null ||
    author.bot ||
    message.system ||
    channel.type === ChannelType.PrivateThread
  ) {
    return;
  }

  const logChannel = getLogChannel(guild);

  if (logChannel === undefined || logChannel.id === channelId) return;

  memory.add(guild.id, toRemembered(message));
};

// Everything that some programs show as a new line: separators, and control
// characters other than tabs.
const LINE_BREAKS =
  /\r\n|[\p{Line_Separator}\p{Paragraph_Separator}]|[^\P{Control}\t]/gu;

const prefixLines = (text: string) =>
  `> ${text.replaceAll(LINE_BREAKS, '\n> ')}`;

// Shown as it was written, so that links cannot hide where they go.
const quote = (text: string) =>
  prefixLines(
    escapeMarkdown(text, { heading: true }).replaceAll('](', String.raw`]\(`),
  );

const describeAuthor = ({ authorId, authorName }: RememberedMessage) =>
  `<@${authorId}> (\`${authorName}\`, \`${authorId}\`)`;

const formatTime = (time: number) =>
  `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// What people wrote is marked, so that it cannot pass for another entry.
const describeForFile = (message: RememberedMessage) =>
  `[${formatTime(message.sentAt)}] ${message.authorName} (${message.authorId})\n${prefixLines(message.text)}`;

const makeFile = (text: string) => ({
  attachment: Buffer.from(`${text}\n`),
  name: 'messages.txt',
});

// The text is a file when it is too long for a message.
const buildPost = (
  heading: string,
  quoted: string,
  fileText: string,
): MessageCreateOptions => {
  const content = `${heading}\n${quoted}`;

  return content.length <= MAX_MESSAGE_LENGTH
    ? { content }
    : { content: heading, files: [makeFile(fileText)] };
};

// Whether everyone who can see the log can see the channel of a change too.
const canShow = async (
  guild: Guild,
  sourceId: string,
  logChannel: NonNullable<ReturnType<typeof getLogChannel>>,
) => {
  const source = guild.channels.cache.get(sourceId);

  if (source === undefined) return false;

  try {
    const isPrivate = await isPrivateFrom(source, logChannel);

    return !isPrivate && (!isNsfwChannel(source) || isNsfwChannel(logChannel));
  } catch (error) {
    logger.warn(`Failed to check who can see channel ${sourceId}:`, error);
    return false;
  }
};

// As many changes as fit in a file, and how many that is.
const joinChanges = (changes: Change[]) => {
  const parts: string[] = [];
  let size = 0;

  for (const { fileText } of changes) {
    size += Buffer.byteLength(fileText) + 2;
    if (parts.length > 0 && size > MAX_MESSAGE_LOG_FILE_SIZE) break;
    parts.push(fileText);
  }

  return { count: parts.length, text: parts.join('\n\n') };
};

// Checked for each post, as the settings and permissions can change while
// others are on their way.
const postNext = async (guild: Guild, queue: Queue, sourceId: string) => {
  const logChannel = getLogChannel(guild);
  // Changes that are added while checking need a check of their own, as the
  // permissions may be different by then.
  const checked = new Set(queue.changes);
  const isShown =
    logChannel !== undefined && (await canShow(guild, sourceId, logChannel));

  // The log was turned off or moved in the meantime.
  if (
    queues.get(guild.id) !== queue ||
    getLogChannel(guild)?.id !== logChannel?.id
  ) {
    return;
  }

  // Only those from the same channel, as that decides who may see them.
  const changes = queue.changes.filter(
    (change) => change.sourceId === sourceId && checked.has(change),
  );
  const { count, text } =
    changes.length > MAX_SINGLE_POSTS
      ? joinChanges(changes)
      : { count: 1, text: '' };
  const done = new Set(isShown ? changes.slice(0, count) : changes);
  const [first] = changes;

  queue.changes = queue.changes.filter((change) => !done.has(change));

  if (!isShown || first === undefined) return;

  const post =
    count === 1
      ? first.makePost()
      : {
          content: `📄 ${count} changes in <#${sourceId}> in a short time`,
          files: [makeFile(text)],
        };

  await logChannel.send({
    ...post,
    allowedMentions: { parse: [] },
    flags: [MessageFlags.SuppressEmbeds],
  });

  const { dropped } = queue;

  // Again, as posting takes a while.
  if (
    dropped === 0 ||
    queues.get(guild.id) !== queue ||
    getLogChannel(guild)?.id !== logChannel.id
  ) {
    return;
  }

  queue.dropped = 0;
  await logChannel.send({
    content: `⚠️ ${dropped} more messages are not shown, as there were too many at once.`,
  });
};

// Posts one after another until none are left. Never throws, as nobody is
// waiting for an answer.
const postAll = async (guild: Guild, queue: Queue) => {
  while (queues.get(guild.id) === queue) {
    const [next] = queue.changes;

    if (next === undefined) {
      queues.delete(guild.id);
      return;
    }

    try {
      await postNext(guild, queue, next.sourceId);
    } catch (error) {
      logger.warn(`Failed to post in the message log of ${guild.id}:`, error);
      // Not tried again, so that it cannot block the others.
      queue.changes = queue.changes.filter((change) => change !== next);
    }
  }
};

const addChange = (guild: Guild, change: Change) => {
  const queue = queues.get(guild.id);

  if (queue === undefined) {
    const newQueue = { changes: [change], dropped: 0 };
    queues.set(guild.id, newQueue);
    void postAll(guild, newQueue);
    return;
  }

  queue.changes.push(change);

  let waiting = 0;
  for (const { messageCount } of queue.changes) waiting += messageCount;

  while (waiting > MAX_WAITING_MESSAGES) {
    // Edits first, so that they cannot be used to hide a deletion.
    const edit = queue.changes.findIndex(({ isEdit }) => isEdit);
    const [dropped] = queue.changes.splice(Math.max(edit, 0), 1);

    if (dropped === undefined) return;

    waiting -= dropped.messageCount;
    queue.dropped += dropped.messageCount;
  }
};

// Messages that were not remembered are left out, as there is nothing to show:
// the log was off, the bot was offline, or they are too old.
export const logEdit = (message: Message | PartialMessage) => {
  const { guild } = message;

  // Discord also sends updates for link previews and pins.
  if (guild === null || message.partial || message.editedTimestamp === null) {
    return;
  }

  const before = memory.get(guild.id, message.id);

  if (before === undefined) return;

  if (getLogChannel(guild) === undefined) {
    memory.remove(guild.id, message.id);
    return;
  }

  const after = toRemembered(message);

  if (before.text === after.text) return;

  memory.add(guild.id, after);

  const fileText = `Edited: ${describeForFile(before)}\nAfter:\n${prefixLines(after.text)}`;

  addChange(guild, {
    fileText,
    isEdit: true,
    makePost: () =>
      buildPost(
        `✏️ ${describeAuthor(before)} edited a [message](${message.url}) in <#${before.channelId}>`,
        `**Before**\n${quote(before.text)}\n**After**\n${quote(after.text)}`,
        fileText,
      ),
    messageCount: 1,
    sourceId: before.sourceId,
  });
};

export const logDeletion = (guild: Guild, messageId: string) => {
  const message = memory.get(guild.id, messageId);

  if (message === undefined) return;

  memory.remove(guild.id, messageId);

  const fileText = `Deleted: ${describeForFile(message)}`;

  addChange(guild, {
    fileText,
    isEdit: false,
    makePost: () =>
      buildPost(
        `🗑️ A message of ${describeAuthor(message)} in <#${message.channelId}> was deleted`,
        quote(message.text),
        fileText,
      ),
    messageCount: 1,
    sourceId: message.sourceId,
  });
};

// Messages that were deleted together, such as with `/purge`, are one file.
export const logBulkDeletion = (
  guild: Guild,
  channelId: string,
  messageIds: string[],
) => {
  const messages = messageIds
    .map((id) => memory.get(guild.id, id))
    .filter((message) => message !== undefined)
    .toSorted((a, b) => a.sentAt - b.sentAt);
  const [first] = messages;

  if (first === undefined) return;

  for (const { id } of messages) memory.remove(guild.id, id);

  const unknown = messageIds.length - messages.length;
  const note =
    unknown === 0 ? '' : `. I do not know what ${unknown} of them said`;
  const fileText = messages
    .map((message) => `Deleted: ${describeForFile(message)}`)
    .join('\n\n');

  addChange(guild, {
    fileText,
    isEdit: false,
    makePost: () => ({
      content: `🗑️ ${messageIds.length} messages in <#${channelId}> were deleted at once${note}`,
      files: [makeFile(fileText)],
    }),
    messageCount: messages.length,
    sourceId: first.sourceId,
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
