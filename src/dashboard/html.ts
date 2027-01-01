const SPECIAL_CHARACTERS = /["&'<>]/gu;

type Value = false | Html | Html[] | number | string | undefined;

// HTML that is safe to send. Only made by `html`, which escapes what it is
// given unless that is HTML itself.
export class Html {
  constructor(readonly text: string) {}
}

const toText = (value: Value): string => {
  if (value === undefined || value === false) return '';
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return value.map(({ text }) => text).join('');

  return String(value).replaceAll(
    SPECIAL_CHARACTERS,
    (character) => `&#${String(character.codePointAt(0))};`,
  );
};

export const html = (parts: TemplateStringsArray, ...values: Value[]) =>
  new Html(
    parts
      .map((part, index) =>
        index < values.length ? part + toText(values[index]) : part,
      )
      .join(''),
  );
