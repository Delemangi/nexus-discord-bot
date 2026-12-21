import assert from 'node:assert/strict';
import { test } from 'node:test';

import { selectMessagesToPurge } from '@/utils/purge.js';

const NOW = Date.UTC(2_026, 11, 21);
const DAY = 24 * 60 * 60 * 1_000;

const message = (
  id: string,
  options: {
    age?: number;
    bot?: boolean;
    content?: string;
    pinned?: boolean;
    user?: string;
  } = {},
) => ({
  author: { bot: options.bot ?? false, id: options.user ?? 'alice' },
  content: options.content ?? '',
  createdTimestamp: NOW - (options.age ?? 0),
  id,
  pinned: options.pinned ?? false,
});

// Newest first, as Discord returns them.
const MESSAGES = [
  message('1', { content: 'Hello there', user: 'bob' }),
  message('2', { pinned: true }),
  message('3', { bot: true, content: 'Build passed', user: 'ci' }),
  message('4', { content: 'hello again' }),
  message('5', { content: 'unrelated', user: 'bob' }),
];

const ids = (result: { toDelete: Array<{ id: string }> }) =>
  result.toDelete.map((m) => m.id);

test('deletes the newest messages, looking past pinned ones', () => {
  const result = selectMessagesToPurge(MESSAGES, 3, { now: NOW });

  assert.deepEqual(ids(result), ['1', '3', '4']);
  assert.equal(result.pinnedCount, 1);
});

test('filters by user, bots and text', () => {
  assert.deepEqual(
    ids(selectMessagesToPurge(MESSAGES, 10, { now: NOW, userId: 'bob' })),
    ['1', '5'],
  );
  assert.deepEqual(
    ids(selectMessagesToPurge(MESSAGES, 10, { botsOnly: true, now: NOW })),
    ['3'],
  );
  assert.deepEqual(
    ids(selectMessagesToPurge(MESSAGES, 10, { contains: 'HELLO', now: NOW })),
    ['1', '4'],
  );
  assert.deepEqual(
    ids(
      selectMessagesToPurge(MESSAGES, 10, {
        contains: 'hello',
        now: NOW,
        userId: 'bob',
      }),
    ),
    ['1'],
  );
});

test('counts only matching pinned messages', () => {
  assert.equal(
    selectMessagesToPurge(MESSAGES, 10, { now: NOW, userId: 'bob' })
      .pinnedCount,
    0,
  );
});

test('skips messages too old to bulk delete without using up the count', () => {
  const result = selectMessagesToPurge(
    [
      message('new'),
      message('old', { age: 15 * DAY }),
      message('older', { age: 20 * DAY }),
    ],
    3,
    { now: NOW },
  );

  assert.deepEqual(ids(result), ['new']);
  assert.equal(result.oldCount, 2);
});
