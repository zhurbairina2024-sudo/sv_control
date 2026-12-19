// Точка входа SV Control: инициализация БД, HTTP-сервер на 0.0.0.0:PORT.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb } from './db.js';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const port = Number(process.env.PORT) || 3000;
const host = '0.0.0.0';
const dbFile = process.env.DB_FILE || path.join(ROOT, 'data', 'sv-control.sqlite');

const db = await initDb({ file: dbFile, persist: true });
console.log(`[SV Control] База данных: ${dbFile}`);
const app = createApp();
const server = app.listen(port, host, () => {
  console.log(`[SV Control] Сервер запущен: http://${host}:${port}`);
});

function shutdown(signal) {
  console.log(`[SV Control] Получен ${signal}, завершение работы…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export { app, server, db };
