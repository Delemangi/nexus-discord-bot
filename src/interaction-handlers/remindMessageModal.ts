import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import {
  MessageFlags,
  messageLink,
  type ModalSubmitInteraction,
} from 'discord.js';

import {
  REMIND_MESSAGE_CUSTOM_ID_PREFIX,
  REMIND_MESSAGE_INPUT,
} from '@/constants/reminder.js';
import { createReminder } from '@/services/reminderCreate.js';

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
    const { channelId, fields, guildId } = interaction;

    if (channelId === null) return;

    const text = fields.getTextInputValue(REMIND_MESSAGE_INPUT.Text).trim();
    const link =
      guildId === null
        ? messageLink(channelId, messageId)
        : messageLink(channelId, messageId, guildId);
    const { content, isCreated } = await createReminder(interaction, {
      message: `${text} ${link}`.trim(),
      when: fields.getTextInputValue(REMIND_MESSAGE_INPUT.When),
    });

    // The form is gone by now, so give back what was written in it.
    const note = isCreated || text === '' ? '' : `\nYour text was:\n> ${text}`;

    await interaction.reply({
      content: `${content}${note}`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}
