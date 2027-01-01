import type { AddressInfo } from 'node:net';

import {
  ChannelType,
  type Client,
  Collection,
  DiscordAPIError,
  PermissionsBitField,
  type PermissionsString,
} from 'discord.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, beforeEach, mock, test } from 'node:test';

import { startDashboard } from '@/dashboard/server.js';
import { db } from '@/db/index.js';
import { guildConfig, starboardIgnoredChannels } from '@/db/schema.js';
import {
  getIgnoredChannelIds,
  getSettings,
  ignoreChannels,
  saveSettings,
} from '@/services/guildSettings.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

type Init = NonNullable<Parameters<typeof fetch>[1]>;

const URL_BASE = 'https://dashboard.test';
const GUILD = '100000000000000001';
const MANAGER = '200000000000000001';
const MEMBER = '200000000000000002';
const STARS = '300000000000000001';
const SECRET = '300000000000000002';
const VOICE = '300000000000000003';

const LOG_IN = /Log in with Discord/u;
const SAFE_COOKIE = /HttpOnly; Secure; SameSite=Lax/u;
const ALERT = /role="alert"/u;
const STRICT_POLICY = /default-src 'none'/u;

const { fetch: realFetch } = globalThis;
const bot = { permissions: new PermissionsBitField(['Administrator']) };
// What people may do in the server, which can change while they are logged in.
const members = new Map<string, PermissionsString[]>();

const makeChannel = (id: string, name: string, type: ChannelType) => ({
  guild: undefined as unknown,
  id,
  isVoiceBased: () => type === ChannelType.GuildVoice,
  name,
  parent: null,
  permissionOverwrites: { cache: new Collection() },
  permissionsFor: (member: unknown) =>
    new PermissionsBitField(
      member !== bot && id === SECRET ? [] : ['Administrator'],
    ),
  type,
});

const channels = new Collection(
  [
    makeChannel(STARS, '<b>stars</b>', ChannelType.GuildText),
    makeChannel(SECRET, 'staff-only', ChannelType.GuildText),
    makeChannel(VOICE, 'Lounge', ChannelType.GuildVoice),
  ].map((channel) => [channel.id, channel]),
);

const guild = {
  available: true,
  channels: { cache: channels },
  emojis: { cache: new Collection() },
  id: GUILD,
  members: {
    fetch: ({ user }: { user: string }) => {
      const permissions = members.get(user);

      if (permissions === undefined) {
        throw new DiscordAPIError(
          { code: 10_007, message: 'Unknown Member' },
          10_007,
          404,
          'GET',
          '',
          {},
        );
      }

      return { id: user, permissions: new PermissionsBitField(permissions) };
    },
    me: bot,
  },
  name: 'Tom & "Jerry" <script>',
};

for (const channel of channels.values()) channel.guild = guild;

const client = {
  application: { id: '400000000000000001' },
  guilds: { cache: new Collection([[GUILD, guild]]) },
  isReady: () => true,
} as unknown as Client<true>;

/* eslint-disable camelcase -- the names that Discord uses */
// Discord's side of a login, where the code is the ID of who logs in.
const answerAsDiscord = (url: string, init?: Init) => {
  if (url.endsWith('/oauth2/token')) {
    const code = (init?.body as URLSearchParams).get('code') ?? '';
    return Response.json({ access_token: code });
  }

  const id = new Headers(init?.headers).get('Authorization')?.slice(7) ?? '';

  return Response.json(
    url.endsWith('/guilds')
      ? [{ id: GUILD, permissions: id === MANAGER ? '32' : '0' }]
      : { global_name: '<i>Tom</i>', id, username: 'tom' },
  );
};
/* eslint-enable camelcase -- see above */

mock.method(globalThis, 'fetch', (url: string, init?: Init) =>
  Promise.resolve(answerAsDiscord(url, init)),
);

