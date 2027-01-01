import {
  ComponentType,
  DiscordAPIError,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RoleMenuCommand } from '@/commands/role-menu.js';
import { buildRoleMenuForm } from '@/components/roleMenu.js';
import { RoleMenuButtonHandler } from '@/interaction-handlers/roleMenuButton.js';
import { RoleMenuFormHandler } from '@/interaction-handlers/roleMenuForm.js';
import { parseRoleButtonId, parseRoleMenu } from '@/utils/roleMenu.js';

type Payload = {
  components: Array<{ toJSON: () => { components: object[] } }>;
  embeds: Array<{ toJSON: () => { description?: string; title: string } }>;
};

const POSTED = /^✅ Role menu posted\.$/u;
const UPDATED = /^✅ Role menu updated\./u;
const NONE_ALLOWED = /^❌ None of these roles/u;
const MODERATOR = /moderator or admin/u;
const MANAGED = /managed by/u;
const ABOVE_BOT = /below my highest/u;
const ABOVE_USER = /below your highest/u;
const GONE = /no longer exists/u;
const CANNOT_WRITE = /cannot write/u;
const INSTEAD = /now have <@&2> instead of <@&1>/u;
const NO_LONGER = /no longer have <@&1>/u;
const NOW = /now have <@&1>\.$/u;
const NEED_PERMISSION = /You need the Manage Roles/u;
const BLANK_TITLE = /title cannot be blank/u;
const STILL_HAVE = /also still have <@&1>/u;
const NOT_A_MENU = /not a role menu/u;

const makeRole = (id: string, position: number, values: object = {}) => ({
  comparePositionTo: (other: { position: number }) => position - other.position,
  id,
  managed: false,
  name: `role ${id}`,
  permissions: new PermissionsBitField(),
  position,
  ...values,
});

type FakeRole = ReturnType<typeof makeRole>;

const makeGuild = (roles: FakeRole[]) => {
  // The roles the member has, which the bot changes.
  const owned = new Map<string, FakeRole>();
  const byId = new Map(roles.map((role) => [role.id, role]));
  const member = {
    guild: { id: 'g', ownerId: 'owner' } as object,
    id: 'u',
    permissions: new PermissionsBitField(PermissionsBitField.All),
    roles: {
      add: (role: FakeRole) => {
        owned.set(role.id, role);
      },
      // A copy, as an interaction carries the roles from when it was made.
      get cache() {
        return new Map(owned);
      },
      highest: makeRole('50', 50),
      remove: (role: FakeRole) => {
        owned.delete(role.id);
      },
    },
  };
  const guild = {
    id: 'g',
    members: {
      fetch: () => Promise.resolve(member),
      me: {
        permissions: new PermissionsBitField(PermissionFlagsBits.ManageRoles),
        roles: { highest: makeRole('90', 90) },
      },
    },
    ownerId: 'owner',
    roles: { cache: byId },
  };
  member.guild = guild;

  return { guild, member, owned };
};

const run = async (handler: object, interaction: object, parsed: object) => {
  const replies: string[] = [];
  const method: unknown = Reflect.get(handler, 'run');
  assert.ok(typeof method === 'function');

  await Reflect.apply(method, {}, [
    {
      deferReply: () => Promise.resolve(),
      editReply: ({ content }: { content: string }) => {
        replies.push(content);
      },
      inCachedGuild: () => true,
      ...interaction,
    },
    parsed,
  ]);

  return replies[0] ?? '';
};

// A message as discord.js shows it, from what was sent.
const toMessage = ({ components, embeds }: Payload) => ({
  components: components.map((row) => ({
    components: row.toJSON().components.map((button) => ({
      customId: Reflect.get(button, 'custom_id') as string,
      type: ComponentType.Button,
    })),
    type: ComponentType.ActionRow,
  })),
  embeds: embeds.map((embed) => embed.toJSON()),
});

