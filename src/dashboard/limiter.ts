const MINUTE = 60_000;

// Returns a function that says whether something may happen once more.
export const createLimiter = (maxPerMinute: number) => {
  let startedAt = 0;
  let count = 0;

  return () => {
    if (Date.now() - startedAt >= MINUTE) {
      startedAt = Date.now();
      count = 0;
    }

    count += 1;

    return count <= maxPerMinute;
  };
};
