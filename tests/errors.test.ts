import { LogLevel } from '@sapphire/framework';
import {
  DiscordAPIError,
  HTTPError,
  type RepliableInteraction,
} from 'discord.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { logger } from '@/logger/index.js';
import { SapphireLogger } from '@/logger/sapphire.js';
import { isTemporaryError, replyWithError } from '@/utils/errors.js';
import { formatLog } from '@/utils/logging.js';

const MESSAGE = Symbol.for('message');

const render = (info: { message: string; stack?: string }) => {
  const result = formatLog.transform({ level: 'error', ...info });

  assert.ok(typeof result === 'object');

  return String(result[MESSAGE]);
};

const createInteraction = (
  state: { command?: boolean; deferred?: boolean; replied?: boolean },
  calls: string[],
) => {
  const record = (name: string) => () => {
    calls.push(name);
  };

  return {
    deferred: false,
    editReply: record('editReply'),
    followUp: record('followUp'),
    isChatInputCommand: () => state.command === true,
    replied: false,
    reply: record('reply'),
    ...state,
  } as unknown as RepliableInteraction;
};

test('logs stack traces once', () => {
  const stack = 'Error: boom\n    at somewhere';

  assert.ok(render({ message: 'Failed: boom', stack }).endsWith(`\n${stack}`));
  assert.equal(
    render({ message: `uncaughtException: boom\n${stack}`, stack }).split(stack)
      .length,
    2,
  );
});

test('passes framework errors to the bot logger with their stack', (t) => {
  const log = t.mock.method(logger, 'log', () => logger);
  const sapphireLogger = new SapphireLogger(LogLevel.Info);

  sapphireLogger.debug('hidden');
  sapphireLogger.error('Command failed', new Error('boom'));

  assert.equal(log.mock.callCount(), 1);
  const [level, message] = log.mock.calls[0]?.arguments as unknown as string[];
  assert.equal(level, 'error');
  assert.ok(message?.includes('Command failed Error: boom\n    at '));
});

test('keeps request details out of the log', (t) => {
  const log = t.mock.method(logger, 'log', () => logger);
  const error = new DiscordAPIError(
    { code: 10_062, message: 'Unknown interaction' },
    10_062,
    404,
    'POST',
    'https://discord.com/api/v10/interactions/1/secret-token/callback',
    { body: { content: 'secret-text' } },
  );

  new SapphireLogger(LogLevel.Info).error(
    error,
    new Error('Command failed', { cause: error }),
  );

  const message = String(log.mock.calls[0]?.arguments.at(1));
  assert.ok(message.includes('Caused by: DiscordAPIError[10062]'));
  assert.ok(!message.includes('secret'));
});

const isTemporary = (status: number) =>
  isTemporaryError(new HTTPError(status, 'Failed', 'POST', '', {}));

test('treats timeouts as temporary and refused requests as permanent', () => {
  assert.deepEqual([408, 429, 503].map(isTemporary), [true, true, true]);
  assert.deepEqual([400, 403, 404].map(isTemporary), [false, false, false]);
});

test('reports errors in the way the interaction still allows', async () => {
  const calls: string[] = [];

  await replyWithError(createInteraction({ command: true }, calls));
  await replyWithError(
    createInteraction({ command: true, deferred: true }, calls),
  );
  await replyWithError(createInteraction({ deferred: true }, calls));
  await replyWithError(createInteraction({ replied: true }, calls));

  assert.deepEqual(calls, ['reply', 'editReply', 'followUp', 'followUp']);
});

test('does not throw when the user cannot be told', async () => {
  const interaction = {
    isChatInputCommand: () => false,
    reply: () => {
      throw new Error('Unknown interaction');
    },
  } as unknown as RepliableInteraction;

  await assert.doesNotReject(replyWithError(interaction));
});
