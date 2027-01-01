const MINUTE = 60_000;

// Returns a function that says whether something may happen once more this
// minute, counted for each key, such as a person.
export const createLimiter = (maxPerMinute: number) => {
  const counts = new Map<string, number>();

  return (key: string) => {
    if (counts.size === 0) {
      setTimeout(() => {
        counts.clear();
      }, MINUTE).unref();
    }

    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);

    return count <= maxPerMinute;
  };
};
