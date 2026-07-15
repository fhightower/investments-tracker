import { initDB, DEFAULT_DB_PATH } from './db.js';
import { createApp } from './app.js';

const PORT = process.env.PORT || 8787;
const DB_PATH = process.env.DB_PATH || DEFAULT_DB_PATH;

initDB(DB_PATH);
const app = createApp();

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Investment tracker API listening on http://127.0.0.1:${PORT}`);
  console.log(`Database: ${DB_PATH}`);
});
