import {
  type Client,
  DiscordAPIError,
  Events,
  type Guild,
  type GuildMember,
  type OverwriteData,
  OverwriteType,
  PermissionFlagsBits,
  type PermissionsString,
  RESTJSONErrorCodes,
  type VoiceChannel,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';

import {
  MAX_CHANNEL_NAME_LENGTH,
  TEMPORARY_VOICE_ARRIVAL_TIMEOUT,
  TEMPORARY_VOICE_CHECK_INTERVAL,
  TEMPORARY_VOICE_GRACE_PERIOD,
  TEMPORARY_VOICE_PERMISSIONS,
  TEMPORARY_VOICE_REASON,
} from '@/constants/temporaryVoice.js';
import { db } from '@/db/index.js';
import {
  guildConfig,
  lockdownSessions,
  type TemporaryVoiceChannel,
  temporaryVoiceChannels,
} from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { createLock } from '@/utils/lock.js';
import { startLoop } from '@/utils/loop.js';
import { truncateText } from '@/utils/messages.js';

const withMemberLock = createLock();

// Owners that were just moved to their channel, and until when to wait for them,
// by channel ID. The bot hears that they are in it a little after moving them.
const arrivals = new Map<string, { ownerId: string; until: number }>();

// Joins that are being handled, which a shutdown waits for. Otherwise a channel
// could be made without being saved.
const joins = new Set<Promise<void>>();

// The channel that people join to get their own, if the server has one.
export const getVoiceHubId = (guildId: string) =>
  db
    .select({ hubId: guildConfig.voiceHubChannelId })
    .from(guildConfig)
    .where(eq(guildConfig.guildId, guildId))
    .get()?.hubId ?? undefined;

export const getTemporaryChannel = (channelId: string) =>
  db
    .select()
    .from(temporaryVoiceChannels)
    .where(eq(temporaryVoiceChannels.channelId, channelId))
    .get();

const forget = (channelId: string) => {
  arrivals.delete(channelId);
  db.delete(temporaryVoiceChannels)
    .where(eq(temporaryVoiceChannels.channelId, channelId))
    .run();
};

// Not `channel.members`, which leaves out people who are not cached.
const isEmpty = (guild: Guild, channelId: string) =>
  !guild.voiceStates.cache.some((state) => state.channelId === channelId);

// Deletes a temporary channel. If that fails, the next check tries it again.
const deleteChannel = async (guild: Guild, channelId: string) => {
  // Without the permission, wait until the bot gets it back.
  if (guild.channels.cache.get(channelId)?.manageable === false) return;

  try {
    await guild.channels.delete(channelId, TEMPORARY_VOICE_REASON);
  } catch (error) {
    const isGone =
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownChannel;

    if (!isGone) {
      logger.warn(`Failed to delete voice channel ${channelId}:`, error);
      return;
    }
  }

  forget(channelId);
};

// Deletes a temporary channel if nobody is in it, or on their way to it.
const deleteIfEmpty = async (
  guild: Guild,
  { channelId, ownerId }: TemporaryVoiceChannel,
) => {
  await withMemberLock(`${guild.id}:${ownerId}`, async () => {
    if ((arrivals.get(channelId)?.until ?? 0) > Date.now()) return;

    if (isEmpty(guild, channelId)) await deleteChannel(guild, channelId);
  });
};

// Called when someone enters a voice channel. Once its owner is there, it can be
// deleted as soon as everyone has left.
export const handleVoiceArrival = (channelId: string, memberId: string) => {
  if (arrivals.get(channelId)?.ownerId === memberId) arrivals.delete(channelId);
};

// Called when someone leaves a voice channel.
export const handleVoiceLeave = async (guild: Guild, channelId: string) => {
  const temporary = getTemporaryChannel(channelId);

  if (temporary !== undefined) await deleteIfEmpty(guild, temporary);
};

// Discord refuses permissions that the bot does not have itself, and lets only
// admins set Manage Permissions (called ManageRoles).
const canSet = (bot: GuildMember, name: PermissionsString) =>
  bot.permissions.has(name) &&
  (name !== 'ManageRoles' ||
    bot.permissions.has(PermissionFlagsBits.Administrator));

// What the bot needs to make channels like the hub. That includes everything the
// hub allows or denies someone, as the new channel would differ otherwise.
export const getMissingVoicePermissions = (hub: VoiceChannel) => {
  const { me } = hub.guild.members;

  if (me === null) return [];

  const unsettable = hub.permissionOverwrites.cache
    .map(({ allow, deny }) => [...allow, ...deny])
    .flat()
    .filter((name) => !canSet(me, name))
    .map((name) => (name === 'ManageRoles' ? 'Administrator' : name));

  return [
    ...new Set([
      ...me.permissions.missing(TEMPORARY_VOICE_PERMISSIONS),
      ...hub.permissionsFor(me).missing(TEMPORARY_VOICE_PERMISSIONS),
      // New channels are made in the same category.
      ...(hub.parent?.permissionsFor(me).missing(TEMPORARY_VOICE_PERMISSIONS) ??
        []),
      ...unsettable,
    ]),
  ];
};

// The permissions of the hub, so that the channel is open to the same people,
// plus managing the channel for its owner: that lets them rename it and limit
// its size in Discord itself.
const buildOverwrites = (
  hub: VoiceChannel,
  ownerId: string,
): OverwriteData[] => {
  const overwrites = hub.permissionOverwrites.cache.map(
    ({ allow, deny, id, type }) => ({
      allow: allow.toArray(),
      deny: deny.toArray(),
      id,
      type,
    }),
  );
  const own = overwrites.find(({ id }) => id === ownerId);

  return [
    ...overwrites.filter(({ id }) => id !== ownerId),
    {
      allow: [...(own?.allow ?? []), 'ManageChannels'],
      deny: (own?.deny ?? []).filter((name) => name !== 'ManageChannels'),
      id: ownerId,
      type: OverwriteType.Member,
    },
  ];
};

// The channel this member already has, for when they return to the hub.
const findOwnChannel = (guild: Guild, ownerId: string) => {
  const own = db
    .select()
    .from(temporaryVoiceChannels)
    .where(
      and(
        eq(temporaryVoiceChannels.guildId, guild.id),
        eq(temporaryVoiceChannels.ownerId, ownerId),
      ),
    )
    .all()
    .find(({ channelId }) => guild.channels.cache.has(channelId));

  return own?.channelId;
};

const createChannel = async (hub: VoiceChannel, member: GuildMember) => {
  const { guild } = hub;
  const missing = getMissingVoicePermissions(hub);

  if (missing.length > 0) {
    throw new Error(`Missing permissions: ${missing.join(', ')}`);
  }

  const channel = await hub.clone({
    name: truncateText(
      `${member.displayName}'s channel`,
      MAX_CHANNEL_NAME_LENGTH,
    ),
    permissionOverwrites: buildOverwrites(hub, member.id),
    reason: TEMPORARY_VOICE_REASON,
  });

  try {
    db.insert(temporaryVoiceChannels)
      .values({ channelId: channel.id, guildId: guild.id, ownerId: member.id })
      .run();
  } catch (error) {
    // Nothing would delete it later.
    await deleteChannel(guild, channel.id);
    throw error;
  }

  return channel.id;
};

const isLockedDown = (guildId: string) =>
  db
    .select({ guildId: lockdownSessions.guildId })
    .from(lockdownSessions)
    .where(eq(lockdownSessions.guildId, guildId))
    .get() !== undefined;

const canEnter = (member: GuildMember, channelId: string) =>
  member.guild.channels.cache
    .get(channelId)
    ?.permissionsFor(member)
    .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]) ===
  true;

