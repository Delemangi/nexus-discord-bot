import { logger } from '@/logger/index.js';

// Loaded before every test file by the `test` script, so tests use an
// in-memory database and never touch data/nexus.db.
process.env['DATABASE_PATH'] = ':memory:';

logger.silent = true;
