import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from './app.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const configuredFile = process.env.DATA_FILE || 'data/database.sqlite';
const legacySetting = extname(configuredFile).toLowerCase() === '.json';
const dataFile = resolve(root, legacySetting ? configuredFile.slice(0, -5) + '.sqlite' : configuredFile);
const server = createApplication({
  dataFile,
  legacyFile: process.env.LEGACY_DATA_FILE
    ? resolve(root, process.env.LEGACY_DATA_FILE)
    : legacySetting ? resolve(root, configuredFile) : resolve(dirname(dataFile), 'database.json'),
  production: process.env.NODE_ENV === 'production',
  adminPassword: process.env.ADMIN_PASSWORD,
  ...(process.env.ALLOWED_ORIGINS ? { allowedOrigins: process.env.ALLOWED_ORIGINS.split(',').map(value => value.trim()).filter(Boolean) } : {}),
});
server.listen(Number(process.env.PORT) || 3000, process.env.HOST || '127.0.0.1', () => {
  console.log(`Student Admin API: http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3000}`);
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
