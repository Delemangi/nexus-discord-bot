import {
  type Guild,
  type NonThreadGuildBasedChannel,
  type OverwriteData,
  OverwriteType,
  type PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';

import type { LockdownOverwrite, NewLockdownOverwrite } from '@/db/schema.js';
import type {
  AllowedLockdownChannelType,
  LockdownChannelPlan,
  LockdownType,
} from '@/types/lockdown.js';

import { LOCKDOWN_PERMISSIONS } from '@/constants/lockdown.js';

export const lockdownReason = ({
  reason,
  type,
  userId,
  username,
}: {
  reason?: string;
  type: 'activation' | 'deactivation';
  userId: string;
  username: string;
}) => {
  const reasonText =
    reason === undefined ? 'no reason provided' : `reason: ${reason}`;

  return `Lockdown ${type} by ${username} (${userId}) ${reasonText}`;
};

// A saved overwrite with no permissions marks one that did not exist before the
// lockdown; restoring it means removing the overwrite.
export const isEmptySavedOverwrite = ({
  allow,
  deny,
}: {
  allow: string;
  deny: string;
}) => allow === '0' && deny === '0';

type LockdownChannel = NonThreadGuildBasedChannel & {
  type: AllowedLockdownChannelType;
};

const toOverwriteRow = ({
  allow = 0n,
  channel,
  deny = 0n,
  overwriteId,
  overwriteType,
}: {
  allow?: bigint | undefined;
  channel: LockdownChannel;
  deny?: bigint | undefined;
  overwriteId: string;
  overwriteType: OverwriteType;
}): NewLockdownOverwrite => ({
  allow: allow.toString(),
  channelId: channel.id,
  deny: deny.toString(),
  guildId: channel.guildId,
  overwriteId,
  overwriteType,
});

// Excluded roles keep every locked permission they had before, even when the
// permission came from @everyone and not from an overwrite of their own, so
// the @everyone deny does not lock them out. Their original overwrite (or its
// absence) is saved so it can be restored.
const planExcludedRoles = ({
  channel,
  excludedRoles,
  guild,
  toDeny,
}: {
  channel: LockdownChannel;
  excludedRoles: Set<string>;
  guild: Guild;
  toDeny: Array<keyof typeof PermissionFlagsBits>;
}) => {
  const overwriteRows: NewLockdownOverwrite[] = [];
  const newOverwrites: OverwriteData[] = [];

  for (const roleId of excludedRoles) {
    if (roleId === guild.roles.everyone.id) continue;

    const existing = channel.permissionOverwrites.cache.get(roleId);
    const before = guild.roles.cache.has(roleId)
      ? channel.permissionsFor(roleId)
      : null;
    const kept = toDeny.filter(
      (permission) => before?.has(permission, false) === true,
    );

    if (kept.length === 0) {
      // Nothing to keep: leave the role's overwrite, if any, as it is.
      if (existing !== undefined) {
        newOverwrites.push({
          allow: existing.allow,
          deny: existing.deny,
          id: roleId,
          type: existing.type,
        });
      }

      continue;
    }

    overwriteRows.push(
      toOverwriteRow({
        allow: existing?.allow.bitfield,
        channel,
        deny: existing?.deny.bitfield,
        overwriteId: roleId,
        overwriteType: OverwriteType.Role,
      }),
    );

    newOverwrites.push({
      allow: new PermissionsBitField(existing?.allow.bitfield).add(kept),
      deny: new PermissionsBitField(existing?.deny.bitfield).remove(kept),
      id: roleId,
      type: OverwriteType.Role,
    });
  }

  return { newOverwrites, overwriteRows };
};

export const buildLockdownChannelPlan = ({
  channel,
  excludedRoles,
  guild,
  lockdownType,
}: {
  channel: LockdownChannel;
  excludedRoles: Set<string>;
  guild: Guild;
  lockdownType: LockdownType;
}): LockdownChannelPlan => {
  const everyoneId = guild.roles.everyone.id;
  const permissions = Object.entries(
    LOCKDOWN_PERMISSIONS[lockdownType][channel.type],
  ) as Array<[keyof typeof PermissionFlagsBits, boolean | null]>;

  const toAllow = permissions.filter(([, v]) => v === true).map(([k]) => k);
  const toDeny = permissions.filter(([, v]) => v === false).map(([k]) => k);
  const toNeutral = permissions.filter(([, v]) => v === null).map(([k]) => k);

  const excluded = planExcludedRoles({ channel, excludedRoles, guild, toDeny });
  const overwriteRows: NewLockdownOverwrite[] = [...excluded.overwriteRows];
  const newOverwrites: OverwriteData[] = [...excluded.newOverwrites];

  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    // Excluded roles are handled above.
    if (excludedRoles.has(overwrite.id) && overwrite.id !== everyoneId) {
      continue;
    }

    overwriteRows.push(
      toOverwriteRow({
        allow: overwrite.allow.bitfield,
        channel,
        deny: overwrite.deny.bitfield,
        overwriteId: overwrite.id,
        overwriteType: overwrite.type,
      }),
    );

    const allow = new PermissionsBitField(overwrite.allow.bitfield);
    const deny = new PermissionsBitField(overwrite.deny.bitfield);

    if (overwrite.id === everyoneId) {
      allow.add(toAllow);
      allow.remove(toNeutral);
      deny.remove(toAllow);
      deny.add(toDeny);
    } else {
      allow.remove(permissions.map(([k]) => k));
    }

    newOverwrites.push({ allow, deny, id: overwrite.id, type: overwrite.type });
  }

  if (!channel.permissionOverwrites.cache.has(everyoneId)) {
    overwriteRows.push(
      toOverwriteRow({
        channel,
        overwriteId: everyoneId,
        overwriteType: OverwriteType.Role,
      }),
    );

    newOverwrites.push({
      allow: new PermissionsBitField().add(toAllow),
      deny: new PermissionsBitField().add(toDeny),
      id: everyoneId,
      type: OverwriteType.Role,
    });
  }

  return { channel, newOverwrites, overwriteRows };
};

// The overwrites a channel gets back when a lockdown ends. Overwrites the
// lockdown did not save (such as ones added while it was active) are kept;
// saved ones are restored, and saved empty ones mark overwrites that did not
// exist before and are removed.
export const buildRestoredOverwrites = (
  current: Iterable<{
    allow: Readonly<PermissionsBitField>;
    deny: Readonly<PermissionsBitField>;
    id: string;
    type: OverwriteType;
  }>,
  saved: LockdownOverwrite[],
): OverwriteData[] => {
  const savedIds = new Set(saved.map((overwrite) => overwrite.overwriteId));

  return [
    ...Array.from(current)
      .filter((overwrite) => !savedIds.has(overwrite.id))
      .map(({ allow, deny, id, type }) => ({ allow, deny, id, type })),
    ...saved
      .filter((overwrite) => !isEmptySavedOverwrite(overwrite))
      .map((overwrite) => ({
        allow: BigInt(overwrite.allow),
        deny: BigInt(overwrite.deny),
        id: overwrite.overwriteId,
        type: overwrite.overwriteType,
      })),
  ];
};
