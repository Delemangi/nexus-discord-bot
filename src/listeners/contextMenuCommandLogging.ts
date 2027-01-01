import {
  type ContextMenuCommandSuccessPayload,
  Events,
  Listener,
} from '@sapphire/framework';

import { logCommand } from '@/utils/commandLogging.js';

export class ContextMenuCommandLoggingListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ContextMenuCommandSuccess,
    });
  }

  run({ interaction }: ContextMenuCommandSuccessPayload) {
    logCommand(interaction);
  }
}
