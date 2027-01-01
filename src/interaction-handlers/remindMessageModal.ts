import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import {
  MessageFlags,
  messageLink,
  type ModalSubmitInteraction,
  PermissionFlagsBits,
} from 'discord.js';

import {
  REMIND_MESSAGE_CUSTOM_ID_PREFIX,
  REMIND_MESSAGE_INPUT,
} from '@/constants/reminder.js';
import { createReminder } from '@/services/reminderCreate.js';

// Whether the user may write in the channel, so that a reminder there does not
// let them post in, for example, an announcement channel.
const canWrite = ({ channel, memberPermissions }: ModalSubmitInteraction) =>
  memberPermissions?.has(
    channel?.isThread() === true
      ? PermissionFlagsBits.SendMessagesInThreads
      : PermissionFlagsBits.SendMessages,
  ) === true;

export class RemindMessageModalHandler extends InteractionHandler {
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
    return customId.startsWith(REMIND_MESSAGE_CUSTOM_ID_PREFIX)
      ? this.some({
          messageId: customId.slice(REMIND_MESSAGE_CUSTOM_ID_PREFIX.length),
        })
      : this.none();
  }

  async run(
    interaction: ModalSubmitInteraction,
    { messageId }: InteractionHandler.ParseResult<this>,
  ) {
    const { channelId, fields, guildId, user } = interaction;

    if (channelId === null) return;

    const text = fields.getTextInputValue(REMIND_MESSAGE_INPUT.Text).trim();
    const link =
      guildId === null
        ? messageLink(channelId, messageId)
        : messageLink(channelId, messageId, guildId);
    const isSentInServer = guildId !== null && canWrite(interaction);

    const { content, isCreated } = createReminder({
      channelId,
      guildId: isSentInServer ? guildId : null,
      ...(!isSentInServer && { intro: "I'll send you a DM" }),
      message: `${text} ${link}`.trim(),
      userId: user.id,
      when: fields.getTextInputValue(REMIND_MESSAGE_INPUT.When),
    });
    const note =
      isCreated && guildId !== null && !isSentInServer
        ? '\n-# You cannot write in this channel, so make sure that you accept DMs from this server.'
        : '';

    await interaction.reply({
      content: `${content}${note}`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}
