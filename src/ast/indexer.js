import fs from 'node:fs';
import path from 'node:path';
import xxhash from 'xxhash-wasm';

let hasher = null;
async function getHasher() {
  if (!hasher) hasher = await xxhash();
  return hasher;
}

export async function hashBytes(buf) {
  const h = await getHasher();
  return h.h64Raw(buf).toString(16);
}

const ignoreDirs = new Set([
  'node_modules', '.git', '.svn', 'dist', 'build', 'out',
  '.next', '.nuxt', '__pycache__', '.cache', 'vendor', 'target',
  '.cargo', 'coverage', '.nyc_output', 'bin', 'obj',
]);

const supportedExts = {
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript',
  '.py': 'python', '.go': 'go', '.rs': 'rust',
};

function walk(dir, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (ignoreDirs.has(entry.name) || entry.name.startsWith('.')) continue;
      walk(path.join(dir, entry.name), out);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (supportedExts[ext]) out.push(path.join(dir, entry.name));
  }
}

// IndexRepository walks repoRoot, parses every supported file in parallel,
// and persists the extracted graph to the database. Returns files indexed.
export async function indexRepository(pool, database, repoRoot) {
  const paths = [];
  try {
    walk(repoRoot, paths);
  } catch (err) {
    throw new Error(`walk: ${err.message}`);
  }

  const pending = [];
  for (const filePath of paths) {
    let src;
    try {
      src = fs.readFileSync(filePath);
    } catch {
      continue;
    }
    const hash = await hashBytes(src);
    const existing = database.getFile(filePath);
    if (existing && existing.xxh3_hash === hash) continue; // unchanged — skip

    pending.push({ path: filePath, promise: pool.submit(filePath, src) });
  }

  let indexed = 0;
  for (const p of pending) {
    let result;
    try {
      result = await p.promise;
    } catch (err) {
      console.warn(`parse error: ${p.path}: ${err.message}`);
      continue;
    }
    const src = fs.readFileSync(p.path);
    try {
      await persistResult(database, p.path, result, src);
      indexed++;
    } catch (err) {
      console.warn(`persist error: ${p.path}: ${err.message}`);
    }
  }

  resolveCallEdges(database);
  return indexed;
}

// IndexFile performs an incremental re-index of a single file.
export async function indexFile(pool, database, filePath) {
  const src = fs.readFileSync(filePath);
  const result = await pool.submit(filePath, src);
  await persistResult(database, filePath, result, src);
  resolveCallEdges(database);
}

async function persistResult(database, filePath, result, src) {
  const ext = path.extname(filePath).toLowerCase();
  const lang = supportedExts[ext];
  const hash = await hashBytes(src);

  const fileId = database.upsertFile(filePath, lang, hash, src.length);
  database.deleteNodesByFile(fileId);

  const nameToId = {};
  for (const sym of result.symbols) {
    const nodeId = database.insertNode({
      fileId,
      kind: sym.kind,
      name: sym.name,
      qualified: sym.qualified,
      lineStart: sym.lineStart,
      lineEnd: sym.lineEnd,
      signature: sym.signature,
      docComment: sym.docComment,
      isExported: sym.isExported,
      isAsync: sym.isAsync,
      metadata: sym.metadata,
    });
    nameToId[sym.name] = nodeId;
  }

  for (const r of result.routes) {
    const handlerId = r.handlerName ? nameToId[r.handlerName] : undefined;
    database.insertRoute(r.method, r.pattern, handlerId, fileId, r.lineStart);
  }
}

// resolveCallEdges scans CALLS names recorded on each function node and
// links them to real node IDs in the database via a best-effort name match.
function resolveCallEdges(database) {
  const nodes = database.findNodes('FUNCTION', '');
  const nameMap = new Map();
  for (const n of nodes) {
    nameMap.set(n.name, n.id);
    if (n.qualified) nameMap.set(n.qualified, n.id);
  }
  for (const n of nodes) {
    const callNames = Array.isArray(n.metadata?.calls) ? n.metadata.calls : [];
    for (const calleeName of callNames) {
      const toId = nameMap.get(calleeName);
      if (toId) database.insertEdge(n.id, toId, 'CALLS', 1.0);
    }
  }
}
