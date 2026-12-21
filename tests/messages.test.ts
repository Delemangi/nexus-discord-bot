import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { formatDuration } from '@/constants/timeout.js';
import { joinWithinLimit, truncateText } from '@/utils/messages.js';

describe('joinWithinLimit', () => {
  test('joins every line when they fit', () => {
    assert.equal(joinWithinLimit(['a', 'b'], '\n', 100), 'a\nb');
  });

  test('notes how many lines were left out', () => {
    assert.equal(
      joinWithinLimit(['aaa', 'bbb', 'ccc'], '\n', 7),
      'aaa\nbbb\n*…and 1 more*',
    );
  });

  test('returns only the note when the first line is too long', () => {
    assert.equal(
      joinWithinLimit(['x'.repeat(50), 'b'], '\n', 10),
      '*…and 2 more*',
    );
  });
});

describe('truncateText', () => {
  test('keeps text that fits', () => {
    assert.equal(truncateText('abc', 3), 'abc');
  });

  test('cuts to the limit with an ellipsis', () => {
    const result = truncateText('abcdef', 4);

    assert.equal(result, 'abc…');
    assert.equal(result.length, 4);
  });

  test('never leaves half of a surrogate pair', () => {
    assert.equal(truncateText('ab😀', 3), 'ab…');
  });
});

describe('formatDuration', () => {
  test('formats minutes, hours and both', () => {
    assert.equal(formatDuration(1), '1 minute');
    assert.equal(formatDuration(45), '45 minutes');
    assert.equal(formatDuration(60), '1 hour');
    assert.equal(formatDuration(121), '2 hours 1 minute');
  });
});
