// How often to check if today's backup still has to be made.
export const BACKUP_CHECK_INTERVAL = 60 * 60 * 1_000;

export const BACKUP_RETENTION_DAYS = 7;

// How long deleted data can stay in backups: the server is backed up too, for
// another week, along with the backups above.
export const DELETED_DATA_DAYS = 14;
