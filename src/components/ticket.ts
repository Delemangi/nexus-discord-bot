import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

import {
  MAX_TICKET_TOPIC_LENGTH,
  TICKET_CUSTOM_ID,
} from '@/constants/tickets.js';

export const buildOpenButton = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_CUSTOM_ID.Open)
      .setLabel('Open a ticket')
      .setEmoji('🎫')
      .setStyle(ButtonStyle.Primary),
  );

export const buildCloseButton = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_CUSTOM_ID.Close)
      .setLabel('Close ticket')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Secondary),
  );

export const buildTicketModal = () =>
  new ModalBuilder()
    .setCustomId(TICKET_CUSTOM_ID.Modal)
    .setTitle('Open a ticket')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('What do you need help with?')
        .setDescription('Only you and the staff of this server can read it.')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(TICKET_CUSTOM_ID.TopicInput)
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(MAX_TICKET_TOPIC_LENGTH),
        ),
    );
