import {
  ChannelType,
  DiscordAPIError,
  type Guild,
  type GuildMember,
  type Message,
  MessageFlags,
  PermissionFlagsBits,
  type PrivateThreadChannel,
  RESTJSONErrorCodes,
  roleMention,
  type TextChannel,
  ThreadAutoArchiveDuration,
  userMention,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';

import { buildCloseButton } from '@/components/ticket.js';
import { MAX_TRANSCRIPT_MESSAGES } from '@/constants/tickets.js';
import { db } from '@/db/index.js';
import { type Ticket, tickets } from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { getSettings } from '@/services/guildSettings.js';
import {
  getTicketProblem,
  getTranscriptProblem,
} from '@/services/serverStatus.js';
import { createLock } from '@/utils/lock.js';
import { makeTranscript } from '@/utils/transcript.js';

// Both opening and closing, for each person in a server.
const withTicketLock = createLock();

export const getTicket = (threadId: string) =>
  db.select().from(tickets).where(eq(tickets.threadId, threadId)).get();

export const forgetTicket = (threadId: string) => {
  db.delete(tickets).where(eq(tickets.threadId, threadId)).run();
};

// The thread of someone's open ticket. Forgets tickets whose thread was deleted,
// or locked by someone instead of closed with the button.
const findOpenThread = async (guild: Guild, userId: string) => {
  const ticket = db
    .select()
    .from(tickets)
    .where(and(eq(tickets.guildId, guild.id), eq(tickets.userId, userId)))
    .get();

  if (ticket === undefined) return undefined;

  try {
    const thread = await guild.channels.fetch(ticket.threadId, { force: true });

    if (thread?.isThread() === true && thread.locked !== true) {
      return ticket.threadId;
    }
  } catch (error) {
    const isGone =
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownChannel;

    if (!isGone) throw error;
  }

  forgetTicket(ticket.threadId);

  return undefined;
};

// Why someone cannot open a ticket now, if so.
export const getOpenProblem = (guild: Guild, member: GuildMember) => {
  if (getTicketProblem(guild) !== undefined) {
    return '❌ Tickets do not work right now. Tell the staff of this server.';
  }

  const channelId = getSettings(guild.id)?.ticketChannelId ?? '';
  const channel = guild.channels.cache.get(channelId);

  // For example, during a lockdown.
  return channel
    ?.permissionsFor(member)
    .has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessagesInThreads,
    ]) === true
    ? undefined
    : '❌ You cannot write in tickets right now.';
};

const makeThread = async (
  channel: TextChannel,
  { id: userId, user }: GuildMember,
) => {
  const thread = (await channel.threads.create({
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    // Only staff can add others.
    invitable: false,
    name: `ticket-${user.username}`,
    reason: 'Ticket',
    type: ChannelType.PrivateThread,
  })) as PrivateThreadChannel;

  db.insert(tickets)
    .values({ guildId: channel.guild.id, threadId: thread.id, userId })
    .run();

  return thread;
};

type OpenResult = { isNew: boolean; threadId: string };

// Opens a ticket, or finds the one that they already have open. Undefined if
// tickets were turned off in the meantime.
export const openTicket = async (
  guild: Guild,
  member: GuildMember,
  topic: string,
): Promise<OpenResult | undefined> =>
  withTicketLock(`${guild.id}:${member.id}`, async () => {
    const existing = await findOpenThread(guild, member.id);

    if (existing !== undefined) return { isNew: false, threadId: existing };

    const settings = getSettings(guild.id);
    const channel = guild.channels.cache.get(settings?.ticketChannelId ?? '');
    const roleId = settings?.ticketRoleId ?? undefined;

    if (roleId === undefined || channel?.type !== ChannelType.GuildText) {
      return undefined;
    }

    const thread = await makeThread(channel, member);

    try {
      // Mentioning them is what adds them to the thread.
      await thread.send({
        allowedMentions: { roles: [roleId], users: [member.id] },
        components: [buildCloseButton()],
        content: `${userMention(member.id)} needs help. ${roleMention(roleId)} will answer here.\n>>> ${topic}`,
      });
    } catch (error) {
      forgetTicket(thread.id);
      await thread.delete('Could not open the ticket');
      throw error;
    }

    return { isNew: true, threadId: thread.id };
  });

// The one who opened it, and staff.
export const canCloseTicket = (
  { guildId, userId }: Ticket,
  member: GuildMember,
  channel: PrivateThreadChannel,
) => {
  const roleId = getSettings(guildId)?.ticketRoleId ?? undefined;

  return (
    member.id === userId ||
    (roleId !== undefined && member.roles.cache.has(roleId)) ||
    channel.permissionsFor(member).has(PermissionFlagsBits.ManageThreads)
  );
};

// The newest messages of a ticket, newest first.
const fetchMessages = async (thread: PrivateThreadChannel) => {
  const messages: Message[] = [];

  while (messages.length < MAX_TRANSCRIPT_MESSAGES) {
    const before = messages.at(-1)?.id;
    const page = await thread.messages.fetch({
      cache: false,
      limit: 100,
      ...(before !== undefined && { before }),
    });

    messages.push(...page.values());
    if (page.size < 100) return { hasOlder: false, messages };
  }

  return { hasOlder: true, messages };
};

// Returns whether the conversation was posted, or undefined if the server does
// not want that.
const postTranscript = async (
  thread: PrivateThreadChannel,
  { userId }: Ticket,
  closerId: string,
) => {
  const { guild } = thread;
  const channelId = getSettings(guild.id)?.ticketTranscriptChannelId;

  if (!channelId) return undefined;

  const channel = guild.channels.cache.get(channelId);

  if (
    channel?.type !== ChannelType.GuildText ||
    getTranscriptProblem(guild, channelId) !== undefined
  ) {
    return false;
  }

  try {
    const { hasOlder, messages } = await fetchMessages(thread);

    await channel.send({
      allowedMentions: { parse: [] },
      content: `🎫 Ticket of ${userMention(userId)}, closed by ${userMention(closerId)}: <#${thread.id}>`,
      files: [
        {
          attachment: makeTranscript(messages, hasOlder),
          name: `ticket-${thread.id}.txt`,
        },
      ],
      flags: [MessageFlags.SuppressEmbeds],
    });

    return true;
  } catch (error) {
    logger.warn(`Failed to post the transcript of ticket ${thread.id}:`, error);
    return false;
  }
};

type CloseOptions = {
  // Says something in the ticket.
  announce: (text: string) => Promise<unknown>;
  closerId: string;
};

// Closes a ticket: posts its conversation, says so in the ticket, and locks it.
// Nothing is lost if the conversation cannot be posted, as the thread stays.
// Returns false if it was closed already.
export const closeTicket = async (
  thread: PrivateThreadChannel,
  ticket: Ticket,
  { announce, closerId }: CloseOptions,
) =>
  withTicketLock(`${ticket.guildId}:${ticket.userId}`, async () => {
    if (getTicket(ticket.threadId) === undefined) return false;

    const isPosted = await postTranscript(thread, ticket, closerId);
    const note =
      isPosted === false
        ? '\n⚠️ I could not post the conversation in the channel for transcripts. It stays here.'
        : '';

    // Before locking, as new messages open an archived thread again.
    await announce(`🔒 Closed by ${userMention(closerId)}.${note}`);
    await thread.edit({
      archived: true,
      locked: true,
      reason: 'Ticket closed',
    });
    forgetTicket(ticket.threadId);

    return true;
  });
