import { Listener } from '@sapphire/framework';
import { Events, type Message, type PartialMessage } from 'discord.js';

import { removeStarboardEntry } from '@/services/starboard.js';

export class StarboardMessageDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageDelete,
    });
  }

  async run(message: Message | PartialMessage) {
    if (message.guild === null) return;

    await removeStarboardEntry(message.guild, message.id);
  }
}
