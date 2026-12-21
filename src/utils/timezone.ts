import * as chrono from 'chrono-node';

const OFFSET_PATTERN =
  /^GMT(?:(?<sign>[+-])(?<hours>\d{2}):(?<minutes>\d{2}))?$/u;

const timeZones = new Set(Intl.supportedValuesOf('timeZone'));

// Accepts IANA names such as Europe/Skopje, plus UTC.
export const isValidTimeZone = (timeZone: string) =>
  timeZone === 'UTC' || timeZones.has(timeZone);

export const searchTimeZones = (query: string, limit = 25) => {
  const needle = query.trim().toLowerCase().replaceAll(' ', '_');

  return [...new Set(['UTC', ...timeZones])]
    .filter((timeZone) => timeZone.toLowerCase().includes(needle))
    .slice(0, limit);
};

// The UTC offset of a time zone at a given moment, in minutes.
export const getTimeZoneOffset = (timeZone: string, date: Date) => {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value;
  const groups = OFFSET_PATTERN.exec(name ?? '')?.groups;

  if (groups?.['sign'] === undefined) {
    return 0;
  }

  const minutes = Number(groups['hours']) * 60 + Number(groups['minutes']);

  return groups['sign'] === '-' ? -minutes : minutes;
};

// Parses natural language such as "tomorrow at 3pm" as a time in the given
// zone (or the server's when there is none). The offset is taken at the
// parsed date, so times across a daylight saving change come out right.
export const parseReminderTime = (
  text: string,
  now: Date,
  timeZone?: string,
): Date | null => {
  if (timeZone === undefined) {
    return chrono.parseDate(text, now, { forwardDate: true });
  }

  const parse = (offset: number) =>
    chrono.parseDate(
      text,
      { instant: now, timezone: offset },
      { forwardDate: true },
    );

  const nowOffset = getTimeZoneOffset(timeZone, now);
  const first = parse(nowOffset);

  if (first === null) {
    return null;
  }

  const dateOffset = getTimeZoneOffset(timeZone, first);

  return dateOffset === nowOffset ? first : parse(dateOffset);
};

// Whether the text names a time of day ("at 3pm", "tomorrow 9:00"), which is
// read in a timezone, unlike relative times such as "in 2 hours".
export const hasClockTime = (text: string) =>
  chrono
    .parse(text, new Date(), { forwardDate: true })
    .some(
      (result) =>
        result.start.isCertain('hour') &&
        !result.tags().has('result/relativeDate'),
    );
