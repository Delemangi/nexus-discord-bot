import { Subcommand } from '@sapphire/plugin-subcommands';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  InteractionContextType,
  MessageFlags,
} from 'discord.js';

import { BACKUP_RETENTION_DAYS } from '@/constants/backup.js';
import { DELETE_DATA_CUSTOM_ID } from '@/constants/data.js';
import { exportUserData } from '@/services/userData.js';

export class MyDataCommand extends Subcommand {
  constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      description: 'Get or delete what this bot has stored about you',
      name: 'my-data',
      subcommands: [
        { chatInputRun: 'chatInputExport', name: 'export' },
        { chatInputRun: 'chatInputDelete', name: 'delete' },
      ],
    });
  }

  async chatInputDelete(interaction: Subcommand.ChatInputCommandInteraction) {
    await interaction.reply({
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(DELETE_DATA_CUSTOM_ID)
            .setLabel('Delete my data')
            .setStyle(ButtonStyle.Danger),
        ),
      ],
      content: `🗑️ This deletes all your reminders, in every server, and your timezone. It cannot be undone. Backups of the bot keep them for up to ${BACKUP_RETENTION_DAYS} more days.\n\nWarnings, timeouts, kicks, bans, lockdowns, temporary voice channels and starboard posts belong to the server they are from, so they stay. A starboard post is removed when you delete the original message.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputExport(interaction: Subcommand.ChatInputCommandInteraction) {
    const data = JSON.stringify(exportUserData(interaction.user.id), null, 2);

    await interaction.reply({
      content:
        '📦 This is what I have stored about you. For timeouts, kicks and bans, ask the moderators of the server for the reason.',
      files: [new AttachmentBuilder(Buffer.from(data), { name: 'data.json' })],
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
        .addSubcommand((subcommand) =>
          subcommand
            .setName('export')
            .setDescription('Get a file with what is stored about you'),
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('delete')
            .setDescription('Delete your reminders and timezone'),
        ),
    );
  }
}
