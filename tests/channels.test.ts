import {
  ChannelType,
  Collection,
  type GuildTextBasedChannel,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isPrivateFrom } from '@/utils/channels.js';

type Role = { id: string; tags: null | { botId?: string } };

const everyone: Role = { id: 'everyone', tags: null };
const roles = new Collection<string, Role>([
  ['bot', { id: 'bot', tags: { botId: '1' } }],
  ['everyone', everyone],
  ['member', { id: 'member', tags: null }],
  ['staff', { id: 'staff', tags: null }],
]);

// A channel that only the given roles can see.
const channel = (visibleTo: string[], type = ChannelType.GuildText) =>
  ({
    guild: { roles: { cache: roles, everyone } },
    permissionsFor: ({ id }: Role) =>
      new PermissionsBitField(
        visibleTo.includes(id) ? PermissionFlagsBits.ViewChannel : 0n,
      ),
    type,
  }) as unknown as GuildTextBasedChannel;

const ALL = ['bot', 'everyone', 'member', 'staff'];

test('staff channels are private from wider starboards', () => {
  const staffOnly = channel(['staff']);

  assert.equal(isPrivateFrom(staffOnly, channel(ALL)), true);
  assert.equal(isPrivateFrom(staffOnly, channel(['member', 'staff'])), true);
  assert.equal(isPrivateFrom(staffOnly, channel(['bot', 'staff'])), false);
});

test('channels with the same or a wider audience are not private', () => {
  const members = channel(['member', 'staff']);

  assert.equal(isPrivateFrom(members, members), false);
  assert.equal(isPrivateFrom(members, channel(['staff'])), false);
});

test('denying one role does not make an open channel private', () => {
  assert.equal(
    isPrivateFrom(channel(['everyone', 'staff']), channel(ALL)),
    false,
  );
});

test('private threads are always private', () => {
  assert.equal(
    isPrivateFrom(channel(ALL, ChannelType.PrivateThread), channel(ALL)),
    true,
  );
});
