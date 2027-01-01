import { ChannelType, type Guild } from 'discord.js';

import { IGNORABLE_CHANNEL_TYPES } from '@/constants/dashboard.js';
import { STAR_EMOJI } from '@/constants/starboard.js';
import {
  getIgnoredChannelIds,
  getSettings,
  MAX_EMOJI_INPUT_LENGTH,
  MAX_STARBOARD_THRESHOLD,
  MIN_STARBOARD_THRESHOLD,
} from '@/services/guildSettings.js';
import {
  describeCommands,
  describeMessageLog,
  describeModlog,
  describeStarboard,
  describeTickets,
  describeVoiceHub,
} from '@/services/serverStatus.js';

import type { Section } from './forms.js';
import type { Visitor } from './sessions.js';

import { type Access, getVisibleChannels } from './access.js';
import { Html, html } from './html.js';

const REPOSITORY = 'https://github.com/Delemangi/nexling-discord-bot';

// The Discord formatting that messages of the bot use.
const FORMATTING = /<#(?<channelId>\d+)>|`(?<code>[^`]+)`|\n(?:-# )?/gu;

const NAME = 'Nexling';
const HOME_TITLE = 'Nexling: a Discord bot for moderation and reminders';
const DESCRIPTION =
  'Nexling is a free, open source Discord bot with tickets, a moderation log, lockdowns, reminders, a starboard and temporary voice channels. Set it up on a website.';

// What the page is about, for search engines. Browsers do not run it.
const renderStructuredData = (url: string) => {
  const data = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: NAME, url: `${url}/` },
      {
        '@type': 'SoftwareApplication',
        applicationCategory: 'UtilitiesApplication',
        description: DESCRIPTION,
        image: `${url}/og-image.png`,
        name: NAME,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        operatingSystem: 'Discord',
        sameAs: [REPOSITORY],
        url: `${url}/`,
      },
    ],
  }).replaceAll('<', String.raw`\u003c`);

  // Not escaped like text, as browsers take what is in a script literally.
  return new Html(`<script type="application/ld+json">${data}</script>`);
};

// For search engines, and for previews of links to the website.
const renderHomeTags = (url: string) =>
  html`<meta
      name="description"
      content="${DESCRIPTION}"
    />
    <link
      rel="canonical"
      href="${url}/"
    />
    <meta
      property="og:type"
      content="website"
    />
    <meta
      property="og:site_name"
      content="${NAME}"
    />
    <meta
      property="og:title"
      content="${HOME_TITLE}"
    />
    <meta
      property="og:description"
      content="${DESCRIPTION}"
    />
    <meta
      property="og:url"
      content="${url}/"
    />
    <meta
      property="og:image"
      content="${url}/og-image.png"
    />
    <meta
      property="og:image:width"
      content="1200"
    />
    <meta
      property="og:image:height"
      content="630"
    />
    <meta
      property="og:image:alt"
      content="The logo of Nexling, a green bird"
    />
    <meta
      name="twitter:card"
      content="summary_large_image"
    />
    ${renderStructuredData(url)}`;

type Page = {
  content: Html;
  // The address of the website, only for the page that search engines may show.
  homeUrl?: string | undefined;
  title?: string;
  visitor?: undefined | Visitor;
};

