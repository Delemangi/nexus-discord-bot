import { Subcommand } from '@sapphire/plugin-subcommands';
import {
  type AutocompleteInteraction,
  MessageFlags,
  time,
  TimestampStyles,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';

import {
  buildDeleteButtons,
  deletePromptContent,
} from '@/components/reminder.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  MAX_AUTOCOMPLETE_CHOICES,
  MAX_CHOICE_NAME_LENGTH,
  MAX_LIST_LENGTH,
  MAX_REMINDER_LENGTH,
  MAX_REMINDERS_PER_USER,
  MAX_TIME_ZONE_LENGTH,
  MAX_WHEN_LENGTH,
  RECURRENCE_LABELS,
  REMINDER_RECURRENCE,
} from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { type Reminder, reminders } from '@/db/schema.js';
import { editReminder } from '@/services/reminderEdit.js';
import { getUserTimeZone, setUserTimeZone } from '@/services/userSettings.js';
import { joinWithinLimit, truncateText } from '@/utils/messages.js';
import {
  hasClockTime,
  isValidTimeZone,
  parseReminderTime,
  searchTimeZones,
} from '@/utils/timezone.js';

const getUserReminders = (userId: string) =>
  db
    .select()
    .from(reminders)
    .where(eq(reminders.userId, userId))
    .orderBy(reminders.remindAt)
    .all();

const formatDate = (date: Date, timeZone?: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone !== undefined && { timeZone }),
  }).format(date);

const NO_REPEAT = 'none';

const REPEAT_CHOICES = Object.entries(RECURRENCE_LABELS).map(
  ([value, label]) => ({ name: label, value }),
);

const getRecurrence = (value: null | string) =>
  Object.values(REMINDER_RECURRENCE).find((recurrence) => recurrence === value);

// Reads when to send a reminder, or explains why that is not possible.
const readWhen = (when: string, timeZone: string | undefined) => {
  const date = parseReminderTime(when, new Date(), timeZone);

  if (date === null) {
    return {
      error: `❌ I couldn't understand "${when}". Try something like "in 2 hours", "tomorrow at 3pm", or "next monday".`,
    };
  }

  return date.getTime() <= Date.now()
    ? { error: '❌ The reminder time must be in the future.' }
    : { date };
};

// Confirms a new or changed reminder. `when` is the time as the user wrote it.
const buildConfirmation = (
  { message, recurrence, remindAt }: Reminder,
  {
    intro,
    timeZone,
    when,
  }: {
    intro: string;
    timeZone: string | undefined;
    when: null | string;
  },
) => {
  const relative = time(remindAt, TimestampStyles.RelativeTime);
  const full = time(remindAt, TimestampStyles.LongDateShortTime);
  // Only clock times ("at 3pm") depend on the timezone, not "in 2 hours".
  const tip =
    timeZone === undefined && when !== null && hasClockTime(when)
      ? '\n-# Times are read in the server timezone. Set yours with `/reminder timezone`.'
      : '';
  const repeats =
    recurrence === null ? '' : `, then ${RECURRENCE_LABELS[recurrence]}`;
  const prefix = `✅ ${intro} ${relative} (${full})${repeats}:\n`;
  const quote = truncateText(
    `> ${message.replaceAll('\n', '\n> ')}`,
    MAX_MESSAGE_LENGTH - prefix.length - tip.length,
  );

  return `${prefix}${quote}${tip}`;
};

