import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import { type ButtonInteraction, ChannelType, MessageFlags } from 'discord.js';

import { TICKET_CUSTOM_ID } from '@/constants/tickets.js';
import { canCloseTicket, closeTicket, getTicket } from '@/services/tickets.js';

export class TicketCloseButtonHandler extends InteractionHandler {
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
    return interaction.customId === TICKET_CUSTOM_ID.Close
      ? this.some()
      : this.none();
  }

  async run(interaction: ButtonInteraction) {
    if (!interaction.inCachedGuild()) return;

    const { guild, member } = interaction;
    // Archived threads are not cached.
    const channel =
      interaction.channel ??
      (await guild.channels.fetch(interaction.channelId));
    const ticket = getTicket(interaction.channelId);

    if (ticket === undefined || channel?.type !== ChannelType.PrivateThread) {
      await interaction.reply({
        content:
          '❌ This ticket was closed already. Staff can lock the thread again.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    if (!canCloseTicket(ticket, member, channel)) {
      await interaction.reply({
        content:
          '❌ Only staff and the person who opened this ticket can close it.',
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferReply();

    const isClosed = await closeTicket(channel, ticket, {
      announce: async (content) =>
        interaction.editReply({ allowedMentions: { parse: [] }, content }),
      closerId: member.id,
    });

    // Someone else pressed the button at the same time.
    if (!isClosed) await interaction.deleteReply();
  }
}
