// Creates a function that runs tasks with the same key one after another.
export const createLock = () => {
  // The last task of each key that has one in progress.
  const tasks = new Map<string, Promise<unknown>>();

  return async <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = tasks.get(key);
    const current = (async () => {
      // A failure of the previous task is reported by whoever started it.
      await Promise.allSettled([previous]);

      return task();
    })();

    tasks.set(key, current);

    try {
      return await current;
    } finally {
      if (tasks.get(key) === current) tasks.delete(key);
    }
  };
};
