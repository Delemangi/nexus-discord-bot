import './env.js';
import '@sapphire/plugin-subcommands/register';
import {
  ApplicationCommandRegistries,
  LogLevel,
  RegisterBehavior,
  SapphireClient,
} from '@sapphire/framework';
import { Events, GatewayIntentBits, Partials } from 'discord.js';

import { startConfiguredDashboard } from '@/dashboard/index.js';
import { closeDatabase } from '@/db/index.js';
import { logger } from '@/logger/index.js';
import { SapphireLogger } from '@/logger/sapphire.js';
import { startDatabaseBackups } from '@/services/backup.js';
import { startGuildDataCleanup } from '@/services/guildData.js';
import { startLockdownScheduler } from '@/services/lockdown.js';
import { startMessageLogCleanup } from '@/services/messageLog.js';
import { startReminderScheduler } from '@/services/reminderScheduler.js';
import { startTemporaryVoiceCleanup } from '@/services/temporaryVoice.js';
import { makeCache, sweepers } from '@/utils/cache.js';

const token = process.env['TOKEN'];

if (!token) {
  throw new Error(
    'TOKEN is not set. Add it to the environment or a .env file.',
  );
}

ApplicationCommandRegistries.setDefaultBehaviorWhenNotIdentical(
  RegisterBehavior.BulkOverwrite,
);

const client = new SapphireClient({
  baseUserDirectory: import.meta.dirname,
  intents: [
    GatewayIntentBits.Guilds,
    // Emojis that are added or deleted, for the starboard.
    GatewayIntentBits.GuildExpressions,
    // Bans, kicks and timeouts, in servers that let the bot see the audit log.
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    // Who is in which voice channel.
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
  logger: {
    instance: new SapphireLogger(LogLevel.Info),
  },
  makeCache,
  // Without partial users, removed reactions of uncached people are ignored.
  partials: [Partials.Message, Partials.Reaction, Partials.User],
  // As many connections as Discord recommends; required from 2,500 servers.
  shards: 'auto',
  sweepers,
});

const stopHandlers: Array<() => Promise<void>> = [];

client.once(Events.ClientReady, (readyClient) => {
  logger.info(`✅ Bot logged in as ${readyClient.user.tag}`);
  stopHandlers.push(
    startReminderScheduler(client),
    startLockdownScheduler(readyClient),
    startTemporaryVoiceCleanup(readyClient),
    startGuildDataCleanup(readyClient),
    startMessageLogCleanup(readyClient),
    startDatabaseBackups(),
    startConfiguredDashboard(readyClient),
  );
});

const shutdown = async (signal: string) => {
  logger.info(`Received ${signal}, shutting down`);

  await Promise.all(stopHandlers.map(async (stop) => stop()));

  await client.destroy();
  closeDatabase();

  // eslint-disable-next-line n/no-process-exit, unicorn/no-process-exit -- the bot is a long-running process that must exit once cleanup is done
  process.exit(0);
};

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void shutdown(signal);
  });
}

await client.login(token);
