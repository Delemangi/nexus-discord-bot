import { PermissionFlagsBits } from 'discord.js';

export const EDIT_ROLE_MENU_COMMAND = 'Edit role menu';

// The custom ID of the form carries the ID of the menu being edited, or this.
export const ROLE_MENU_FORM_PREFIX = 'role_menu_form_';
export const NEW_ROLE_MENU = 'new';

export const ROLE_MENU_INPUT = {
  Description: 'description',
  Roles: 'roles',
  Single: 'single',
  Title: 'title',
} as const;

// The custom IDs of a menu's buttons carry the role's ID and whether members
// can have one role of the menu or any number. Nothing else is stored.
export const ROLE_MENU_BUTTON_PREFIX = 'role_menu_button_';

// Discord allows at most 5 action rows of 5 buttons each.
export const MAX_ROLES_PER_MENU = 25;
export const BUTTONS_PER_ROW = 5;
export const MAX_BUTTON_LABEL_LENGTH = 80;

export const MAX_ROLE_MENU_TITLE_LENGTH = 100;
export const MAX_ROLE_MENU_DESCRIPTION_LENGTH = 1_000;

export const ROLE_MENU_REASON = 'Role menu';

// Roles with any of these are not for members to give themselves.
export const MODERATOR_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.BypassSlowmode,
  PermissionFlagsBits.DeafenMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageEvents,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageGuildExpressions,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.PinMessages,
  PermissionFlagsBits.ViewAuditLog,
  PermissionFlagsBits.ViewGuildInsights,
];
