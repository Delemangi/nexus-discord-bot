import { Listener } from '@sapphire/framework';
import { ChannelType, Events, type VoiceState } from 'discord.js';

import { logger } from '@/logger/index.js';
import {
  getVoiceHubId,
  handleHubJoin,
  handleVoiceLeave,
} from '@/services/temporaryVoice.js';

export class TemporaryVoiceListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.VoiceStateUpdate,
    });
  }

  async run(oldState: VoiceState, newState: VoiceState) {
    // For example, they muted themselves.
    if (oldState.channelId === newState.channelId) return;

    const { channel, guild, member } = newState;

    if (oldState.channelId !== null) {
      await handleVoiceLeave(guild, oldState.channelId);
    }

    if (
      member === null ||
      channel?.type !== ChannelType.GuildVoice ||
      member.user.bot ||
      channel.id !== getVoiceHubId(guild.id)
    ) {
      return;
    }

    try {
      await handleHubJoin(channel, member);
    } catch (error) {
      // For example, a full category or missing permissions.
      logger.warn(
        `Failed to make a voice channel in server ${guild.id}:`,
        error,
      );
    }
  }
}
