import { Listener } from '@sapphire/framework';
import { Events, type Message, type PartialMessage } from 'discord.js';

import { refreshStarboardEntry } from '@/services/starboard.js';

export class StarboardMessageUpdateListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.MessageUpdate,
    });
  }

  async run(_: Message | PartialMessage, message: Message | PartialMessage) {
    // Discord also sends updates for link previews and pins.
    if (message.editedTimestamp === null) return;

    await refreshStarboardEntry(message);
  }
}
