import type { ChatInputCommandInteraction } from 'discord.js';

import { logger } from '@/logger/index.js';
import { formatOptions } from '@/utils/logging.js';

export const logCommand = (interaction: ChatInputCommandInteraction) => {
  const guildName = interaction.guild?.name ?? 'DM';
  const guildId = interaction.guild?.id ?? 'N/A';
  const { id: userId, tag: userTag } = interaction.user;

  logger.info(
    `/${interaction.commandName}${formatOptions(interaction.options.data)} by ${userTag} (${userId}) in ${guildName} (${guildId})`,
  );
};
