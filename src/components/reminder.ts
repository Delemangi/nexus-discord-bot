import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import type { Reminder } from '@/db/schema.js';

import {
  MAX_DELETE_BUTTONS,
  MAX_MESSAGE_REMINDER_LENGTH,
  MAX_WHEN_LENGTH,
  REMIND_MESSAGE_COMMAND,
  REMIND_MESSAGE_CUSTOM_ID_PREFIX,
  REMIND_MESSAGE_INPUT,
  SNOOZE_CUSTOM_ID_PREFIX,
  SNOOZE_OPTIONS,
} from '@/constants/reminder.js';

export const buildDeleteButtons = (reminderList: Reminder[]) => {
  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];
  let currentRow = new ActionRowBuilder<ButtonBuilder>();

  for (const [index, reminder] of reminderList
    .slice(0, MAX_DELETE_BUTTONS)
    .entries()) {
    if (currentRow.components.length === 5) {
      rows.push(currentRow);
      currentRow = new ActionRowBuilder<ButtonBuilder>();
    }

    const label =
      reminder.message.length > 50
        ? `${reminder.message.slice(0, 47)}...`
        : reminder.message;

    currentRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`delete_reminder_${reminder.id}`)
        .setLabel(`${index + 1}. ${label}`)
        .setStyle(ButtonStyle.Danger),
    );
  }

  if (currentRow.components.length > 0) {
    rows.push(currentRow);
  }

  return rows;
};

export const deletePromptContent = (total: number) =>
  total > MAX_DELETE_BUTTONS
    ? `🗑️ Click a button to delete a reminder (showing the first ${MAX_DELETE_BUTTONS} of ${total}):`
    : '🗑️ Click a button to delete a reminder:';

// Buttons under a delivered reminder; custom IDs carry the delivered
// reminder's ID and the snooze length in minutes.
export const buildSnoozeButtons = (deliveredId: number) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    SNOOZE_OPTIONS.map(({ label, minutes }) =>
      new ButtonBuilder()
        .setCustomId(`${SNOOZE_CUSTOM_ID_PREFIX}${deliveredId}_${minutes}`)
        .setLabel(`Snooze ${label}`)
        .setEmoji('💤')
        .setStyle(ButtonStyle.Secondary),
    ),
  );

// Asks when to remind someone about a message, and lets them change the text.
export const buildRemindMessageModal = (messageId: string, text: string) =>
  new ModalBuilder()
    .setCustomId(`${REMIND_MESSAGE_CUSTOM_ID_PREFIX}${messageId}`)
    .setTitle(REMIND_MESSAGE_COMMAND)
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('When')
        .setDescription(
          'Such as "in 2 hours", "tomorrow at 3pm", "next monday"',
        )
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(REMIND_MESSAGE_INPUT.When)
            .setStyle(TextInputStyle.Short)
            .setMaxLength(MAX_WHEN_LENGTH),
        ),
      new LabelBuilder()
        .setLabel('Reminder')
        .setDescription('A link to the message is added')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(REMIND_MESSAGE_INPUT.Text)
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setMaxLength(MAX_MESSAGE_REMINDER_LENGTH)
            .setValue(text),
        ),
    );
