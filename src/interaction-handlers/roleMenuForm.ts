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
import { getRoleProblem, outranks, parseRoleMenu } from '@/utils/roleMenu.js';

const { EmbedLinks, ManageRoles, SendMessages, SendMessagesInThreads } =
  PermissionFlagsBits;
const { ViewChannel } = PermissionFlagsBits;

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

// Posts or changes the menu, and returns what to tell the user.
const saveMenu = async (
  interaction: ModalSubmitInteraction<'cached'>,
  messageId: string,
) => {
  const { channelId, client, fields, guild, memberPermissions } = interaction;

  // The form may have been opened a while ago.
  if (!memberPermissions.has(ManageRoles)) {
    return '❌ You need the Manage Roles permission.';
  }

  if (channelId === null || !(await canWrite(interaction))) {
    return '❌ You cannot write in this channel.';
  }

  const channel = await client.channels.fetch(channelId);
  const { me } = guild.members;

  if (me === null || channel?.isSendable() !== true || channel.isDMBased()) {
    return '❌ I cannot post in this channel.';
  }

  const missing = channel
    .permissionsFor(me)
    .missing([
      ViewChannel,
      channel.isThread() ? SendMessagesInThreads : SendMessages,
      EmbedLinks,
    ]);

  if (missing.length > 0) {
    return `❌ I need these permissions in this channel: ${missing.join(', ')}.`;
  }

  const message =
    messageId === NEW_ROLE_MENU ? null : await fetchMessage(channel, messageId);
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
      title: fields.getTextInputValue(ROLE_MENU_INPUT.Title).trim(),
    },
    allowed,
  );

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
