import {
  type ContextMenuCommandErrorPayload,
  Events,
  Listener,
} from '@sapphire/framework';

import { replyWithError } from '@/utils/errors.js';

// The framework logs the error; this tells the user.
export class ContextMenuCommandErrorListener extends Listener<
  typeof Events.ContextMenuCommandError
> {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ContextMenuCommandError,
    });
  }

  async run(_error: unknown, { interaction }: ContextMenuCommandErrorPayload) {
    if (!interaction.isRepliable()) return;

    await replyWithError(interaction);
  }
}
