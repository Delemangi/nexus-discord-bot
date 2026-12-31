import { Listener } from '@sapphire/framework';
import {
  type ChannelType,
  type Client,
  Events,
  type NonThreadGuildBasedChannel,
} from 'discord.js';
import { eq } from 'drizzle-orm';

import type { AllowedLockdownChannelType } from '@/types/lockdown.js';

import {
  ALLOWED_LOCKDOWN_CHANNEL_TYPES,
  LOCKDOWN_TYPE,
} from '@/constants/lockdown.js';
import { db } from '@/db/index.js';
import { lockdownOverwrites, lockdownSessions } from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { withLockdownLock } from '@/services/lockdown.js';
import { buildLockdownChannelPlan, lockdownReason } from '@/utils/lockdown.js';

const allowedChannelTypes = new Set<ChannelType>(
  ALLOWED_LOCKDOWN_CHANNEL_TYPES,
);

type LockableChannel = NonThreadGuildBasedChannel & {
  type: AllowedLockdownChannelType;
};

const isLockable = (
  channel: NonThreadGuildBasedChannel,
): channel is LockableChannel => allowedChannelTypes.has(channel.type);

const getUsername = async (client: Client, userId: string) => {
  try {
    const { username } = await client.users.fetch(userId);

    return username;
  } catch {
    return 'unknown user';
  }
};

// Channels created while a lockdown is active are locked the same way, and
// restored with the rest when it ends.
export class LockdownChannelCreateListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ChannelCreate,
    });
  }

  async run(channel: NonThreadGuildBasedChannel) {
    if (!isLockable(channel)) return;

    // Waits for a lockdown that is starting or ending.
    await withLockdownLock(channel.guildId, async () =>
      this.lockChannel(channel),
    );
  }

  private async lockChannel(channel: LockableChannel) {
    const session = db
      .select()
      .from(lockdownSessions)
      .where(eq(lockdownSessions.guildId, channel.guildId))
      .get();

    if (session === undefined) return;

    // The lockdown is over and only waits to be ended.
    if (session.endsAt !== null && session.endsAt.getTime() <= Date.now()) {
      return;
    }

    // Channels created while the lockdown was starting may be locked already.
    const isLocked =
      db
        .select()
        .from(lockdownOverwrites)
        .where(eq(lockdownOverwrites.channelId, channel.id))
        .get() !== undefined;

    if (isLocked) return;

    if (
      channel.parentId !== null &&
      session.excludedCategories.includes(channel.parentId)
    ) {
      return;
    }

    const lockdownType = Object.values(LOCKDOWN_TYPE).find(
      (type) => type === session.type,
    );

    if (lockdownType === undefined) return;

    const { newOverwrites, overwriteRows } = buildLockdownChannelPlan({
      channel,
      excludedRoles: new Set(session.excludedRoles),
      guild: channel.guild,
      lockdownType,
    });

    try {
      db.insert(lockdownOverwrites)
        .values(overwriteRows)
        .onConflictDoNothing()
        .run();

      await channel.permissionOverwrites.set(
        newOverwrites,
        lockdownReason({
          ...(session.reason !== null && { reason: session.reason }),
          type: 'activation',
          userId: session.userId,
          username: await getUsername(channel.client, session.userId),
        }),
      );
    } catch (error) {
      logger.error(`Failed to lock new channel ${channel.id}:`, error);

      // Unlocked channels have nothing to restore.
      db.delete(lockdownOverwrites)
        .where(eq(lockdownOverwrites.channelId, channel.id))
        .run();
    }
  }
}
