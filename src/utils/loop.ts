import { logger } from '@/logger/index.js';

// Runs a task now and then again `interval` after each run finishes, so a slow
// run can never overlap the next one. The returned function stops the loop and
// resolves once any run in progress has finished, so shutdown never interrupts
// one.
export const startLoop = (
  run: () => Promise<void> | void,
  interval: number,
  errorMessage: string,
) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let currentRun: Promise<void> = Promise.resolve();

  const tick = async () => {
    try {
      await run();
    } catch (error) {
      logger.error(errorMessage, error);
    }

    if (!stopped) {
      timer = setTimeout(() => {
        currentRun = tick();
      }, interval);
    }
  };

  currentRun = tick();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await currentRun;
  };
};
