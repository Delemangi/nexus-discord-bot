import { type Client, Status } from 'discord.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';

import {
  LOGIN_LIFETIME,
  MAX_FORM_SIZE,
  MAX_LOGINS_PER_MINUTE,
  MAX_PAGES_PER_MINUTE,
  MAX_TOTAL_LOGINS_PER_MINUTE,
  MAX_TOTAL_PAGES_PER_MINUTE,
  SESSION_LIFETIME,
} from '@/constants/dashboard.js';
import { logger } from '@/logger/index.js';

import { getAccess } from './access.js';
import { FORMS, type Section, SECTIONS } from './forms.js';
import { APPLE_TOUCH_ICON, OG_IMAGE } from './images.js';
import { createLimiter } from './limiter.js';
import {
  fetchVisitor,
  getInviteUrl,
  getLoginUrl,
  type LoginOptions,
} from './login.js';
import { LOGO } from './logo.js';
import {
  renderHome,
  renderMessage,
  renderPage,
  renderServer,
  renderServers,
  type Result,
} from './pages.js';
import { createSession, deleteSession, getSession } from './sessions.js';
import { STYLE } from './style.js';

type DashboardOptions = {
  clientSecret: string;
  port: number;
  // Where people open the dashboard, such as https://example.com.
  url: string;
};

type Reply = {
  body?: Buffer | string;
  headers?: OutgoingHttpHeaders;
  status: number;
};

// Browsers only accept cookies with this prefix over HTTPS (or on localhost),
// and only from this exact host.
const SESSION_COOKIE = '__Host-session';
const LOGIN_COOKIE = '__Host-login';

const SERVER_PATH =
  /^\/servers\/(?<guildId>\d{17,20})(?:\/(?<section>[a-z]+))?$/u;

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; img-src 'self'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  // Not `no-referrer`, which also hides where forms are sent from.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

const makeCookie = (name: string, value: string, lifetime: number) =>
  `${name}=${value}; Path=/; Max-Age=${lifetime / 1_000}; HttpOnly; Secure; SameSite=Lax`;

const getCookie = (request: IncomingMessage, name: string) =>
  request.headers.cookie
    ?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1);

// The last address is the one that the web server in front of the bot added;
// visitors can make up the others.
const getAddress = ({ headers, socket }: IncomingMessage) => {
  const forwarded = String(headers['x-forwarded-for'] ?? '');
  const address = forwarded.slice(forwarded.lastIndexOf(',') + 1).trim();

  return address === '' ? String(socket.remoteAddress) : address;
};

const isSameText = (a: string, b: string) => {
  const [first, second] = [Buffer.from(a), Buffer.from(b)];

  return first.length === second.length && timingSafeEqual(first, second);
};

const redirect = (location: string, cookies: string[] = []): Reply => ({
  headers: { Location: location, 'Set-Cookie': cookies },
  status: 303,
});

const showMessage = (status: number, title: string, text: string): Reply => ({
  body: renderPage({ content: renderMessage(title, text), title }).text,
  status,
});

const showFile = (body: Buffer | string, type: string): Reply => ({
  body,
  headers: { 'Cache-Control': 'public, max-age=3600', 'Content-Type': type },
  status: 200,
});

const NOT_FOUND = () =>
  showMessage(
    404,
    'Not found',
    'This page does not exist, or you cannot manage this server.',
  );

const TOO_MANY = () =>
  showMessage(429, 'Too many requests', 'Wait a minute and try again.');

// Undefined if the form is too large.
const readForm = async (request: IncomingMessage) => {
  // Checked first, as giving up halfway also loses the connection to answer on.
  if (Number(request.headers['content-length']) > MAX_FORM_SIZE) {
    return undefined;
  }

  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_FORM_SIZE) return undefined;
    chunks.push(chunk);
  }

  return new URLSearchParams(Buffer.concat(chunks).toString());
};

const isSection = (text: string | undefined): text is Section =>
  SECTIONS.some((section) => section === text);

