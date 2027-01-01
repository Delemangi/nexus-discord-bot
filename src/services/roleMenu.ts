import type { GuildMember, Role } from 'discord.js';

import { ROLE_MENU_REASON } from '@/constants/roleMenu.js';
import { fetchMember } from '@/utils/channels.js';
import { createLock } from '@/utils/lock.js';
import { getRoleProblem } from '@/utils/roleMenu.js';

const withMemberLock = createLock();

export type ToggleResult =
  { removed: Role[]; status: 'added' } | { status: 'removed' };

const addOnly = async (
  member: GuildMember,
  role: Role,
  otherRoleIds: string[],
): Promise<ToggleResult> => {
  const { guild, id } = member;
  await member.roles.add(role, ROLE_MENU_REASON);

  // The roles they have now, as another button may have been clicked since.
  const current = await fetchMember(guild, id);
  const removed = otherRoleIds
    .map((roleId) => current?.roles.cache.get(roleId))
    .filter((other) => other !== undefined)
    // Roles that became, for example, moderator roles are left alone.
    .filter((other) => getRoleProblem(other, guild) === undefined);

  for (const other of removed) {
    await member.roles.remove(other, ROLE_MENU_REASON);
  }

  return { removed, status: 'added' };
};

// Gives the member a role of a menu, or removes it if they have it. With
// `otherRoleIds`, those are removed when the role is given.
export const toggleRole = async (
  member: GuildMember,
  role: Role,
  otherRoleIds: string[],
): Promise<ToggleResult> => {
  if (member.roles.cache.has(role.id)) {
    await member.roles.remove(role, ROLE_MENU_REASON);

    return { status: 'removed' };
  }

  if (otherRoleIds.length === 0) {
    await member.roles.add(role, ROLE_MENU_REASON);

    return { removed: [], status: 'added' };
  }

  // Clicks in quick succession must not leave them with two roles.
  return withMemberLock(`${member.guild.id}:${member.id}`, async () =>
    addOnly(member, role, otherRoleIds),
  );
};
