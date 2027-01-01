import {
  ApplicationCommandOptionType,
  type CommandInteractionOption,
} from 'discord.js';
import { format } from 'winston';

// Options holding personal text, such as what a reminder is about or when,
// why someone was warned, or which messages to delete. PRIVACY.md says they are not logged.
const PRIVATE_OPTIONS = new Set(['contains', 'message', 'reason', 'when']);

export const formatOptions = (
  opts: readonly CommandInteractionOption[],
): string => {
  const first = opts[0];

  if (first === undefined) {
    return '';
  }

  if (
    first.type === ApplicationCommandOptionType.Subcommand ||
    first.type === ApplicationCommandOptionType.SubcommandGroup
  ) {
    const options = formatOptions(first.options ?? []);
    return ` ${first.name}${options}`;
  }

  const formatted = opts
    .map((opt) => {
      if (PRIVATE_OPTIONS.has(opt.name)) return `${opt.name}:[hidden]`;

      const value =
        opt.value ?? opt.channel?.name ?? opt.user?.tag ?? opt.role?.name;
      return `${opt.name}:${String(value)}`;
    })
    .join(', ');

  return ` [${formatted}]`;
};

export const formatLog = format.printf(
  ({ level, message, stack, timestamp }) => {
    const line = `${String(timestamp)} - ${level}: ${String(message)}`;

    // Messages about uncaught exceptions already include the stack trace.
    return typeof stack === 'string' && !line.includes(stack)
      ? `${line}\n${stack}`
      : line;
  },
);
