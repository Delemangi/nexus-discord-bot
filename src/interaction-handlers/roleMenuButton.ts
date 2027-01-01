import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import {
  type ButtonInteraction,
  MessageFlags,
  PermissionFlagsBits,
  type Role,
} from 'discord.js';

import { toggleRole } from '@/services/roleMenu.js';
import {
  getRoleProblem,
  parseRoleButtonId,
  parseRoleMenu,
} from '@/utils/roleMenu.js';

const listRoles = (roles: Role[]) =>
  roles.map(({ id }) => `<@&${id}>`).join(', ');

// Changes the member's roles, and returns what to tell them.
const handleClick = async (
  { guild, member, message }: ButtonInteraction<'cached'>,
  { isSingle, roleId }: { isSingle: boolean; roleId: string },
) => {
  const role = guild.roles.cache.get(roleId);

  if (role === undefined) return '❌ That role no longer exists.';

  if (
    guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) !== true
  ) {
    return '❌ I need the Manage Roles permission. Please tell an admin.';
  }

  // The role may have changed since the menu was made.
  const problem = getRoleProblem(role, guild);

  if (problem !== undefined) {
    return `❌ I can't change <@&${roleId}>, because ${problem}. Please tell an admin.`;
  }

  const otherRoleIds = isSingle
    ? (parseRoleMenu(message)?.roleIds ?? []).filter((id) => id !== roleId)
    : [];
  const result = await toggleRole(member, role, otherRoleIds);

  if (result.status === 'removed') {
    return `✅ You no longer have <@&${roleId}>.`;
  }

  const replaced =
    result.removed.length === 0
      ? ''
      : ` instead of ${listRoles(result.removed)}`;
  const kept =
    result.kept.length === 0
      ? ''
      : ` You also still have ${listRoles(result.kept)}, which I can't change. Please tell an admin.`;

  return `✅ You now have <@&${roleId}>${replaced}.${kept}`;
};

export class RoleMenuButtonHandler extends InteractionHandler {
  constructor(
    context: InteractionHandler.LoaderContext,
    options: InteractionHandler.Options,
  ) {
    super(context, {
      ...options,
      interactionHandlerType: InteractionHandlerTypes.Button,
    });
  }

  override parse({ customId }: ButtonInteraction) {
    const button = parseRoleButtonId(customId);

    return button === undefined ? this.none() : this.some(button);
  }

  async run(
    interaction: ButtonInteraction,
    button: InteractionHandler.ParseResult<this>,
  ) {
    if (!interaction.inCachedGuild()) return;

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    await interaction.editReply({
      allowedMentions: { parse: [] },
      content: await handleClick(interaction, button),
    });
  }
}
