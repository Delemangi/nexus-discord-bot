import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  type ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';

import { MAX_BULK_DELETE, MIN_BULK_DELETE } from '@/constants/purge.js';

export class PurgeCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'Bulk delete messages from the channel',
      name: 'purge',
      requiredClientPermissions: [PermissionFlagsBits.ManageMessages],
      requiredUserPermissions: [PermissionFlagsBits.ManageMessages],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async chatInputRun(interaction: ChatInputCommandInteraction) {
    const count = interaction.options.getInteger('count', true);
    const channel = interaction.channel;

    if (!channel?.isTextBased() || channel.isDMBased()) {
      await interaction.reply({
        content: '❌ This command can only be used in a guild text channel.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      // Pinned messages are kept; messages older than 14 days cannot be
      // bulk deleted and are skipped by Discord.
      const recent = await channel.messages.fetch({ limit: count });
      const unpinned = recent.filter((message) => !message.pinned);
      const deleted = await channel.bulkDelete(unpinned, true);
      const plural = deleted.size === 1 ? '' : 's';
      const pinnedCount = recent.size - unpinned.size;
      const oldCount = unpinned.size - deleted.size;
      const notes = [
        pinnedCount > 0 && `${pinnedCount} pinned kept`,
        oldCount > 0 && `${oldCount} older than 14 days skipped`,
      ].filter(Boolean);
      const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';

      await interaction.editReply({
        content: `🗑️ Deleted **${deleted.size}** message${plural}.${suffix}`,
      });
    } catch {
      await interaction.editReply({
        content:
          '❌ Failed to delete messages. Make sure I have the required permissions.',
      });
    }
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addIntegerOption((option) =>
          option
            .setName('count')
            .setDescription('Number of messages to delete (1-100)')
            .setRequired(true)
            .setMinValue(MIN_BULK_DELETE)
            .setMaxValue(MAX_BULK_DELETE),
        ),
    );
  }
}