const moveToOwnChannel = async (hub: VoiceChannel, member: GuildMember) => {
  const { guild } = hub;
  const isInHub = () =>
    guild.voiceStates.cache.get(member.id)?.channelId === hub.id;

  // They may have left while an earlier visit was being handled.
  if (!isInHub()) return;

  const ownChannelId = findOwnChannel(guild, member.id);

  // The hub's permissions are not its own during a lockdown, and the new channel
  // would keep them afterwards.
  if (ownChannelId === undefined && isLockedDown(guild.id)) return;

  // For example, a moderator locked them out of their channel.
  if (ownChannelId !== undefined && !canEnter(member, ownChannelId)) return;

  const channelId = ownChannelId ?? (await createChannel(hub, member));

  if (isInHub()) {
    arrivals.set(channelId, {
      ownerId: member.id,
      until: Date.now() + TEMPORARY_VOICE_ARRIVAL_TIMEOUT,
    });

    try {
      await guild.members.edit(member.id, {
        channel: channelId,
        reason: TEMPORARY_VOICE_REASON,
      });

      return;
    } catch (error) {
      logger.warn(`Failed to move ${member.id} to ${channelId}:`, error);

      // They may have been moved if Discord did not answer, so leave it to the
      // next check.
      if (!(error instanceof DiscordAPIError)) return;

      arrivals.delete(channelId);
    }
  }

  // They left before they could be moved.
  if (isEmpty(guild, channelId)) await deleteChannel(guild, channelId);
};

// Gives someone who joined the hub their own channel, and moves them there.
export const handleHubJoin = async (hub: VoiceChannel, member: GuildMember) => {
  const join = withMemberLock(`${hub.guild.id}:${member.id}`, async () =>
    moveToOwnChannel(hub, member),
  );
  joins.add(join);

  try {
    await join;
  } finally {
    joins.delete(join);
  }
};

// Deletes channels that were left while the bot was offline, or that could not
// be deleted before, and forgets the ones that someone else deleted.
const cleanUp = async (client: Client) => {
  const channels = db.select().from(temporaryVoiceChannels).all();

  for (const channel of channels) {
    const { channelId, createdAt, guildId } = channel;
    const guild = client.guilds.cache.get(guildId);

    // The bot was removed from the server, or the server is having an outage.
    if (guild?.available !== true) continue;

    if (!guild.channels.cache.has(channelId)) {
      forget(channelId);
    } else if (
      Date.now() - createdAt.getTime() >
      TEMPORARY_VOICE_GRACE_PERIOD
    ) {
      await deleteIfEmpty(guild, channel);
    }
  }
};

export const startTemporaryVoiceCleanup = (client: Client) => {
  const stop = startLoop(
    async () => cleanUp(client),
    TEMPORARY_VOICE_CHECK_INTERVAL,
    'Failed to clean up temporary voice channels:',
  );

  return async () => {
    // No channels are made from now on, other than the ones in progress.
    client.removeAllListeners(Events.VoiceStateUpdate);

    await Promise.allSettled([stop(), ...joins]);
  };
};
