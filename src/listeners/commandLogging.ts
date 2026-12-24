import {
  type ChatInputCommandSuccessPayload,
  Events,
  Listener,
} from '@sapphire/framework';
import { Subcommand } from '@sapphire/plugin-subcommands';

import { logCommand } from '@/utils/commandLogging.js';

export class CommandLoggingListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ChatInputCommandSuccess,
    });
  }

  run({ command, interaction }: ChatInputCommandSuccessPayload) {
    // This event also fires for subcommands that failed or were denied; those
    // that succeed are logged by SubcommandLoggingListener.
    if (command instanceof Subcommand) return;

    logCommand(interaction);
  }
}
