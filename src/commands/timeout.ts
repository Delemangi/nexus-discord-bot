import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { randomInt } from 'node:crypto';

import {
  formatDuration,
  SELF_TIMEOUT_REASON,
  TIMEOUT_PRESETS,
} from '@/constants/timeout.js';
import { logger } from '@/logger/index.js';

export class TimeoutCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'Timeout yourself for a specified duration',
      name: 'timeout',
      requiredClientPermissions: [PermissionFlagsBits.ModerateMembers],
      requiredUserPermissions: [PermissionFlagsBits.SendMessages],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async chatInputRun(
    interaction: Command.ChatInputCommandInteraction,
  ) {
    if (!interaction.inCachedGuild()) {
      return;
    }

    const rawMinutes = interaction.options.getInteger('duration', true);
    const member = interaction.member;

    if (!member.moderatable) {
      await interaction.reply({
        content:
          "❌ I can't timeout you. You may have higher permissions than me.",
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const minutes = rawMinutes === -1 ? randomInt(1, 1_441) : rawMinutes;

    const preset = TIMEOUT_PRESETS.find((p) => p.minutes === minutes);
    const durationMs = minutes * 60 * 1_000;
    const durationLabel = preset?.label ?? formatDuration(minutes);

    try {
      await member.timeout(durationMs, SELF_TIMEOUT_REASON);
    } catch (error) {
      logger.error(`Failed to timeout ${member.user.tag}:`, error);
      await interaction.reply({
        content:
          '❌ Failed to timeout you. Make sure I have the required permissions.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.reply({
      content: `🔇 You've been timed out for **${durationLabel}**. See you later!`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages)
        .setContexts(InteractionContextType.Guild)
        .addIntegerOption((option) =>
          option
            .setName('duration')
            .setDescription('How long to timeout yourself')
            .setRequired(true)
            .addChoices(
              ...TIMEOUT_PRESETS.map((preset) => ({
                name: preset.label,
                value: preset.minutes,
              })),
              { name: 'Random (1 min - 1 day)', value: -1 },
            ),
        ),
    );
  }
}
