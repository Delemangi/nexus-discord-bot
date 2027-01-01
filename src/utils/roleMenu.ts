import {
  ComponentType,
  type Guild,
  type GuildMember,
  type Message,
  PermissionFlagsBits,
  type Role,
} from 'discord.js';

import {
  MODERATOR_PERMISSIONS,
  ROLE_MENU_BUTTON_PREFIX,
} from '@/constants/roleMenu.js';

export type RoleMenu = {
  description: string;
  // Whether members can have only one role of the menu.
  isSingle: boolean;
  roleIds: string[];
  title: string;
};

// Starts with ROLE_MENU_BUTTON_PREFIX.
const BUTTON_PATTERN = /^role_menu_button_(?<mode>any|one)_(?<roleId>\d+)$/u;

export const buildRoleButtonId = (roleId: string, isSingle: boolean) =>
  `${ROLE_MENU_BUTTON_PREFIX}${isSingle ? 'one' : 'any'}_${roleId}`;

export const parseRoleButtonId = (customId: string) => {
  const groups = BUTTON_PATTERN.exec(customId)?.groups;

  return groups?.['roleId'] === undefined
    ? undefined
    : { isSingle: groups['mode'] === 'one', roleId: groups['roleId'] };
};

// Reads a menu back from its message; undefined if it is not a role menu.
export const parseRoleMenu = ({
  components,
  embeds,
}: Pick<Message, 'components' | 'embeds'>): RoleMenu | undefined => {
  const buttons = components
    .flatMap((row) =>
      row.type === ComponentType.ActionRow ? row.components : [],
    )
    .map((component) =>
      component.type === ComponentType.Button && component.customId !== null
        ? parseRoleButtonId(component.customId)
        : undefined,
    )
    .filter((button) => button !== undefined);

  return buttons.length === 0
    ? undefined
    : {
        description: embeds[0]?.description ?? '',
        isSingle: buttons.some(({ isSingle }) => isSingle),
        roleIds: buttons.map(({ roleId }) => roleId),
        title: embeds[0]?.title ?? '',
      };
};

// Why this person, or the bot, may not manage role menus, if so. Looks at their
// permissions in the whole server: the ones in a channel include Manage Roles
// for people who may only change that channel's permissions.
export const getPermissionProblem = ({ guild, permissions }: GuildMember) => {
  if (!permissions.has(PermissionFlagsBits.ManageRoles)) {
    return '❌ You need the Manage Roles permission in this server.';
  }

  return guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) ===
    true
    ? undefined
    : '❌ I need the Manage Roles permission in this server.';
};

// Why members cannot give themselves this role, if so.
export const getRoleProblem = (role: Role, guild: Guild) => {
  if (role.id === guild.id) return 'everyone has it';
  if (role.managed) return 'it is managed by Discord or an app';

  if (role.permissions.any(MODERATOR_PERMISSIONS)) {
    return 'it has moderator or admin permissions';
  }

  const { me } = guild.members;

  return me === null || me.roles.highest.comparePositionTo(role) <= 0
    ? 'it is not below my highest role'
    : undefined;
};

// Whether this person may hand out the role, following Discord's own rule.
export const outranks = (member: GuildMember, role: Role) =>
  member.id === member.guild.ownerId ||
  member.roles.highest.comparePositionTo(role) > 0;
