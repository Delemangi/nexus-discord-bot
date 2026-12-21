// Imported first by the entry point, so that values from .env are available
// to every module that reads process.env while loading (such as the logger).
try {
  process.loadEnvFile();
} catch {
  // .env file is optional
}
