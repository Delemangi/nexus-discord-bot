import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Overridable so that tests can use an in-memory database (`:memory:`).
const databasePath = process.env['DATABASE_PATH'] ?? 'data/nexus.db';

if (databasePath !== ':memory:') {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the path comes from the bot's own environment, not from user input
  mkdirSync(dirname(databasePath), { recursive: true });
}

const client = new DatabaseSync(databasePath);
export const db = drizzle({ client });

migrate(db, { migrationsFolder: 'drizzle' });

export const closeDatabase = () => {
  client.close();
};
