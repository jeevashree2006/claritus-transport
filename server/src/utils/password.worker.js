/**
 * Worker thread for passwordPool.js: checks one password against its bcrypt hash per message.
 * bcryptjs is pure JavaScript and CPU-heavy (~60 ms a check at cost 10); running it here keeps
 * the API's main thread free and lets several logins be checked at once on different cores.
 */
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', ({ id, password, hash }) => {
  try {
    parentPort.postMessage({ id, ok: bcrypt.compareSync(String(password), String(hash)) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