class Dashboard {
  private readonly canAnyoneLoad = createLimiter(MAX_TOTAL_PAGES_PER_MINUTE);

  private readonly canAnyoneLogIn = createLimiter(MAX_TOTAL_LOGINS_PER_MINUTE);

  private readonly canLoad = createLimiter(MAX_PAGES_PER_MINUTE);

  private readonly canLogIn = createLimiter(MAX_LOGINS_PER_MINUTE);

  private readonly inviteUrl: string;

  private readonly login: LoginOptions;

  constructor(
    private readonly client: Client<true>,
    private readonly options: DashboardOptions,
  ) {
    const { id } = client.application;

    this.inviteUrl = getInviteUrl(id);
    this.login = {
      clientId: id,
      clientSecret: options.clientSecret,
      redirectUrl: `${options.url}/callback`,
    };
  }

  async handle(request: IncomingMessage): Promise<Reply> {
    const { method } = request;
    const url = URL.parse(request.url ?? '/', this.options.url);

    if (url === null) return NOT_FOUND();

    if (method === 'POST') {
      // Browsers always say where a form was sent from, so that other sites
      // cannot send one for someone who is logged in here.
      return request.headers.origin === this.options.url
        ? this.handlePost(request, url)
        : showMessage(403, 'Not allowed', 'This form is from another site.');
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return showMessage(405, 'Not allowed', 'This is not supported.');
    }

    switch (url.pathname) {
      case '/':
        return this.showHome(request);
      case '/apple-touch-icon.png':
        return showFile(APPLE_TOUCH_ICON, 'image/png');
      case '/callback':
        return this.finishLogin(request, url);
      case '/health':
        return { body: 'ok', status: this.isConnected() ? 200 : 503 };
      case '/login':
        return this.startLogin();
      case '/logo.svg':
        return showFile(LOGO, 'image/svg+xml');
      case '/og-image.png':
        return showFile(OG_IMAGE, 'image/png');
      case '/style.css':
        return showFile(STYLE, 'text/css; charset=utf-8');
      default:
        return this.showServer(request, url);
    }
  }

  private async finishLogin(
    request: IncomingMessage,
    { searchParams }: URL,
  ): Promise<Reply> {
    const code = searchParams.get('code');
    const state = searchParams.get('state') ?? '';
    const expectedState = getCookie(request, LOGIN_COOKIE);

    // Also when they pressed Cancel at Discord.
    if (
      code === null ||
      expectedState === undefined ||
      !isSameText(state, expectedState)
    ) {
      return showMessage(
        400,
        'You are not logged in',
        'The login was cancelled or took too long. Try again.',
      );
    }

    if (!this.canLogIn(getAddress(request)) || !this.canAnyoneLogIn('')) {
      return TOO_MANY();
    }

    const visitor = await fetchVisitor(this.login, code);

    // A new one each time, so that nobody can choose someone's session.
    deleteSession(getCookie(request, SESSION_COOKIE));

    return redirect('/', [
      makeCookie(SESSION_COOKIE, createSession(visitor), SESSION_LIFETIME),
      makeCookie(LOGIN_COOKIE, '', 0),
    ]);
  }

  private async handlePost(
    request: IncomingMessage,
    { pathname }: URL,
  ): Promise<Reply> {
    const sessionId = getCookie(request, SESSION_COOKIE);

    if (pathname === '/logout') {
      deleteSession(sessionId);
      return redirect('/', [makeCookie(SESSION_COOKIE, '', 0)]);
    }

    const { guildId, section } = SERVER_PATH.exec(pathname)?.groups ?? {};

    if (guildId === undefined || !isSection(section)) return NOT_FOUND();

    const session = getSession(sessionId);

    if (session === undefined) return redirect('/login');
    if (!this.canLoad(session.id) || !this.canAnyoneLoad('')) return TOO_MANY();

    const form = await readForm(request);

    if (form === undefined) {
      return showMessage(413, 'Too large', 'This form is too large.');
    }

    const access = await getAccess(this.client, guildId, session.id);

    if (access === undefined) return NOT_FOUND();

    const problem = FORMS[section](access, form);

    if (problem === undefined) {
      logger.info(
        `Dashboard: ${session.id} changed the ${section} settings of server ${guildId}`,
      );
      return redirect(`/servers/${guildId}?saved=${section}#${section}`);
    }

    return {
      body: renderPage({
        content: renderServer(access, { problem, section }),
        title: access.guild.name,
        visitor: session,
      }).text,
      status: 422,
    };
  }

