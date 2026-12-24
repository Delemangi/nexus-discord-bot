import {
  ChannelType,
  type GuildTextBasedChannel,
  PermissionFlagsBits,
} from 'discord.js';

// Whether people who can see `audience` may not be able to see `channel`, so
// that copying a message there would reveal it. Channels open to @everyone are
// never private, even when some role is denied access to them.
export const isPrivateFrom = (
  channel: GuildTextBasedChannel,
  audience: GuildTextBasedChannel,
) => {
  if (channel.type === ChannelType.PrivateThread) return true;

  const { everyone } = channel.guild.roles;
  const canView = (target: GuildTextBasedChannel, role: typeof everyone) =>
    target.permissionsFor(role).has(PermissionFlagsBits.ViewChannel);

  return (
    !canView(channel, everyone) &&
    channel.guild.roles.cache.some(
      (role) =>
        // Roles of bots do not say what people can see.
        role.tags?.botId === undefined &&
        canView(audience, role) &&
        !canView(channel, role),
    )
  );
};
