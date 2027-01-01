import type { AddressInfo } from 'node:net';

import {
  ChannelType,
  type Client,
  Collection,
  DiscordAPIError,
  PermissionsBitField,
  type PermissionsString,
  Status,
} from 'discord.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
const CANONICAL = /rel="canonical"\s+href="https:\/\/dashboard\.test\/"/u;
const STRUCTURED_DATA = /ld\+json">(?<data>[^<]+)<\/script>/u;
const ALERT = /role="alert"/u;
const STRICT_POLICY = /default-src 'none'/u;

const { fetch: realFetch } = globalThis;
const bot = { permissions: new PermissionsBitField(['Administrator']) };
// What people may do in the server, which can change while they are logged in.
const timedOut = new Set<string>();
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

      return {
        id: user,
        isCommunicationDisabled: () => timedOut.has(user),
        permissions: new PermissionsBitField(permissions),
      };
    },
    me: bot,
  },
  name: 'Tom & "Jerry" <script>',
};

for (const channel of channels.values()) channel.guild = guild;

const shards = new Collection([[0, { status: Status.Ready }]]);
const client = {
  application: { id: '400000000000000001' },
  guilds: { cache: new Collection([[GUILD, guild]]) },
  ws: { shards },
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
  const callback = await send(`/callback?code=${userId}&state=${state}`, {
    headers: {
      Cookie: getCookie(login.cookies, '__Host-login'),
      // Each from another address, as logins are limited.
      'X-Forwarded-For': `made up, ${randomUUID()}`,
    },
  });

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
  timedOut.clear();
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

  const logo = await send('/logo.svg');

  assert.equal(page.location, '/login');
  assert.match(home.text, LOG_IN);
  assert.equal(logo.headers.get('content-type'), 'image/svg+xml');
  assert.ok(logo.text.startsWith('<svg'));
});

test('lets search engines show only the home page', async () => {
  const home = await send('/');
  const missing = await send('/missing');
  const servers = await send('/', {
    headers: { cookie: await logIn(MANAGER) },
  });
  const image = await send('/og-image.png');
  const data = STRUCTURED_DATA.exec(home.text)?.groups?.['data'] ?? '';

  assert.ok(!home.text.includes('noindex'));
  assert.match(home.text, CANONICAL);
  assert.ok(home.text.includes(`content="${URL_BASE}/og-image.png"`));
  assert.ok('@graph' in (JSON.parse(data) as object));
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(missing.status, 404);

  for (const { text } of [missing, servers]) {
    assert.ok(text.includes('noindex'));
    assert.ok(!text.includes('canonical'));
  }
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

  // Timeouts take away their permissions, but not those of administrators.
  timedOut.add(MANAGER);
  assert.equal(await save(manager), 404);
  members.set(MANAGER, ['Administrator']);
  assert.equal(await save(manager), 303);
  db.delete(guildConfig).run();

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

test('limits how many pages someone can load, in all their sessions', async () => {
  const visitor = '200000000000000003';
  const first = await logIn(visitor);
  const second = await logIn(visitor);
  const path = `/servers/${GUILD}`;
  const responses = await Promise.all(
    Array.from({ length: 31 }, () => [
      open(path, first),
      open(path, second),
    ]).flat(),
  );

  assert.equal(responses.filter(({ status }) => status === 429).length, 2);
});

test('limits logins from one address, but not those from others', async () => {
  const responses = await Promise.all(
    Array.from({ length: 11 }, async () =>
      send('/callback?code=1&state=x', {
        headers: {
          Cookie: '__Host-login=x',
          'X-Forwarded-For': `${randomUUID()}, 10.1.1.1`,
        },
      }),
    ),
  );

  assert.equal(responses.filter(({ status }) => status === 429).length, 1);
  assert.notEqual(await logIn(MANAGER), '');
});

test('keeps only the newest sessions of someone', async () => {
  const cookies: string[] = [];

  for (let count = 0; count < 6; count += 1) cookies.push(await logIn(MEMBER));

  const oldest = await open('/', cookies.at(0) ?? '');
  const newest = await open('/', cookies.at(-1) ?? '');

  assert.match(oldest.text, LOG_IN);
  assert.doesNotMatch(newest.text, LOG_IN);
});

test('says whether the bot is connected, and survives odd addresses', async () => {
  const connected = await send('/health');
  shards.set(0, { status: Status.Reconnecting });
  const disconnected = await send('/health');
  shards.set(0, { status: Status.Ready });
  const odd = await send('//');

  assert.equal(connected.status, 200);
  assert.equal(disconnected.status, 503);
  assert.equal(odd.status, 404);
});
