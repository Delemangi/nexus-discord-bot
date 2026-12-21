import type { CommandInteraction } from 'discord.js';

import { type ApplicationCommandRegistry, Command } from '@sapphire/framework';

export class PingCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'Replies with Pong!',
      name: 'ping',
    });
  }

  override async chatInputRun(interaction: CommandInteraction) {
    const response = await interaction.reply({
      content: '🏓 Pinging...',
      withResponse: true,
    });
    const sentAt = response.resource?.message?.createdTimestamp ?? Date.now();
    const roundTrip = sentAt - interaction.createdTimestamp;
    const { ping } = interaction.client.ws;
    const gateway = ping === -1 ? 'not measured yet' : `${ping} ms`;

    await interaction.editReply(
      `🏓 Pong! Round trip: **${roundTrip} ms**, gateway: **${gateway}**`,
    );
  }

  override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder.setName(this.name).setDescription(this.description),
    );
  }
}
