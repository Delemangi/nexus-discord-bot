import { CommandOptionsRunTypeEnum } from '@sapphire/framework';
import { Subcommand } from '@sapphire/plugin-subcommands';
import {
  ChannelType,
  type Guild,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type SlashCommandChannelOption,
  type SlashCommandIntegerOption,
} from 'discord.js';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { STAR_EMOJI } from '@/constants/starboard.js';
import { TEMPORARY_VOICE_PERMISSIONS } from '@/constants/temporaryVoice.js';
import { db } from '@/db/index.js';
import {
  guildConfig,
  starboardIgnoredChannels,
  starboardMessages,
} from '@/db/schema.js';
import {
  getTemporaryChannel,
  getVoiceHubId,
} from '@/services/temporaryVoice.js';
import { getCustomEmojiId, isEmoji } from '@/utils/emoji.js';
import { truncateText } from '@/utils/messages.js';

const STARBOARD_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.ReadMessageHistory,
];

const MODLOG_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
];

const NO_AUDIT_LOG_NOTE =
  '\n⚠️ I need the View Audit Log permission to record bans, kicks and timeouts. Until then, only warnings are recorded.';

const getMissingModlogPermissions = (guild: Guild, channelId: string) => {
  const channel = guild.channels.cache.get(channelId);
  const { me } = guild.members;

  return channel === undefined || me === null
    ? []
    : channel.permissionsFor(me).missing(MODLOG_PERMISSIONS);
};

const describeModlog = (guild: Guild, channelId: null | string | undefined) => {
  if (channelId === null || channelId === undefined) {
    return '❌ Moderation actions are not posted anywhere. Use `/config modlog channel` to set a channel.';
  }

  if (!guild.channels.cache.has(channelId)) {
    return '❌ The channel for moderation actions was deleted. Use `/config modlog channel` to set another.';
  }

  const missing = getMissingModlogPermissions(guild, channelId);

  return missing.length > 0
    ? `❌ I cannot post moderation actions: I need these permissions in <#${channelId}>: ${missing.join(', ')}.`
    : `✅ Moderation actions are posted in <#${channelId}>.`;
};

// Checked in the whole server too, as new channels are made outside the hub.
const getMissingVoicePermissions = (guild: Guild, channelId: string) => {
  const channel = guild.channels.cache.get(channelId);
  const { me } = guild.members;

  return channel === undefined || me === null
    ? []
    : [
        ...new Set([
          ...me.permissions.missing(TEMPORARY_VOICE_PERMISSIONS),
          ...channel.permissionsFor(me).missing(TEMPORARY_VOICE_PERMISSIONS),
        ]),
      ];
};

const describeVoiceHub = (guild: Guild, channelId: string | undefined) => {
  if (channelId === undefined) {
    return '❌ Temporary voice channels are off. Use `/config temporary-voice channel` to choose the channel that people join to get their own.';
  }

  if (!guild.channels.cache.has(channelId)) {
    return '❌ The channel that people join was deleted. Use `/config temporary-voice channel` to set another.';
  }

  const missing = getMissingVoicePermissions(guild, channelId);

  return missing.length > 0
    ? `❌ I cannot make voice channels: I need these permissions in this server and in <#${channelId}>: ${missing.join(', ')}.`
    : `✅ People who join <#${channelId}> get their own voice channel.`;
};

// A note for servers where the bot only knows about warnings.
const getAuditLogNote = (guild: Guild) =>
  guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog) === false
    ? NO_AUDIT_LOG_NOTE
    : '';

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

// Long enough for <a:name:id> with a 32-character name.
const MAX_EMOJI_INPUT_LENGTH = 64;

