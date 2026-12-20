import { Listener } from '@sapphire/framework';
import {
  Events,
  type MessageReaction,
  type PartialMessageReaction,
} from 'discord.js';

import { isStarReaction, updateStarboard } from '@/services/starboard.js';

export class StarboardListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageReactionAdd,
    });
  }

  async run(reaction: MessageReaction | PartialMessageReaction) {
    if (!isStarReaction(reaction)) return;

    await updateStarboard(reaction.message, true);
  }
}
