import type { ButtonInteraction } from 'discord.js';

import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';

import { DELETE_DATA_CUSTOM_ID } from '@/constants/data.js';
import { deleteUserData } from '@/services/userData.js';

export class DeleteDataButtonHandler extends InteractionHandler {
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
    return interaction.customId === DELETE_DATA_CUSTOM_ID
      ? this.some()
      : this.none();
  }

  async run(interaction: ButtonInteraction) {
    deleteUserData(interaction.user.id);

    await interaction.update({
      components: [],
      content: '✅ Deleted your reminders and timezone.',
    });
  }
}
