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

const getDate = (time: number) => new Date(time).toISOString().slice(0, 10);

// Writes to another name first, so that a backup that was interrupted is never
// mistaken for a finished one. Unlike a copy of the file, `VACUUM INTO` leaves
// out what was deleted from the database.
const writeBackup = (client: DatabaseSync, directory: string, name: string) => {
  const unfinished = join(directory, 'unfinished.db');

  mkdirSync(directory, { recursive: true });
  rmSync(unfinished, { force: true });
  client.prepare('VACUUM INTO ?').run(unfinished);
  renameSync(unfinished, join(directory, name));
};

const deleteOldBackups = (directory: string, now: number) => {
  const oldestKept = getDate(now - (BACKUP_RETENTION_DAYS - 1) * DAY);

  for (const name of readdirSync(directory)) {
    const date = BACKUP_NAME.exec(name)?.groups?.['date'];

    if (date !== undefined && date < oldestKept) rmSync(join(directory, name));
  }
};

// Makes the backup of today (in UTC), unless there is one. Old ones are only
// deleted once there is a new one. Returns whether it made one.
export const makeDailyBackup = (
  client: DatabaseSync,
  directory: string,
  now = Date.now(),
) => {
  const name = `nexus-${getDate(now)}.db`;
  const isMissing = !existsSync(join(directory, name));

  if (isMissing) writeBackup(client, directory, name);
  deleteOldBackups(directory, now);

  return isMissing;
};

// Makes a backup if the database has data and is about to be migrated.
// Returns whether it made one.
export const makeUpdateBackup = (
  client: DatabaseSync,
  directory: string,
  migrationCount: number,
) => {
  const migrationsTable = client
    .prepare("SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'")
    .get();

  if (migrationsTable === undefined) return false;

  const applied = client
    .prepare('SELECT count(*) AS count FROM __drizzle_migrations')
    .get();

  if (Number(applied?.['count']) >= migrationCount) return false;

  // Replaces one of earlier today, so that restarting over and over because the
  // migration fails does not fill the disk.
  const name = `nexus-${getDate(Date.now())}-before-update-${migrationCount}.db`;

  writeBackup(client, directory, name);

  return true;
};
/* eslint-enable security/detect-non-literal-fs-filename -- see above */
