export const CHECK_INTERVAL = 10_000;

// Reminders delivered more than this long after they were due get a note.
export const LATE_THRESHOLD = 60_000;

// Discord allows at most 5 action rows of 5 buttons each.
export const MAX_DELETE_BUTTONS = 25;

export const MAX_REMINDER_LENGTH = 1_000;

// Leaves headroom below Discord's 2000-character message limit for the header.
export const MAX_LIST_LENGTH = 1_800;

// Discord limits for autocomplete responses.
export const MAX_AUTOCOMPLETE_CHOICES = 25;
export const MAX_CHOICE_NAME_LENGTH = 100;
