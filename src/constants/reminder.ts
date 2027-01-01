export const CHECK_INTERVAL = 10_000;

// Channels that are sent reminders at the same time.
export const MAX_PARALLEL_CHANNELS = 10;

// Reminders delivered more than this long after they were due get a note.
export const LATE_THRESHOLD = 60_000;

// Reminders that fail for a temporary reason are tried again after a minute,
// then after twice as long each time, up to an hour, for at most a day.
export const RETRY_BASE_DELAY = 60_000;
export const RETRY_MAX_DELAY = 60 * 60 * 1_000;
export const RETRY_WINDOW = 24 * 60 * 60 * 1_000;

// Discord allows at most 5 action rows of 5 buttons each.
export const MAX_DELETE_BUTTONS = 25;

export const MAX_REMINDER_LENGTH = 1_000;

// Keeps one person from flooding a channel or holding up other reminders.
export const MAX_REMINDERS_PER_USER = 50;

// Keeps replies that quote these inputs within Discord's message limit.
export const MAX_WHEN_LENGTH = 100;
export const MAX_TIME_ZONE_LENGTH = 100;

// Leaves headroom below Discord's 2000-character message limit for the header.
export const MAX_LIST_LENGTH = 1_800;

// Discord limits for autocomplete responses.
export const MAX_AUTOCOMPLETE_CHOICES = 25;
export const MAX_CHOICE_NAME_LENGTH = 100;

export const REMINDER_RECURRENCE = {
  Daily: 'daily',
  Monthly: 'monthly',
  Weekdays: 'weekdays',
  Weekly: 'weekly',
} as const;

export type ReminderRecurrence =
  (typeof REMINDER_RECURRENCE)[keyof typeof REMINDER_RECURRENCE];

export const RECURRENCE_LABELS = {
  [REMINDER_RECURRENCE.Daily]: 'every day',
  [REMINDER_RECURRENCE.Monthly]: 'every month',
  [REMINDER_RECURRENCE.Weekdays]: 'every weekday',
  [REMINDER_RECURRENCE.Weekly]: 'every week',
} as const satisfies Record<ReminderRecurrence, string>;

export const SNOOZE_OPTIONS = [
  { label: '10 minutes', minutes: 10 },
  { label: '1 hour', minutes: 60 },
  { label: '1 day', minutes: 1_440 },
] as const;

export const SNOOZE_CUSTOM_ID_PREFIX = 'snooze_reminder_';

// How long a delivered reminder can still be snoozed.
export const SNOOZE_WINDOW = 24 * 60 * 60 * 1_000;

// "Remind me about this" on a message. The custom ID of its form carries the
// message's ID.
export const REMIND_MESSAGE_COMMAND = 'Remind me about this';
export const REMIND_MESSAGE_CUSTOM_ID_PREFIX = 'remind_message_';
export const REMIND_MESSAGE_INPUT = { Text: 'text', When: 'when' } as const;

// Leaves room for the link to the message.
export const MAX_MESSAGE_REMINDER_LENGTH = MAX_REMINDER_LENGTH - 100;
export const MAX_EXCERPT_LENGTH = 200;
