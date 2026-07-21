import { parentPort } from 'node:worker_threads';
import { parseFile } from './parser.js';

parentPort.on('message', (job) => {
  try {
    const result = parseFile(job.path, Buffer.from(job.source));
    parentPort.postMessage({ id: job.id, path: job.path, result });
  } catch (err) {
    parentPort.postMessage({ id: job.id, path: job.path, error: err.message });
  }
});
