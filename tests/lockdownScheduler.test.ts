import {
  type Client,
  Collection,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { db } from '@/db/index.js';
import { lockdownOverwrites, lockdownSessions } from '@/db/schema.js';
import { startLockdownScheduler } from '@/services/lockdown.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const MINUTE = 60_000;

type State = {
  available: boolean;
  // Channels whose permissions cannot be changed.
  failing: Set<string>;
  restored: string[];
};

const createClient = (state: State) => {
  const channels = new Collection(
    ['c1', 'c2'].map((id) => [
      id,
      {
        id,
        permissionOverwrites: {
          cache: new Collection([
            [
              'g',
              {
                allow: new PermissionsBitField(),
                deny: new PermissionsBitField(PermissionFlagsBits.ViewChannel),
                id: 'g',
                type: OverwriteType.Role,
              },
            ],
          ]),
          set: (overwrites: unknown[]) => {
            if (state.failing.has(id)) throw new Error('Missing Access');

            // The lockdown's own overwrite is gone.
            assert.deepEqual(overwrites, []);
            state.restored.push(id);

            return Promise.resolve();
          },
        },
      },
    ]),
  );
  const guild = {
    get available() {
      return state.available;
    },
    channels: { fetch: () => Promise.resolve(channels) },
    id: 'g',
  };

  return {
    guilds: { cache: new Collection([['g', guild]]) },
    user: { id: 'bot', username: 'nexling' },
  } as unknown as Client<true>;
};

const createState = (): State => ({
  available: true,
  failing: new Set(),
  restored: [],
});

const addLockdown = (endsAt: Date | null) => {
  db.insert(lockdownSessions)
    .values({ endsAt, guildId: 'g', type: 'no-access', userId: 'u' })
    .run();
  db.insert(lockdownOverwrites)
    .values(
      ['c1', 'c2'].map((channelId) => ({
        allow: '0',
        channelId,
        deny: '0',
        guildId: 'g',
        overwriteId: 'g',
        overwriteType: OverwriteType.Role,
      })),
    )
    .run();
};

const runOnce = async (client: Client<true>) => {
  const stop = startLockdownScheduler(client);
  await stop();
};

const sessionCount = () => db.select().from(lockdownSessions).all().length;

beforeEach(() => {
  db.delete(lockdownSessions).run();
});

test('ends lockdowns whose time is over', async () => {
  const state = createState();
  addLockdown(new Date(Date.now() - MINUTE));

  await runOnce(createClient(state));

  assert.deepEqual(state.restored, ['c1', 'c2']);
  assert.equal(sessionCount(), 0);
});

test('leaves lockdowns that are not over or have no end', async () => {
  const state = createState();

  for (const endsAt of [new Date(Date.now() + MINUTE), null]) {
    addLockdown(endsAt);
    await runOnce(createClient(state));

    assert.equal(sessionCount(), 1);
    db.delete(lockdownSessions).run();
  }

  assert.deepEqual(state.restored, []);
});

test('tries channels that failed again later', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const state = createState();
  const client = createClient(state);
  state.failing.add('c2');
  addLockdown(new Date(Date.now() - MINUTE));

  await runOnce(client);
  state.failing.clear();
  // Too soon to try again.
  await runOnce(client);

  assert.deepEqual(state.restored, ['c1']);
  assert.equal(sessionCount(), 1);

  t.mock.timers.tick(MINUTE);
  await runOnce(client);

  assert.deepEqual(state.restored, ['c1', 'c2']);
  assert.equal(sessionCount(), 0);
});

test('waits for servers that are unavailable', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const state = createState();
  const client = createClient(state);
  state.available = false;
  addLockdown(new Date(Date.now() - MINUTE));

  await runOnce(client);
  assert.equal(sessionCount(), 1);

  state.available = true;
  t.mock.timers.tick(MINUTE);
  await runOnce(client);

  assert.equal(sessionCount(), 0);
});
