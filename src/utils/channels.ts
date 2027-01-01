import {
  type BaseInteraction,
  type Channel,
  ChannelType,
  DiscordAPIError,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type NonThreadGuildBasedChannel,
  OverwriteType,
  PermissionFlagsBits,
  type PermissionsBitField,
  RESTJSONErrorCodes,
  type Role,
} from 'discord.js';

import { isTemporaryError } from '@/utils/errors.js';

const {
  Administrator,
  ManageThreads,
  SendMessages,
  SendMessagesInThreads,
  ViewChannel,
} = PermissionFlagsBits;

// Whether a member with exactly these roles, besides @everyone, can see the
// channel. Follows Discord's order: server permissions, then the @everyone
// overwrite, then those of all other roles together, where allowing wins.
const canRolesView = (channel: NonThreadGuildBasedChannel, roles: Role[]) => {
  const { everyone } = channel.guild.roles;
  const overwrites = channel.permissionOverwrites.cache;
  const roleOverwrites = roles
    .filter((role) => role.id !== everyone.id)
    .map((role) => overwrites.get(role.id));

  if (roleOverwrites.some((overwrite) => overwrite?.allow.has(ViewChannel))) {
    return true;
  }

  if (roleOverwrites.some((overwrite) => overwrite?.deny.has(ViewChannel))) {
    return false;
  }

  const everyoneOverwrite = overwrites.get(everyone.id);

  if (everyoneOverwrite?.allow.has(ViewChannel)) return true;
  if (everyoneOverwrite?.deny.has(ViewChannel)) return false;

  return [everyone, ...roles].some((role) => role.permissions.has(ViewChannel));
};

// The member, or null if they are not in the server (any more).
export const fetchMember = async (guild: Guild, userId: string) => {
  try {
    // Cached members may have outdated roles, as the bot is not told about
    // changes to them.
    return await guild.members.fetch({ force: true, user: userId });
  } catch (error) {
    // The member left the server or deleted their account.
    if (
      error instanceof DiscordAPIError &&
      (error.code === RESTJSONErrorCodes.UnknownMember ||
        error.code === RESTJSONErrorCodes.UnknownUser)
    ) {
      return null;
    }

    throw error;
  }
};

// Whether these permissions in a channel are enough to write there.
const allowsWriting = (
  channel: Channel,
  permissions: null | Readonly<PermissionsBitField>,
) => {
  if (permissions?.has(ViewChannel) !== true) return false;

  return channel.isThread()
    ? permissions.has(SendMessagesInThreads) &&
        (channel.locked !== true || permissions.has(ManageThreads))
    : permissions.has(SendMessages);
};

// Whether the user of an interaction may write in the channel it was used in.
// Throws when that cannot be found out right now.
export const canWrite = async ({
  channel: cachedChannel,
  channelId,
  client,
  memberPermissions,
}: Pick<
  BaseInteraction,
  'channel' | 'channelId' | 'client' | 'memberPermissions'
>) => {
  if (channelId === null) return false;

  try {
    // Archived threads are not cached.
    const channel = cachedChannel ?? (await client.channels.fetch(channelId));

    return channel !== null && allowsWriting(channel, memberPermissions);
  } catch (error) {
    if (isTemporaryError(error)) throw error;

    // The bot cannot see the channel, so it could not post there either.
    return false;
  }
};

// Whether a member may write in a channel of their server.
export const canMemberWrite = (channel: Channel, member: GuildMember) =>
  !channel.isDMBased() &&
  allowsWriting(channel, channel.permissionsFor(member));

type GuildChannel = GuildTextBasedChannel | NonThreadGuildBasedChannel;

export const isNsfwChannel = (channel: GuildChannel) =>
  channel.isThread()
    ? (channel.parent?.nsfw ?? false)
    : 'nsfw' in channel && channel.nsfw;

// Threads have the permissions of the channel they are in.
const withoutThread = (channel: GuildChannel) =>
  channel.isThread() ? channel.parent : channel;

// Everything about a role that canRolesView looks at, for these channels.
const getRoleEffect = (role: Role, channels: NonThreadGuildBasedChannel[]) =>
  [
    role.id === channels[0]?.guild.roles.everyone.id,
    role.permissions.has(ViewChannel),
    ...channels.flatMap(({ permissionOverwrites }) => {
      const overwrite = permissionOverwrites.cache.get(role.id);

      return [
        overwrite?.allow.has(ViewChannel) === true,
        overwrite?.deny.has(ViewChannel) === true,
      ];
    }),
  ].join(',');

// Whether someone who can see `target` may not be able to see `source`, so
// that copying a message there would reveal it.
export const isPrivateFrom = async (
  source: GuildChannel,
  target: GuildTextBasedChannel,
) => {
  if (source.type === ChannelType.PrivateThread) return true;

  const channel = withoutThread(source);
  const audience = withoutThread(target);

  if (channel === null || audience === null) return true;

  const { guild } = channel;

  // Administrators see everything, and roles of bots do not say what people
  // can see.
  const allRoles = guild.roles.cache
    .filter(
      (role) =>
        role.tags?.botId === undefined && !role.permissions.has(Administrator),
    )
    .values();
  // Roles that affect both channels in the same way count once, as servers can
  // have hundreds.
  const roles = new Map(
    Array.from(allRoles, (role) => [
      getRoleEffect(role, [channel, audience]),
      role,
    ]),
  )
    .values()
    .toArray();

  // Two roles are enough to find any combination that sees only `audience`:
  // one that shows it and one that hides `channel`.
  const isHiddenFromRoles = roles.some((first, index) =>
    roles
      .slice(index)
      .some(
        (second) =>
          canRolesView(audience, [first, second]) &&
          !canRolesView(channel, [first, second]),
      ),
  );

  if (isHiddenFromRoles) return true;

  // Overwrites for single members that show `audience` or hide `channel`.
  const memberIds = new Set(
    [
      ...audience.permissionOverwrites.cache
        .filter(({ allow }) => allow.has(ViewChannel))
        .values(),
      ...channel.permissionOverwrites.cache
        .filter(({ deny }) => deny.has(ViewChannel))
        .values(),
    ]
      .filter(
        ({ id, type }) =>
          type === OverwriteType.Member && id !== guild.members.me?.id,
      )
      .map(({ id }) => id),
  );

  for (const memberId of memberIds) {
    const member = await fetchMember(guild, memberId);

    if (
      member !== null &&
      !member.user.bot &&
      audience.permissionsFor(member).has(ViewChannel) &&
      !channel.permissionsFor(member).has(ViewChannel)
    ) {
      return true;
    }
  }

  return false;
};
