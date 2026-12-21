import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  type AutocompleteInteraction,
  DiscordAPIError,
  type GuildMember,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  time,
  TimestampStyles,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';

import {
  MAX_AUTOCOMPLETE_CHOICES,
  MAX_CHOICE_NAME_LENGTH,
  MAX_LIST_LENGTH,
  RECURRENCE_LABELS,
} from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { reminders } from '@/db/schema.js';
import { joinWithinLimit, truncateText } from '@/utils/messages.js';

const getGuildReminders = (userId: string, guildId: string) =>
  db
    .select()
    .from(reminders)
    .where(and(eq(reminders.userId, userId), eq(reminders.guildId, guildId)))
    .orderBy(reminders.remindAt)
    .all();

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);

export class AdminRemindersCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'View reminders for any user (admin only)',
      name: 'admin-reminders',
      requiredUserPermissions: [PermissionFlagsBits.Administrator],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async autocompleteRun(interaction: AutocompleteInteraction) {
    const userId = interaction.options.get('user')?.value;
    const { guildId } = interaction;

    // Preconditions do not run for autocomplete, so check permissions here
    // too: Discord lets servers grant the command to other roles.
    const isAdministrator =
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ??
      false;

    if (!isAdministrator || typeof userId !== 'string' || guildId === null) {
      await interaction.respond([]);
      return;
    }

    const query = interaction.options.getFocused().toLowerCase();

    await interaction.respond(
      getGuildReminders(userId, guildId)
        .filter((reminder) => reminder.message.toLowerCase().includes(query))
        .slice(0, MAX_AUTOCOMPLETE_CHOICES)
        .map((reminder) => ({
          name: truncateText(
            `${formatDate(reminder.remindAt)}: ${reminder.message.replaceAll('\n', ' ')}`,
            MAX_CHOICE_NAME_LENGTH,
          ),
          value: reminder.id,
        })),
    );
  }

  override async chatInputRun(
    interaction: Command.ChatInputCommandInteraction,
  ) {
    const { guild, options } = interaction;

    if (guild === null) {
      return;
    }

    const user = options.getUser('user', true);

    let guildMember: GuildMember | null = null;

    try {
      guildMember = await guild.members.fetch(user.id);
    } catch (error) {
      if (!(
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.UnknownMember
      )) {
        throw error;
      }
    }

    if (guildMember === null) {
      await interaction.reply({
        content: `❌ That user is not a member of this server.`,
        flags: [MessageFlags.Ephemeral],
      });

      return;
    }

    const reminderToDelete = options.getInteger('delete');

    if (reminderToDelete !== null) {
      const result = db
        .delete(reminders)
        .where(
          and(
            eq(reminders.id, reminderToDelete),
            eq(reminders.userId, user.id),
            eq(reminders.guildId, guild.id),
          ),
        )
        .run();

      await interaction.reply({
        content:
          result.changes > 0
            ? `✅ Deleted the reminder of ${user.tag}.`
            : `❌ ${user.tag} has no such reminder in this server.`,
        flags: [MessageFlags.Ephemeral],
      });

      return;
    }

    const userReminders = getGuildReminders(user.id, guild.id);

    if (userReminders.length === 0) {
      await interaction.reply({
        content: `📭 ${user.tag} has no active reminders.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const reminderList = joinWithinLimit(
      userReminders.map((r, i) => {
        const relative = time(r.remindAt, TimestampStyles.RelativeTime);
        const channelMention = `<#${r.channelId}>`;
        const repeats =
          r.recurrence === null ? '' : ` 🔁 ${RECURRENCE_LABELS[r.recurrence]}`;
        return `**${i + 1}.** ${relative} in ${channelMention}${repeats}\n> ${r.message}`;
      }),
      '\n\n',
      MAX_LIST_LENGTH,
    );

    await interaction.reply({
      content: `📋 **Reminders for ${user.tag}** (${userReminders.length})\n\n${reminderList}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild)
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('The user to check reminders for')
            .setRequired(true),
        )
        .addIntegerOption((option) =>
          option
            .setName('delete')
            .setDescription('A reminder of this user to delete')
            .setAutocomplete(true),
        ),
    );
  }
}
