import { and, count, desc, eq, isNotNull, sum } from 'drizzle-orm';

import { LEADERBOARD_SIZE } from '@/constants/starboard.js';
import { db } from '@/db/index.js';
import { starboardMessages } from '@/db/schema.js';

// The most starred messages on the starboard.
export const getTopMessages = (guildId: string) =>
  db
    .select()
    .from(starboardMessages)
    .where(eq(starboardMessages.guildId, guildId))
    .orderBy(desc(starboardMessages.starCount), starboardMessages.createdAt)
    .limit(LEADERBOARD_SIZE)
    .all();

// The authors with the most stars across their starboard posts. Posts from
// before authors were recorded count once their star count next changes.
export const getTopAuthors = (guildId: string) => {
  const stars = sum(starboardMessages.starCount).mapWith(Number);

  return db
    .select({
      authorId: starboardMessages.authorId,
      posts: count(),
      stars,
    })
    .from(starboardMessages)
    .where(
      and(
        eq(starboardMessages.guildId, guildId),
        isNotNull(starboardMessages.authorId),
      ),
    )
    .groupBy(starboardMessages.authorId)
    .orderBy(desc(stars), desc(count()))
    .limit(LEADERBOARD_SIZE)
    .all()
    .filter(
      (row): row is typeof row & { authorId: string } => row.authorId !== null,
    )
    .map((row) => ({ ...row, stars: row.stars ?? 0 }));
};