const submit = async (
  roles: FakeRole[],
  {
    isSingle = false,
    message,
    permissions = PermissionsBitField.All,
    serverPermissions = PermissionsBitField.All,
    title = ' title ',
  }: {
    isSingle?: boolean;
    message?: object | undefined;
    permissions?: bigint;
    serverPermissions?: bigint;
    title?: string;
  } = {},
) => {
  const sent: Payload[] = [];
  const { guild, member } = makeGuild(roles);
  member.permissions = new PermissionsBitField(serverPermissions);
  const save = (payload: Payload) => {
    sent.push(payload);
  };
  const channel = {
    isDMBased: () => false,
    isSendable: () => true,
    isThread: () => false,
    messages: {
      fetch: () =>
        message === undefined
          ? Promise.reject(
              new DiscordAPIError(
                { code: 10_008, message: 'Unknown Message' },
                10_008,
                404,
                'GET',
                '',
                {},
              ),
            )
          : Promise.resolve({ ...message, edit: save }),
    },
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
    send: save,
  };
  const reply = await run(
    RoleMenuFormHandler.prototype,
    {
      channel,
      channelId: 'c',
      client: { channels: { fetch: () => Promise.resolve(channel) } },
      fields: {
        getCheckbox: () => isSingle,
        getSelectedRoles: () => new Map(roles.map((role) => [role.id, role])),
        getTextInputValue: (id: string) => (id === 'title' ? title : ` ${id} `),
      },
      guild,
      member,
      memberPermissions: new PermissionsBitField(permissions),
    },
    { messageId: message === undefined ? 'new' : '5' },
  );

  return { reply, sent };
};

const click = async (
  setup: ReturnType<typeof makeGuild>,
  customId: string,
  message: object,
) => {
  const button = parseRoleButtonId(customId);
  assert.ok(button);

  return run(
    RoleMenuButtonHandler.prototype,
    { guild: setup.guild, member: setup.member, message },
    button,
  );
};

test('posts a menu that can be read back', async () => {
  const roles = Array.from({ length: 25 }, (_, index) =>
    makeRole(String(index + 1), index + 1, { name: 'x'.repeat(100) }),
  );
  const { reply, sent } = await submit(roles, { isSingle: true });

  assert.match(reply, POSTED);
  const [payload] = sent;
  assert.ok(payload);
  assert.equal(payload.components.length, 5);

  const menu = parseRoleMenu(toMessage(payload) as never);
  assert.equal(menu?.title, 'title');
  assert.equal(menu.description, 'description');
  assert.equal(menu.isSingle, true);
  assert.equal(menu.roleIds.length, 25);
  // The highest role comes first.
  assert.equal(menu.roleIds[0], '25');

  // Throws if Discord would refuse the form.
  assert.equal(buildRoleMenuForm(menu, '5').toJSON().components.length, 4);
  assert.equal(buildRoleMenuForm().toJSON().components.length, 4);
});

test('leaves out roles that members must not give themselves', async () => {
  const moderator = {
    permissions: new PermissionsBitField(PermissionFlagsBits.BanMembers),
  };
  const refused = [
    [makeRole('1', 1, moderator), MODERATOR],
    [makeRole('1', 1, { managed: true }), MANAGED],
    [makeRole('1', 95), ABOVE_BOT],
    [makeRole('1', 60), ABOVE_USER],
  ] as const;

  for (const [role, problem] of refused) {
    const alone = await submit([role]);
    assert.match(alone.reply, NONE_ALLOWED);
    assert.match(alone.reply, problem);
    assert.equal(alone.sent.length, 0);

    const together = await submit([role, makeRole('2', 2)]);
    assert.match(together.reply, problem);
    assert.equal(together.sent.length, 1);
  }
});

test('only posts where the admin may write', async () => {
  const { reply, sent } = await submit([makeRole('1', 1)], {
    permissions: PermissionFlagsBits.ManageRoles,
  });

  assert.match(reply, CANNOT_WRITE);
  assert.equal(sent.length, 0);
});

