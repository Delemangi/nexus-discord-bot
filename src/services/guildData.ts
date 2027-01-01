import { type Client, DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import { eq } from 'drizzle-orm';

import {
  GUILD_DATA_CHECK_INTERVAL,
  GUILD_DATA_RETENTION_DAYS,
} from '@/constants/data.js';
import { db } from '@/db/index.js';
import {
  deliveredReminders,
  departedGuilds,
  guildConfig,
  lockdownSessions,
  moderationActions,
  reminders,
  starboardIgnoredChannels,
  starboardMessages,
  temporaryVoiceChannels,
  tickets,
} from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { startLoop } from '@/utils/loop.js';

// What Discord answers about servers that the bot is not in.
const NOT_IN_GUILD_CODES = new Set<number | string>([
  RESTJSONErrorCodes.MissingAccess,
  RESTJSONErrorCodes.UnknownGuild,
]);

// Every table with data of servers, except for `lockdownOverwrites`, which is
// deleted along with its session.
const GUILD_TABLES = [
  deliveredReminders,
  guildConfig,
  lockdownSessions,
  moderationActions,
  reminders,
  starboardIgnoredChannels,
  starboardMessages,
  temporaryVoiceChannels,
  tickets,
];

const getGuildsWithData = () =>
  new Set(
    GUILD_TABLES.flatMap((table) =>
      db.selectDistinct({ guildId: table.guildId }).from(table).all(),
    )
      .map(({ guildId }) => guildId)
      .filter((guildId) => guildId !== null),
  );

// Called when the bot is in a server (again), so that its data is kept.
export const keepGuildData = (guildId: string) => {
  db.delete(departedGuilds).where(eq(departedGuilds.guildId, guildId)).run();
};

const deleteGuildData = (guildId: string) => {
  db.transaction((tx) => {
    for (const table of GUILD_TABLES) {
      tx.delete(table).where(eq(table.guildId, guildId)).run();
    }

    tx.delete(departedGuilds).where(eq(departedGuilds.guildId, guildId)).run();
  });

  logger.info(`Deleted the data of server ${guildId}, which the bot left`);
};

// Asks Discord itself before deleting anything, as the list of servers may be
// out of date, for example while the connection is down.
const deleteIfGone = async (client: Client, guildId: string) => {
  try {
    await client.guilds.fetch({ cache: false, force: true, guild: guildId });
    keepGuildData(guildId);
    return;
  } catch (error) {
    const isGone =
      error instanceof DiscordAPIError && NOT_IN_GUILD_CODES.has(error.code);

    if (!isGone) {
      logger.warn(`Failed to check if the bot left server ${guildId}:`, error);
      return;
    }
  }

  // It may have been added back while Discord was answering.
  const isStillGone =
    db
      .select()
      .from(departedGuilds)
      .where(eq(departedGuilds.guildId, guildId))
      .get() !== undefined;

  if (isStillGone) deleteGuildData(guildId);
};

// Compares the data with the servers the bot is in, rather than waiting to hear
// that it was removed from one: that can happen while it is offline. Servers
// with an outage still count as ones it is in.
const cleanUp = async (client: Client) => {
  for (const { guildId } of db.select().from(departedGuilds).all()) {
    if (client.guilds.cache.has(guildId)) keepGuildData(guildId);
  }

  for (const guildId of getGuildsWithData()) {
    if (!client.guilds.cache.has(guildId)) {
      db.insert(departedGuilds).values({ guildId }).onConflictDoNothing().run();
    }
  }

  const retention = GUILD_DATA_RETENTION_DAYS * 24 * 60 * 60 * 1_000;

  for (const { guildId, noticedAt } of db.select().from(departedGuilds).all()) {
    if (Date.now() - noticedAt.getTime() >= retention) {
      await deleteIfGone(client, guildId);
    }
  }
};

// Deletes the data of servers a while after the bot was removed from them.
export const startGuildDataCleanup = (client: Client) =>
  startLoop(
    async () => cleanUp(client),
    GUILD_DATA_CHECK_INTERVAL,
    'Failed to delete the data of servers that the bot left:',
  );
