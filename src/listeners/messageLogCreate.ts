import { Listener } from '@sapphire/framework';
import { Events, type Message } from 'discord.js';

import { rememberMessage } from '@/services/messageLog.js';

export class MessageLogCreateListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageCreate,
    });
  }

  run(message: Message) {
    rememberMessage(message);
  }
}
