import { Command } from '@sapphire/framework';
import { ApplicationCommandType, type Message } from 'discord.js';

import { buildRemindMessageModal } from '@/components/reminder.js';
import {
  MAX_EXCERPT_LENGTH,
  REMIND_MESSAGE_COMMAND,
} from '@/constants/reminder.js';
import { truncateText } from '@/utils/messages.js';

// What the reminder says unless the user changes it.
const getExcerpt = ({ author, content }: Message) => {
  const text = content.replaceAll(/\s+/gu, ' ').trim();

  // Cutting a spoiler in half would reveal it.
  return text === '' || text.includes('||')
    ? `Message from ${author.displayName}`
    : truncateText(text, MAX_EXCERPT_LENGTH);
};

export class RemindMessageCommand extends Command {
  constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      description: 'Get a reminder about a message',
      name: REMIND_MESSAGE_COMMAND,
    });
  }

  override async contextMenuRun(
    interaction: Command.ContextMenuCommandInteraction,
  ) {
    if (!interaction.isMessageContextMenuCommand()) return;

    const { targetMessage } = interaction;

    // Answered by RemindMessageModalHandler.
    await interaction.showModal(
      buildRemindMessageModal(targetMessage.id, getExcerpt(targetMessage)),
    );
  }

  override registerApplicationCommands(registry: Command.Registry) {
    registry.registerContextMenuCommand((builder) =>
      // Not this.name, which the framework changes to lowercase.
      builder
        .setName(REMIND_MESSAGE_COMMAND)
        .setType(ApplicationCommandType.Message),
    );
  }
}
