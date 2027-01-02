import { Listener } from '@sapphire/framework';
import {
  GatewayDispatchEvents,
  type GatewayMessageDeleteDispatchData,
} from 'discord.js';

import { logDeletion } from '@/services/messageLog.js';

// Straight from Discord, as discord.js leaves out messages in threads that were
// archived a while ago.
export class MessageLogDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      emitter: 'ws',
      event: GatewayDispatchEvents.MessageDelete,
    });
  }

  run({ guild_id: guildId = '', id }: GatewayMessageDeleteDispatchData) {
    const guild = this.container.client.guilds.cache.get(guildId);

    if (guild !== undefined) logDeletion(guild, id);
  }
}
