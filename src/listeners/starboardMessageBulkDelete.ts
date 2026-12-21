import { Listener } from '@sapphire/framework';
import {
  type Collection,
  Events,
  type GuildTextBasedChannel,
  type Message,
  type PartialMessage,
} from 'discord.js';

import { removeStarboardEntry } from '@/services/starboard.js';

export class StarboardMessageBulkDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageBulkDelete,
    });
  }

  async run(
    messages: Collection<string, Message | PartialMessage>,
    channel: GuildTextBasedChannel,
  ) {
    for (const messageId of messages.keys()) {
      await removeStarboardEntry(channel.guild, messageId);
    }
  }
}
