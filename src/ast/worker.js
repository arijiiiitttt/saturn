import { Worker } from 'node:worker_threads';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerScript = path.join(__dirname, 'worker_thread.js');

// Pool manages N worker threads processing parse jobs concurrently,
// mirroring the bounded goroutine pool in the original Go implementation.
export class Pool {
  constructor(n) {
    this.size = n > 0 ? n : os.cpus().length;
    this.workers = [];
    this.nextWorker = 0;
    this.pending = new Map();
    this.jobCounter = 0;
    this.shutDown = false;

    for (let i = 0; i < this.size; i++) {
      const w = new Worker(workerScript);
      w.on('message', (msg) => {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error));
        else entry.resolve(msg.result);
      });
      w.on('error', (err) => {
        for (const [id, entry] of this.pending) {
          entry.reject(err);
          this.pending.delete(id);
        }
      });
      this.workers.push(w);
    }
  }

  // Submit enqueues a parse job and returns a promise for the result.
  submit(filePath, source) {
    if (this.shutDown) return Promise.reject(new Error('pool is shut down'));
    const id = ++this.jobCounter;
    const worker = this.workers[this.nextWorker];
    this.nextWorker = (this.nextWorker + 1) % this.workers.length;

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, path: filePath, source });
    });
  }

  async shutdown() {
    this.shutDown = true;
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}
