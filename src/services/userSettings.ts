import { eq } from 'drizzle-orm';

import { db } from '@/db/index.js';
import { userSettings } from '@/db/schema.js';

export const getUserTimeZone = (userId: string): string | undefined =>
  db
    .select({ timezone: userSettings.timezone })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .get()?.timezone;

export const setUserTimeZone = (userId: string, timezone: string) => {
  db.insert(userSettings)
    .values({ timezone, userId })
    .onConflictDoUpdate({
      set: { timezone, updatedAt: new Date() },
      target: userSettings.userId,
    })
    .run();
};
