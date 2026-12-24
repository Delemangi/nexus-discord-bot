import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  type ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';

import {
  MAX_BULK_DELETE,
  MAX_PURGE_FILTER_LENGTH,
  MIN_BULK_DELETE,
} from '@/constants/purge.js';
import { logger } from '@/logger/index.js';
import { selectMessagesToPurge } from '@/utils/purge.js';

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
    const user = interaction.options.getUser('user');
    const botsOnly = interaction.options.getBoolean('bots') ?? false;
    const contains = interaction.options.getString('contains')?.trim() ?? null;

    // A blank filter would match nearly every message.
    if (contains === '') {
      await interaction.reply({
        content: '❌ The `contains` text cannot be blank.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const { channel } = interaction;

    if (!channel?.isTextBased() || channel.isDMBased()) {
      await interaction.reply({
        content: '❌ This command can only be used in a guild text channel.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      // Filters apply to the latest 100 messages, the most one bulk delete
      // can cover.
      const recent = await channel.messages.fetch({ limit: MAX_BULK_DELETE });
      const { oldCount, pinnedCount, toDelete } = selectMessagesToPurge(
        recent.values(),
        count,
        {
          botsOnly,
          ...(user !== null && { userId: user.id }),
          ...(contains !== null && { contains }),
        },
      );

      let deleted = 0;

      if (toDelete.length > 0) {
        const result = await channel.bulkDelete(toDelete, true);
        deleted = result.size;
      }

      // Messages that aged past 14 days in the meantime are skipped too.
      const skippedOld = oldCount + toDelete.length - deleted;
      const notes = [
        pinnedCount > 0 && `${pinnedCount} pinned kept`,
        skippedOld > 0 && `${skippedOld} older than 14 days skipped`,
      ].filter(Boolean);
      const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';

      const plural = deleted === 1 ? '' : 's';

      await interaction.editReply({
        content:
          deleted === 0 && notes.length === 0
            ? `📭 No matching messages among the latest ${MAX_BULK_DELETE}.`
            : `🗑️ Deleted **${deleted}** message${plural}.${suffix}`,
      });
    } catch (error) {
      logger.error(`Failed to purge messages in channel ${channel.id}:`, error);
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
            .setDescription(
              'Number of messages to delete (1-100), among the latest 100',
            )
            .setRequired(true)
            .setMinValue(MIN_BULK_DELETE)
            .setMaxValue(MAX_BULK_DELETE),
        )
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('Only delete messages from this user'),
        )
        .addBooleanOption((option) =>
          option
            .setName('bots')
            .setDescription(
              'True to only delete messages from bots (leave unset for everyone)',
            ),
        )
        .addStringOption((option) =>
          option
            .setName('contains')
            .setDescription(
              'Only delete messages whose text contains this (not case-sensitive)',
            )
            .setMaxLength(MAX_PURGE_FILTER_LENGTH),
        ),
    );
  }
}
