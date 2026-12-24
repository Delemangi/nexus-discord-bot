import type { RepliableInteraction } from 'discord.js';

import { LogLevel } from '@sapphire/framework';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { logger } from '@/logger/index.js';
import { SapphireLogger } from '@/logger/sapphire.js';
import { replyWithError } from '@/utils/errors.js';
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