export const renderPage = ({ content, homeUrl, title, visitor }: Page) =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1"
        />
        <meta
          name="color-scheme"
          content="light dark"
        />
        <meta
          name="theme-color"
          content="#08211a"
        />
        <title>
          ${title === undefined ? HOME_TITLE : `${title} | ${NAME}`}
        </title>
        ${
          homeUrl === undefined
            ? html`<meta
                name="robots"
                content="noindex"
              />`
            : renderHomeTags(homeUrl)
        }
        <link
          rel="apple-touch-icon"
          href="/apple-touch-icon.png"
        />
        <link
          rel="icon"
          href="/logo.svg"
        />
        <link
          rel="stylesheet"
          href="/style.css"
        />
      </head>
      <body>
        <header>
          <a
            class="brand"
            href="/"
            ><img
              alt=""
              height="36"
              src="/logo.svg"
              width="36"
            />Nexling</a
          >
          ${
            visitor !== undefined &&
            html`<form
              method="post"
              action="/logout"
            >
              <span>${visitor.name}</span>
              <button class="quiet">Log out</button>
            </form>`
          }
        </header>
        <main>${content}</main>
        <footer>
          <a href="${REPOSITORY}/blob/main/PRIVACY.md">Privacy</a>
          <a href="${REPOSITORY}/blob/main/TERMS.md">Terms</a>
          <a href="${REPOSITORY}">Source code</a>
        </footer>
      </body>
    </html>`;

const FEATURES = [
  {
    text: 'Every warning, timeout, kick and ban is posted in a channel you choose, with who did it and why, also when a moderator did it without the bot.',
    title: 'Moderation log',
  },
  {
    text: 'See what a message said before it was edited or deleted, in a channel that only your staff can see. Messages are kept for a day at most, and only in memory.',
    title: 'Message log',
  },
  {
    text: 'Lock all channels of the server with one command when something goes wrong, except for the ones you choose. The permissions from before come back when it ends.',
    title: 'Lockdowns',
  },
  {
    text: 'Members press a button to talk to your staff in a private thread. When a ticket is closed, the conversation can be posted in a channel for staff.',
    title: 'Tickets',
  },
  {
    text: 'Write when you want to be reminded in plain words, such as “in 2 hours”, in your own timezone. Reminders can repeat, and be snoozed.',
    title: 'Reminders',
  },
  {
    text: 'Messages that get enough stars are copied to their own channel, so that the best ones are not lost.',
    title: 'Starboard',
  },
  {
    text: 'Members who join a channel get a voice channel of their own. It is deleted when everyone has left.',
    title: 'Temporary voice channels',
  },
];

export const renderHome = (inviteUrl: string) =>
  html`<h1>A Discord bot that helps you run your server</h1>
    <p>
      Nexling is free and open source. Add it to your server, then log in here
      to change its settings.
    </p>
    <p class="actions">
      <a
        class="button"
        href="/login"
        >Log in with Discord</a
      >
      <a
        class="button quiet"
        href="${inviteUrl}"
        >Add Nexling to a server</a
      >
    </p>
    ${FEATURES.map(
      ({ text, title }) =>
        html`<section>
          <h2>${title}</h2>
          <p class="feature">${text}</p>
        </section>`,
    )}`;

export const renderServers = (guilds: Guild[], inviteUrl: string) =>
  html`<h1>Your servers</h1>
    ${
      guilds.length > 0
        ? html`<ul class="servers">
            ${guilds.map(
              ({ id, name }) =>
                html`<li><a href="/servers/${id}">${name}</a></li>`,
            )}
          </ul>`
        : html`<p>Nexling is not in any server that you can manage.</p>`
    }
    <p>
      <a
        class="button quiet"
        href="${inviteUrl}"
        >Add Nexling to a server</a
      >
    </p>
    <p class="hint">
      You need the Manage Server permission. If a server is missing, log out and
      in again.
    </p>`;

export const renderMessage = (title: string, text: string) =>
  html`<h1>${title}</h1>
    <p>${text}</p>
    <p>
      <a
        class="button"
        href="/"
        >Back to the start</a
      >
    </p>`;

// Also announcement channels, which a chosen text channel can be turned into.
const findChannelNames = (access: Access) =>
  new Map(
    getVisibleChannels(access, [
      ChannelType.GuildAnnouncement,
      ChannelType.GuildText,
      ChannelType.GuildVoice,
    ]).map(({ id, name }) => [id, name]),
  );

// A page needs them several times, and finding them is slow in large servers.
// Every request has its own `Access`, so they are never old.
const channelNames = new WeakMap<Access, Map<string, string>>();

const getChannelNames = (access: Access) =>
  channelNames.getOrInsertComputed(access, findChannelNames);

// Shows a message of the bot, with the names of the channels in it.
const renderText = (access: Access, text: string) => {
  const names = getChannelNames(access);
  const parts: Html[] = [];
  let end = 0;

  for (const match of text.matchAll(FORMATTING)) {
    const { channelId, code } = match.groups ?? {};

    parts.push(html`${text.slice(end, match.index)}`);

    if (channelId !== undefined) {
      const name = names.get(channelId) ?? 'a channel that you cannot see';
      parts.push(html`<strong>${name}</strong>`);
    } else if (code === undefined) {
      parts.push(html`<br />`);
    } else {
      parts.push(html`<code>${code}</code>`);
    }

    end = match.index + match[0].length;
  }

  return html`${parts}${text.slice(end)}`;
};

const renderChannelSelect = (
  access: Access,
  type: ChannelType.GuildText | ChannelType.GuildVoice,
  current: null | string | undefined,
) => {
  const channels = getVisibleChannels(access, [type]);
  const isOther =
    Boolean(current) && channels.every(({ id }) => id !== current);
  const otherName =
    getChannelNames(access).get(current ?? '') ??
    'Current channel (deleted, or you cannot see it)';

  return html`<select name="channel">
    <option value="">Off</option>
    ${
      isOther &&
      html`<option
        value="${current ?? ''}"
        selected
      >
        ${otherName}
      </option>`
    }
    ${channels.map(
      ({ id, name }) =>
        html`<option
          value="${id}"
          ${id === current && html`selected`}
        >
          ${name}
        </option>`,
    )}
  </select>`;
};

// What happened to the form that was sent, if any.
export type Result = { problem?: string | undefined; section: Section };

type SectionContent = {
  fields: Html;
  section: Section;
  status: string;
  title: string;
};

const renderSection = (
  access: Access,
  result: Result | undefined,
  { fields, section, status, title }: SectionContent,
) => {
  const isResult = result?.section === section;

  return html`<section id="${section}">
    <h2>${title}</h2>
    <p class="status">${renderText(access, status)}</p>
    <form
      method="post"
      action="/servers/${access.guild.id}/${section}"
    >
      ${fields}
      ${
        isResult &&
        (result.problem === undefined
          ? html`<p
              class="saved"
              role="status"
            >
              Saved.
            </p>`
          : html`<p
              class="problem"
              role="alert"
            >
              ${renderText(access, result.problem)}
            </p>`)
      }
      <button>Save</button>
    </form>
  </section>`;
};

const renderStarboardFields = (access: Access) => {
  const { guild } = access;
  const settings = getSettings(guild.id);
  const ignored = new Set(getIgnoredChannelIds(guild.id));

  return html`<label>
      Post starred messages in
      ${renderChannelSelect(
        access,
        ChannelType.GuildText,
        settings?.starboardChannelId,
      )}
    </label>
    <div class="row">
      <label>
        Stars needed
        <input
          type="number"
          name="threshold"
          required
          min="${MIN_STARBOARD_THRESHOLD}"
          max="${MAX_STARBOARD_THRESHOLD}"
          value="${settings?.starboardThreshold ?? 3}"
        />
      </label>
      <label>
        Emoji
        <input
          name="emoji"
          list="emojis"
          maxlength="${MAX_EMOJI_INPUT_LENGTH}"
          placeholder="${STAR_EMOJI}"
          value="${settings?.starboardEmoji ?? ''}"
        />
      </label>
    </div>
    <datalist id="emojis">
      ${guild.emojis.cache.map(
        (emoji) =>
          html`<option value="${emoji.toString()}">${emoji.name}</option>`,
      )}
    </datalist>
    <details>
      <summary>Channels whose messages are never posted</summary>
      <div class="channels">
        ${getVisibleChannels(access, IGNORABLE_CHANNEL_TYPES).map(
          ({ id, name }) =>
            html`<label class="check">
              <input
                type="checkbox"
                name="ignored"
                value="${id}"
                ${ignored.has(id) && html`checked`}
              />
              ${name}
            </label>`,
        )}
      </div>
    </details>`;
};

export const renderServer = (access: Access, result?: Result) => {
  const { guild } = access;
  const settings = getSettings(guild.id);

  return html`<p><a href="/">← Your servers</a></p>
    <h1>${guild.name}</h1>
    ${renderSection(access, result, {
      fields: renderStarboardFields(access),
      section: 'starboard',
      status: describeStarboard(guild),
      title: 'Starboard',
    })}
    ${renderSection(access, result, {
      fields: html`<label>
        Post warnings, timeouts, kicks and bans in
        ${renderChannelSelect(
          access,
          ChannelType.GuildText,
          settings?.modlogChannelId,
        )}
        <span class="hint"
          >Everyone who can see the channel can read them.</span
        >
      </label>`,
      section: 'modlog',
      status: describeModlog(guild),
      title: 'Moderation log',
    })}
    ${renderSection(access, result, {
      fields: html`<label>
        Post edited and deleted messages in
        ${renderChannelSelect(
          access,
          ChannelType.GuildText,
          settings?.messageLogChannelId,
        )}
        <span class="hint"
          >Only a channel that not everyone can see. Messages from channels that
          some of its readers cannot see are left out.</span
        >
      </label>`,
      section: 'messages',
      status: describeMessageLog(guild),
      title: 'Message log',
    })}
    ${renderSection(access, result, {
      fields: html`<label>
        Give people their own voice channel when they join
        ${renderChannelSelect(
          access,
          ChannelType.GuildVoice,
          settings?.voiceHubChannelId,
        )}
      </label>`,
      section: 'voice',
      status: describeVoiceHub(guild),
      title: 'Temporary voice channels',
    })}
    <section>
      <h2>Tickets</h2>
      <p class="status">${renderText(access, describeTickets(guild))}</p>
    </section>
    <section>
      <h2>Commands</h2>
      <p class="status">${renderText(access, describeCommands(guild))}</p>
    </section>`;
};
