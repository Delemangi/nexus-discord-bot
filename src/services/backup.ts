import { BACKUP_CHECK_INTERVAL } from '@/constants/backup.js';
import { backUpDatabase } from '@/db/index.js';
import { logger } from '@/logger/index.js';
import { startLoop } from '@/utils/loop.js';

export const startDatabaseBackups = () =>
  startLoop(
    () => {
      if (backUpDatabase()) logger.info('Backed up the database');
    },
    BACKUP_CHECK_INTERVAL,
    'Failed to back up the database:',
  );
