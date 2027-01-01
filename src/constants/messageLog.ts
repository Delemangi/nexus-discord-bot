// Messages are only kept in memory, so that the log can show what an edited or
// deleted one said.
export const MESSAGE_LOG_LIFETIME = 24 * 60 * 60 * 1_000;
export const MESSAGE_LOG_SWEEP_INTERVAL = 10 * 60 * 1_000;
export const MAX_LOGGED_MESSAGES_PER_GUILD = 1_000;
export const MAX_LOGGED_MESSAGES = 50_000;

// Changes of a server that wait to be posted. Discord only takes about one
// message per second in a channel, so more than these are counted instead.
export const MAX_PENDING_POSTS = 30;
