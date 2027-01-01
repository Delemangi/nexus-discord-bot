import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import {
  DiscordAPIError,
  type GuildTextBasedChannel,
  MessageFlags,
  type ModalSubmitInteraction,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type Role,
} from 'discord.js';

import { buildRoleMenuMessage } from '@/components/roleMenu.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  NEW_ROLE_MENU,
  ROLE_MENU_FORM_PREFIX,
  ROLE_MENU_INPUT,
} from '@/constants/roleMenu.js';
import { canWrite } from '@/utils/channels.js';
import { joinWithinLimit } from '@/utils/messages.js';
import {
  getPermissionProblem,
  getRoleProblem,
  outranks,
  parseRoleMenu,
} from '@/utils/roleMenu.js';

const {
  EmbedLinks,
  ReadMessageHistory,
  SendMessages,
  SendMessagesInThreads,
  ViewChannel,
} = PermissionFlagsBits;

const GONE = '❌ That role menu no longer exists.';

// Undefined if the message was deleted.
const fetchMessage = async (channel: GuildTextBasedChannel, id: string) => {
  try {
    return await channel.messages.fetch({ force: true, message: id });
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownMessage
    ) {
      return undefined;
    }

    throw error;
  }
};

// The chosen roles that can be in the menu, and why others cannot.
const checkRoles = (
  { fields, guild, member }: ModalSubmitInteraction<'cached'>,
  currentRoleIds: string[],
) => {
  const allowed: Role[] = [];
  const problems: string[] = [];

  for (const id of fields
    .getSelectedRoles(ROLE_MENU_INPUT.Roles, true)
    .keys()) {
    const role = guild.roles.cache.get(id);

    if (role === undefined) continue;

    // Roles that someone else put in the menu can stay.
    const isOutranked = !currentRoleIds.includes(id) && !outranks(member, role);
    const problem =
      getRoleProblem(role, guild) ??
      (isOutranked ? 'it is not below your highest role' : undefined);

    if (problem === undefined) {
      allowed.push(role);
    } else {
      problems.push(`- <@&${id}>: ${problem}`);
    }
  }

  return { allowed, problems };
};

// The channel to post or edit the menu in, or why that is not possible.
const findChannel = async (
  interaction: ModalSubmitInteraction<'cached'>,
  isNew: boolean,
): Promise<{ channel: GuildTextBasedChannel } | { problem: string }> => {
  const { channelId, client, guild, member } = interaction;
  // The form may have been opened a while ago.
  const permissionProblem = getPermissionProblem(member);

  if (permissionProblem !== undefined) return { problem: permissionProblem };

  if (channelId === null || !(await canWrite(interaction))) {
    return { problem: '❌ You cannot write in this channel.' };
  }

  const channel = await client.channels.fetch(channelId);
  const { me } = guild.members;

  if (me === null || channel?.isSendable() !== true || channel.isDMBased()) {
    return { problem: '❌ I cannot post in this channel.' };
  }

  const missing = channel.permissionsFor(me).missing([
    ViewChannel,
    channel.isThread() ? SendMessagesInThreads : SendMessages,
    EmbedLinks,
    // To find the menu that is being edited.
    ...(isNew ? [] : [ReadMessageHistory]),
  ]);

  return missing.length === 0
    ? { channel }
    : {
        problem: `❌ I need these permissions in this channel: ${missing.join(', ')}.`,
      };
};

// Posts or changes the menu, and returns what to tell the user.
const saveMenu = async (
  interaction: ModalSubmitInteraction<'cached'>,
  messageId: string,
) => {
  const { fields } = interaction;
  const title = fields.getTextInputValue(ROLE_MENU_INPUT.Title).trim();

  if (title === '') return '❌ The title cannot be blank.';

  const isNew = messageId === NEW_ROLE_MENU;
  const found = await findChannel(interaction, isNew);

  if ('problem' in found) return found.problem;

  const { channel } = found;
  const message = isNew ? null : await fetchMessage(channel, messageId);
  const current = message ? parseRoleMenu(message) : undefined;

  if (message !== null && current === undefined) return GONE;

  const { allowed, problems } = checkRoles(interaction, current?.roleIds ?? []);
  const notes = joinWithinLimit(problems, '\n', MAX_MESSAGE_LENGTH / 2);

  if (allowed.length === 0) {
    return `❌ None of these roles can be in a role menu:\n${notes}`;
  }

  const content = buildRoleMenuMessage(
    {
      description: fields.getTextInputValue(ROLE_MENU_INPUT.Description).trim(),
      isSingle: fields.getCheckbox(ROLE_MENU_INPUT.Single),
      title,
    },
    allowed,
  );

  // Messages in archived threads cannot be edited.
  if (message && channel.isThread() && channel.archived === true) {
    await channel.setArchived(false);
  }

  await (message ? message.edit(content) : channel.send(content));

  const done = message ? '✅ Role menu updated.' : '✅ Role menu posted.';

  return problems.length === 0
    ? done
    : `${done} These roles were left out:\n${notes}`;
};

export class RoleMenuFormHandler extends InteractionHandler {
  constructor(
    context: InteractionHandler.LoaderContext,
    options: InteractionHandler.Options,
  ) {
    super(context, {
      ...options,
      interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
    });
  }

  override parse({ customId }: ModalSubmitInteraction) {
    return customId.startsWith(ROLE_MENU_FORM_PREFIX)
      ? this.some({ messageId: customId.slice(ROLE_MENU_FORM_PREFIX.length) })
      : this.none();
  }

  async run(
    interaction: ModalSubmitInteraction,
    { messageId }: InteractionHandler.ParseResult<this>,
  ) {
    if (!interaction.inCachedGuild()) return;

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    await interaction.editReply({
      allowedMentions: { parse: [] },
      content: await saveMenu(interaction, messageId),
    });
  }
}
