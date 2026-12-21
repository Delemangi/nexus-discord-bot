import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DATABASE_PATH = 'data/nexus.db';

// Overridable so that tests can use an in-memory database (`:memory:`).
const databasePath = process.env['DATABASE_PATH'] ?? DEFAULT_DATABASE_PATH;

if (databasePath === DEFAULT_DATABASE_PATH) {
  mkdirSync('data', { recursive: true });
}

const client = new DatabaseSync(databasePath);
export const db = drizzle({ client });

migrate(db, { migrationsFolder: 'drizzle' });

export const closeDatabase = () => {
  client.close();
};
