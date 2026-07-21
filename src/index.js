#!/usr/bin/env node
import path from 'node:path';
import { DB } from './db/queries.js';
import { Pool } from './ast/worker.js';
import { indexRepository } from './ast/indexer.js';
import { Server } from './mcp/server.js';
import { Manager } from './sandbox/manager.js';
import { Watcher } from './watcher/daemon.js';
import { Tunnel } from './tunnel/tunnel.js';

const BANNER = `
╔══════════════════════════════════════════════════╗
║               Saturn  v1.0.0                     ║
║    Semantic Knowledge Graph · MCP Protocol       ║
║                                                  ║
║   terminal  →  stdio (Claude Code / Cursor)      ║
║   browser   →  SSE  (claude.ai via tunnel)       ║
╚══════════════════════════════════════════════════╝
`;

function parseArgs(argv) {
  const opts = {
    repo: '.',
    db: '.saturn.db',
    port: 3333,
    workers: 8,
    log: 'info',
    noTunnel: false,
    noStdio: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--repo') opts.repo = next();
    else if (a === '--db') opts.db = next();
    else if (a === '--port') opts.port = parseInt(next(), 10);
    else if (a === '--workers') opts.workers = parseInt(next(), 10);
    else if (a === '--log') opts.log = next();
    else if (a === '--no-tunnel') opts.noTunnel = true;
    else if (a === '--no-stdio') opts.noStdio = true;
  }
  return opts;
}

function printLocalInstructions(port) {
  console.error('');
  console.error('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.error('  Saturn is running locally');
  console.error('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.error('');
  console.error('  Terminal (Claude Code / Cursor):  already connected via stdio');
  console.error(`  Local SSE URL:  http://localhost:${port}/sse`);
  console.error('');
  console.error('  To expose to claude.ai, install cloudflared:');
  console.error('    macOS:  brew install cloudflared');
  console.error('    Linux:  see https://developers.cloudflare.com/cloudflared');
  console.error('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.error('');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.error(BANNER);

  const absRepo = path.resolve(opts.repo);
  const absDB = path.resolve(opts.db);

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error('shutting down…');
    cleanup().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const database = new DB(absDB);
  console.error(`database ready: ${absDB}`);

  const pool = new Pool(opts.workers);
  console.error(`ast pool ready: ${opts.workers} workers`);

  console.error(`indexing repository… ${absRepo}`);
  const start = Date.now();
  const indexed = await indexRepository(pool, database, absRepo);
  console.error(`index complete: ${indexed} files in ${Date.now() - start}ms`);

  let sandbox = null;
  try {
    sandbox = await Manager.create();
  } catch (err) {
    console.error(`sandbox unavailable (Docker not running?): ${err.message}`);
  }

  const watcher = new Watcher(absRepo, pool, database);
  watcher.run();
  console.error(`file watcher active: ${absRepo}`);

  const cfg = { database, pool, sandbox, repoRoot: absRepo, port: opts.port };

  let stdioServer = null;
  if (!opts.noStdio) {
    stdioServer = new Server({ ...cfg, transport: 'stdio' });
    console.error('stdio transport active (Claude Code / Cursor / Aider)');
    stdioServer.run().catch((err) => console.error(`stdio server error: ${err.message}`));
  }

  const sseServer = new Server({ ...cfg, transport: 'sse' });
  console.error(`SSE transport active on port ${opts.port}`);
  await sseServer.run();

  let tunnel = null;
  if (!opts.noTunnel) {
    await new Promise((r) => setTimeout(r, 500)); // let the SSE server bind first
    console.error('starting Cloudflare tunnel…');
    try {
      tunnel = await Tunnel.start(opts.port);
      tunnel.printInstructions();
    } catch (err) {
      console.error(`tunnel failed — SSE still available locally: ${err.message}`);
      printLocalInstructions(opts.port);
    }
  } else {
    printLocalInstructions(opts.port);
  }

  async function cleanup() {
    watcher.stop();
    tunnel?.stop();
    await pool.shutdown();
    database.close();
    console.error('saturn stopped');
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