  // `client.isReady()` stays true when the connection is lost.
  private isConnected() {
    return this.client.ws.shards.every(({ status }) => status === Status.Ready);
  }

  private showHome(request: IncomingMessage): Reply {
    const session = getSession(getCookie(request, SESSION_COOKIE));
    const guilds = (session?.guildIds ?? [])
      .map((id) => this.client.guilds.cache.get(id))
      .filter((guild) => guild !== undefined)
      .filter(({ available }) => available);

    const page =
      session === undefined
        ? renderPage({
            content: renderHome(this.inviteUrl),
            homeUrl: this.options.url,
          })
        : renderPage({
            content: renderServers(guilds, this.inviteUrl),
            title: 'Your servers',
            visitor: session,
          });

    return { body: page.text, status: 200 };
  }

  private async showServer(
    request: IncomingMessage,
    { pathname, searchParams }: URL,
  ): Promise<Reply> {
    const { guildId, section } = SERVER_PATH.exec(pathname)?.groups ?? {};

    if (guildId === undefined) return NOT_FOUND();

    // Reloading the page after a form had a problem.
    if (section !== undefined) return redirect(`/servers/${guildId}`);

    const session = getSession(getCookie(request, SESSION_COOKIE));

    if (session === undefined) return redirect('/login');
    if (!this.canLoad(session.id) || !this.canAnyoneLoad('')) return TOO_MANY();

    const access = await getAccess(this.client, guildId, session.id);

    if (access === undefined) return NOT_FOUND();

    const saved = searchParams.get('saved') ?? undefined;
    const result: Result | undefined = isSection(saved)
      ? { section: saved }
      : undefined;

    return {
      body: renderPage({
        content: renderServer(access, result),
        title: access.guild.name,
        visitor: session,
      }).text,
      status: 200,
    };
  }

  private startLogin(): Reply {
    const state = randomBytes(32).toString('hex');

    return redirect(getLoginUrl(this.login, state), [
      makeCookie(LOGIN_COOKIE, state, LOGIN_LIFETIME),
    ]);
  }
}

const respond = (
  response: ServerResponse,
  { body = '', headers, status }: Reply,
) => {
  response
    .writeHead(status, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      ...headers,
    })
    .end(body);
};

export const startDashboard = (
  client: Client<true>,
  options: DashboardOptions,
) => {
  const dashboard = new Dashboard(client, options);
  const server = createServer(
    { headersTimeout: 10_000, requestTimeout: 15_000 },
    (request, response) => {
      const answer = async () => {
        try {
          respond(response, await dashboard.handle(request));
        } catch (error) {
          logger.error('Failed to show a page of the dashboard:', error);
          respond(
            response,
            showMessage(
              502,
              'Something went wrong',
              'Discord may be having problems. Try again in a minute.',
            ),
          );
        }
      };

      void answer();
    },
  );

  server.maxConnections = 500;
  // The bot itself keeps working without it.
  server.on('error', (error) => {
    logger.error('The dashboard failed:', error);
  });
  server.listen(options.port, () => {
    logger.info(`Dashboard is on port ${options.port}, for ${options.url}`);
  });

  return {
    server,
    stop: async () => {
      const { promise, resolve } = Promise.withResolvers<undefined>();

      server.close(() => {
        resolve(undefined);
      });
      server.closeAllConnections();

      await promise;
    },
  };
};
