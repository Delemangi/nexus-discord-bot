import { Logger, LogLevel } from '@sapphire/framework';
import { format } from 'node:util';

import { logger } from '@/logger/index.js';

const getWinstonLevel = (level: LogLevel) => {
  if (level >= LogLevel.Error) return 'error';
  if (level >= LogLevel.Warn) return 'warn';
  if (level >= LogLevel.Info) return 'info';

  return 'debug';
};

// Sends what the framework logs, such as errors thrown by commands, to the
// bot's own logger, so that it also ends up in the log file.
export class SapphireLogger extends Logger {
  override write(level: LogLevel, ...values: readonly unknown[]) {
    if (!this.has(level)) return;

    logger.log(getWinstonLevel(level), format(...values));
  }
}
