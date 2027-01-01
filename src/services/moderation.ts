import type { Client } from 'discord.js';

import { and, desc, eq } from 'drizzle-orm';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { MAX_REASON_LENGTH, MODERATION_TYPE } from '@/constants/moderation.js';
import { db } from '@/db/index.js';
import {
  guildConfig,
  type ModerationAction,
  moderationActions,
  type NewModerationAction,
} from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { truncateText } from '@/utils/messages.js';
import { formatAction } from '@/utils/moderation.js';

// Undefined when the audit log entry was recorded before: Discord may repeat
// events after a reconnect.
export const recordAction = (
  action: NewModerationAction,
): ModerationAction | undefined =>
  db
    .insert(moderationActions)
    .values(action)
    .onConflictDoNothing()
    .returning()
    .get();

// Newest first.
export const getHistory = (guildId: string, userId: string) =>
  db
    .select()
    .from(moderationActions)
    .where(
      and(
        eq(moderationActions.guildId, guildId),
        eq(moderationActions.userId, userId),
      ),
    )
    .orderBy(desc(moderationActions.createdAt), desc(moderationActions.id))
    .all();

// Only warnings can be deleted: the rest is a copy of the audit log.
export const deleteWarning = (
  guildId: string,
  userId: string,
  id: number,
): ModerationAction | undefined =>
  db
    .delete(moderationActions)
    .where(
      and(
        eq(moderationActions.id, id),
        eq(moderationActions.guildId, guildId),
        eq(moderationActions.userId, userId),
        eq(moderationActions.type, MODERATION_TYPE.WARNING),
      ),
    )
    .returning()
    .get();

const describeUser = async (client: Client, userId: string) => {
  try {
    const { username } = await client.users.fetch(userId);

    return `<@${userId}> (\`${username}\`, \`${userId}\`)`;
  } catch {
    return `<@${userId}> (\`${userId}\`)`;
  }
};

// Posts an action in the server's moderation log, if it has one. Never throws,
// as the action itself has already happened.
export const postToModlog = async (
  client: Client,
  action: ModerationAction,
  note?: string,
) => {
  try {
    const channelId = db
      .select({ channelId: guildConfig.modlogChannelId })
      .from(guildConfig)
      .where(eq(guildConfig.guildId, action.guildId))
      .get()?.channelId;

    if (channelId === null || channelId === undefined) return;

    const channel = client.channels.cache.get(channelId);

    if (channel?.isSendable() !== true) {
      logger.warn(
        `The moderation log channel of server ${action.guildId} is gone`,
      );
      return;
    }

    const content = formatAction(action, {
      // Escaping can make a reason up to twice as long.
      maxReasonLength: MAX_REASON_LENGTH * 2,
      subject: await describeUser(client, action.userId),
    });

    await channel.send({
      allowedMentions: { parse: [] },
      content: truncateText(
        note === undefined ? content : `${note}\n${content}`,
        MAX_MESSAGE_LENGTH,
      ),
    });
  } catch (error) {
    logger.warn(
      `Failed to post to the moderation log of server ${action.guildId}:`,
      error,
    );
  }
};
