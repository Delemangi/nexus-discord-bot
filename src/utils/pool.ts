import { logger } from '@/logger/index.js';

// Runs tasks side by side, at most `limit` at a time and one per key, so that
// a slow one holds up only what shares its key.
export const createPool = (limit: number, errorMessage: string) => {
  const running = new Map<string, Promise<void>>();
  const waiting = new Map<string, () => Promise<void>>();

  const startWaiting = () => {
    for (const [key, task] of waiting) {
      if (running.size >= limit) return;

      const run = async () => {
        try {
          await task();
        } catch (error) {
          logger.error(errorMessage, error);
        }

        running.delete(key);
        startWaiting();
      };

      waiting.delete(key);
      running.set(key, run());
    }
  };

  return {
    // Skipped while the key is running; replaces a task that is still waiting.
    add: (key: string, task: () => Promise<void>) => {
      if (running.has(key)) return;

      waiting.set(key, task);
      startWaiting();
    },
    // Resolves once every task has finished.
    idle: async () => {
      while (running.size > 0) await Promise.all(running.values());
    },
  };
};

export type Pool = ReturnType<typeof createPool>;
