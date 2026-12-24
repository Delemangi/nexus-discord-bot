import {
  Events,
  type InteractionHandlerError,
  Listener,
} from '@sapphire/framework';

import { replyWithError } from '@/utils/errors.js';

// The framework logs the error; this tells the user.
export class InteractionHandlerErrorListener extends Listener<
  typeof Events.InteractionHandlerError
> {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.InteractionHandlerError,
    });
  }

  async run(_error: unknown, { interaction }: InteractionHandlerError) {
    if (!interaction.isRepliable()) return;

    await replyWithError(interaction);
  }
}
