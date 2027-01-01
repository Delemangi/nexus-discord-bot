/* eslint-disable security/detect-non-literal-fs-filename -- the paths come from the bot's own environment, not from user input */
import type { DatabaseSync } from 'node:sqlite';

import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';

import { BACKUP_RETENTION_DAYS } from '@/constants/backup.js';

const DAY = 24 * 60 * 60 * 1_000;
const BACKUP_NAME =
  /^nexus-(?<date>\d{4}-\d{2}-\d{2})(?:-before-update-\d+)?\.db$/u;

const collator = new Intl.Collator('en');

const getDate = (time: number) => new Date(time).toISOString().slice(0, 10);

// Keeps the newest one no matter how old it is, in case no new ones can be made.
const deleteOldBackups = (directory: string) => {
  const oldestKept = getDate(Date.now() - (BACKUP_RETENTION_DAYS - 1) * DAY);
  const olderBackups = readdirSync(directory)
    .filter((name) => BACKUP_NAME.test(name))
    .toSorted(collator.compare)
    .slice(0, -1);

  for (const name of olderBackups) {
    const date = BACKUP_NAME.exec(name)?.groups?.['date'];

    if (date !== undefined && date < oldestKept) rmSync(join(directory, name));
  }
};

// Writes to another name first, so that a backup that was interrupted is never
// mistaken for a finished one. Unlike a copy of the file, `VACUUM INTO` leaves
// out what was deleted from the database.
const writeBackup = (client: DatabaseSync, directory: string, name: string) => {
  const unfinished = join(directory, 'unfinished.db');

  mkdirSync(directory, { recursive: true });

  try {
    rmSync(unfinished, { force: true });
    client.prepare('VACUUM INTO ?').run(unfinished);
    renameSync(unfinished, join(directory, name));
  } finally {
    // Also when it failed: the disk may be full.
    deleteOldBackups(directory);
  }
};

// Makes the backup of today (in UTC), unless there is one.
// Returns whether it made one.
export const makeDailyBackup = (client: DatabaseSync, directory: string) => {
  const name = `nexus-${getDate(Date.now())}.db`;

  if (existsSync(join(directory, name))) return false;

  writeBackup(client, directory, name);

  return true;
};

// Makes a backup if the database has data and some of the migrations were not
// applied to it yet. Returns whether it made one.
export const makeUpdateBackup = (
  client: DatabaseSync,
  directory: string,
  migrations: readonly string[],
) => {
  const migrationsTable = client
    .prepare("SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'")
    .get();

  if (migrationsTable === undefined) return false;

  // All columns, as older versions of Drizzle did not have the name.
  const applied = new Set(
    client
      .prepare('SELECT * FROM __drizzle_migrations')
      .all()
      .map((row) => row['name']),
  );

  if (migrations.every((name) => applied.has(name))) return false;

  // Replaces one of earlier today, so that restarting over and over because the
  // migration fails does not fill the disk.
  const name = `nexus-${getDate(Date.now())}-before-update-${migrations.length}.db`;

  writeBackup(client, directory, name);

  return true;
};
/* eslint-enable security/detect-non-literal-fs-filename -- see above */