const { server, stop } = startDashboard(client, {
  clientSecret: 'secret',
  port: 0,
  url: URL_BASE,
});
await once(server, 'listening');
const { port } = server.address() as AddressInfo;

const send = async (path: string, init: Init = {}) => {
  const response = await realFetch(`http://localhost:${port}${path}`, {
    redirect: 'manual',
    ...init,
  });

  return {
    cookies: response.headers.getSetCookie(),
    headers: response.headers,
    location: response.headers.get('location') ?? '',
    status: response.status,
    text: await response.text(),
  };
};

const open = async (path: string, cookie: string) =>
  send(path, { headers: { Cookie: cookie } });

const post = async (
  path: string,
  cookie: string,
  fields: Array<[string, string]>,
) =>
  send(path, {
    body: new URLSearchParams(fields),
    headers: { Cookie: cookie, Origin: URL_BASE },
    method: 'POST',
  });

const getCookie = (cookies: string[], name: string) => {
  const cookie = cookies.find((text) => text.startsWith(`${name}=`)) ?? '';

  return cookie.slice(0, Math.max(cookie.indexOf(';'), 0));
};

const logIn = async (userId: string) => {
  const login = await send('/login');
  const state = new URL(login.location).searchParams.get('state') ?? '';
  const callback = await open(
    `/callback?code=${userId}&state=${state}`,
    getCookie(login.cookies, '__Host-login'),
  );

  assert.equal(callback.status, 303);

  return getCookie(callback.cookies, '__Host-session');
};

after(async () => {
  mock.restoreAll();
  await stop();
});

beforeEach(() => {
  db.delete(guildConfig).run();
  db.delete(starboardIgnoredChannels).run();
  members.clear();
  members.set(MANAGER, ['ManageGuild']);
  members.set(MEMBER, ['ViewChannel']);
});

test('logs in only with the state that the browser was given', async () => {
  const login = await send('/login');
  const cookie = getCookie(login.cookies, '__Host-login');

  for (const [query, sent] of [
    [`code=${MANAGER}&state=wrong`, cookie],
    [`code=${MANAGER}&state=`, ''],
    ['error=access_denied', cookie],
  ] as const) {
    const response = await open(`/callback?${query}`, sent);

    assert.equal(response.status, 400);
    assert.deepEqual(response.cookies, []);
  }

  assert.match(login.cookies.join(','), SAFE_COOKIE);
});

test('asks visitors to log in', async () => {
  const page = await send(`/servers/${GUILD}`);
  const home = await send('/');

  assert.equal(page.location, '/login');
  assert.match(home.text, LOG_IN);
});

test('lists the servers that someone can manage, and escapes names', async () => {
  const cookie = await logIn(MANAGER);
  const list = await open('/', cookie);
  const page = await open(`/servers/${GUILD}`, cookie);

  assert.ok(list.text.includes(`/servers/${GUILD}`));
  assert.equal(page.status, 200);
  for (const text of ['<script>', '<b>', '<i>', 'staff-only']) {
    assert.ok(!`${list.text}${page.text}`.includes(text), text);
  }
  assert.match(
    page.headers.get('content-security-policy') ?? '',
    STRICT_POLICY,
  );
});

test('refuses people who cannot manage the server', async () => {
  const member = await logIn(MEMBER);
  const manager = await logIn(MANAGER);
  const path = `/servers/${GUILD}`;
  const save = async (cookie: string) => {
    const { status } = await post(`${path}/modlog`, cookie, [
      ['channel', STARS],
    ]);

    return status;
  };
  const list = await open('/', member);
  const page = await open(path, member);

  assert.ok(!list.text.includes(path));
  assert.equal(page.status, 404);
  assert.equal(await save(member), 404);

  // Their role is taken away, and then they leave, while logged in.
  members.set(MANAGER, []);
  assert.equal(await save(manager), 404);
  members.delete(MANAGER);
  assert.equal(await save(manager), 404);
  assert.equal(getSettings(GUILD), undefined);
});

