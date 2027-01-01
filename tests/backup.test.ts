/* eslint-disable security/detect-non-literal-fs-filename -- the paths are in a temporary folder made by the test */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import { makeDailyBackup, makeUpdateBackup } from '@/db/backup.js';

const NOW = Date.parse('2027-01-10T12:00:00Z');

const setUp = (context: TestContext) => {
  const directory = mkdtempSync(join(tmpdir(), 'nexus-backup-'));
  const client = new DatabaseSync(':memory:');

  client.exec("CREATE TABLE notes (text); INSERT INTO notes VALUES ('first')");
  context.after(() => {
    client.close();
    rmSync(directory, { recursive: true });
  });

  return { client, directory };
};

const readNotes = (directory: string, name: string) => {
  const backup = new DatabaseSync(join(directory, name), { readOnly: true });
  const notes = backup.prepare('SELECT text FROM notes').all();

  backup.close();

  return notes.map((note) => note['text']);
};

test('makes one backup a day that can be opened', (context) => {
  const { client, directory } = setUp(context);

  assert.equal(makeDailyBackup(client, directory, NOW), true);
  client.exec("INSERT INTO notes VALUES ('second')");
  assert.equal(makeDailyBackup(client, directory, NOW), false);

  assert.deepEqual(readdirSync(directory), ['nexus-2027-01-10.db']);
  assert.deepEqual(readNotes(directory, 'nexus-2027-01-10.db'), ['first']);
});

test('deletes backups after 7 days, and no other files', (context) => {
  const { client, directory } = setUp(context);

  const kept = [
    'nexus-2027-01-04.db',
    'nexus-2027-01-04-before-update-12.db',
    'nexus-2020-01-01-mine.db',
  ];
  const old = ['nexus-2027-01-03.db', 'nexus-2027-01-03-before-update-12.db'];

  for (const name of [...kept, ...old]) {
    writeFileSync(join(directory, name), '');
  }

  makeDailyBackup(client, directory, NOW);

  assert.deepEqual(
    new Set(readdirSync(directory)),
    new Set([...kept, 'nexus-2027-01-10.db']),
  );
});

test('keeps old backups when a new one cannot be made', (context) => {
  const { client, directory } = setUp(context);

  writeFileSync(join(directory, 'nexus-2027-01-01.db'), '');
  client.exec('BEGIN');

  assert.throws(() => makeDailyBackup(client, directory, NOW));
  assert.deepEqual(readdirSync(directory), ['nexus-2027-01-01.db']);
});

test('replaces a backup that was interrupted', (context) => {
  const { client, directory } = setUp(context);

  writeFileSync(join(directory, 'unfinished.db'), 'half a backup');

  makeDailyBackup(client, directory, NOW);

  assert.deepEqual(readdirSync(directory), ['nexus-2027-01-10.db']);
});

test('makes a backup before an update only if there is something to migrate', (context) => {
  const { client, directory } = setUp(context);

  context.mock.timers.enable({ apis: ['Date'], now: NOW });
  assert.equal(makeUpdateBackup(client, directory, 2), false);

  client.exec(
    'CREATE TABLE __drizzle_migrations (id); INSERT INTO __drizzle_migrations VALUES (1)',
  );
  assert.equal(makeUpdateBackup(client, directory, 1), false);
  assert.deepEqual(readdirSync(directory), []);

  assert.equal(makeUpdateBackup(client, directory, 2), true);

  // Again, as when the migration fails and the bot restarts.
  client.exec("UPDATE notes SET text = 'newer'");
  assert.equal(makeUpdateBackup(client, directory, 2), true);

  const name = 'nexus-2027-01-10-before-update-2.db';

  assert.deepEqual(readdirSync(directory), [name]);
  assert.deepEqual(readNotes(directory, name), ['newer']);
});
/* eslint-enable security/detect-non-literal-fs-filename -- see above */
