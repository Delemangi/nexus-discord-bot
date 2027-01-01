import { Listener } from '@sapphire/framework';
import { Events, type Message, type PartialMessage } from 'discord.js';

import { logDeletion } from '@/services/messageLog.js';

export class MessageLogDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageDelete,
    });
  }

  async run({ guild, id }: Message | PartialMessage) {
    if (guild !== null) await logDeletion(guild, id);
  }
}
