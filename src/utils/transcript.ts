import type { Message } from 'discord.js';

import { MAX_TRANSCRIPT_SIZE } from '@/constants/tickets.js';

const formatTime = (date: Date) =>
  `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

const describeMessage = ({
  attachments,
  author,
  cleanContent,
  createdAt,
  editedAt,
  stickers,
}: Message) =>
  [
    `[${formatTime(createdAt)}] ${author.username} (${author.id})${editedAt === null ? '' : ' (edited)'}`,
    ...(cleanContent === '' ? [] : [cleanContent]),
    ...attachments.map(({ name, url }) => `File: ${name} ${url}`),
    ...stickers.map(({ name }) => `Sticker: ${name}`),
  ].join('\n');

// A text file with these messages, which are given newest first. If it gets too
// large, or there are older ones, it says that the oldest ones are left out.
export const makeTranscript = (messages: Message[], hasOlder: boolean) => {
  const parts: string[] = [];
  let size = 0;

  for (const message of messages) {
    const part = describeMessage(message);
    size += Buffer.byteLength(part) + 2;
    if (size > MAX_TRANSCRIPT_SIZE) break;
    parts.push(part);
  }

  if (hasOlder || parts.length < messages.length) {
    parts.push('(Older messages are left out.)');
  }

  return Buffer.from(`${parts.toReversed().join('\n\n')}\n`);
};
