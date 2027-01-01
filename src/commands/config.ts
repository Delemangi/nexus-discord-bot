import { CommandOptionsRunTypeEnum } from '@sapphire/framework';
import { Subcommand } from '@sapphire/plugin-subcommands';
import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type SlashCommandChannelOption,
  type SlashCommandIntegerOption,
  type SlashCommandSubcommandGroupBuilder,
} from 'discord.js';

import { buildOpenButton } from '@/components/ticket.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { STAR_EMOJI } from '@/constants/starboard.js';
import {
  getEmojiProblem,
  getIgnoredChannelIds,
  getNewVoiceHubProblem,
  getSettings,
  ignoreChannels,
  MAX_EMOJI_INPUT_LENGTH,
  MAX_STARBOARD_THRESHOLD,
  MIN_STARBOARD_THRESHOLD,
  saveSettings,
  unignoreChannels,
} from '@/services/guildSettings.js';
import {
  describeMessageLog,
  describeModlog,
  describeStarboard,
  describeTickets,
  describeVoiceHub,
  getAuditLogNote,
  getMessageLogProblem,
  getMissingModlogPermissions,
  getMissingStarboardPermissions,
  getMissingTicketPermissions,
  getTicketRoleNote,
  getTranscriptProblem,
} from '@/services/serverStatus.js';
import { truncateText } from '@/utils/messages.js';

const configureChannelOption = (option: SlashCommandChannelOption) =>
  option
    .setName('channel')
    .setDescription('The channel for starboard messages')
    .addChannelTypes(ChannelType.GuildText)
    .setRequired(true);

const configureIgnoredChannelOption = (option: SlashCommandChannelOption) =>
  option
    .setName('channel')
    .setDescription('The channel')
    .addChannelTypes(
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
      ChannelType.GuildForum,
      ChannelType.GuildVoice,
      ChannelType.GuildStageVoice,
    )
    .setRequired(true);

const configureCountOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('count')
    .setDescription('Number of stars required')
    .setMinValue(MIN_STARBOARD_THRESHOLD)
    .setMaxValue(MAX_STARBOARD_THRESHOLD)
    .setRequired(true);

const buildMessageLogGroup = (group: SlashCommandSubcommandGroupBuilder) =>
  group
    .setName('message-log')
    .setDescription('Configure where edited and deleted messages are posted')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('channel')
        .setDescription('Post edited and deleted messages in a channel')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('A channel that only staff can see')
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('disable')
        .setDescription('Stop posting edited and deleted messages'),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('status')
        .setDescription('View where edited and deleted messages are posted'),
    );

