import { PermissionFlagsBits } from 'discord.js';

// How often channels that should be gone are looked for.
export const TEMPORARY_VOICE_CHECK_INTERVAL = 60_000;

// New channels are empty until their owner has been moved in.
export const TEMPORARY_VOICE_GRACE_PERIOD = 60_000;

// How long someone who was moved may take to show up in their channel.
export const TEMPORARY_VOICE_ARRIVAL_TIMEOUT = 10_000;

export const MAX_CHANNEL_NAME_LENGTH = 100;

export const TEMPORARY_VOICE_REASON = 'Temporary voice channel';

export const TEMPORARY_VOICE_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.MoveMembers,
];