test('needs Manage Roles in the server, not only in the channel', async () => {
  const { reply, sent } = await submit([makeRole('1', 1)], {
    serverPermissions: PermissionFlagsBits.SendMessages,
  });

  assert.match(reply, NEED_PERMISSION);
  assert.equal(sent.length, 0);
});

test('refuses a blank title', async () => {
  const { reply, sent } = await submit([makeRole('1', 1)], { title: '  ' });

  assert.match(reply, BLANK_TITLE);
  assert.equal(sent.length, 0);
});

test('edits a menu, keeping roles that someone else added', async () => {
  const high = makeRole('1', 60);
  const original = {
    components: [
      {
        components: [
          { customId: 'role_menu_button_any_1', type: ComponentType.Button },
        ],
        type: ComponentType.ActionRow,
      },
    ],
    embeds: [],
  };
  const { reply, sent } = await submit([high, makeRole('2', 2)], {
    message: original,
  });

  assert.match(reply, UPDATED);
  const [payload] = sent;
  assert.ok(payload);
  assert.deepEqual(parseRoleMenu(toMessage(payload) as never)?.roleIds, [
    '1',
    '2',
  ]);

  const other = await submit([high], {
    message: { components: [], embeds: [] },
  });
  assert.match(other.reply, GONE);
  assert.equal(other.sent.length, 0);
});

test('gives and removes a role', async () => {
  const setup = makeGuild([makeRole('1', 1)]);
  const id = 'role_menu_button_any_1';

  assert.match(await click(setup, id, {}), NOW);
  assert.ok(setup.owned.has('1'));
  assert.match(await click(setup, id, {}), NO_LONGER);
  assert.equal(setup.owned.size, 0);
});

test('keeps one role of a menu that allows one at a time', async () => {
  const roles = [makeRole('1', 1), makeRole('2', 2)];
  const { sent } = await submit(roles, { isSingle: true });
  const [payload] = sent;
  assert.ok(payload);
  const message = toMessage(payload);
  const setup = makeGuild([...roles, makeRole('3', 3)]);
  setup.owned.set('3', makeRole('3', 3));

  await click(setup, 'role_menu_button_one_1', message);
  assert.match(await click(setup, 'role_menu_button_one_2', message), INSTEAD);
  // Roles from outside the menu stay.
  assert.deepEqual(setup.owned.keys().toArray(), ['3', '2']);

  // Also when both are clicked at once.
  setup.owned.clear();
  await Promise.all([
    click(setup, 'role_menu_button_one_1', message),
    click(setup, 'role_menu_button_one_2', message),
  ]);
  assert.equal(setup.owned.size, 1);

  // Says so when the old role can no longer be changed.
  setup.owned.clear();
  setup.owned.set('1', makeRole('1', 95));
  assert.match(
    await click(setup, 'role_menu_button_one_2', message),
    STILL_HAVE,
  );
  assert.equal(setup.owned.size, 2);
});

test('refuses roles that became moderator roles or are gone', async () => {
  const setup = makeGuild([
    makeRole('1', 1, {
      permissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
    }),
  ]);

  assert.match(await click(setup, 'role_menu_button_any_1', {}), MODERATOR);
  assert.match(await click(setup, 'role_menu_button_any_2', {}), GONE);
  assert.equal(setup.owned.size, 0);
});

test('only edits its own role menus', async () => {
  const replies: string[] = [];
  const method: unknown = Reflect.get(
    RoleMenuCommand.prototype,
    'contextMenuRun',
  );
  assert.ok(typeof method === 'function');

  await Reflect.apply(method, {}, [
    {
      client: { user: { id: 'bot' } },
      inCachedGuild: () => true,
      isMessageContextMenuCommand: () => true,
      member: makeGuild([]).member,
      reply: ({ content }: { content: string }) => {
        replies.push(content);
      },
      targetMessage: { author: { id: 'someone' }, components: [], embeds: [] },
    },
  ]);

  assert.match(replies[0] ?? '', NOT_A_MENU);
});
