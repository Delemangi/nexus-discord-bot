import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getCustomEmojiId, isEmoji, isSameEmoji } from '@/utils/emoji.js';

const POG = '<:pog:123456789012345678>';

test('recognizes Unicode and custom emojis', () => {
  for (const emoji of [
    '⭐',
    '⭐️',
    '❤',
    '👍🏽',
    '🏳️‍🌈',
    POG,
    '<a:dance:123456789012345678>',
  ]) {
    assert.ok(isEmoji(emoji), emoji);
  }

  for (const text of ['ab', '⭐⭐', ':star:', '<:pog:12>']) {
    assert.ok(!isEmoji(text), text);
  }

  assert.equal(getCustomEmojiId(POG), '123456789012345678');
});

test('matches reactions to the emoji', () => {
  assert.ok(isSameEmoji({ id: null, name: '⭐' }, '⭐️'));
  assert.ok(isSameEmoji({ id: '123456789012345678', name: 'renamed' }, POG));
  assert.ok(!isSameEmoji({ id: '1', name: '⭐' }, '⭐'));
  assert.ok(!isSameEmoji({ id: null, name: '🔥' }, '⭐'));
});
