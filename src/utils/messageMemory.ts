import {
  MAX_LOGGED_MESSAGES,
  MAX_LOGGED_MESSAGES_PER_GUILD,
  MESSAGE_LOG_LIFETIME,
} from '@/constants/messageLog.js';

export type RememberedMessage = {
  authorId: string;
  authorName: string;
  channelId: string;
  id: string;
  sentAt: number;
  // The channel that says who can see it: the one that a thread is in.
  sourceId: string;
  // What it says, and what else is in it.
  text: string;
};

const isExpired = ({ sentAt }: RememberedMessage) =>
  Date.now() - sentAt >= MESSAGE_LOG_LIFETIME;

// Recent messages of servers, oldest first.
export const createMessageMemory = (
  maxPerGuild = MAX_LOGGED_MESSAGES_PER_GUILD,
  maxTotal = MAX_LOGGED_MESSAGES,
) => {
  const guilds = new Map<string, Map<string, RememberedMessage>>();
  let total = 0;

  const remove = (guildId: string, id: string) => {
    const messages = guilds.get(guildId);

    if (messages?.delete(id) !== true) return;

    total--;
    if (messages.size === 0) guilds.delete(guildId);
  };

  const removeOldest = (guildId: string) => {
    const [oldest] = guilds.get(guildId)?.keys() ?? [];

    if (oldest !== undefined) remove(guildId, oldest);
  };

  const removeFromBusiestGuild = () => {
    const [busiest] = [...guilds].toSorted(([, a], [, b]) => b.size - a.size);

    if (busiest !== undefined) removeOldest(busiest[0]);
  };

  return {
    add: (guildId: string, message: RememberedMessage) => {
      if (isExpired(message)) return;

      const messages = guilds.getOrInsertComputed(
        guildId,
        () => new Map<string, RememberedMessage>(),
      );

      if (!messages.has(message.id)) total++;
      // An edited message keeps its place.
      messages.set(message.id, message);

      if (messages.size > maxPerGuild) removeOldest(guildId);
      // So that a busy server does not push out the messages of quiet ones.
      if (total > maxTotal) removeFromBusiestGuild();
    },
    get: (guildId: string, id: string) => {
      const message = guilds.get(guildId)?.get(id);

      return message === undefined || isExpired(message) ? undefined : message;
    },
    remove,
    removeGuild: (guildId: string) => {
      total -= guilds.get(guildId)?.size ?? 0;
      guilds.delete(guildId);
    },
    // Forgets old messages, and all of servers that are not wanted.
    sweep: (isWanted: (guildId: string) => boolean) => {
      for (const [guildId, messages] of guilds) {
        const isGuildWanted = isWanted(guildId);

        for (const message of messages.values()) {
          if (!isGuildWanted || isExpired(message)) remove(guildId, message.id);
        }
      }
    },
  };
};
