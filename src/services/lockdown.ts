import type { Client, Guild } from 'discord.js';

import { and, eq, inArray, lte } from 'drizzle-orm';

import {
  END_CHECK_INTERVAL,
  END_RETRY_BASE_DELAY,
  END_RETRY_MAX_DELAY,
  MAX_PARALLEL_ENDS,
} from '@/constants/lockdown.js';
import { db } from '@/db/index.js';
import {
  lockdownOverwrites,
  type LockdownSession,
  lockdownSessions,
} from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { buildRestoredOverwrites, lockdownReason } from '@/utils/lockdown.js';
import { startLoop } from '@/utils/loop.js';
import { createPool, type Pool } from '@/utils/pool.js';

export type EndLockdownResult =
  | { failedCount: number; status: 'partial' }
  | { status: 'busy' }
  | { status: 'cleanup-failed' }
  | { status: 'ended' }
  // It had already ended, and a new one may have started since.
  | { status: 'gone' };

// Servers whose lockdown is being ended.
const endingGuildIds = new Set<string>();

// The last lockdown change of each server that has one in progress.
const changes = new Map<string, Promise<unknown>>();

// Runs changes to the lockdown of a server one after another. Overlapping ones
// could change channels after their saved permissions were removed, leaving
// them locked for good.
export const withLockdownLock = async <T>(
  guildId: string,
  change: () => Promise<T>,
): Promise<T> => {
  const previous = changes.get(guildId);
  const current = (async () => {
    // A failure of the previous change is reported by whoever started it.
    await Promise.allSettled([previous]);

    return change();
  })();

  changes.set(guildId, current);

  try {
    return await current;
  } finally {
    if (changes.get(guildId) === current) changes.delete(guildId);
  }
};

const restoreChannels = async (
  guild: Guild,
  session: LockdownSession,
  user: { id: string; username: string },
): Promise<EndLockdownResult> => {
  const savedOverwrites = db
    .select()
    .from(lockdownOverwrites)
    .where(eq(lockdownOverwrites.guildId, guild.id))
    .all();

  const allChannels = await guild.channels.fetch();

  const results = await Promise.allSettled(
    allChannels
      .filter(
        (channel): channel is NonNullable<typeof channel> =>
          channel !== null &&
          savedOverwrites.some((o) => o.channelId === channel.id),
      )
      .map(async (channel) => {
        try {
          await channel.permissionOverwrites.set(
            buildRestoredOverwrites(
              channel.permissionOverwrites.cache.values(),
              savedOverwrites.filter(
                (overwrite) => overwrite.channelId === channel.id,
              ),
            ),
            lockdownReason({
              ...(session.reason !== null && { reason: session.reason }),
              type: 'deactivation',
              userId: user.id,
              username: user.username,
            }),
          );
        } catch (error) {
          logger.error(
            `Failed to restore channel ${channel.id} in guild ${guild.id}:`,
            error,
          );

          throw error;
        }

        return channel.id;
      }),
  );

  const succeededChannelIds = results
    .filter((r) => r.status === 'fulfilled')
    .map((r) => r.value);

  const failedCount = results.length - succeededChannelIds.length;

  try {
    await (failedCount === 0
      ? db
          .delete(lockdownSessions)
          .where(eq(lockdownSessions.guildId, guild.id))
      : db
          .delete(lockdownOverwrites)
          .where(
            and(
              eq(lockdownOverwrites.guildId, guild.id),
              inArray(lockdownOverwrites.channelId, succeededChannelIds),
            ),
          ));
  } catch (error) {
    logger.error('Failed to clean up lockdown session from database:', error);

    return { status: 'cleanup-failed' };
  }

  return failedCount === 0
    ? { status: 'ended' }
    : { failedCount, status: 'partial' };
};

// Whether the lockdown is still the active one of its server.
const isCurrent = ({ createdAt, guildId }: LockdownSession) =>
  db
    .select()
    .from(lockdownSessions)
    .where(eq(lockdownSessions.guildId, guildId))
    .get()
    ?.createdAt.getTime() === createdAt.getTime();

// Restores the permissions from before the lockdown. Channels that fail stay
// saved, so that ending the lockdown can be tried again.
export const endLockdown = async (
  guild: Guild,
  session: LockdownSession,
  user: { id: string; username: string },
): Promise<EndLockdownResult> => {
  if (endingGuildIds.has(guild.id)) return { status: 'busy' };

  endingGuildIds.add(guild.id);

  try {
    return await withLockdownLock(guild.id, async () =>
      isCurrent(session)
        ? restoreChannels(guild, session, user)
        : { status: 'gone' },
    );
  } finally {
    endingGuildIds.delete(guild.id);
  }
};

// Lockdowns that could not be ended on time, by server ID. Kept in memory
// only: after a restart they are simply tried again at once.
const retries = new Map<string, { attempts: number; nextAttemptAt: number }>();

const tryEndLockdown = async (
  client: Client<true>,
  session: LockdownSession,
) => {
  const guild = client.guilds.cache.get(session.guildId);

  // The bot was removed from the server, or the server is having an outage.
  if (guild?.available !== true) return false;

  try {
    const { status } = await endLockdown(guild, session, client.user);

    if (status === 'ended') {
      logger.info(`Ended the lockdown of guild ${guild.id} on schedule`);
    }

    return status !== 'partial' && status !== 'cleanup-failed';
  } catch (error) {
    logger.error(`Failed to end the lockdown of guild ${guild.id}:`, error);

    return false;
  }
};

const scheduleRetry = (guildId: string) => {
  const attempts = (retries.get(guildId)?.attempts ?? 0) + 1;

  retries.set(guildId, {
    attempts,
    nextAttemptAt:
      Date.now() +
      Math.min(END_RETRY_BASE_DELAY * 2 ** (attempts - 1), END_RETRY_MAX_DELAY),
  });
};

// Starts ending the lockdowns that are over. Servers are handled side by side,
// as restoring a large one can take minutes.
const endDueLockdowns = (client: Client<true>, pool: Pool) => {
  const sessions = db
    .select()
    .from(lockdownSessions)
    .where(lte(lockdownSessions.endsAt, new Date()))
    .all();
  const dueGuildIds = new Set(sessions.map(({ guildId }) => guildId));

  // Forget retries of lockdowns that were ended in the meantime.
  for (const guildId of retries.keys()) {
    if (!dueGuildIds.has(guildId)) retries.delete(guildId);
  }

  for (const session of sessions) {
    const { guildId } = session;

    if ((retries.get(guildId)?.nextAttemptAt ?? 0) > Date.now()) continue;

    pool.add(guildId, async () => {
      if (await tryEndLockdown(client, session)) {
        retries.delete(guildId);
      } else {
        scheduleRetry(guildId);
      }
    });
  }
};

// Ends lockdowns whose duration is over, including ones that ran out while the
// bot was offline.
export const startLockdownScheduler = (client: Client<true>) => {
  const pool = createPool(MAX_PARALLEL_ENDS, 'Failed to end a lockdown:');
  const stop = startLoop(
    () => {
      endDueLockdowns(client, pool);
    },
    END_CHECK_INTERVAL,
    'Failed to end lockdowns:',
  );

  return async () => {
    await stop();
    await pool.idle();
  };
};
