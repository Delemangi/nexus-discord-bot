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

  async run(
    oldMessage: Message | PartialMessage,
    message: Message | PartialMessage,
  ) {
    // Discord also sends updates for link previews and pins, which leave the
    // time of the last edit as it was.
    if (
      message.editedTimestamp === null ||
      message.editedTimestamp === oldMessage.editedTimestamp
    ) {
      return;
    }

    await refreshStarboardEntry(message);
  }
}
