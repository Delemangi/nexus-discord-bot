import { config, createLogger, format, transports } from 'winston';

import { formatLog } from '@/utils/logging.js';

// The console log level can be set with LOG_LEVEL (default: info); the log
// file always records debug and above.
const requestedLevel = process.env['LOG_LEVEL']?.trim().toLowerCase();
const isKnownLevel =
  requestedLevel !== undefined &&
  Object.hasOwn(config.npm.levels, requestedLevel);
const consoleLevel = isKnownLevel ? requestedLevel : 'info';

/* eslint-disable @typescript-eslint/no-unsafe-class-instance-assignment -- Winston types its transports as interfaces extending `TransportStream`, not as subclasses */
export const logger = createLogger({
  transports: [
    new transports.Console({
      format: format.combine(
        format.timestamp({
          format: 'YYYY-MM-DD HH:mm:ss',
        }),
        format.errors({
          stack: true,
        }),
        format.colorize({
          colors: {
            debug: 'gray',
            error: 'red',
            http: 'blue',
            info: 'green',
            silly: 'magenta',
            verbose: 'cyan',
            warn: 'yellow',
          },
        }),
        formatLog,
      ),
      handleExceptions: true,
      level: consoleLevel,
    }),
    new transports.File({
      filename: 'logs/bot.log',
      format: format.combine(
        format.timestamp({
          format: 'YYYY-MM-DD HH:mm:ss',
        }),
        format.errors({
          stack: true,
        }),
        formatLog,
      ),
      handleExceptions: true,
      level: 'debug',
      maxFiles: 5,
      maxsize: 10 * 1_024 * 1_024,
      tailable: true,
    }),
  ],
});
/* eslint-enable @typescript-eslint/no-unsafe-class-instance-assignment -- see above */

if (requestedLevel !== undefined && !isKnownLevel) {
  logger.warn(
    `Unknown LOG_LEVEL "${requestedLevel}", using "info". Valid levels: ${Object.keys(config.npm.levels).join(', ')}.`,
  );
}
