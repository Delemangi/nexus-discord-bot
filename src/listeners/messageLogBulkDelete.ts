import { Listener } from '@sapphire/framework';
import {
  type Collection,
  Events,
  type GuildTextBasedChannel,
} from 'discord.js';

import { logBulkDeletion } from '@/services/messageLog.js';

export class MessageLogBulkDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageBulkDelete,
    });
  }

  async run(
    messages: Collection<string, unknown>,
    channel: GuildTextBasedChannel,
  ) {
    await logBulkDeletion(channel.guild, channel.id, messages.keys().toArray());
  }
}
