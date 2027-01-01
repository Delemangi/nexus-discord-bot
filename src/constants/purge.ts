import { PermissionFlagsBits } from 'discord.js';

export const MAX_BULK_DELETE = 100;
export const MIN_BULK_DELETE = 1;
export const MAX_PURGE_FILTER_LENGTH = 200;

// The last two are for finding the messages to delete.
export const PURGE_PERMISSIONS = [
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
];