test('refuses forms from other sites', async () => {
  const cookie = await logIn(MANAGER);

  for (const from of ['https://evil.test', 'null']) {
    const { status } = await send(`/servers/${GUILD}/modlog`, {
      body: new URLSearchParams({ channel: STARS }),
      headers: { Cookie: cookie, Origin: from },
      method: 'POST',
    });

    assert.equal(status, 403);
  }
  assert.equal(getSettings(GUILD), undefined);
});

test('saves settings', async () => {
  const cookie = await logIn(MANAGER);
  ignoreChannels(GUILD, [SECRET, '300000000000000009']);

  const starboard = await post(`/servers/${GUILD}/starboard`, cookie, [
    ['channel', STARS],
    ['emoji', '🔥'],
    ['threshold', '5'],
    ['ignored', VOICE],
  ]);
  await post(`/servers/${GUILD}/modlog`, cookie, [['channel', STARS]]);
  await post(`/servers/${GUILD}/voice`, cookie, [['channel', VOICE]]);

  assert.equal(starboard.status, 303);
  const settings = getSettings(GUILD);
  assert.equal(settings?.starboardChannelId, STARS);
  assert.equal(settings.starboardEmoji, '🔥');
  assert.equal(settings.starboardThreshold, 5);
  assert.equal(settings.modlogChannelId, STARS);
  assert.equal(settings.voiceHubChannelId, VOICE);
  // The channel they cannot see stays ignored; the deleted one is forgotten.
  assert.deepEqual(
    new Set(getIgnoredChannelIds(GUILD)),
    new Set([SECRET, VOICE]),
  );

  await post(`/servers/${GUILD}/modlog`, cookie, [['channel', '']]);
  assert.equal(getSettings(GUILD)?.modlogChannelId, null);
});

test('refuses wrong settings, and saves none of them', async () => {
  const cookie = await logIn(MANAGER);
  const valid = { channel: STARS, emoji: '', threshold: '3' };

  for (const change of [
    { channel: SECRET },
    { channel: VOICE },
    { channel: 'nonsense' },
    { emoji: 'nonsense' },
    { emoji: '<:other:500000000000000001>' },
    { threshold: '0' },
    { threshold: '2.5' },
    { threshold: '' },
  ]) {
    const response = await post(
      `/servers/${GUILD}/starboard`,
      cookie,
      Object.entries({ ...valid, ...change }),
    );
    assert.equal(response.status, 422, JSON.stringify(change));
    assert.match(response.text, ALERT);
  }
  assert.equal(getSettings(GUILD), undefined);
});

test('keeps a channel that the visitor cannot see', async () => {
  const cookie = await logIn(MANAGER);
  saveSettings(GUILD, { starboardChannelId: SECRET });

  const response = await post(`/servers/${GUILD}/starboard`, cookie, [
    ['channel', SECRET],
    ['threshold', '4'],
  ]);

  assert.equal(response.status, 303);
  assert.equal(getSettings(GUILD)?.starboardThreshold, 4);
  assert.equal(getSettings(GUILD)?.starboardChannelId, SECRET);
});

test('logs out, and refuses large forms', async () => {
  const cookie = await logIn(MANAGER);
  const path = `/servers/${GUILD}`;
  const large = await post(`${path}/modlog`, cookie, [
    ['channel', 'a'.repeat(70_000)],
  ]);
  await post('/logout', cookie, []);
  const page = await open(path, cookie);

  assert.equal(large.status, 413);
  assert.equal(page.location, '/login');
});

test('limits how many pages someone can load', async () => {
  const cookie = await logIn(MANAGER);
  const responses = await Promise.all(
    Array.from({ length: 61 }, async () => open(`/servers/${GUILD}`, cookie)),
  );

  assert.equal(responses.filter(({ status }) => status === 429).length, 1);
});
