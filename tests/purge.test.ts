import assert from 'node:assert/strict';
import { test } from 'node:test';

import { selectMessagesToPurge } from '@/utils/purge.js';

const message = (
  id: string,
  options: {
    bot?: boolean;
    content?: string;
    pinned?: boolean;
    user?: string;
  } = {},
) => ({
  author: { bot: options.bot ?? false, id: options.user ?? 'alice' },
  content: options.content ?? '',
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
  const result = selectMessagesToPurge(MESSAGES, 3);

  assert.deepEqual(ids(result), ['1', '3', '4']);
  assert.equal(result.pinnedCount, 1);
});

test('filters by user, bots and text', () => {
  assert.deepEqual(
    ids(selectMessagesToPurge(MESSAGES, 10, { userId: 'bob' })),
    ['1', '5'],
  );
  assert.deepEqual(
    ids(selectMessagesToPurge(MESSAGES, 10, { botsOnly: true })),
    ['3'],
  );
  assert.deepEqual(
    ids(selectMessagesToPurge(MESSAGES, 10, { contains: 'HELLO' })),
    ['1', '4'],
  );
  assert.deepEqual(
    ids(
      selectMessagesToPurge(MESSAGES, 10, { contains: 'hello', userId: 'bob' }),
    ),
    ['1'],
  );
});

test('counts only matching pinned messages', () => {
  assert.equal(
    selectMessagesToPurge(MESSAGES, 10, { userId: 'bob' }).pinnedCount,
    0,
  );
});
