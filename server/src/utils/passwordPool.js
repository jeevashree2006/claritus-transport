/**
 * Password checks on a small pool of worker threads (Node's built-in worker_threads, no extra package).
 *
 * Why: bcryptjs runs on the main thread, so 300 people signing in at the same moment were checked one
 * after another (about 19 s for the last one) and every other request waited behind them. With the pool,
 * checks run in parallel on several CPU cores and the main thread keeps serving pages.
 *
 *   comparePassword(password, hash) -> Promise<boolean>     (same result as bcrypt.compare)
 *
 * Pool size: PASSWORD_WORKERS in server/.env, default = CPU cores - 1, at most 8. If a worker can't be
 * started or crashes, the check falls back to bcryptjs on the main thread, so sign-in never breaks.
 */
import { logger } from './logger.js';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

const SIZE = Math.max(1, Math.min(Number(process.env.PASSWORD_WORKERS) || os.cpus().length - 1, 8));

const MAX_RESTARTS = 3; // after this many crashes, stop restarting workers and check on the main thread

let workers = null;
let restarts = 0;
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject, worker, password, hash }

function spawn() {
  // execArgv: [] - workers must not inherit the API's own Node flags (--watch, --input-type, ...).
  const worker = new Worker(new URL('./password.worker.js', import.meta.url), { execArgv: [] });
  worker.load = 0;
  worker.retired = false;
  worker.unref(); // never keeps the process alive on shutdown
  worker.on('message', ({ id, ok, error }) => {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    worker.load -= 1;
    if (error) job.reject(new Error(error));
    else job.resolve(ok);
  });
  const fail = (error) => {
    if (worker.retired) return; // 'error' is followed by 'exit': handle the crash once
    worker.retired = true;
    // Retire this worker: its waiting checks are redone on the main thread.
    workers = (workers || []).filter((w) => w !== worker);
    for (const [id, job] of pending) {
      if (job.worker !== worker) continue;
      pending.delete(id);
      bcrypt.compare(job.password, job.hash).then(job.resolve, job.reject);
    }
    restarts += 1;
    if (restarts > MAX_RESTARTS) {
      if (restarts === MAX_RESTARTS + 1) logger.warn(`[auth] Password workers keep stopping (${error?.message || error}); checking on the main thread.`);
      return;
    }
    logger.warn(`[auth] Password worker stopped (${error?.message || error}); starting a new one.`);
    try {
      workers.push(spawn());
    } catch {
      /* the main-thread fallback in comparePassword keeps working */
    }
  };
  worker.on('error', fail);
  worker.on('exit', (code) => code !== 0 && fail(new Error(`exit code ${code}`)));
  return worker;
}

function start() {
  workers = [];
  try {
    for (let i = 0; i < SIZE; i++) workers.push(spawn());
  } catch (error) {
    logger.warn(`[auth] Password workers could not start (${error.message}); checking on the main thread.`);
  }
}

/** Same as bcrypt.compare(password, hash), run on the least busy worker thread. */
export function comparePassword(password, hash) {
  if (!workers) start();
  if (!workers.length) return bcrypt.compare(password, hash);
  const worker = workers.reduce((a, b) => (b.load < a.load ? b : a));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, worker, password, hash });
    worker.load += 1;
    worker.postMessage({ id, password, hash });
  });
}
