import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { db } from '@/db/index.js';
import { userSettings } from '@/db/schema.js';
import { getUserTimeZone, setUserTimeZone } from '@/services/userSettings.js';
import {
  getTimeZoneOffset,
  hasClockTime,
  isValidTimeZone,
  parseReminderTime,
  searchTimeZones,
} from '@/utils/timezone.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const SKOPJE = 'Europe/Skopje';
const WINTER = new Date('2026-12-21T10:00:00Z');

describe('timezone helpers', () => {
  test('reads UTC offsets, including daylight saving time', () => {
    assert.equal(getTimeZoneOffset('UTC', WINTER), 0);
    assert.equal(getTimeZoneOffset(SKOPJE, WINTER), 60);
    assert.equal(getTimeZoneOffset('America/New_York', WINTER), -300);
    assert.equal(getTimeZoneOffset('Asia/Kolkata', WINTER), 330);
    assert.equal(
      getTimeZoneOffset(SKOPJE, new Date('2027-07-01T00:00:00Z')),
      120,
    );
  });

  test('parses clock times in the given timezone', () => {
    assert.equal(
      parseReminderTime('tomorrow at 3pm', WINTER, SKOPJE)?.toISOString(),
      '2026-12-22T14:00:00.000Z',
    );
    assert.equal(
      parseReminderTime(
        'tomorrow at 3pm',
        WINTER,
        'America/New_York',
      )?.toISOString(),
      '2026-12-22T20:00:00.000Z',
    );
  });

  test('uses the offset of the target date across a DST change', () => {
    assert.equal(
      parseReminderTime(
        'march 30 at 9am',
        new Date('2027-03-20T10:00:00Z'),
        SKOPJE,
      )?.toISOString(),
      '2027-03-30T07:00:00.000Z',
    );
  });

  test('keeps relative times relative', () => {
    assert.equal(
      parseReminderTime('in 2 hours', WINTER, 'Asia/Kolkata')?.toISOString(),
      '2026-12-21T12:00:00.000Z',
    );
    assert.equal(parseReminderTime('gibberish', WINTER, 'UTC'), null);
  });

  test('validates and searches timezone names', () => {
    assert.ok(isValidTimeZone(SKOPJE));
    assert.ok(isValidTimeZone('UTC'));
    assert.ok(!isValidTimeZone('Mars/Base'));
    assert.deepEqual(searchTimeZones('new york'), ['America/New_York']);
    assert.equal(searchTimeZones('').length, 25);
  });
});

test('detects clock times, which depend on the timezone', () => {
  assert.ok(hasClockTime('tomorrow at 3pm'));
  assert.ok(hasClockTime('at 9:30'));
  assert.ok(!hasClockTime('in 2 hours'));
  assert.ok(!hasClockTime('next monday'));
});

describe('user settings', () => {
  beforeEach(() => {
    db.delete(userSettings).run();
  });

  test('stores and updates a timezone per user', () => {
    assert.equal(getUserTimeZone('u'), undefined);

    setUserTimeZone('u', SKOPJE);
    setUserTimeZone('u', 'Asia/Tokyo');

    assert.equal(getUserTimeZone('u'), 'Asia/Tokyo');
    assert.equal(getUserTimeZone('other'), undefined);
  });
});
