import { PermissionFlagsBits } from 'discord.js';

export const TICKET_CUSTOM_ID = {
  Close: 'ticket_close',
  Modal: 'ticket_modal',
  Open: 'ticket_open',
  TopicInput: 'ticket_topic',
} as const;

export const MAX_TICKET_TOPIC_LENGTH = 1_000;

// What the bot needs in the channel that tickets are threads of.
export const TICKET_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendMessagesInThreads,
  // To close them so that only staff can open them again.
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ReadMessageHistory,
];

// Also for the log of edited and deleted messages.
export const STAFF_CHANNEL_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AttachFiles,
];

// Transcripts of longer tickets only have the newest messages. Discord refuses
// files over 10 MB.
export const MAX_TRANSCRIPT_MESSAGES = 2_000;
export const MAX_TRANSCRIPT_SIZE = 8 * 1_024 * 1_024;
