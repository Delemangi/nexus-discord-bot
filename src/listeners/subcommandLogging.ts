import type { ChatInputCommandInteraction } from 'discord.js';

import { Listener } from '@sapphire/framework';
import { SubcommandPluginEvents } from '@sapphire/plugin-subcommands';

import { logCommand } from '@/utils/commandLogging.js';

export class SubcommandLoggingListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: SubcommandPluginEvents.ChatInputSubcommandSuccess,
    });
  }

  run(interaction: ChatInputCommandInteraction) {
    logCommand(interaction);
  }
}
