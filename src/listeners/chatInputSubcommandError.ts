import { Listener } from '@sapphire/framework';
import {
  type ChatInputSubcommandErrorPayload,
  SubcommandPluginEvents,
} from '@sapphire/plugin-subcommands';

import { replyWithError } from '@/utils/errors.js';

// The subcommands plugin logs the error; this tells the user.
export class ChatInputSubcommandErrorListener extends Listener<
  typeof SubcommandPluginEvents.ChatInputSubcommandError
> {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: SubcommandPluginEvents.ChatInputSubcommandError,
    });
  }

  async run(_error: unknown, { interaction }: ChatInputSubcommandErrorPayload) {
    await replyWithError(interaction);
  }
}
