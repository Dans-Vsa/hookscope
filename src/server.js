import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createApp } from './app.js';
import { openStore } from './store.js';

const port = Number(process.env.PORT ?? 4600);
const host = process.env.HOST ?? '127.0.0.1';
const file = process.env.HOOKSCOPE_DB ?? 'data/hookscope.db';

mkdirSync(dirname(file), { recursive: true });
const store = openStore(file);
const server = createApp(store);

server.on('error', (error) => {
  console.error(`Cannot listen on ${host}:${port}: ${error.message}`);
  process.exitCode = 1;
  store.close();
});
server.listen(port, host, () => console.log(`hookscope is listening on http://${host}:${port}`));

process.on('SIGINT', () => {
  server.close(() => store.close());
  server.closeAllConnections();
});
