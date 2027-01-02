import { Listener } from '@sapphire/framework';
import {
  GatewayDispatchEvents,
  type GatewayMessageDeleteBulkDispatchData,
} from 'discord.js';

import { logBulkDeletion } from '@/services/messageLog.js';

// Straight from Discord, like for single messages.
export class MessageLogBulkDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      emitter: 'ws',
      event: GatewayDispatchEvents.MessageDeleteBulk,
    });
  }

  run({
    channel_id: channelId,
    guild_id: guildId = '',
    ids,
  }: GatewayMessageDeleteBulkDispatchData) {
    const guild = this.container.client.guilds.cache.get(guildId);

    if (guild !== undefined) logBulkDeletion(guild, channelId, ids);
  }
}
