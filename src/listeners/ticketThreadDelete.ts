import { Listener } from '@sapphire/framework';
import { type AnyThreadChannel, Events } from 'discord.js';

import { forgetTicket } from '@/services/tickets.js';

export class TicketThreadDeleteListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ThreadDelete,
    });
  }

  run({ id }: AnyThreadChannel) {
    forgetTicket(id);
  }
}
