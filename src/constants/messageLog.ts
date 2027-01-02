export const MESSAGE_LOG_SWEEP_INTERVAL = 10 * 60 * 1_000;
// Messages are only kept in memory, so that the log can show what an edited or
// deleted one said. Together with the time until the next sweep, this is a day.
export const MESSAGE_LOG_LIFETIME =
  24 * 60 * 60 * 1_000 - MESSAGE_LOG_SWEEP_INTERVAL;
export const MAX_LOGGED_MESSAGES_PER_GUILD = 1_000;
export const MAX_LOGGED_MESSAGES = 20_000;

// When more changes than this wait to be posted, they are posted together as
// one file, as Discord only takes about one message per second in a channel.
export const MAX_SINGLE_POSTS = 5;
// Of each server. More than these are counted instead, edits first.
export const MAX_WAITING_MESSAGES = 1_000;
// Discord refuses files over 10 MB.
export const MAX_MESSAGE_LOG_FILE_SIZE = 8 * 1_024 * 1_024;
