import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  type GuildMember,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';

import { MAX_REASON_LENGTH, MODERATION_TYPE } from '@/constants/moderation.js';
import { logger } from '@/logger/index.js';
import {
  getHistory,
  postToModlog,
  recordAction,
} from '@/services/moderation.js';
import { formatReason } from '@/utils/moderation.js';

// Why the moderator may not warn this member, if so.
const getRefusal = (moderator: GuildMember, member: GuildMember | null) => {
  if (member === null) return '❌ That user is not in this server.';
  if (member.user.bot) return '❌ Bots cannot be warned.';
  if (member.id === moderator.id) return '❌ You cannot warn yourself.';

  const isOutranked =
    member.id === member.guild.ownerId ||
    (moderator.id !== member.guild.ownerId &&
      member.roles.highest.comparePositionTo(moderator.roles.highest) >= 0);

  return isOutranked
    ? '❌ You can only warn members whose highest role is below yours.'
    : undefined;
};

const sendWarning = async (member: GuildMember, reason: string) => {
  try {
    await member.send({
      allowedMentions: { parse: [] },
      content: `⚠️ You were warned in **${member.guild.name}**:\n> ${formatReason(reason)}`,
    });

    return true;
  } catch (error) {
    // Usually because the member does not accept DMs.
    logger.debug(`Failed to send a warning to ${member.id}:`, error);

    return false;
  }
};

export class WarnCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'Warn a member and add it to their history',
      name: 'warn',
      requiredUserPermissions: [PermissionFlagsBits.ModerateMembers],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async chatInputRun(
    interaction: Command.ChatInputCommandInteraction,
  ) {
    if (!interaction.inCachedGuild()) return;

    const { guildId, options } = interaction;
    const member = options.getMember('user');
    const reason = options
      .getString('reason', true)
      .replaceAll(/\s+/gu, ' ')
      .trim();
    const refusal =
      reason === ''
        ? '❌ The reason cannot be blank.'
        : getRefusal(interaction.member, member);

    if (member === null || refusal !== undefined) {
      await interaction.reply({
        content: refusal ?? '❌ That user is not in this server.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const action = recordAction({
      guildId,
      moderatorId: interaction.user.id,
      reason,
      type: MODERATION_TYPE.WARNING,
      userId: member.id,
    });

    // Before replying, which can fail.
    if (action !== undefined) {
      await postToModlog(interaction.client, action);
    }

    const isDelivered = await sendWarning(member, reason);
    const count = getHistory(guildId, member.id).filter(
      ({ type }) => type === MODERATION_TYPE.WARNING,
    ).length;
    const note = isDelivered
      ? ''
      : ' I could not send them a DM, so they do not know about it yet.';

    await interaction.editReply({
      content: `⚠️ Warned ${member.user.tag}, who now has **${count}** warning${count === 1 ? '' : 's'}.${note}`,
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
            .setDescription('The member to warn')
            .setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why; the member gets this in a DM')
            .setMaxLength(MAX_REASON_LENGTH)
            .setRequired(true),
        ),
    );
  }
}
