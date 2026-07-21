import fs from 'node:fs';
import path from 'node:path';
import chokidar from 'chokidar';
import { indexFile, hashBytes } from '../ast/indexer.js';

const DEBOUNCE_DELAY_MS = 250;

const supportedExts = new Set(['.js', '.jsx', '.mjs', '.ts', '.tsx', '.py', '.go', '.rs']);
const ignoredDirs = new Set([
  'node_modules', '.git', 'dist', 'build', 'vendor', 'target', '__pycache__', '.cache',
]);

export class Watcher {
  constructor(root, pool, database) {
    this.root = root;
    this.pool = pool;
    this.db = database;
    this.pending = new Map();
  }

  // run starts watching and resolves once stopped.
  run() {
    this.watcher = chokidar.watch(this.root, {
      ignored: (p) => {
        const parts = p.split(path.sep);
        return parts.some((part) => ignoredDirs.has(part));
      },
      ignoreInitial: true,
      persistent: true,
    });

    const onEvent = (filePath) => {
      if (!this.shouldIndex(filePath)) return;
      this.pending.set(filePath, Date.now());
    };

    this.watcher.on('add', onEvent);
    this.watcher.on('change', onEvent);
    this.watcher.on('unlink', (filePath) => {
      if (!this.shouldIndex(filePath)) return;
      this.db.deleteFile(filePath);
      console.log(`watcher: removed from index: ${filePath}`);
    });

    this.timer = setInterval(() => this.flush(), DEBOUNCE_DELAY_MS);
    console.log(`watcher: monitoring ${this.root}`);
  }

  stop() {
    clearInterval(this.timer);
    this.watcher?.close();
  }

  async flush() {
    const cutoff = Date.now() - DEBOUNCE_DELAY_MS;
    const ready = [];
    for (const [filePath, ts] of this.pending) {
      if (ts < cutoff) {
        ready.push(filePath);
        this.pending.delete(filePath);
      }
    }

    for (const filePath of ready) {
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue; // file gone by the time we got here
      }
      if (stat.isDirectory()) continue;

      let src;
      try {
        src = fs.readFileSync(filePath);
      } catch (err) {
        console.warn(`watcher: read ${filePath}: ${err.message}`);
        continue;
      }
      const hash = await hashBytes(src);
      const existing = this.db.getFile(filePath);
      if (existing && existing.xxh3_hash === hash) continue; // unchanged

      console.log(`watcher: re-indexing ${filePath}`);
      try {
        await indexFile(this.pool, this.db, filePath);
      } catch (err) {
        console.warn(`watcher: index error ${filePath}: ${err.message}`);
      }
    }
  }

  shouldIndex(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (!supportedExts.has(ext)) return false;
    const parts = filePath.split(path.sep);
    return !parts.some((part) => ignoredDirs.has(part));
  }
}
