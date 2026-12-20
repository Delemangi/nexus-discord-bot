// Joins lines until the next one would exceed maxLength, then notes how many were left out.
export const joinWithinLimit = (
  lines: string[],
  separator: string,
  maxLength: number,
) => {
  let content = '';
  let included = 0;

  for (const line of lines) {
    const next = included === 0 ? line : `${content}${separator}${line}`;

    if (next.length > maxLength) {
      break;
    }

    content = next;
    included++;
  }

  const omitted = lines.length - included;

  if (omitted === 0) {
    return content;
  }

  const note = `*…and ${omitted} more*`;

  return included === 0 ? note : `${content}${separator}${note}`;
};

// Cuts text to maxLength characters, ending with an ellipsis, without leaving
// half of a surrogate pair at the end.
export const truncateText = (text: string, maxLength: number) => {
  if (text.length <= maxLength) {
    return text;
  }

  let truncated = text.slice(0, Math.max(0, maxLength - 1));
  const lastCode = truncated.codePointAt(truncated.length - 1) ?? 0;

  if (lastCode >= 0xd8_00 && lastCode <= 0xdb_ff) {
    truncated = truncated.slice(0, -1);
  }

  return `${truncated}…`;
};
