import {
  type ChatInputCommandErrorPayload,
  Events,
  Listener,
} from '@sapphire/framework';

import { replyWithError } from '@/utils/errors.js';

// The framework logs the error; this tells the user.
export class ChatInputCommandErrorListener extends Listener<
  typeof Events.ChatInputCommandError
> {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ChatInputCommandError,
    });
  }

  async run(_error: unknown, { interaction }: ChatInputCommandErrorPayload) {
    await replyWithError(interaction);
  }
}