export class ReminderCommand extends Subcommand {
  constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      description: 'Manage reminders',
      name: 'reminder',
      subcommands: [
        {
          chatInputRun: 'chatInputCreate',
          name: 'create',
        },
        {
          chatInputRun: 'chatInputEdit',
          name: 'edit',
        },
        {
          chatInputRun: 'chatInputList',
          name: 'list',
        },
        {
          chatInputRun: 'chatInputDelete',
          name: 'delete',
        },
        {
          chatInputRun: 'chatInputTimezone',
          name: 'timezone',
        },
      ],
    });
  }

  override async autocompleteRun(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);

    if (focused.name === 'zone') {
      await interaction.respond(
        searchTimeZones(focused.value, MAX_AUTOCOMPLETE_CHOICES).map(
          (zone) => ({ name: zone, value: zone }),
        ),
      );
      return;
    }

    if (focused.name === 'reminder') {
      const timeZone = getUserTimeZone(interaction.user.id);
      const query = focused.value.toLowerCase();

      await interaction.respond(
        getUserReminders(interaction.user.id)
          .filter((reminder) => reminder.message.toLowerCase().includes(query))
          .slice(0, MAX_AUTOCOMPLETE_CHOICES)
          .map((reminder) => ({
            name: truncateText(
              `${formatDate(reminder.remindAt, timeZone)}: ${reminder.message.replaceAll('\n', ' ')}`,
              MAX_CHOICE_NAME_LENGTH,
            ),
            value: reminder.id,
          })),
      );
      return;
    }

    await interaction.respond([]);
  }

  async chatInputCreate(interaction: Subcommand.ChatInputCommandInteraction) {
    const message = interaction.options.getString('message', true);
    const when = interaction.options.getString('when', true);
    const recurrence = getRecurrence(interaction.options.getString('repeat'));
    const timeZone = getUserTimeZone(interaction.user.id);
    const { date, error } = readWhen(when, timeZone);

    if (date === undefined) {
      await interaction.reply({
        content: error,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    if (
      getUserReminders(interaction.user.id).length >= MAX_REMINDERS_PER_USER
    ) {
      await interaction.reply({
        content: `❌ You can have at most ${MAX_REMINDERS_PER_USER} reminders. Delete one with \`/reminder delete\` first.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const reminder = db
      .insert(reminders)
      .values({
        channelId: interaction.channelId,
        guildId: interaction.guildId,
        message,
        recurrence: recurrence ?? null,
        recurrenceAnchor: recurrence === undefined ? null : date,
        remindAt: date,
        timezone: timeZone ?? null,
        userId: interaction.user.id,
      })
      .returning()
      .get();

    await interaction.reply({
      content: buildConfirmation(reminder, {
        intro: "I'll remind you",
        timeZone,
        when,
      }),
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputDelete(interaction: Subcommand.ChatInputCommandInteraction) {
    const reminderId = interaction.options.getInteger('reminder');

    if (reminderId !== null) {
      const result = db
        .delete(reminders)
        .where(
          and(
            eq(reminders.id, reminderId),
            eq(reminders.userId, interaction.user.id),
          ),
        )
        .run();

      await interaction.reply({
        content:
          result.changes > 0
            ? '✅ Reminder deleted.'
            : '❌ That reminder does not exist or is not yours.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const userReminders = getUserReminders(interaction.user.id);

    if (userReminders.length === 0) {
      await interaction.reply({
        content: '📭 You have no reminders to delete.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.reply({
      components: buildDeleteButtons(userReminders),
      content: deletePromptContent(userReminders.length),
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputEdit(interaction: Subcommand.ChatInputCommandInteraction) {
    const id = interaction.options.getInteger('reminder', true);
    const message = interaction.options.getString('message');
    const when = interaction.options.getString('when');
    const repeat = interaction.options.getString('repeat');

    const reply = async (content: string) => {
      await interaction.reply({ content, flags: [MessageFlags.Ephemeral] });
    };

    if (message === null && when === null && repeat === null) {
      await reply('❌ Choose what to change: `message`, `when` or `repeat`.');
      return;
    }

    const timeZone = getUserTimeZone(interaction.user.id);
    const newTime = when === null ? null : readWhen(when, timeZone);

    if (newTime?.error !== undefined) {
      await reply(newTime.error);
      return;
    }

    const result = editReminder(
      {
        id,
        userId: interaction.user.id,
        ...(timeZone !== undefined && { timeZone }),
      },
      {
        ...(message !== null && { message }),
        ...(repeat !== null && { recurrence: getRecurrence(repeat) ?? null }),
        ...(newTime !== null && { remindAt: newTime.date }),
      },
    );

    if (result.status === 'due') {
      await reply(
        '❌ That reminder is already due. To change it, also give it a new time with `when`.',
      );
      return;
    }

    if (result.status === 'not-found') {
      await reply('❌ That reminder does not exist or is not yours.');
      return;
    }

    await reply(
      buildConfirmation(result.reminder, {
        intro: "Reminder updated. I'll remind you",
        timeZone,
        when,
      }),
    );
  }

  async chatInputList(interaction: Subcommand.ChatInputCommandInteraction) {
    const userReminders = getUserReminders(interaction.user.id);

    if (userReminders.length === 0) {
      await interaction.reply({
        content: '📭 You have no active reminders.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const reminderList = joinWithinLimit(
      userReminders.map((r, i) => {
        const relative = time(r.remindAt, TimestampStyles.RelativeTime);
        const repeats =
          r.recurrence === null ? '' : ` 🔁 ${RECURRENCE_LABELS[r.recurrence]}`;
        return `**${i + 1}.** ${relative}${repeats} - ${r.message}`;
      }),
      '\n',
      MAX_LIST_LENGTH,
    );

    await interaction.reply({
      content: `📋 **Your Reminders** (${userReminders.length})\n\n${reminderList}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputTimezone(interaction: Subcommand.ChatInputCommandInteraction) {
    const zone = interaction.options.getString('zone');

    if (zone === null) {
      const current = getUserTimeZone(interaction.user.id);

      await interaction.reply({
        content:
          current === undefined
            ? '🌍 You have no timezone set, so reminder times are read in the server timezone.'
            : `🌍 Your timezone is **${current}** (now ${formatDate(new Date(), current)}).`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    if (!isValidTimeZone(zone)) {
      await interaction.reply({
        content: `❌ "${zone}" is not a known timezone. Pick one from the list, such as \`Europe/London\`.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    setUserTimeZone(interaction.user.id, zone);

    await interaction.reply({
      content: `✅ Timezone set to **${zone}** (now ${formatDate(new Date(), zone)}). New reminders will use it.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .addSubcommand((subcommand) =>
          subcommand
            .setName('create')
            .setDescription('Create a new reminder')
            .addStringOption((option) =>
              option
                .setName('message')
                .setDescription('What to remind you about')
                .setMaxLength(MAX_REMINDER_LENGTH)
                .setRequired(true),
            )
            .addStringOption((option) =>
              option
                .setName('when')
                .setDescription(
                  'When to remind you (e.g., "in 2 hours", "tomorrow at 3pm", "next monday")',
                )
                .setMaxLength(MAX_WHEN_LENGTH)
                .setRequired(true),
            )
            .addStringOption((option) =>
              option
                .setName('repeat')
                .setDescription('Repeat the reminder from then on')
                .addChoices(REPEAT_CHOICES),
            ),
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('edit')
            .setDescription('Change the text, time or repeat of a reminder')
            .addIntegerOption((option) =>
              option
                .setName('reminder')
                .setDescription('The reminder to change')
                .setAutocomplete(true)
                .setRequired(true),
            )
            .addStringOption((option) =>
              option
                .setName('message')
                .setDescription('The new text')
                .setMaxLength(MAX_REMINDER_LENGTH),
            )
            .addStringOption((option) =>
              option
                .setName('when')
                .setDescription(
                  'The new time (e.g., "in 2 hours", "tomorrow at 3pm", "next monday")',
                )
                .setMaxLength(MAX_WHEN_LENGTH),
            )
            .addStringOption((option) =>
              option
                .setName('repeat')
                .setDescription('How to repeat the reminder')
                .addChoices(
                  { name: "don't repeat", value: NO_REPEAT },
                  ...REPEAT_CHOICES,
                ),
            ),
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('list')
            .setDescription('List your active reminders'),
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('delete')
            .setDescription('Delete your reminders')
            .addIntegerOption((option) =>
              option
                .setName('reminder')
                .setDescription(
                  'The reminder to delete (leave empty to pick from buttons)',
                )
                .setAutocomplete(true),
            ),
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('timezone')
            .setDescription('View or set your timezone for reminder times')
            .addStringOption((option) =>
              option
                .setName('zone')
                .setDescription('Your timezone, such as Europe/London')
                .setMaxLength(MAX_TIME_ZONE_LENGTH)
                .setAutocomplete(true),
            ),
        ),
    );
  }
}
