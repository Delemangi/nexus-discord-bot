import { Listener } from '@sapphire/framework';
import { Events, type Guild } from 'discord.js';

import { keepGuildData } from '@/services/guildData.js';

export class GuildJoinListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.GuildCreate,
    });
  }

  // The bot may have been removed from it less than 30 days ago.
  run({ id }: Guild) {
    keepGuildData(id);
  }
}
