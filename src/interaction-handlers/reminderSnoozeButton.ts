import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import {
  type ButtonInteraction,
  MessageFlags,
  time,
  TimestampStyles,
} from 'discord.js';

import { SNOOZE_CUSTOM_ID_PREFIX } from '@/constants/reminder.js';
import { snoozeDeliveredReminder } from '@/services/reminderSnooze.js';

const SNOOZE_PATTERN = /^snooze_reminder_(?<id>\d+)_(?<minutes>\d+)$/u;

export class ReminderSnoozeButtonHandler extends InteractionHandler {
  constructor(
    context: InteractionHandler.LoaderContext,
    options: InteractionHandler.Options,
  ) {
    super(context, {
      ...options,
      interactionHandlerType: InteractionHandlerTypes.Button,
    });
  }

  override parse(interaction: ButtonInteraction) {
    if (!interaction.customId.startsWith(SNOOZE_CUSTOM_ID_PREFIX)) {
      return this.none();
    }

    const groups = SNOOZE_PATTERN.exec(interaction.customId)?.groups;

    if (groups === undefined) {
      return this.none();
    }

    return this.some({
      deliveredId: Number(groups['id']),
      minutes: Number(groups['minutes']),
    });
  }

  async run(
    interaction: ButtonInteraction,
    { deliveredId, minutes }: InteractionHandler.ParseResult<this>,
  ) {
    const result = snoozeDeliveredReminder(
      deliveredId,
      interaction.user.id,
      minutes,
    );

    if (result.status !== 'snoozed') {
      await interaction.reply({
        content:
          result.status === 'expired'
            ? '❌ This reminder can no longer be snoozed.'
            : '❌ Only the person this reminder is for can snooze it.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.update({ components: [] });
    await interaction.followUp({
      content: `💤 Snoozed. I'll remind you again ${time(result.remindAt, TimestampStyles.RelativeTime)}.`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}