export class ConfigCommand extends Subcommand {
  constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      description: 'Configure server settings',
      name: 'config',
      requiredUserPermissions: [PermissionFlagsBits.ManageGuild],
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
      subcommands: [
        {
          entries: [
            { chatInputRun: 'chatInputStarboardChannel', name: 'channel' },
            { chatInputRun: 'chatInputStarboardThreshold', name: 'threshold' },
            { chatInputRun: 'chatInputStarboardDisable', name: 'disable' },
            { chatInputRun: 'chatInputStarboardStatus', name: 'status' },
            { chatInputRun: 'chatInputStarboardEmoji', name: 'emoji' },
            { chatInputRun: 'chatInputStarboardIgnore', name: 'ignore' },
            { chatInputRun: 'chatInputStarboardUnignore', name: 'unignore' },
          ],
          name: 'starboard',
          type: 'group',
        },
        {
          entries: [
            { chatInputRun: 'chatInputModlogChannel', name: 'channel' },
            { chatInputRun: 'chatInputModlogDisable', name: 'disable' },
            { chatInputRun: 'chatInputModlogStatus', name: 'status' },
          ],
          name: 'modlog',
          type: 'group',
        },
        {
          entries: [
            { chatInputRun: 'chatInputMessageLogChannel', name: 'channel' },
            { chatInputRun: 'chatInputMessageLogDisable', name: 'disable' },
            { chatInputRun: 'chatInputMessageLogStatus', name: 'status' },
          ],
          name: 'message-log',
          type: 'group',
        },
        {
          entries: [
            { chatInputRun: 'chatInputVoiceChannel', name: 'channel' },
            { chatInputRun: 'chatInputVoiceDisable', name: 'disable' },
            { chatInputRun: 'chatInputVoiceStatus', name: 'status' },
          ],
          name: 'temporary-voice',
          type: 'group',
        },
        {
          entries: [
            { chatInputRun: 'chatInputTicketsChannel', name: 'channel' },
            {
              chatInputRun: 'chatInputTicketsTranscripts',
              name: 'transcripts',
            },
            { chatInputRun: 'chatInputTicketsDisable', name: 'disable' },
            { chatInputRun: 'chatInputTicketsStatus', name: 'status' },
          ],
          name: 'tickets',
          type: 'group',
        },
      ],
    });
  }

  async chatInputMessageLogChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { id } = interaction.options.getChannel('channel', true);
    const { guild } = interaction;
    if (!guild) return;

    const problem = getMessageLogProblem(guild, id);

    if (problem === undefined) {
      saveSettings(guild.id, { messageLogChannelId: id });
    }

    await interaction.reply({
      content:
        problem ??
        `✅ Messages that are edited or deleted will be posted in <#${id}>, for up to a day after they were sent. I only know messages from now on. Everyone who can see <#${id}> can read them, also ones from private channels that I can see, but not from private threads. Tell your members about it.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputMessageLogDisable(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guildId } = interaction;
    if (!guildId) return;

    saveSettings(guildId, { messageLogChannelId: null });

    await interaction.reply({
      content:
        '✅ Edited and deleted messages are no longer posted. What was posted before stays until you delete it.',
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputMessageLogStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guild } = interaction;
    if (!guild) return;

    await interaction.reply({
      content: `📋 **Message Log**\n\n${describeMessageLog(guild)}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputModlogChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guild } = interaction;
    if (!guild) return;

    const missing = getMissingModlogPermissions(guild, channel.id);

    if (missing.length > 0) {
      await interaction.reply({
        content: `❌ I need these permissions in <#${channel.id}>: ${missing.join(', ')}.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    saveSettings(guild.id, { modlogChannelId: channel.id });

    await interaction.reply({
      content: `✅ Moderation actions will be posted in <#${channel.id}>. Everyone who can see it can read them.${getAuditLogNote(guild)}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputModlogDisable(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guildId } = interaction;
    if (!guildId) return;

    saveSettings(guildId, { modlogChannelId: null });

    await interaction.reply({
      content:
        '✅ Moderation actions are no longer posted. They are still recorded for `/history`.',
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputModlogStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guild } = interaction;
    if (!guild) return;

    await interaction.reply({
      content: `📋 **Moderation Log**\n\n${describeModlog(guild)}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guild, guildId } = interaction;
    if (!guild || !guildId) return;

    const missing = getMissingStarboardPermissions(guild, channel.id);

    if (missing.length > 0) {
      await interaction.reply({
        content: `❌ I need these permissions in <#${channel.id}>: ${missing.join(', ')}.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    saveSettings(guildId, { starboardChannelId: channel.id });

    await interaction.reply({
      content: `✅ Starboard channel set to <#${channel.id}>`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardDisable(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guildId } = interaction;
    if (!guildId) return;

    saveSettings(guildId, { starboardChannelId: null });

    await interaction.reply({
      content: '✅ Starboard has been disabled.',
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardEmoji(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guild } = interaction;
    if (!guild) return;

    const input = interaction.options.getString('emoji')?.trim() ?? null;

    const problem = input === null ? undefined : getEmojiProblem(guild, input);

    if (problem !== undefined) {
      await interaction.reply({
        content: problem,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    saveSettings(guild.id, { starboardEmoji: input });

    await interaction.reply({
      content: `✅ Starboard emoji set to ${input ?? STAR_EMOJI}. Existing posts keep counting the emoji they were created with.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardIgnore(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guildId } = interaction;
    if (!guildId) return;

    ignoreChannels(guildId, [channel.id]);

    await interaction.reply({
      content: `✅ Messages in <#${channel.id}> (and its threads) no longer go on the starboard. Posts already there stay and keep updating.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guild, guildId } = interaction;
    if (!guild || !guildId) return;

    const config = getSettings(guildId);

    if (!config?.starboardChannelId) {
      await interaction.reply({
        content: `📋 **Starboard Status**\n\n${describeStarboard(guild)}`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const ignoredIds = getIgnoredChannelIds(guildId);
    // Forget ignored channels that have since been deleted.
    const deletedIds = ignoredIds.filter((id) => !guild.channels.cache.has(id));

    if (deletedIds.length > 0) unignoreChannels(guildId, deletedIds);

    const ignored = ignoredIds
      .filter((id) => !deletedIds.includes(id))
      .map((id) => `<#${id}>`);
    const lines = [
      '📋 **Starboard Status**\n',
      describeStarboard(guild),
      `${config.starboardEmoji ?? STAR_EMOJI} Threshold: **${config.starboardThreshold ?? 3}**`,
      `🙈 Ignored: ${ignored.length > 0 ? ignored.join(', ') : 'none'}`,
    ];

    await interaction.reply({
      allowedMentions: { parse: [] },
      content: truncateText(lines.join('\n'), MAX_MESSAGE_LENGTH),
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardThreshold(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const count = interaction.options.getInteger('count', true);
    const { guildId } = interaction;
    if (!guildId) return;

    saveSettings(guildId, { starboardThreshold: count });

    await interaction.reply({
      content: `✅ Starboard threshold set to **${count}** stars`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardUnignore(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guildId } = interaction;
    if (!guildId) return;

    const count = unignoreChannels(guildId, [channel.id]);

    await interaction.reply({
      content:
        count > 0
          ? `✅ Messages in <#${channel.id}> can go on the starboard again.`
          : `❌ <#${channel.id}> is not ignored.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputTicketsChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    if (!interaction.inCachedGuild()) return;

    const { guild, options } = interaction;
    const channel = options.getChannel('channel', true, [
      ChannelType.GuildText,
    ]);
    const role = options.getRole('role', true);
    const missing = getMissingTicketPermissions(guild, channel.id);
    let problem: string | undefined;

    if (role.id === guild.roles.everyone.id) {
      problem =
        '❌ Choose the role of your staff, as it can read every ticket.';
    } else if (missing.length > 0) {
      problem = `❌ I need these permissions in <#${channel.id}>: ${missing.join(', ')}.`;
    }

    if (problem !== undefined) {
      await interaction.reply({
        content: problem,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    // First, so that nothing is saved if it fails.
    await channel.send({
      components: [buildOpenButton()],
      content:
        '🎫 **Need help?**\nOpen a ticket to talk to the staff in private.',
    });
    saveSettings(guild.id, {
      ticketChannelId: channel.id,
      ticketRoleId: role.id,
    });

    await interaction.reply({
      allowedMentions: { parse: [] },
      content: `✅ People can open tickets with the button in <#${channel.id}>, and <@&${role.id}> answers them. The role has to be able to see that channel. If you set this up before, delete the old message with the button.${getTicketRoleNote(guild, channel.id, role.id)}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputTicketsDisable(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guildId } = interaction;
    if (!guildId) return;

    saveSettings(guildId, { ticketChannelId: null });

    await interaction.reply({
      content:
        '✅ People can no longer open tickets. Open ones can still be used and closed. You can delete the message with the button.',
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputTicketsStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guild } = interaction;
    if (!guild) return;

    const roleId = getSettings(guild.id)?.ticketRoleId;
    const role = roleId ? `\n👥 Answered by <@&${roleId}>` : '';

    await interaction.reply({
      allowedMentions: { parse: [] },
      content: `📋 **Tickets**\n\n${describeTickets(guild)}${role}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputTicketsTranscripts(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel');
    const { guild } = interaction;
    if (!guild) return;

    const problem =
      channel === null ? undefined : getTranscriptProblem(guild, channel.id);

    if (problem === undefined) {
      saveSettings(guild.id, {
        ticketTranscriptChannelId: channel?.id ?? null,
      });
    }

    const success =
      channel === null
        ? '✅ Conversations of closed tickets are no longer posted. They stay in their threads.'
        : `✅ Conversations of closed tickets will be posted in <#${channel.id}>. Everyone who can see it can read them.`;

    await interaction.reply({
      content: problem ?? success,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputVoiceChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guild } = interaction;
    if (!guild) return;

    const problem = getNewVoiceHubProblem(guild, channel.id);

    if (problem !== undefined) {
      await interaction.reply({
        content: problem,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    saveSettings(guild.id, { voiceHubChannelId: channel.id });

    await interaction.reply({
      content: `✅ People who join <#${channel.id}> now get their own voice channel, with the same permissions and user limit. They can rename it and change its limit in its settings, and it is deleted once it is empty.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputVoiceDisable(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guildId } = interaction;
    if (!guildId) return;

    saveSettings(guildId, { voiceHubChannelId: null });

    await interaction.reply({
      content:
        '✅ People no longer get their own voice channels. Existing ones are still deleted once they are empty.',
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputVoiceStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guild } = interaction;
    if (!guild) return;

    await interaction.reply({
      content: `📋 **Temporary Voice Channels**\n\n${describeVoiceHub(guild)}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild)
        .addSubcommandGroup((group) =>
          group
            .setName('modlog')
            .setDescription('Configure where moderation actions are posted')
            .addSubcommand((subcommand) =>
              subcommand
                .setName('channel')
                .setDescription(
                  'Post warnings, timeouts, kicks and bans in a channel',
                )
                .addChannelOption((option) =>
                  option
                    .setName('channel')
                    .setDescription('The channel for moderation actions')
                    .addChannelTypes(ChannelType.GuildText)
                    .setRequired(true),
                ),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('disable')
                .setDescription('Stop posting moderation actions'),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('status')
                .setDescription('View where moderation actions are posted'),
            ),
        )
        .addSubcommandGroup(buildMessageLogGroup)
        .addSubcommandGroup((group) =>
          group
            .setName('temporary-voice')
            .setDescription('Configure voice channels that people make')
            .addSubcommand((subcommand) =>
              subcommand
                .setName('channel')
                .setDescription(
                  'Set the voice channel that people join to get their own',
                )
                .addChannelOption((option) =>
                  option
                    .setName('channel')
                    .setDescription('The voice channel to join')
                    .addChannelTypes(ChannelType.GuildVoice)
                    .setRequired(true),
                ),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('disable')
                .setDescription('Stop giving people their own voice channels'),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('status')
                .setDescription('View whether people can get voice channels'),
            ),
        )
        .addSubcommandGroup((group) =>
          group
            .setName('tickets')
            .setDescription('Configure private conversations with the staff')
            .addSubcommand((subcommand) =>
              subcommand
                .setName('channel')
                .setDescription(
                  'Post a button in a channel that people open tickets with',
                )
                .addChannelOption((option) =>
                  option
                    .setName('channel')
                    .setDescription('The channel for the button')
                    .addChannelTypes(ChannelType.GuildText)
                    .setRequired(true),
                )
                .addRoleOption((option) =>
                  option
                    .setName('role')
                    .setDescription('The role that answers tickets')
                    .setRequired(true),
                ),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('transcripts')
                .setDescription('Post conversations of closed tickets')
                .addChannelOption((option) =>
                  option
                    .setName('channel')
                    .setDescription(
                      'A channel that only staff can see (leave empty to stop)',
                    )
                    .addChannelTypes(ChannelType.GuildText),
                ),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('disable')
                .setDescription('Stop people from opening tickets'),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('status')
                .setDescription('View whether people can open tickets'),
            ),
        )
        .addSubcommandGroup((group) =>
          group
            .setName('starboard')
            .setDescription('Configure starboard settings')
            .addSubcommand((subcommand) =>
              subcommand
                .setName('channel')
                .setDescription('Set the starboard channel')
                .addChannelOption(configureChannelOption),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('threshold')
                .setDescription(
                  'Set the minimum stars required for starboard (default: 3)',
                )
                .addIntegerOption(configureCountOption),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('disable')
                .setDescription('Disable the starboard'),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('status')
                .setDescription('View current starboard configuration'),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('emoji')
                .setDescription(
                  'Set the starboard emoji (leave empty for the default ⭐)',
                )
                .addStringOption((option) =>
                  option
                    .setName('emoji')
                    .setDescription(
                      'A single emoji, or a custom emoji from this server',
                    )
                    .setMaxLength(MAX_EMOJI_INPUT_LENGTH),
                ),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('ignore')
                .setDescription(
                  'Keep messages in a channel (and its threads) off the starboard',
                )
                .addChannelOption(configureIgnoredChannelOption),
            )
            .addSubcommand((subcommand) =>
              subcommand
                .setName('unignore')
                .setDescription('Allow messages in an ignored channel again')
                .addChannelOption(configureIgnoredChannelOption),
            ),
        ),
    );
  }
}
