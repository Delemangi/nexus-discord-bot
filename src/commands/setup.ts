import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  describeCommands,
  describeMessageLog,
  describeModlog,
  describeStarboard,
  describeTickets,
  describeVoiceHub,
} from '@/services/serverStatus.js';
import { truncateText } from '@/utils/messages.js';

export class SetupCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'View what is set up in this server, and what is missing',
      name: 'setup',
      requiredUserPermissions: [PermissionFlagsBits.ManageGuild],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async chatInputRun(
    interaction: Command.ChatInputCommandInteraction,
  ) {
    const { guild } = interaction;
    if (!guild) return;

    const content = [
      '🛠️ **Setup**',
      `**Starboard**\n${describeStarboard(guild)}`,
      `**Moderation log**\n${describeModlog(guild)}`,
      `**Message log**\n${describeMessageLog(guild)}`,
      `**Temporary voice channels**\n${describeVoiceHub(guild)}`,
      `**Tickets**\n${describeTickets(guild)}`,
      `**Commands**\n${describeCommands(guild)}`,
    ].join('\n\n');

    await interaction.reply({
      content: truncateText(content, MAX_MESSAGE_LENGTH),
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild),
    );
  }
}
