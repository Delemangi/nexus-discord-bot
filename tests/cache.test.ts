import {
  Client,
  type GuildMember,
  type User,
  type VoiceState,
} from 'discord.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeCache, sweepers } from '@/utils/cache.js';

test('forgets other users and members, but never the bot itself', async () => {
  // Also checks that discord.js accepts the options.
  const client = new Client({
    intents: [],
    makeCache,
    shards: 'auto',
    sweepers,
  });
  const bot = { client: { user: { id: 'bot' } }, id: 'bot' };
  const other = { ...bot, id: 'u' };

  const isUserSwept = sweepers.users?.filter();
  const isMemberSwept = sweepers.guildMembers?.filter();

  assert.equal(
    isUserSwept?.(bot as unknown as User, 'bot', {} as never),
    false,
  );
  assert.equal(isUserSwept(other as unknown as User, 'u', {} as never), true);
  assert.equal(
    isMemberSwept?.(bot as unknown as GuildMember, 'bot', {} as never),
    false,
  );
  assert.equal(
    isMemberSwept(other as unknown as GuildMember, 'u', {} as never),
    true,
  );

  await client.destroy();
});

test('forgets who was in a voice channel, but not who still is', () => {
  const isSwept = sweepers.voiceStates?.filter();
  const check = (channelId: null | string) =>
    isSwept?.({ channelId } as unknown as VoiceState, 'u', {} as never);

  assert.equal(check(null), true);
  assert.equal(check('voice'), false);
});
