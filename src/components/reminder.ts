import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

import type { Reminder } from '@/db/schema.js';

import {
  MAX_DELETE_BUTTONS,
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
