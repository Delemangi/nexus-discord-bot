import {
  type GuildMember,
  Options,
  type SweeperOptions,
  type User,
  type VoiceState,
} from 'discord.js';

const HOUR = 60 * 60;

// The bot needs its own user and member, for example to check permissions.
const isNotSelf = ({ client, id }: GuildMember | User) => id !== client.user.id;

// People stay cached after they leave voice channels otherwise.
const isDisconnected = ({ channelId }: VoiceState) => channelId === null;

// Messages, users and members are fetched when needed, so few are kept: with
// the defaults, memory use grows with every active channel and person.
export const makeCache = Options.cacheWithLimits({
  ...Options.DefaultMakeCacheSettings,
  MessageManager: 25,
});

// In seconds.
export const sweepers: SweeperOptions = {
  ...Options.DefaultSweeperSettings,
  guildMembers: { filter: () => isNotSelf, interval: HOUR },
  messages: { interval: HOUR / 4, lifetime: HOUR },
  users: { filter: () => isNotSelf, interval: HOUR },
  voiceStates: { filter: () => isDisconnected, interval: HOUR },
};
