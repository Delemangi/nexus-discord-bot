import type {
  ChatInputCommandInteraction,
  ContextMenuCommandInteraction,
} from 'discord.js';

import { logger } from '@/logger/index.js';
import { formatOptions } from '@/utils/logging.js';

export const logCommand = (
  interaction: ChatInputCommandInteraction | ContextMenuCommandInteraction,
) => {
  const guildName = interaction.guild?.name ?? 'DM';
  const guildId = interaction.guild?.id ?? 'N/A';
  const { id: userId, tag: userTag } = interaction.user;

  // The option of a context menu command is only the message it was used on.
  const command = interaction.isChatInputCommand()
    ? `/${interaction.commandName}${formatOptions(interaction.options.data)}`
    : `"${interaction.commandName}"`;

  logger.info(
    `${command} by ${userTag} (${userId}) in ${guildName} (${guildId})`,
  );
};
