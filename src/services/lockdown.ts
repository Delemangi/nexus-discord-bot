import type { Client, Guild } from 'discord.js';

import { and, eq, inArray, lte } from 'drizzle-orm';

import {
  END_CHECK_INTERVAL,
  END_RETRY_BASE_DELAY,
  END_RETRY_MAX_DELAY,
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

export type EndLockdownResult =
  | { failedCount: number; status: 'partial' }
  | { status: 'busy' }
  | { status: 'cleanup-failed' }
  | { status: 'ended' };

// Servers whose lockdown is being ended, so that a manual and an automatic end
// cannot overlap: the slower one could remove a lockdown started in between.
const endingGuildIds = new Set<string>();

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

        return channel.id;
      }),
  );

  const succeededChannelIds = results
    .filter((r) => r.status === 'fulfilled')
    .map((r) => r.value);

  const failedCount = results.length - succeededChannelIds.length;

  if (failedCount > 0) {
    logger.error(`Failed to restore overwrites for ${failedCount} channel(s).`);
  }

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
    return await restoreChannels(guild, session, user);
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

    return status === 'ended' || status === 'busy';
  } catch (error) {
    logger.error(`Failed to end the lockdown of guild ${guild.id}:`, error);

    return false;
  }
};

const endDueLockdowns = async (client: Client<true>) => {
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
    const retry = retries.get(guildId);

    if (retry !== undefined && retry.nextAttemptAt > Date.now()) continue;

    if (await tryEndLockdown(client, session)) {
      retries.delete(guildId);
      continue;
    }

    const attempts = (retry?.attempts ?? 0) + 1;

    retries.set(guildId, {
      attempts,
      nextAttemptAt:
        Date.now() +
        Math.min(
          END_RETRY_BASE_DELAY * 2 ** (attempts - 1),
          END_RETRY_MAX_DELAY,
        ),
    });
  }
};

// Ends lockdowns whose duration is over, including ones that ran out while the
// bot was offline.
export const startLockdownScheduler = (client: Client<true>) =>
  startLoop(
    async () => endDueLockdowns(client),
    END_CHECK_INTERVAL,
    'Failed to end lockdowns:',
  );
