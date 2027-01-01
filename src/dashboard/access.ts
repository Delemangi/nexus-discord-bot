import {
  type Client,
  DiscordAPIError,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
} from 'discord.js';

export type Access = { guild: Guild; member: GuildMember };

// The server, if the bot is in it and the person can manage it right now.
// Never from the cache, as roles may have changed since.
export const getAccess = async (
  client: Client,
  guildId: string,
  userId: string,
): Promise<Access | undefined> => {
  const guild = client.guilds.cache.get(guildId);

  if (guild?.available !== true) return undefined;

  try {
    const member = await guild.members.fetch({ force: true, user: userId });

    // Like in Discord, where a timeout takes away the permissions of everyone
    // but administrators.
    const canManage =
      member.permissions.has(PermissionFlagsBits.Administrator) ||
      (member.permissions.has(PermissionFlagsBits.ManageGuild) &&
        !member.isCommunicationDisabled());

    return canManage ? { guild, member } : undefined;
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownMember
    ) {
      return undefined;
    }

    throw error;
  }
};

const collator = new Intl.Collator('en', { numeric: true });

export type ChannelChoice = { id: string; name: string };

const describeChannel = (channel: GuildBasedChannel) => {
  const name = channel.isVoiceBased()
    ? `🔊 ${channel.name}`
    : `#${channel.name}`;

  return channel.parent === null ? name : `${name} (${channel.parent.name})`;
};

// The channels of these types that the person can see. Like in Discord, the
// names of others are not for them.
export const getVisibleChannels = (
  { guild, member }: Access,
  types: ReadonlyArray<GuildBasedChannel['type']>,
): ChannelChoice[] =>
  guild.channels.cache
    .filter(
      (channel) =>
        types.includes(channel.type) &&
        channel.permissionsFor(member).has(PermissionFlagsBits.ViewChannel),
    )
    .map((channel) => ({ id: channel.id, name: describeChannel(channel) }))
    .toSorted((a, b) => collator.compare(a.name, b.name));
