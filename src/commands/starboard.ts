import { CommandOptionsRunTypeEnum } from '@sapphire/framework';
import { Subcommand } from '@sapphire/plugin-subcommands';
import { hyperlink, InteractionContextType } from 'discord.js';
import { eq } from 'drizzle-orm';

import { STAR_EMOJI } from '@/constants/starboard.js';
import { db } from '@/db/index.js';
import { guildConfig } from '@/db/schema.js';
import {
  getTopAuthors,
  getTopMessages,
} from '@/services/starboardLeaderboard.js';

const messageUrl = (guildId: string, channelId: string, messageId: string) =>
  `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;

export class StarboardCommand extends Subcommand {
  constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      description: 'Starboard leaderboards',
      name: 'starboard',
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
      subcommands: [{ chatInputRun: 'chatInputTop', name: 'top' }],
    });
  }

  async chatInputTop(interaction: Subcommand.ChatInputCommandInteraction) {
    const { guildId } = interaction;
    if (!guildId) return;

    const by = interaction.options.getString('by') ?? 'messages';
    const emoji =
      db
        .select({ emoji: guildConfig.starboardEmoji })
        .from(guildConfig)
        .where(eq(guildConfig.guildId, guildId))
        .get()?.emoji ?? STAR_EMOJI;

    const lines =
      by === 'users'
        ? getTopAuthors(guildId).map(
            (row, i) =>
              `**${i + 1}.** <@${row.authorId}> ${emoji} **${row.stars}** across ${row.posts} post${row.posts === 1 ? '' : 's'}`,
          )
        : getTopMessages(guildId).map(
            (row, i) =>
              `**${i + 1}.** ${row.emoji ?? STAR_EMOJI} **${row.starCount}** in <#${row.originalChannelId}> (${hyperlink(
                'jump',
                messageUrl(
                  guildId,
                  row.originalChannelId,
                  row.originalMessageId,
                ),
              )})`,
          );

    if (lines.length === 0) {
      await interaction.reply({
        content: '📭 Nothing has reached the starboard yet.',
      });
      return;
    }

    const title =
      by === 'users'
        ? '🏆 **Most starred members**'
        : '🏆 **Most starred messages**';

    await interaction.reply({
      // Show names without pinging anyone.
      allowedMentions: { parse: [] },
      content: [title, ...lines].join('\n'),
    });
  }

  override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((subcommand) =>
          subcommand
            .setName('top')
            .setDescription('Show the most starred messages or members')
            .addStringOption((option) =>
              option
                .setName('by')
                .setDescription('Rank messages (default) or members')
                .addChoices(
                  { name: 'messages', value: 'messages' },
                  { name: 'members', value: 'users' },
                ),
            ),
        ),
    );
  }
}
