import { Listener } from '@sapphire/framework';
import { Events, type Guild, type GuildAuditLogsEntry } from 'discord.js';

import { postToModlog, recordAction } from '@/services/moderation.js';
import { parseAuditLogEntry } from '@/utils/moderation.js';

// Records timeouts, kicks and bans, whoever made them. Discord only sends these
// events to bots with the View Audit Log permission.
export class ModerationAuditLogListener extends Listener {
  constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: Events.GuildAuditLogEntryCreate,
    });
  }

  async run(entry: GuildAuditLogsEntry, guild: Guild) {
    const parsed = parseAuditLogEntry(entry, guild.id, guild.client.user.id);

    if (parsed === undefined) return;

    const action = recordAction(parsed);

    if (action === undefined) return;

    await postToModlog(guild.client, action);
  }
}
