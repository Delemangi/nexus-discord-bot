import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js';

import { TICKET_CUSTOM_ID } from '@/constants/tickets.js';
import { getOpenProblem, openTicket } from '@/services/tickets.js';

export class TicketModalHandler extends InteractionHandler {
  constructor(
    context: InteractionHandler.LoaderContext,
    options: InteractionHandler.Options,
  ) {
    super(context, {
      ...options,
      interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
    });
  }

  override parse(interaction: ModalSubmitInteraction) {
    return interaction.customId === TICKET_CUSTOM_ID.Modal
      ? this.some()
      : this.none();
  }

  async run(interaction: ModalSubmitInteraction) {
    if (!interaction.inCachedGuild()) return;

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const { fields, guild, member } = interaction;
    const topic = fields.getTextInputValue(TICKET_CUSTOM_ID.TopicInput).trim();
    // It may have changed while they were typing.
    const problem = getOpenProblem(guild, member);

    if (problem !== undefined) {
      await interaction.editReply({ content: problem });
      return;
    }

    const result = await openTicket(guild, member, topic);
    let content = '❌ Tickets were just turned off.';

    if (result !== undefined) {
      content = result.isNew
        ? `✅ Your ticket is open: <#${result.threadId}>`
        : `❌ You already have an open ticket: <#${result.threadId}>. Write there, or close it first.`;
    }

    await interaction.editReply({ content });
  }
}
