import { Listener } from '@sapphire/framework';
import { Events } from 'discord.js';

import { logger } from '@/logger/index.js';

// Problems with one of the connections to Discord, which reconnects by itself.
export class ShardErrorListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.ShardError,
    });
  }

  run(error: Error, shardId: number) {
    logger.error(`Connection ${shardId} to Discord failed:`, error);
  }
}
