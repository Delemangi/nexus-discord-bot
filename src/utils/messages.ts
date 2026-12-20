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
