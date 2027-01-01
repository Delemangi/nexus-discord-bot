/* eslint-disable camelcase -- the names that Discord uses */
import {
  OAuth2Scopes,
  PermissionFlagsBits,
  PermissionsBitField,
  RouteBases,
  Routes,
} from 'discord.js';

import { DISCORD_TIMEOUT, INVITE_PERMISSIONS } from '@/constants/dashboard.js';

import type { Visitor } from './sessions.js';

export type LoginOptions = {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
};

const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';

const makeUrl = (parameters: Record<string, string>) => {
  const url = new URL(AUTHORIZE_URL);

  for (const [name, value] of Object.entries(parameters)) {
    url.searchParams.set(name, value);
  }

  return url.href;
};

export const getLoginUrl = (
  { clientId, redirectUrl }: LoginOptions,
  state: string,
) =>
  makeUrl({
    client_id: clientId,
    prompt: 'none',
    redirect_uri: redirectUrl,
    response_type: 'code',
    scope: [OAuth2Scopes.Identify, OAuth2Scopes.Guilds].join(' '),
    state,
  });

export const getInviteUrl = (clientId: string) =>
  makeUrl({
    client_id: clientId,
    permissions: String(new PermissionsBitField(INVITE_PERMISSIONS).bitfield),
    scope: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands].join(' '),
  });

// Never mentions the response, which can contain someone's access token.
const request = async (
  route: string,
  init: NonNullable<Parameters<typeof fetch>[1]>,
): Promise<unknown> => {
  const response = await fetch(`${RouteBases.api}${route}`, {
    ...init,
    signal: AbortSignal.timeout(DISCORD_TIMEOUT),
  });

  if (!response.ok) {
    throw new Error(`Discord answered ${response.status} to ${route}`);
  }

  return response.json();
};

// Finds out who logged in. The access token is only used here, and not kept.
export const fetchVisitor = async (
  { clientId, clientSecret, redirectUrl }: LoginOptions,
  code: string,
): Promise<Visitor> => {
  type DiscordUser = {
    global_name: null | string;
    id: string;
    username: string;
  };
  type DiscordGuild = { id: string; permissions: string };
  const token = (await request(Routes.oauth2TokenExchange(), {
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUrl,
    }),
    method: 'POST',
  })) as { access_token: string };
  const headers = { Authorization: `Bearer ${token.access_token}` };
  const [user, guilds] = (await Promise.all([
    request(Routes.user(), { headers }),
    request(Routes.userGuilds(), { headers }),
  ])) as [DiscordUser, DiscordGuild[]];

  return {
    guildIds: guilds
      .filter(({ permissions }) =>
        new PermissionsBitField(BigInt(permissions)).has(
          PermissionFlagsBits.ManageGuild,
        ),
      )
      .map(({ id }) => id),
    id: user.id,
    name: user.global_name ?? user.username,
  };
};
/* eslint-enable camelcase -- see above */
