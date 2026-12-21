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
  createdTimestamp: number;
  pinned: boolean;
};

// Discord only bulk deletes messages younger than 14 days.
const BULK_DELETE_MAX_AGE = 14 * 24 * 60 * 60 * 1_000;

const matches = (message: PurgeCandidate, filters: PurgeFilters) =>
  (filters.userId === undefined || message.author.id === filters.userId) &&
  (filters.botsOnly !== true || message.author.bot) &&
  (filters.contains === undefined ||
    message.content.toLowerCase().includes(filters.contains.toLowerCase()));

// Picks the newest `count` messages that match the filters, looking past
// pinned ones, which are kept, and ones too old to bulk delete. Messages are
// expected newest first.
export const selectMessagesToPurge = <T extends PurgeCandidate>(
  messages: Iterable<T>,
  count: number,
  { now = Date.now(), ...filters }: PurgeFilters & { now?: number } = {},
) => {
  const toDelete: T[] = [];
  let pinnedCount = 0;
  let oldCount = 0;

  for (const message of messages) {
    if (toDelete.length === count) break;

    if (!matches(message, filters)) continue;

    if (message.pinned) {
      pinnedCount++;
    } else if (now - message.createdTimestamp >= BULK_DELETE_MAX_AGE) {
      // Messages come newest first, so the rest are too old as well.
      oldCount++;
    } else {
      toDelete.push(message);
    }
  }

  return { oldCount, pinnedCount, toDelete };
};
