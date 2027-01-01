import { Command, CommandOptionsRunTypeEnum } from '@sapphire/framework';
import {
  ApplicationCommandType,
  InteractionContextType,
  type MessageContextMenuCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';

import { buildRoleMenuForm } from '@/components/roleMenu.js';
import { EDIT_ROLE_MENU_COMMAND } from '@/constants/roleMenu.js';
import { getPermissionProblem, parseRoleMenu } from '@/utils/roleMenu.js';

// Tells people who may not manage role menus why, and returns whether it did.
const refuse = async (
  interaction:
    Command.ChatInputCommandInteraction | MessageContextMenuCommandInteraction,
) => {
  if (!interaction.inCachedGuild()) return true;

  const problem = getPermissionProblem(interaction.member);

  if (problem === undefined) return false;

  await interaction.reply({
    content: problem,
    flags: [MessageFlags.Ephemeral],
  });

  return true;
};

// Both forms are answered by RoleMenuFormHandler.
export class RoleMenuCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'Post a message where members can give themselves roles',
      name: 'role-menu',
      runIn: [CommandOptionsRunTypeEnum.GuildAny],
    });
  }

  override async chatInputRun(
    interaction: Command.ChatInputCommandInteraction,
  ) {
    if (await refuse(interaction)) return;

    await interaction.showModal(buildRoleMenuForm());
  }

  override async contextMenuRun(
    interaction: Command.ContextMenuCommandInteraction,
  ) {
    if (
      !interaction.isMessageContextMenuCommand() ||
      (await refuse(interaction))
    )
      return;

    const { client, targetMessage } = interaction;
    const menu =
      targetMessage.author.id === client.user.id
        ? parseRoleMenu(targetMessage)
        : undefined;

    if (menu === undefined) {
      await interaction.reply({
        content:
          '❌ That message is not a role menu. Use `/role-menu` to make one.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    // The form cannot be opened with roles that no longer exist.
    const roleIds = menu.roleIds.filter(
      (id) => interaction.guild?.roles.cache.has(id) === true,
    );

    await interaction.showModal(
      buildRoleMenuForm({ ...menu, roleIds }, targetMessage.id),
    );
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .setContexts(InteractionContextType.Guild),
    );
    registry.registerContextMenuCommand((builder) =>
      builder
        .setName(EDIT_ROLE_MENU_COMMAND)
        .setType(ApplicationCommandType.Message)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .setContexts(InteractionContextType.Guild),
    );
  }
}
