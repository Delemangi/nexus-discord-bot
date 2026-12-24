import {
  DiscordAPIError,
  DiscordjsError,
  DiscordjsRangeError,
  DiscordjsTypeError,
  HTTPError,
  MessageFlags,
  type RepliableInteraction,
} from 'discord.js';

import { logger } from '@/logger/index.js';

export const GENERIC_ERROR = '❌ Something went wrong. Please try again later.';

// Statuses that say nothing about the request itself: an invalid token,
// timeouts and rate limits.
const TEMPORARY_STATUSES = new Set([401, 408, 429]);

// Whether trying again later may help. Requests that Discord refused (closed
// DMs, missing permissions, deleted channels) keep failing; server and network
// errors do not.
export const isTemporaryError = (error: unknown) =>
  error instanceof DiscordAPIError || error instanceof HTTPError
    ? error.status >= 500 || TEMPORARY_STATUSES.has(error.status)
    : !(
        error instanceof DiscordjsError ||
        error instanceof DiscordjsRangeError ||
        error instanceof DiscordjsTypeError
      );

// Tells the user that their command or button failed. Never throws, as the
// interaction may have expired or Discord may be unreachable.
export const replyWithError = async (
  interaction: RepliableInteraction,
  content = GENERIC_ERROR,
) => {
  try {
    if (
      interaction.isChatInputCommand() &&
      interaction.deferred &&
      !interaction.replied
    ) {
      await interaction.editReply({ content });
    } else if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content, flags: [MessageFlags.Ephemeral] });
    } else {
      await interaction.reply({ content, flags: [MessageFlags.Ephemeral] });
    }
  } catch (error) {
    logger.warn('Failed to tell a user about an error:', error);
  }
};
