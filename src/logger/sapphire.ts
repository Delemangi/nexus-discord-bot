import { Logger, LogLevel } from '@sapphire/framework';
import { format } from 'node:util';

import { logger } from '@/logger/index.js';

const getWinstonLevel = (level: LogLevel) => {
  if (level >= LogLevel.Error) return 'error';
  if (level >= LogLevel.Warn) return 'warn';
  if (level >= LogLevel.Info) return 'info';

  return 'debug';
};

// Errors from Discord carry the request, including interaction tokens and
// message text, so only their stack traces are logged.
const describeError = (error: Error): string => {
  const stack = error.stack ?? error.message;

  return error.cause instanceof Error
    ? `${stack}\nCaused by: ${describeError(error.cause)}`
    : stack;
};

// Sends what the framework logs, such as errors thrown by commands, to the
// bot's own logger, so that it also ends up in the log file.
export class SapphireLogger extends Logger {
  override write(level: LogLevel, ...values: readonly unknown[]) {
    if (!this.has(level)) return;

    logger.log(
      getWinstonLevel(level),
      format(
        ...values.map((value) =>
          value instanceof Error ? describeError(value) : value,
        ),
      ),
    );
  }
}
