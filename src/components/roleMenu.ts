import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  CheckboxBuilder,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  type Role,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import {
  BUTTONS_PER_ROW,
  MAX_BUTTON_LABEL_LENGTH,
  MAX_ROLE_MENU_DESCRIPTION_LENGTH,
  MAX_ROLE_MENU_TITLE_LENGTH,
  MAX_ROLES_PER_MENU,
  NEW_ROLE_MENU,
  ROLE_MENU_FORM_PREFIX,
  ROLE_MENU_INPUT,
} from '@/constants/roleMenu.js';
import { truncateText } from '@/utils/messages.js';
import { buildRoleButtonId, type RoleMenu } from '@/utils/roleMenu.js';

// The form for a new menu, or for changing the one in a message.
export const buildRoleMenuForm = (
  menu?: RoleMenu,
  messageId: string = NEW_ROLE_MENU,
) => {
  const titleInput = new TextInputBuilder()
    .setCustomId(ROLE_MENU_INPUT.Title)
    .setStyle(TextInputStyle.Short)
    .setMaxLength(MAX_ROLE_MENU_TITLE_LENGTH);
  const descriptionInput = new TextInputBuilder()
    .setCustomId(ROLE_MENU_INPUT.Description)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(MAX_ROLE_MENU_DESCRIPTION_LENGTH);
  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId(ROLE_MENU_INPUT.Roles)
    .setMinValues(1)
    .setMaxValues(MAX_ROLES_PER_MENU);

  if (menu !== undefined) {
    if (menu.title !== '') titleInput.setValue(menu.title);
    if (menu.description !== '') descriptionInput.setValue(menu.description);
    if (menu.roleIds.length > 0) roleSelect.setDefaultRoles(menu.roleIds);
  }

  return new ModalBuilder()
    .setCustomId(`${ROLE_MENU_FORM_PREFIX}${messageId}`)
    .setTitle(menu === undefined ? 'New role menu' : 'Edit role menu')
    .addLabelComponents(
      new LabelBuilder().setLabel('Title').setTextInputComponent(titleInput),
      new LabelBuilder()
        .setLabel('Description (optional)')
        .setTextInputComponent(descriptionInput),
      new LabelBuilder()
        .setLabel('Roles')
        .setDescription('Members can give themselves these roles')
        .setRoleSelectMenuComponent(roleSelect),
      new LabelBuilder()
        .setLabel('One role at a time')
        .setDescription('Choosing a role removes the other roles of this menu')
        .setCheckboxComponent(
          new CheckboxBuilder()
            .setCustomId(ROLE_MENU_INPUT.Single)
            .setDefault(menu?.isSingle ?? false),
        ),
    );
};

// The message that members use, with a button for each role.
export const buildRoleMenuMessage = (
  {
    description,
    isSingle,
    title,
  }: Pick<RoleMenu, 'description' | 'isSingle' | 'title'>,
  roles: Role[],
) => {
  const embed = new EmbedBuilder().setTitle(title).setFooter({
    text: isSingle
      ? 'Click a role to get it instead of your current one, or to remove it'
      : 'Click a role to get it, or to remove it',
  });

  if (description !== '') embed.setDescription(description);

  const buttons = roles
    .toSorted((first, second) => second.comparePositionTo(first))
    .map((role) =>
      new ButtonBuilder()
        .setCustomId(buildRoleButtonId(role.id, isSingle))
        .setLabel(truncateText(role.name, MAX_BUTTON_LABEL_LENGTH))
        .setStyle(ButtonStyle.Secondary),
    );
  const rowCount = Math.ceil(buttons.length / BUTTONS_PER_ROW);

  return {
    components: Array.from({ length: rowCount }, (_, index) =>
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        buttons.slice(index * BUTTONS_PER_ROW, (index + 1) * BUTTONS_PER_ROW),
      ),
    ),
    embeds: [embed],
  };
};
