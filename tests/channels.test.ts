import {
  ChannelType,
  Collection,
  DiscordAPIError,
  type GuildTextBasedChannel,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isPrivateFrom } from '@/utils/channels.js';

const { Administrator, ViewChannel } = PermissionFlagsBits;

type Access = 'allow' | 'deny';

type Overwrites = {
  members?: Record<string, Access>;
  roles?: Record<string, Access>;
};

const role = (id: string, permissions = 0n, botId?: string) => ({
  id,
  permissions: new PermissionsBitField(permissions),
  tags: botId === undefined ? null : { botId },
});

// Everyone can see channels unless an overwrite says otherwise.
const everyone = role('everyone', ViewChannel);
const roles = new Collection(
  [
    everyone,
    role('admin', Administrator),
    role('bot', 0n, '1'),
    role('member'),
    role('staff'),
  ].map((entry) => [entry.id, entry]),
);

// Members with the roles they have; anyone else has left the server.
const members: Record<string, { bot?: boolean; roles: string[] }> = {
  ann: { roles: [] },
  helper: { bot: true, roles: [] },
  sam: { roles: ['staff'] },
};

const guild = {
  members: {
    fetch: ({ user }: { user: string }) => {
      const member = members[user];

      if (member === undefined) {
        const error = { code: 10_007, message: 'Unknown Member' };
        throw new DiscordAPIError(error, 10_007, 404, 'GET', '', {});
      }

      return Promise.resolve({ id: user, user: { bot: member.bot ?? false } });
    },
  },
  roles: { cache: roles, everyone },
};

const channel = (overwrites: Overwrites = {}) => {
  const entries = [
    ...Object.entries(overwrites.roles ?? {}).map(
      ([id, access]) => [id, access, OverwriteType.Role] as const,
    ),
    ...Object.entries(overwrites.members ?? {}).map(
      ([id, access]) => [id, access, OverwriteType.Member] as const,
    ),
  ];

  return {
    guild,
    isThread: () => false,
    permissionOverwrites: {
      cache: new Collection(
        entries.map(([id, access, type]) => [
          id,
          {
            allow: new PermissionsBitField(
              access === 'allow' ? ViewChannel : 0n,
            ),
            deny: new PermissionsBitField(access === 'deny' ? ViewChannel : 0n),
            id,
            type,
          },
        ]),
      ),
    },
    // Enough for members whose roles have at most one overwrite.
    permissionsFor: ({ id }: { id: string }) => {
      const access =
        overwrites.members?.[id] ??
        members[id]?.roles
          .map((roleId) => overwrites.roles?.[roleId])
          .find((value) => value !== undefined) ??
        overwrites.roles?.['everyone'];

      return new PermissionsBitField(access === 'deny' ? 0n : ViewChannel);
    },
    type: ChannelType.GuildText,
  } as unknown as GuildTextBasedChannel;
};

const thread = (type: ChannelType, parent: GuildTextBasedChannel | null) =>
  ({
    guild,
    isThread: () => true,
    parent,
    type,
  }) as unknown as GuildTextBasedChannel;

const open = channel();
const staffOnly = channel({ roles: { everyone: 'deny', staff: 'allow' } });
const memberOnly = channel({
  roles: { everyone: 'deny', member: 'allow', staff: 'allow' },
});

test('staff channels are private from wider starboards', async () => {
  assert.equal(await isPrivateFrom(staffOnly, open), true);
  assert.equal(await isPrivateFrom(staffOnly, memberOnly), true);
});

test('channels with the same or a wider audience are not private', async () => {
  const withBot = channel({
    roles: { bot: 'allow', everyone: 'deny', staff: 'allow' },
  });

  assert.equal(await isPrivateFrom(open, open), false);
  assert.equal(await isPrivateFrom(memberOnly, memberOnly), false);
  assert.equal(await isPrivateFrom(memberOnly, staffOnly), false);
  assert.equal(await isPrivateFrom(staffOnly, withBot), false);
});

test('channels denied to a role are private unless the starboard is too', async () => {
  const denied = channel({ roles: { member: 'deny' } });

  assert.equal(await isPrivateFrom(denied, open), true);
  assert.equal(await isPrivateFrom(denied, denied), false);
});

test('considers members with several roles', async () => {
  const denied = channel({ roles: { member: 'deny' } });
  const deniedUnlessStaff = channel({
    roles: { member: 'deny', staff: 'allow' },
  });

  // Members with both roles only see the second one.
  assert.equal(await isPrivateFrom(denied, deniedUnlessStaff), true);
  assert.equal(await isPrivateFrom(deniedUnlessStaff, denied), false);
});

test('considers overwrites for single members', async () => {
  const withoutAnn = channel({ members: { ann: 'deny' } });
  const staffAnd = (id: string) =>
    channel({
      members: { [id]: 'allow' },
      roles: { everyone: 'deny', staff: 'allow' },
    });

  assert.equal(await isPrivateFrom(withoutAnn, open), true);
  assert.equal(await isPrivateFrom(withoutAnn, withoutAnn), false);
  assert.equal(await isPrivateFrom(staffOnly, staffAnd('ann')), true);
  // Sam is staff, helpers are bots and the last one left the server.
  assert.equal(await isPrivateFrom(staffOnly, staffAnd('sam')), false);
  assert.equal(await isPrivateFrom(staffOnly, staffAnd('helper')), false);
  assert.equal(await isPrivateFrom(staffOnly, staffAnd('gone')), false);
});

test('threads follow their channel, except private ones', async () => {
  const { PrivateThread, PublicThread } = ChannelType;

  assert.equal(await isPrivateFrom(thread(PublicThread, open), open), false);
  assert.equal(
    await isPrivateFrom(thread(PublicThread, staffOnly), open),
    true,
  );
  assert.equal(await isPrivateFrom(thread(PublicThread, null), open), true);
  assert.equal(await isPrivateFrom(thread(PrivateThread, open), open), true);
});
