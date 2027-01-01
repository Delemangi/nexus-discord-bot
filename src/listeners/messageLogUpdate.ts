import { Listener } from '@sapphire/framework';
import { Events, type Message, type PartialMessage } from 'discord.js';

import { logEdit } from '@/services/messageLog.js';

export class MessageLogUpdateListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageUpdate,
    });
  }

  async run(_: unknown, message: Message | PartialMessage) {
    await logEdit(message);
  }
}
