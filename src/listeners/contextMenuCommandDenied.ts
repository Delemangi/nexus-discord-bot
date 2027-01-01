import {
  type ContextMenuCommandDeniedPayload,
  Events,
  Listener,
  type UserError,
} from '@sapphire/framework';

import { replyWithPreconditionError } from '@/utils/preconditions.js';

export class ContextMenuCommandDeniedListener extends Listener<
  typeof Events.ContextMenuCommandDenied
> {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ContextMenuCommandDenied,
    });
  }

  async run(
    error: UserError,
    { interaction }: ContextMenuCommandDeniedPayload,
  ) {
    await replyWithPreconditionError(interaction, error);
  }
}
