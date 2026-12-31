import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  type AutocompleteInteraction,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';

import {
  HISTORY_PAGE_SIZE,
  MAX_LISTED_REASON_LENGTH,
  MODERATION_LABELS,
  MODERATION_TYPE,
} from '@/constants/moderation.js';
import {
  MAX_AUTOCOMPLETE_CHOICES,
  MAX_CHOICE_NAME_LENGTH,
} from '@/constants/reminder.js';
import {
  deleteWarning,
  getHistory,
  postToModlog,
} from '@/services/moderation.js';
import { truncateText } from '@/utils/messages.js';
import { formatAction } from '@/utils/moderation.js';

const NO_AUDIT_LOG_NOTE =
  '\n\n⚠️ Bans, kicks and timeouts are not recorded: I need the View Audit Log permission.';

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(date);

export class HistoryCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: "View someone's warnings, timeouts, kicks and bans",
      name: 'history',
      requiredUserPermissions: [PermissionFlagsBits.ModerateMembers],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async autocompleteRun(interaction: AutocompleteInteraction) {
    const userId = interaction.options.get('user')?.value;
    const { guildId } = interaction;

    // Preconditions do not run for autocomplete, so check permissions here
    // too: Discord lets servers grant the command to other roles.
    const isModerator =
      interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ??
      false;

    if (!isModerator || typeof userId !== 'string' || guildId === null) {
      await interaction.respond([]);
      return;
    }

    const query = interaction.options.getFocused().toLowerCase();

    await interaction.respond(
      getHistory(guildId, userId)
        .filter(({ type }) => type === MODERATION_TYPE.WARNING)
        .map(({ createdAt, id, reason }) => ({
          name: `${formatDate(createdAt)}: ${reason ?? ''}`,
          value: id,
        }))
        .filter(({ name }) => name.toLowerCase().includes(query))
        .slice(0, MAX_AUTOCOMPLETE_CHOICES)
        .map(({ name, value }) => ({
          name: truncateText(name, MAX_CHOICE_NAME_LENGTH),
          value,
        })),
    );
  }

  override async chatInputRun(
    interaction: Command.ChatInputCommandInteraction,
  ) {
    const { guild, options } = interaction;

    if (guild === null) return;

    const user = options.getUser('user', true);
    const warningId = options.getInteger('delete');

    if (warningId !== null) {
      // Moderators cannot clear their own record.
      if (user.id === interaction.user.id && user.id !== guild.ownerId) {
        await interaction.reply({
          content: '❌ You cannot delete your own warnings.',
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      const warning = getHistory(guild.id, user.id).find(
        ({ id }) => id === warningId,
      );
      const canDelete =
        warning === undefined ||
        warning.moderatorId === interaction.user.id ||
        interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ===
          true;

      if (!canDelete) {
        await interaction.reply({
          content:
            '❌ Only the moderator who gave a warning, or someone with Manage Server, can delete it.',
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      const deleted = deleteWarning(guild.id, user.id, warningId);

      await interaction.reply({
        content:
          deleted === undefined
            ? `❌ ${user.tag} has no such warning in this server.`
            : `✅ Deleted the warning of ${user.tag}.`,
        flags: [MessageFlags.Ephemeral],
      });

      if (deleted !== undefined) {
        await postToModlog(
          interaction.client,
          deleted,
          `🗑️ <@${interaction.user.id}> deleted this warning:`,
        );
      }

      return;
    }

    const history = getHistory(guild.id, user.id);
    const note =
      guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog) ===
      false
        ? NO_AUDIT_LOG_NOTE
        : '';

    if (history.length === 0) {
      await interaction.reply({
        content: `📭 Nothing is recorded about ${user.tag}.${note}`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const counts = Object.values(MODERATION_TYPE)
      .map((type) => ({
        count: history.filter((action) => action.type === type).length,
        type,
      }))
      .filter(({ count }) => count > 0)
      .map(({ count, type }) => `${MODERATION_LABELS[type]}: ${count}`)
      .join(', ');
    const pageCount = Math.ceil(history.length / HISTORY_PAGE_SIZE);
    const page = Math.min(options.getInteger('page') ?? 1, pageCount);
    const list = history
      .slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE)
      .map((action) =>
        formatAction(action, { maxReasonLength: MAX_LISTED_REASON_LENGTH }),
      )
      .join('\n');
    const pageLabel = pageCount > 1 ? ` (page ${page} of ${pageCount})` : '';

    await interaction.reply({
      allowedMentions: { parse: [] },
      content: `📋 **History of ${user.tag}**${pageLabel}\n${counts}\n\n${list}${note}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .setContexts(InteractionContextType.Guild)
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('The user to look up, also after they left')
            .setRequired(true),
        )
        .addIntegerOption((option) =>
          option
            .setName('page')
            .setDescription('The page to show, newest first (default: 1)')
            .setMinValue(1),
        )
        .addIntegerOption((option) =>
          option
            .setName('delete')
            .setDescription('A warning of this user to delete')
            .setAutocomplete(true),
        ),
    );
  }
}
