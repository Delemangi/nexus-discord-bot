// Called by test files that write to the database, before any test runs, so a
// run without tests/setup.ts (for example `node --test` on a single file) fails
// instead of changing data/nexus.db.
export const requireTestDatabase = () => {
  if (process.env['DATABASE_PATH'] !== ':memory:') {
    throw new Error(
      'Tests must use the in-memory database: run them with `npm test`.',
    );
  }
};
