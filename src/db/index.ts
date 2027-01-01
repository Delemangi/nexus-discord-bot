import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { makeDailyBackup, makeUpdateBackup } from '@/db/backup.js';
import { logger } from '@/logger/index.js';

// Overridable so that tests can use an in-memory database (`:memory:`).
const databasePath = process.env['DATABASE_PATH'] ?? 'data/nexus.db';
const backupDirectory = join(dirname(databasePath), 'backups');
const migrationsFolder = 'drizzle';

if (databasePath !== ':memory:') {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the path comes from the bot's own environment, not from user input
  mkdirSync(dirname(databasePath), { recursive: true });
}

const client = new DatabaseSync(databasePath);
export const db = drizzle({ client });

try {
  const names = readMigrationFiles({ migrationsFolder }).map(
    ({ name }) => name,
  );

  if (makeUpdateBackup(client, backupDirectory, names)) {
    logger.info('Backed up the database before updating it');
  }
} catch (error) {
  // Updates anyway, as the bot would stay offline otherwise. Migrations that
  // fail are rolled back, and there is usually a backup of the day before.
  logger.error('Failed to back up the database before updating it:', error);
}

migrate(db, { migrationsFolder });

export const backUpDatabase = () => makeDailyBackup(client, backupDirectory);

export const closeDatabase = () => {
  client.close();
};
