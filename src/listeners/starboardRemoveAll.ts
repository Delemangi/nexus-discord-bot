import { Listener } from '@sapphire/framework';
import { Events, type Message, type PartialMessage } from 'discord.js';

import { updateStarboard } from '@/services/starboard.js';

export class StarboardRemoveAllListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageReactionRemoveAll,
    });
  }

  async run(message: Message | PartialMessage) {
    await updateStarboard(message, false);
  }
}
