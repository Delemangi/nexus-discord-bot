import {
  ChannelType,
  Collection,
  type Guild,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { LOCKDOWN_PERMISSIONS, LOCKDOWN_TYPE } from '@/constants/lockdown.js';
import {
  buildLockdownChannelPlan,
  buildRestoredOverwrites,
} from '@/utils/lockdown.js';

const P = PermissionFlagsBits;

// Combines permission flags without bitwise operators.
const bits = (...flags: bigint[]) => PermissionsBitField.resolve(flags);

const overwrite = (id: string, type: OverwriteType, allow: bigint) => ({
  allow: new PermissionsBitField(allow),
  deny: new PermissionsBitField(),
  id,
  type,
});

const EVERYONE_BASE = bits(
  P.ViewChannel,
  P.SendMessages,
  P.SendMessagesInThreads,
  P.CreatePublicThreads,
);

// A text channel where `mod` (excluded) and `other` have role overwrites,
// `user` has a member overwrite, and @everyone has none. `staff` (excluded)
// can send through @everyone; `private` (excluded) cannot send here.
const setup = () => {
  const cache = new Collection([
    ['mod', overwrite('mod', OverwriteType.Role, P.ViewChannel)],
    ['other', overwrite('other', OverwriteType.Role, P.SendMessages)],
    ['user', overwrite('user', OverwriteType.Member, P.SendMessages)],
  ]);
  const guild = {
    id: 'g',
    roles: {
      cache: new Collection(
        ['g', 'mod', 'other', 'staff', 'private'].map((id) => [id, {}]),
      ),
      everyone: { id: 'g' },
    },
  };
  const channel = {
    guildId: 'g',
    id: 'c',
    permissionOverwrites: { cache },
    permissionsFor: (id: string) =>
      new PermissionsBitField(id === 'private' ? P.ViewChannel : EVERYONE_BASE),
    type: ChannelType.GuildText,
  };

  return buildLockdownChannelPlan({
    channel: channel as never,
    excludedRoles: new Set(['deleted-role', 'mod', 'private', 'staff']),
    guild: guild as unknown as Guild,
    lockdownType: LOCKDOWN_TYPE.ReadOnly,
  });
};

const permissionsOf = (
  overwrites: Array<{ allow?: unknown; deny?: unknown; id: unknown }>,
  id: string,
) => {
  const found = overwrites.find((o) => o.id === id);

  return found === undefined
    ? undefined
    : {
        allow: new PermissionsBitField(found.allow as bigint).bitfield,
        deny: new PermissionsBitField(found.deny as bigint).bitfield,
      };
};

const LOCKED = bits(
  P.SendMessages,
  P.SendMessagesInThreads,
  P.CreatePublicThreads,
  P.CreatePrivateThreads,
);

describe('buildLockdownChannelPlan', () => {
  test('denies @everyone the locked permissions', () => {
    assert.deepEqual(permissionsOf(setup().newOverwrites, 'g'), {
      allow: 0n,
      deny: LOCKED,
    });
  });

  test('lets excluded roles keep only what they had', () => {
    const { newOverwrites } = setup();
    const kept = bits(
      P.SendMessages,
      P.SendMessagesInThreads,
      P.CreatePublicThreads,
    );

    assert.deepEqual(permissionsOf(newOverwrites, 'staff'), {
      allow: kept,
      deny: 0n,
    });
    assert.deepEqual(permissionsOf(newOverwrites, 'mod'), {
      allow: bits(P.ViewChannel, kept),
      deny: 0n,
    });
    assert.equal(permissionsOf(newOverwrites, 'private'), undefined);
    assert.equal(permissionsOf(newOverwrites, 'deleted-role'), undefined);
  });

  test('removes locked permissions from other overwrites', () => {
    const { newOverwrites } = setup();

    assert.deepEqual(permissionsOf(newOverwrites, 'other'), {
      allow: 0n,
      deny: 0n,
    });
    assert.deepEqual(permissionsOf(newOverwrites, 'user'), {
      allow: 0n,
      deny: 0n,
    });
  });

  test('saves the original state of every changed overwrite', () => {
    const saved = Object.fromEntries(
      setup().overwriteRows.map((row) => [
        row.overwriteId,
        [row.allow, row.deny],
      ]),
    );

    assert.deepEqual(saved, {
      g: ['0', '0'],
      mod: [P.ViewChannel.toString(), '0'],
      other: [P.SendMessages.toString(), '0'],
      staff: ['0', '0'],
      user: [P.SendMessages.toString(), '0'],
    });
  });
});

describe('buildRestoredOverwrites', () => {
  test('restores saved overwrites and keeps ones added during the lockdown', () => {
    const plan = setup();
    const current = plan.newOverwrites.map(({ allow, deny, id, type }) => ({
      allow: new PermissionsBitField(allow as bigint),
      deny: new PermissionsBitField(deny as bigint),
      id: id as string,
      type: type ?? OverwriteType.Role,
    }));

    current.push(overwrite('added', OverwriteType.Role, P.AttachFiles));

    const restored = buildRestoredOverwrites(current, plan.overwriteRows);

    assert.deepEqual(
      new Set(restored.map((o) => String(o.id))),
      new Set(['added', 'mod', 'other', 'user']),
    );
    assert.deepEqual(permissionsOf(restored, 'mod'), {
      allow: P.ViewChannel,
      deny: 0n,
    });
    assert.deepEqual(permissionsOf(restored, 'added'), {
      allow: P.AttachFiles,
      deny: 0n,
    });
  });
});

test('read-only lockdowns cover the text chat of voice channels', () => {
  const permissions = LOCKDOWN_PERMISSIONS[LOCKDOWN_TYPE.ReadOnly];

  assert.equal(permissions[ChannelType.GuildVoice].SendMessages, false);
  assert.equal(permissions[ChannelType.GuildStageVoice].SendMessages, false);
});
