import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { createPool } from '@/utils/pool.js';

test('runs tasks side by side, up to the limit', async () => {
  const pool = createPool(2, 'Failed:');
  const finished: string[] = [];
  let active = 0;
  let mostActive = 0;

  const run = async (key: string) => {
    active++;
    mostActive = Math.max(mostActive, active);
    await sleep(5);
    active--;
    finished.push(key);
  };

  for (const key of ['a', 'b', 'c', 'd']) {
    pool.add(key, async () => run(key));
  }

  await pool.idle();

  assert.equal(mostActive, 2);
  assert.deepEqual(new Set(finished), new Set(['a', 'b', 'c', 'd']));
});

test('runs one task per key and goes on after a failure', async () => {
  const pool = createPool(1, 'Expected failure:');
  const runs: string[] = [];

  pool.add('a', async () => {
    await sleep(5);
    runs.push('a');
    throw new Error('expected');
  });
  // Skipped, as this key is running.
  pool.add('a', () => {
    runs.push('a again');
    return Promise.resolve();
  });
  // Replaced by the next one before it could start.
  pool.add('b', () => {
    runs.push('b old');
    return Promise.resolve();
  });
  pool.add('b', () => {
    runs.push('b new');
    return Promise.resolve();
  });

  await pool.idle();
  assert.deepEqual(runs, ['a', 'b new']);

  pool.add('a', () => {
    runs.push('a later');
    return Promise.resolve();
  });
  await pool.idle();
  assert.equal(runs.at(-1), 'a later');
});
