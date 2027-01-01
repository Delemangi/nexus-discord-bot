import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import { type ButtonInteraction, MessageFlags } from 'discord.js';

import { buildTicketModal } from '@/components/ticket.js';
import { TICKET_CUSTOM_ID } from '@/constants/tickets.js';
import { getOpenProblem } from '@/services/tickets.js';

export class TicketOpenButtonHandler extends InteractionHandler {
  constructor(
    context: InteractionHandler.LoaderContext,
    options: InteractionHandler.Options,
  ) {
    super(context, {
      ...options,
      interactionHandlerType: InteractionHandlerTypes.Button,
    });
  }

  override parse(interaction: ButtonInteraction) {
    return interaction.customId === TICKET_CUSTOM_ID.Open
      ? this.some()
      : this.none();
  }

  async run(interaction: ButtonInteraction) {
    if (!interaction.inCachedGuild()) return;

    const problem = getOpenProblem(interaction.guild, interaction.member);

    await (problem === undefined
      ? interaction.showModal(buildTicketModal())
      : interaction.reply({
          content: problem,
          flags: [MessageFlags.Ephemeral],
        }));
  }
}
