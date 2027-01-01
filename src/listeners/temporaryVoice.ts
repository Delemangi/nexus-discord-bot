import { Listener } from '@sapphire/framework';
import {
  ChannelType,
  Events,
  type GuildMember,
  type VoiceChannel,
  type VoiceState,
} from 'discord.js';

import { logger } from '@/logger/index.js';
import {
  getVoiceHubId,
  handleHubJoin,
  handleVoiceArrival,
  handleVoiceLeave,
} from '@/services/temporaryVoice.js';

const joinHub = async (hub: VoiceChannel, member: GuildMember | null) => {
  if (member === null || member.user.bot) return;

  try {
    await handleHubJoin(hub, member);
  } catch (error) {
    // For example, a full category or missing permissions.
    logger.warn(
      `Failed to make a voice channel in server ${hub.guild.id}:`,
      error,
    );
  }
};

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

    const { channel, guild } = newState;

    if (channel !== null) handleVoiceArrival(channel.id, newState.id);

    // Before looking at the channel they left: if it is their own, they are
    // moved back to it.
    if (
      channel?.type === ChannelType.GuildVoice &&
      channel.id === getVoiceHubId(guild.id)
    ) {
      await joinHub(channel, newState.member);
    }

    if (oldState.channelId !== null) {
      await handleVoiceLeave(guild, oldState.channelId);
    }
  }
}
