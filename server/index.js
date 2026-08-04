import { initDB, DEFAULT_DB_PATH } from './db.js';
import { createApp } from './app.js';

const PORT = process.env.PORT || 8787;
const DB_PATH = process.env.DB_PATH || DEFAULT_DB_PATH;

initDB(DB_PATH);
const app = createApp();

const server = app.listen(PORT, '127.0.0.1');

// Use the 'listening' event, not the listen() callback: on a bind failure node
// still invokes the callback (with a null address), which makes a port clash
// look like a successful start.
server.on('listening', () => {
  console.log(`Investment tracker API listening on http://127.0.0.1:${PORT}`);
  console.log(`Database: ${DB_PATH}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use — the API server did not start.`);
    console.error(`Free that port, or pick another one: PORT=8799 npm run server`);
  } else {
    console.error(`Could not start the API server: ${err.message}`);
  }
  process.exit(1);
});
