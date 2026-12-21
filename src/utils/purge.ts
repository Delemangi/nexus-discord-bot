export type PurgeFilters = {
  // Only messages from bots.
  botsOnly?: boolean;
  // Only messages whose text contains this (case-insensitive).
  contains?: string;
  // Only messages from this user.
  userId?: string;
};

type PurgeCandidate = {
  author: { bot: boolean; id: string };
  content: string;
  pinned: boolean;
};

const matches = (message: PurgeCandidate, filters: PurgeFilters) =>
  (filters.userId === undefined || message.author.id === filters.userId) &&
  (filters.botsOnly !== true || message.author.bot) &&
  (filters.contains === undefined ||
    message.content.toLowerCase().includes(filters.contains.toLowerCase()));

// Picks the newest `count` messages that match the filters, looking past
// pinned ones, which are kept. Messages are expected newest first.
export const selectMessagesToPurge = <T extends PurgeCandidate>(
  messages: Iterable<T>,
  count: number,
  filters: PurgeFilters = {},
) => {
  const toDelete: T[] = [];
  let pinnedCount = 0;

  for (const message of messages) {
    if (toDelete.length === count) break;

    if (!matches(message, filters)) continue;

    if (message.pinned) {
      pinnedCount++;
    } else {
      toDelete.push(message);
    }
  }

  return { pinnedCount, toDelete };
};
