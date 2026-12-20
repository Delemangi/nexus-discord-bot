import { Listener } from '@sapphire/framework';
import {
  Events,
  type MessageReaction,
  type PartialMessageReaction,
} from 'discord.js';

import { handleStarReaction } from '@/services/starboard.js';

export class StarboardListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageReactionAdd,
    });
  }

  async run(reaction: MessageReaction | PartialMessageReaction) {
    await handleStarReaction(reaction, true);
  }
}
