import {
  Collection,
  type Guild,
  type Message,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { ConfigCommand } from '@/commands/config.js';
import { db } from '@/db/index.js';
import {
  guildConfig,
  starboardIgnoredChannels,
  starboardMessages,
} from '@/db/schema.js';
import { StarboardMessageUpdateListener } from '@/listeners/starboardMessageUpdate.js';
import {
  refreshStarboardEntry,
  removeStarboardEntry,
  updateStarboard,
} from '@/services/starboard.js';
import {
  getTopAuthors,
  getTopMessages,
} from '@/services/starboardLeaderboard.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const AUTHOR_ID = '100000000000000005';
const STICKER_NOTE = /\n-# Sticker: wave$/mu;
const THREE_STARS = /^⭐ \*\*3\*\*/u;
const SIX_STARS = /^⭐ \*\*6\*\*/u;
const CUSTOM_EMOJI = '<:pog:123456789012345678>';
const CUSTOM_HEADER = /^<:pog:123456789012345678> \*\*3\*\*/u;

type File = { id: string; name: string; size: number; url: string };

const files = (...sizes: number[]) =>
  new Collection<string, File>(
    sizes.map((size) => [
      `f${size}`,
      {
        id: `f${size}`,
        name: `${size}.png`,
        size,
        url: `https://cdn/f${size}`,
      },
    ]),
  );

type Options = {
  attachments?: Collection<string, File>;
  authorStarred?: boolean;
  channelId?: string;
  content?: string;
  embeds?: Array<{ data: { type: string } }>;
  emoji?: { id: null | string; name: string };
  nsfw?: boolean;
  // Simulates another writer storing a row between sending and saving.
  onSend?: () => void;
  // Set for a thread in this channel.
  parentId?: string;
  poll?: {
    answers: Map<number, { emoji: null | string; text: null | string }>;
    question: { text: string };
  };
  // Whether only some of the people who see the starboard see the channel.
  private?: boolean;
  snapshot?: object;
  stars?: number;
  stickers?: Array<{ name: string }>;
};

// A message in channel `c` of guild `g`, starred `stars` times, and a
// starboard channel `sb` that records what is posted, edited and deleted.
const setup = (options: Options = {}) => {
  const state = {
    deleted: [] as string[],
    editOptions: [] as Array<{ attachments?: unknown; embeds?: unknown }>,
    edits: [] as string[],
    embeds: [] as number[],
    fetchedChannels: [] as string[],
    files: [] as string[][],
    posts: [] as string[],
    stars: options.stars ?? 3,
  };
  const starboardChannel = {
    isSendable: () => true,
    isTextBased: () => true,
    isThread: () => false,
    messages: {
      delete: (id: string) => {
        state.deleted.push(id);
      },
      fetch: () =>
        Promise.resolve({
          attachments: options.attachments ?? files(),
          edit: ({ content, ...rest }: { content: string }) => {
            state.edits.push(content);
            state.editOptions.push(rest);
            return Promise.resolve();
          },
          embeds: options.embeds ?? [],
          messageSnapshots: new Collection(),
        }),
    },
    nsfw: false,
    permissionOverwrites: { cache: new Collection() },
    send: ({
      content,
      embeds,
      files: sentFiles,
    }: {
      content: string;
      embeds: unknown[];
      files: string[];
    }) => {
      state.files.push(sentFiles);
      state.posts.push(content);
      state.embeds.push(embeds.length);
      options.onSend?.();
      const id = `post-${state.posts.length}`;

      return Promise.resolve({
        delete: () => {
          state.deleted.push(id);
          return Promise.resolve();
        },
        id,
      });
    },
  };
  const everyone = {
    id: 'g',
    permissions: new PermissionsBitField(PermissionFlagsBits.ViewChannel),
    tags: null,
  };
  const guild = {
    channels: {
      fetch: (id: string) => {
        state.fetchedChannels.push(id);
        return Promise.resolve(starboardChannel);
      },
    },
    id: 'g',
    roles: { cache: new Collection([['g', everyone]]), everyone },
  };
  Object.assign(starboardChannel, { guild });
  const channel = {
    guild,
    isThread: () => false,
    nsfw: options.nsfw ?? false,
    permissionOverwrites: {
      cache: new Collection(
        options.private === true
          ? [
              [
                'g',
                {
                  allow: new PermissionsBitField(),
                  deny: new PermissionsBitField(
                    PermissionFlagsBits.ViewChannel,
                  ),
                  id: 'g',
                  type: OverwriteType.Role,
                },
              ],
            ]
          : [],
      ),
    },
  };
  const message = {
    attachments: options.attachments ?? files(),
    author: { id: AUTHOR_ID, toString: () => `<@${AUTHOR_ID}>` },
    channel:
      options.parentId === undefined
        ? channel
        : {
            guild,
            isThread: () => true,
            parent: channel,
            parentId: options.parentId,
          },
    channelId: options.channelId ?? 'c',
    content: options.content ?? 'hello',
    embeds: options.embeds ?? [],
    fetch: () => Promise.resolve(message),
    guild,
    guildId: 'g',
    id: 'm',
    inGuild: () => true,
    messageSnapshots: new Collection(
      options.snapshot === undefined ? [] : [['s', options.snapshot]],
    ),
    poll: options.poll ?? null,
    reactions: {
      cache: {
        find: (predicate: (reaction: unknown) => boolean) =>
          [
            {
              count: state.stars,
              emoji: options.emoji ?? { id: null, name: '⭐' },
              users: {
                fetch: () =>
                  Promise.resolve(
                    new Map(options.authorStarred ? [[AUTHOR_ID, {}]] : []),
                  ),
              },
            },
          ]
            .filter(() => state.stars > 0)
            .find((reaction) => predicate(reaction)),
      },
    },
    stickers: options.stickers ?? [],
    url: 'https://discord.com/channels/g/c/m',
  };

  return { message: message as unknown as Message, state };
};

const rows = () => db.select().from(starboardMessages).all();

beforeEach(() => {
  db.delete(starboardMessages).run();
  db.delete(starboardIgnoredChannels).run();
  db.delete(guildConfig).run();
  db.insert(guildConfig)
    .values({ guildId: 'g', starboardChannelId: 'sb', starboardThreshold: 3 })
    .run();
});

test('posts once the threshold is reached, not counting the author', async () => {
  const below = setup({ authorStarred: true, stars: 3 });
  await updateStarboard(below.message, true);
  assert.equal(below.state.posts.length, 0);

  const reached = setup({ authorStarred: true, stars: 4 });
  await updateStarboard(reached.message, true);
  assert.equal(reached.state.posts.length, 1);
  assert.match(reached.state.posts[0] ?? '', THREE_STARS);
  assert.equal(rows()[0]?.starCount, 3);
});

test('updates the count of an existing post, down to zero', async () => {
  const { message, state } = setup({ stars: 3 });
  await updateStarboard(message, true);

  state.stars = 5;
  await updateStarboard(message, true);
  await updateStarboard(message, false);
  state.stars = 0;
  await updateStarboard(message, false);

  assert.equal(state.posts.length, 1);
  assert.deepEqual(
    state.edits.map((edit) => edit.slice(0, edit.indexOf(' |'))),
    ['⭐ **5**', '⭐ **0**'],
  );
});

test('posts only once for simultaneous reactions', async () => {
  const { message, state } = setup({ stars: 3 });

  await Promise.all([
    updateStarboard(message, true),
    updateStarboard(message, true),
    updateStarboard(message, true),
  ]);

  assert.equal(state.posts.length, 1);
  assert.equal(rows().length, 1);
});

test('updates the post when the message is edited', async () => {
  const { message, state } = setup({
    attachments: files(1, 2),
    embeds: [{ data: { type: 'rich' } }],
  });

  await updateStarboard(message, true);
  Object.assign(message, {
    // One file is removed and another added.
    attachments: files(2, 3),
    content: 'changed',
    embeds: [],
  });
  await refreshStarboardEntry(message);

  assert.equal(state.posts.length, 1);
  assert.ok(state.edits[0]?.endsWith('\n> changed'));
  assert.partialDeepStrictEqual(state.editOptions[0], {
    attachments: [{ id: 'f2' }],
    embeds: [],
  });
});

test('leaves files and link previews alone when only the text changes', async () => {
  const { message, state } = setup({
    attachments: files(1),
    embeds: [{ data: { type: 'link' } }],
  });
  await updateStarboard(message, true);

  Object.assign(message, { content: 'changed' });
  await refreshStarboardEntry(message);

  assert.ok(state.edits[0]?.endsWith('\n> changed'));
  assert.deepEqual(Object.keys(state.editOptions[0] ?? {}), [
    'allowedMentions',
  ]);
});

test('removes one of two files with the same size', async () => {
  const file = { size: 5, url: 'https://cdn/f' };
  const attachments = new Collection([
    ['a', { ...file, id: 'a', name: 'a.png' }],
    ['b', { ...file, id: 'b', name: 'b.png' }],
  ]);
  const { message, state } = setup({ attachments });
  await updateStarboard(message, true);

  Object.assign(message, {
    attachments: attachments.filter((_, id) => id === 'b'),
  });
  await refreshStarboardEntry(message);

  assert.partialDeepStrictEqual(state.editOptions[0], {
    attachments: [{ id: 'b' }],
  });
});

test('ignores edits of messages that are not on the starboard', async (t) => {
  const { message, state } = setup();
  const fetch = t.mock.method(message, 'fetch');

  await refreshStarboardEntry(message);

  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(state.posts.length, 0);
});

test('stops updating posts once the channel is private or NSFW', async () => {
  for (const change of [{ private: true }, { nsfw: true }]) {
    const { message, state } = setup();
    await updateStarboard(message, true);

    const changed = setup({ ...change, content: 'secret', stars: 5 });
    await refreshStarboardEntry(changed.message);
    await updateStarboard(changed.message, false);

    assert.equal(state.posts.length, 1);
    assert.deepEqual(changed.state.edits, []);
    db.delete(starboardMessages).run();
  }
});

test('keeps updating posts of messages in the new starboard channel', async () => {
  const { message, state } = setup({ channelId: 'new' });
  await updateStarboard(message, true);
  db.update(guildConfig).set({ starboardChannelId: 'new' }).run();

  Object.assign(message, { content: 'changed' });
  await refreshStarboardEntry(message);

  assert.ok(state.edits[0]?.endsWith('\n> changed'));

  // Other messages in it still get no post.
  db.delete(starboardMessages).run();
  await updateStarboard(message, true);
  assert.equal(state.posts.length, 1);
});

test('reacts to edits only, not to pins and link previews', async () => {
  const { message, state } = setup();
  await updateStarboard(message, true);
  const listener = Object.create(
    StarboardMessageUpdateListener.prototype,
  ) as StarboardMessageUpdateListener;
  const at = (editedTimestamp: null | number) =>
    Object.assign(Object.create(message) as Message, { editedTimestamp });

  await listener.run(at(null), at(null));
  await listener.run(at(1), at(1));
  assert.equal(state.edits.length, 0);

  await listener.run(at(1), at(2));
  assert.equal(state.edits.length, 1);
});

test('applies an edit made while the post is being created', async () => {
  const edited: { message?: Message; run?: Promise<void> } = {};
  const { message, state } = setup({
    onSend: () => {
      assert.ok(edited.message);
      Object.assign(edited.message, { content: 'changed' });
      edited.run = refreshStarboardEntry(edited.message);
    },
  });
  edited.message = message;

  await updateStarboard(message, true);
  await edited.run;

  assert.ok(state.posts[0]?.endsWith('\n> hello'));
  assert.ok(state.edits[0]?.endsWith('\n> changed'));
});

test('deletes its post when another one was saved first', async () => {
  const { message, state } = setup({
    onSend: () => {
      db.insert(starboardMessages)
        .values({
          guildId: 'g',
          originalChannelId: 'c',
          originalMessageId: 'm',
          starboardMessageId: 'other',
        })
        .run();
    },
  });

  await updateStarboard(message, true);

  assert.deepEqual(state.deleted, ['post-1']);
  assert.deepEqual(
    rows().map((row) => row.starboardMessageId),
    ['other'],
  );
});

test('keeps NSFW messages off a starboard that is not NSFW', async () => {
  const { message, state } = setup({ nsfw: true });

  await updateStarboard(message, true);

  assert.equal(state.posts.length, 0);
});

test('keeps private messages off a starboard more people can see', async () => {
  const { message, state } = setup({ private: true });

  await updateStarboard(message, true);

  assert.equal(state.posts.length, 0);
});

test('keeps handling posts in a previous starboard channel', async () => {
  const { message, state } = setup();
  const { guild } = message;
  assert.ok(guild);
  await updateStarboard(message, true);
  db.update(guildConfig).set({ starboardChannelId: 'new' }).run();
  state.fetchedChannels.length = 0;

  state.stars = 4;
  await updateStarboard(message, true);
  await removeStarboardEntry(guild, 'm');

  assert.equal(state.edits.length, 1);
  assert.deepEqual(state.deleted, ['post-1']);
  assert.deepEqual(state.fetchedChannels, ['sb', 'sb']);
});

test('assigns posts without a recorded channel to a newly set starboard', async () => {
  const entry = { originalChannelId: 'c', starboardMessageId: 'p' };
  db.insert(starboardMessages)
    .values([
      { ...entry, guildId: 'g', originalMessageId: 'm1' },
      {
        ...entry,
        guildId: 'g',
        originalMessageId: 'm2',
        starboardChannelId: 'old',
      },
      { ...entry, guildId: 'other', originalMessageId: 'm3' },
    ])
    .run();
  const interaction = {
    guild: { channels: { cache: new Map() }, members: { me: null } },
    guildId: 'g',
    options: { getChannel: () => ({ id: 'new' }) },
    reply: () => Promise.resolve(),
  } as unknown as Parameters<ConfigCommand['chatInputStarboardChannel']>[0];

  await ConfigCommand.prototype.chatInputStarboardChannel(interaction);

  assert.deepEqual(
    rows().map((row) => row.starboardChannelId),
    ['new', 'old', null],
  );
});

test('keeps long multi-line posts within the message limit', async () => {
  const { message, state } = setup({
    content: `${'ab\n'.repeat(899)}ab`,
  });

  await updateStarboard(message, true);

  assert.equal(state.posts[0]?.length, 2_000);
});

test('deletes the post and its row when the original message is deleted', async () => {
  const { message } = setup();
  await updateStarboard(message, true);

  const deleted: string[] = [];
  const guild = {
    channels: {
      fetch: () => ({
        isTextBased: () => true,
        messages: {
          delete: (id: string) => {
            deleted.push(id);
          },
        },
      }),
    },
    id: 'g',
  } as unknown as Guild;

  await removeStarboardEntry(guild, 'm');
  await removeStarboardEntry(guild, 'not-starred');

  assert.deepEqual(deleted, ['post-1']);
  assert.equal(rows().length, 0);
});

test('removes a post whose message was deleted while it was being created', async () => {
  // The message is deleted right after the post is sent, before it is saved.
  const deletion: { guild?: Guild } = {};
  const { message, state } = setup({
    onSend: () => {
      assert.ok(deletion.guild);
      void removeStarboardEntry(deletion.guild, 'm');
    },
  });
  deletion.guild = Object.assign(
    (message as unknown as { guild: Guild }).guild,
    { id: 'g' },
  );

  await updateStarboard(message, true);

  assert.equal(state.posts.length, 1);
  assert.deepEqual(state.deleted, ['post-1']);
  assert.equal(rows().length, 0);
});

test('copies rich embeds and names stickers of messages without text', async () => {
  const { message, state } = setup({
    content: '',
    embeds: [{ data: { type: 'rich' } }, { data: { type: 'link' } }],
    stickers: [{ name: 'wave' }],
  });

  await updateStarboard(message, true);

  assert.deepEqual(state.embeds, [1]);
  assert.match(state.posts[0] ?? '', STICKER_NOTE);
});

test('shows the original of forwarded messages', async () => {
  const { message, state } = setup({
    content: '',
    snapshot: {
      attachments: files(1),
      content: 'original',
      embeds: [{ data: { type: 'rich' } }],
      stickers: [{ name: 'wave' }],
    },
  });

  await updateStarboard(message, true);

  assert.ok(
    state.posts[0]?.endsWith('\n-# Forwarded\n-# Sticker: wave\n> original'),
  );
  assert.deepEqual(state.embeds, [1]);
  assert.deepEqual(state.files, [['https://cdn/f1']]);
});

test('shows the question and answers of polls', async () => {
  const { message, state } = setup({
    content: '',
    poll: {
      answers: new Map([
        [1, { emoji: '🍕', text: 'Yes' }],
        [2, { emoji: null, text: 'No' }],
        [3, { emoji: '🤷', text: null }],
      ]),
      question: { text: 'Lunch?' },
    },
  });

  await updateStarboard(message, true);

  assert.ok(
    state.posts[0]?.endsWith('\n> 📊 **Lunch?**\n> - 🍕 Yes\n> - No\n> - 🤷'),
  );
});

test('keeps escaped sticker names when the quote is cut to fit', async () => {
  const { message, state } = setup({
    content: 'x'.repeat(3_000),
    stickers: [{ name: '**bold**' }],
  });

  await updateStarboard(message, true);

  const [post = ''] = state.posts;
  assert.equal(post.length, 2_000);
  assert.ok(post.includes('\n-# Sticker: \\*\\*bold\\*\\*\n> x'));
});

test('counts only the configured emoji and shows it in posts', async () => {
  db.update(guildConfig).set({ starboardEmoji: CUSTOM_EMOJI }).run();

  const stars = setup();
  await updateStarboard(stars.message, true);
  assert.equal(stars.state.posts.length, 0);

  const custom = setup({ emoji: { id: '123456789012345678', name: 'pog' } });
  await updateStarboard(custom.message, true);
  assert.match(custom.state.posts[0] ?? '', CUSTOM_HEADER);
});

test('skips ignored channels and their threads', async () => {
  db.insert(starboardIgnoredChannels)
    .values({ channelId: 'c', guildId: 'g' })
    .run();

  const inChannel = setup();
  await updateStarboard(inChannel.message, true);

  const inThread = setup({ channelId: 't', parentId: 'c' });
  await updateStarboard(inThread.message, true);

  const elsewhere = setup({ channelId: 'other' });
  await updateStarboard(elsewhere.message, true);

  assert.equal(inChannel.state.posts.length, 0);
  assert.equal(inThread.state.posts.length, 0);
  assert.equal(elsewhere.state.posts.length, 1);
});

test('keeps updating posts made before their channel was ignored', async () => {
  const { message, state } = setup();
  await updateStarboard(message, true);

  db.insert(starboardIgnoredChannels)
    .values({ channelId: 'c', guildId: 'g' })
    .run();
  state.stars = 5;
  await updateStarboard(message, false);

  assert.equal(rows()[0]?.starCount, 5);
});

test('keeps counting the emoji a post was created with', async () => {
  const { message, state } = setup();
  await updateStarboard(message, true);

  db.update(guildConfig).set({ starboardEmoji: '🔥' }).run();
  state.stars = 6;
  await updateStarboard(message, false);

  assert.equal(rows()[0]?.emoji, '⭐');
  assert.equal(rows()[0]?.starCount, 6);
  assert.match(state.edits[0] ?? '', SIX_STARS);
});

test('ranks messages and authors by stars', async () => {
  const { message } = setup({ stars: 4 });
  await updateStarboard(message, true);
  db.insert(starboardMessages)
    .values([
      {
        authorId: 'bob',
        guildId: 'g',
        originalChannelId: 'c',
        originalMessageId: 'm2',
        starboardMessageId: 'p2',
        starCount: 3,
      },
      {
        authorId: 'bob',
        guildId: 'g',
        originalChannelId: 'c',
        originalMessageId: 'm3',
        starboardMessageId: 'p3',
        starCount: 2,
      },
      {
        authorId: null,
        guildId: 'g',
        originalChannelId: 'c',
        originalMessageId: 'm4',
        starboardMessageId: 'p4',
        starCount: 9,
      },
    ])
    .run();

  assert.deepEqual(
    getTopMessages('g').map((row) => row.starCount),
    [9, 4, 3, 2],
  );
  assert.deepEqual(getTopAuthors('g'), [
    { authorId: 'bob', posts: 2, stars: 5 },
    { authorId: AUTHOR_ID, posts: 1, stars: 4 },
  ]);
  assert.deepEqual(getTopAuthors('other'), []);
});
