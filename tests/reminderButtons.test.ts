import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Reminder } from '@/db/schema.js';

import {
  buildDeleteButtons,
  deletePromptContent,
} from '@/components/reminder.js';

const reminder = (id: number, message = `reminder ${id}`): Reminder => ({
  channelId: 'c',
  createdAt: new Date(),
  guildId: 'g',
  id,
  message,
  recurrence: null,
  recurrenceAnchor: null,
  remindAt: new Date(),
  timezone: null,
  userId: 'u',
});

const SHOWING_FIRST = /first 25 of 30/u;
const ANY_FIRST = /first/u;

test('shows at most 25 delete buttons in rows of 5', () => {
  const rows = buildDeleteButtons(
    Array.from({ length: 30 }, (_, index) => reminder(index + 1)),
  );

  assert.equal(rows.length, 5);
  assert.ok(rows.every((row) => row.components.length === 5));
  assert.match(deletePromptContent(30), SHOWING_FIRST);
  assert.doesNotMatch(deletePromptContent(25), ANY_FIRST);
});

test('shortens long reminder labels', () => {
  const [row] = buildDeleteButtons([reminder(1, 'x'.repeat(100))]);
  const label = row?.components[0]?.toJSON();

  assert.ok(label !== undefined && 'label' in label);
  assert.equal(label.label, `1. ${'x'.repeat(47)}...`);
});
