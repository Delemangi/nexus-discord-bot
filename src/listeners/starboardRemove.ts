import { Listener } from '@sapphire/framework';
import {
  Events,
  type MessageReaction,
  type PartialMessageReaction,
} from 'discord.js';

import { isStarReaction, updateStarboard } from '@/services/starboard.js';

export class StarboardRemoveListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageReactionRemove,
    });
  }

  async run(reaction: MessageReaction | PartialMessageReaction) {
    if (!isStarReaction(reaction)) return;

    await updateStarboard(reaction.message, false);
  }
}
