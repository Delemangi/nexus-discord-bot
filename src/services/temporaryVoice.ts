import {
  type Client,
  DiscordAPIError,
  type Guild,
  type GuildMember,
  type OverwriteData,
  OverwriteType,
  PermissionFlagsBits,
  type PermissionsBitField,
  type PermissionsString,
  RESTJSONErrorCodes,
  type VoiceChannel,
} from 'discord.js';
import { and, eq } from 'drizzle-orm';

import {
  MAX_CHANNEL_NAME_LENGTH,
  TEMPORARY_VOICE_CHECK_INTERVAL,
  TEMPORARY_VOICE_GRACE_PERIOD,
  TEMPORARY_VOICE_REASON,
} from '@/constants/temporaryVoice.js';
import { db } from '@/db/index.js';
import {
  guildConfig,
  type TemporaryVoiceChannel,
  temporaryVoiceChannels,
} from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { isTemporaryError } from '@/utils/errors.js';
import { createLock } from '@/utils/lock.js';
import { startLoop } from '@/utils/loop.js';
import { truncateText } from '@/utils/messages.js';

const withMemberLock = createLock();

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
  db.delete(temporaryVoiceChannels)
    .where(eq(temporaryVoiceChannels.channelId, channelId))
    .run();
};

// Not `channel.members`, which leaves out people who are not cached.
const isEmpty = (guild: Guild, channelId: string) =>
  !guild.voiceStates.cache.some((state) => state.channelId === channelId);

// Deletes a temporary channel. If that fails for a temporary reason, it is
// tried again by the next check.
const deleteChannel = async (guild: Guild, channelId: string) => {
  try {
    await guild.channels.delete(channelId, TEMPORARY_VOICE_REASON);
    forget(channelId);
  } catch (error) {
    if (isTemporaryError(error)) {
      logger.warn(`Failed to delete voice channel ${channelId}:`, error);
      return;
    }

    forget(channelId);

    const isGone =
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownChannel;

    if (!isGone) {
      logger.warn(`Not allowed to delete voice channel ${channelId}:`, error);
    }
  }
};

// Deletes a temporary channel if nobody is in it.
const deleteIfEmpty = async (
  guild: Guild,
  { channelId, ownerId }: TemporaryVoiceChannel,
) => {
  // Its owner may be on their way back to it.
  await withMemberLock(`${guild.id}:${ownerId}`, async () => {
    if (isEmpty(guild, channelId)) await deleteChannel(guild, channelId);
  });
};

// Called when someone leaves a voice channel.
export const handleVoiceLeave = async (guild: Guild, channelId: string) => {
  const temporary = getTemporaryChannel(channelId);

  if (temporary !== undefined) await deleteIfEmpty(guild, temporary);
};

// The permissions of the hub, so that the channel is open to the same people,
// plus managing the channel for its owner: that lets them rename it and limit
// its size in Discord itself.
const buildOverwrites = (
  hub: VoiceChannel,
  ownerId: string,
  bot: GuildMember,
): OverwriteData[] => {
  // Discord refuses permissions that the bot does not have itself, and lets only
  // admins set Manage Permissions (called ManageRoles).
  const canSet = (name: PermissionsString) =>
    bot.permissions.has(name) &&
    (name !== 'ManageRoles' ||
      bot.permissions.has(PermissionFlagsBits.Administrator));
  const keepSettable = (permissions: Readonly<PermissionsBitField>) => {
    const names = permissions.toArray();

    return names.filter((name) => canSet(name));
  };
  const overwrites = hub.permissionOverwrites.cache.map(
    ({ allow, deny, id, type }) => ({
      allow: keepSettable(allow),
      deny: keepSettable(deny),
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

const createChannel = async (
  hub: VoiceChannel,
  member: GuildMember,
  bot: GuildMember,
) => {
  const { guild } = hub;
  const channel = await hub.clone({
    name: truncateText(
      `${member.displayName}'s channel`,
      MAX_CHANNEL_NAME_LENGTH,
    ),
    permissionOverwrites: buildOverwrites(hub, member.id, bot),
    reason: TEMPORARY_VOICE_REASON,
  });

  db.insert(temporaryVoiceChannels)
    .values({ channelId: channel.id, guildId: guild.id, ownerId: member.id })
    .run();

  return channel.id;
};

const moveToOwnChannel = async (hub: VoiceChannel, member: GuildMember) => {
  const { guild } = hub;
  const { me } = guild.members;
  const isInHub = () =>
    guild.voiceStates.cache.get(member.id)?.channelId === hub.id;

  // They may have left while an earlier visit was being handled.
  if (me === null || !isInHub()) return;

  const channelId =
    findOwnChannel(guild, member.id) ?? (await createChannel(hub, member, me));

  if (isInHub()) {
    try {
      await guild.members.edit(member.id, {
        channel: channelId,
        reason: TEMPORARY_VOICE_REASON,
      });

      // The bot hears that they are in it a little later.
      return;
    } catch (error) {
      logger.warn(`Failed to move ${member.id} to ${channelId}:`, error);
    }
  }

  // They left before they could be moved.
  if (isEmpty(guild, channelId)) await deleteChannel(guild, channelId);
};

// Gives someone who joined the hub their own channel, and moves them there.
export const handleHubJoin = async (hub: VoiceChannel, member: GuildMember) => {
  await withMemberLock(`${hub.guild.id}:${member.id}`, async () =>
    moveToOwnChannel(hub, member),
  );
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

export const startTemporaryVoiceCleanup = (client: Client) =>
  startLoop(
    async () => cleanUp(client),
    TEMPORARY_VOICE_CHECK_INTERVAL,
    'Failed to clean up temporary voice channels:',
  );