const configureCountOption = (option: SlashCommandIntegerOption) =>
  option
    .setName('count')
    .setDescription('Number of stars required')
    .setMinValue(1)
    .setMaxValue(50)
    .setRequired(true);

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
            { chatInputRun: 'chatInputVoiceChannel', name: 'channel' },
            { chatInputRun: 'chatInputVoiceDisable', name: 'disable' },
            { chatInputRun: 'chatInputVoiceStatus', name: 'status' },
          ],
          name: 'temporary-voice',
          type: 'group',
        },
      ],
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

    db.insert(guildConfig)
      .values({ guildId: guild.id, modlogChannelId: channel.id })
      .onConflictDoUpdate({
        set: { modlogChannelId: channel.id, updatedAt: new Date() },
        target: guildConfig.guildId,
      })
      .run();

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

    db.update(guildConfig)
      .set({ modlogChannelId: null, updatedAt: new Date() })
      .where(eq(guildConfig.guildId, guildId))
      .run();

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

    const channelId = db
      .select({ channelId: guildConfig.modlogChannelId })
      .from(guildConfig)
      .where(eq(guildConfig.guildId, guild.id))
      .get()?.channelId;

    await interaction.reply({
      content: `📋 **Moderation Log**\n\n${describeModlog(guild, channelId)}${getAuditLogNote(guild)}`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guildId } = interaction;
    if (!guildId) return;

    const me = interaction.guild?.members.me;
    const missing =
      me === null || me === undefined || !('permissionsFor' in channel)
        ? []
        : channel.permissionsFor(me).missing(STARBOARD_PERMISSIONS);

    if (missing.length > 0) {
      await interaction.reply({
        content: `❌ I need these permissions in <#${channel.id}>: ${missing.join(', ')}.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await db
      .insert(guildConfig)
      .values({
        guildId,
        starboardChannelId: channel.id,
      })
      .onConflictDoUpdate({
        set: {
          starboardChannelId: channel.id,
          updatedAt: new Date(),
        },
        target: guildConfig.guildId,
      });

    // Posts from before their channel was recorded, in servers whose starboard
    // was disabled at the time, are assumed to be in this channel.
    await db
      .update(starboardMessages)
      .set({ starboardChannelId: channel.id })
      .where(
        and(
          eq(starboardMessages.guildId, guildId),
          isNull(starboardMessages.starboardChannelId),
        ),
      );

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

    await db
      .update(guildConfig)
      .set({
        starboardChannelId: null,
        updatedAt: new Date(),
      })
      .where(eq(guildConfig.guildId, guildId));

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

    if (input !== null && !isEmoji(input)) {
      await interaction.reply({
        content:
          '❌ That is not an emoji. Use a single emoji, or a custom emoji from this server.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const customId = input === null ? undefined : getCustomEmojiId(input);

    // The bot can only show custom emojis it has access to.
    if (customId !== undefined && !guild.emojis.cache.has(customId)) {
      await interaction.reply({
        content: '❌ Custom emojis have to be from this server.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    db.insert(guildConfig)
      .values({ guildId: guild.id, starboardEmoji: input })
      .onConflictDoUpdate({
        set: { starboardEmoji: input, updatedAt: new Date() },
        target: guildConfig.guildId,
      })
      .run();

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

    db.insert(starboardIgnoredChannels)
      .values({ channelId: channel.id, guildId })
      .onConflictDoNothing()
      .run();

    await interaction.reply({
      content: `✅ Messages in <#${channel.id}> (and its threads) no longer go on the starboard. Posts already there stay and keep updating.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputStarboardStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const { guildId } = interaction;
    if (!guildId) return;

    const config = db
      .select()
      .from(guildConfig)
      .where(eq(guildConfig.guildId, guildId))
      .get();

    if (!config?.starboardChannelId) {
      await interaction.reply({
        content:
          '📋 **Starboard Status**\n\n❌ Starboard is not configured.\n\nUse `/config starboard channel` to set it up.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    const ignoredIds = db
      .select()
      .from(starboardIgnoredChannels)
      .where(eq(starboardIgnoredChannels.guildId, guildId))
      .all()
      .map(({ channelId }) => channelId);
    // Forget ignored channels that have since been deleted.
    const deletedIds = ignoredIds.filter(
      (id) => interaction.guild?.channels.cache.has(id) === false,
    );

    if (deletedIds.length > 0) {
      db.delete(starboardIgnoredChannels)
        .where(
          and(
            eq(starboardIgnoredChannels.guildId, guildId),
            inArray(starboardIgnoredChannels.channelId, deletedIds),
          ),
        )
        .run();
    }

    const ignored = ignoredIds
      .filter((id) => !deletedIds.includes(id))
      .map((id) => `<#${id}>`);
    const lines = [
      '📋 **Starboard Status**\n',
      '✅ **Enabled**',
      `📌 Channel: <#${config.starboardChannelId}>`,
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

    await db
      .insert(guildConfig)
      .values({
        guildId,
        starboardThreshold: count,
      })
      .onConflictDoUpdate({
        set: {
          starboardThreshold: count,
          updatedAt: new Date(),
        },
        target: guildConfig.guildId,
      });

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

    const result = db
      .delete(starboardIgnoredChannels)
      .where(
        and(
          eq(starboardIgnoredChannels.guildId, guildId),
          eq(starboardIgnoredChannels.channelId, channel.id),
        ),
      )
      .run();

    await interaction.reply({
      content:
        result.changes > 0
          ? `✅ Messages in <#${channel.id}> can go on the starboard again.`
          : `❌ <#${channel.id}> is not ignored.`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  async chatInputVoiceChannel(
    interaction: Subcommand.ChatInputCommandInteraction,
  ) {
    const channel = interaction.options.getChannel('channel', true);
    const { guild } = interaction;
    if (!guild) return;

    const missing = getMissingVoicePermissions(guild, channel.id);
    const isTemporary = getTemporaryChannel(channel.id) !== undefined;

    if (isTemporary || missing.length > 0) {
      await interaction.reply({
        content: isTemporary
          ? `❌ <#${channel.id}> is a temporary channel itself. Choose one that stays.`
          : `❌ I need these permissions in this server and in <#${channel.id}>: ${missing.join(', ')}.`,
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    db.insert(guildConfig)
      .values({ guildId: guild.id, voiceHubChannelId: channel.id })
      .onConflictDoUpdate({
        set: { updatedAt: new Date(), voiceHubChannelId: channel.id },
        target: guildConfig.guildId,
      })
      .run();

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

    db.update(guildConfig)
      .set({ updatedAt: new Date(), voiceHubChannelId: null })
      .where(eq(guildConfig.guildId, guildId))
      .run();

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
      content: `📋 **Temporary Voice Channels**\n\n${describeVoiceHub(guild, getVoiceHubId(guild.id))}`,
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
