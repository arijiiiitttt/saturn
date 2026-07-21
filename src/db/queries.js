import { openDB } from './sqlite.js';

export class DB {
  constructor(dbPath) {
    this.sql = openDB(dbPath);
  }

  close() {
    this.sql.close();
  }

  // ─── Files ──────────────────────────────────────────────────────────────
  getFile(filePath) {
    const row = this.sql.prepare(
      'SELECT id, path, language, xxh3_hash, size_bytes, indexed_at FROM files WHERE path = ?'
    ).get(filePath);
    return row ?? null;
  }

  upsertFile(filePath, language, hash, size) {
    this.sql.prepare(`
      INSERT INTO files (path, language, xxh3_hash, size_bytes, indexed_at)
      VALUES (?, ?, ?, ?, unixepoch())
      ON CONFLICT(path) DO UPDATE SET
        language = excluded.language,
        xxh3_hash = excluded.xxh3_hash,
        size_bytes = excluded.size_bytes,
        indexed_at = unixepoch()
    `).run(filePath, language, hash, size);
    return this.getFile(filePath).id;
  }

  deleteFile(filePath) {
    this.sql.prepare('DELETE FROM files WHERE path = ?').run(filePath);
  }

  allFiles() {
    return this.sql.prepare(
      'SELECT id, path, language, xxh3_hash, size_bytes, indexed_at FROM files'
    ).all();
  }

  // ─── Nodes ──────────────────────────────────────────────────────────────
  insertNode(n) {
    const meta = JSON.stringify(n.metadata ?? {});
    const res = this.sql.prepare(`
      INSERT INTO nodes
        (file_id, kind, name, qualified, line_start, line_end,
         signature, doc_comment, is_exported, is_async, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      n.fileId, n.kind, n.name, n.qualified || null,
      n.lineStart || 0, n.lineEnd || 0, n.signature || null, n.docComment || null,
      n.isExported ? 1 : 0, n.isAsync ? 1 : 0, meta
    );
    return res.lastInsertRowid;
  }

  deleteNodesByFile(fileId) {
    this.sql.prepare('DELETE FROM nodes WHERE file_id = ?').run(fileId);
  }

  findNodes(kind, nameQuery) {
    let query = `
      SELECT n.id, n.file_id as fileId, f.path as filePath, n.kind, n.name,
             COALESCE(n.qualified,'') as qualified,
             n.line_start as lineStart, n.line_end as lineEnd,
             COALESCE(n.signature,'') as signature, COALESCE(n.doc_comment,'') as docComment,
             n.is_exported as isExported, n.is_async as isAsync,
             COALESCE(n.metadata,'{}') as metadata
      FROM nodes n JOIN files f ON n.file_id = f.id
      WHERE 1=1
    `;
    const args = [];
    if (kind) {
      query += ' AND n.kind = ?';
      args.push(kind);
    }
    if (nameQuery) {
      query += ' AND n.name LIKE ?';
      args.push(`%${nameQuery}%`);
    }
    return this._scanNodes(query, args);
  }

  allNodes() {
    return this._scanNodes(`
      SELECT n.id, n.file_id as fileId, f.path as filePath, n.kind, n.name,
             COALESCE(n.qualified,'') as qualified,
             n.line_start as lineStart, n.line_end as lineEnd,
             COALESCE(n.signature,'') as signature, COALESCE(n.doc_comment,'') as docComment,
             n.is_exported as isExported, n.is_async as isAsync,
             COALESCE(n.metadata,'{}') as metadata
      FROM nodes n JOIN files f ON n.file_id = f.id
    `, []);
  }

  _scanNodes(query, args) {
    const rows = this.sql.prepare(query).all(...args);
    for (const r of rows) {
      r.isExported = !!r.isExported;
      r.isAsync = !!r.isAsync;
      try { r.metadata = JSON.parse(r.metadata); } catch { r.metadata = {}; }
    }
    return rows;
  }

  // ─── Edges ──────────────────────────────────────────────────────────────
  insertEdge(fromId, toId, kind, weight = 1.0) {
    this.sql.prepare(`
      INSERT OR IGNORE INTO edges (from_id, to_id, kind, weight)
      VALUES (?, ?, ?, ?)
    `).run(fromId, toId, kind, weight);
  }

  allEdges() {
    return this.sql.prepare(
      'SELECT id, from_id as fromId, to_id as toId, kind, weight FROM edges'
    ).all();
  }

  // ─── Recursive CTE traversals ───────────────────────────────────────────
  traceCallers(targetNodeId, maxDepth) {
    return this._scanNodes(`
      WITH RECURSIVE callers(id, depth) AS (
        SELECT from_id, 1 FROM edges WHERE to_id = ? AND kind = 'CALLS'
        UNION ALL
        SELECT e.from_id, c.depth + 1
        FROM edges e
        JOIN callers c ON e.to_id = c.id
        WHERE e.kind = 'CALLS' AND c.depth < ?
      )
      SELECT DISTINCT n.id, n.file_id as fileId, f.path as filePath, n.kind, n.name,
             COALESCE(n.qualified,'') as qualified,
             n.line_start as lineStart, n.line_end as lineEnd,
             COALESCE(n.signature,'') as signature, COALESCE(n.doc_comment,'') as docComment,
             n.is_exported as isExported, n.is_async as isAsync,
             COALESCE(n.metadata,'{}') as metadata
      FROM callers c
      JOIN nodes n ON c.id = n.id
      JOIN files f ON n.file_id = f.id
    `, [targetNodeId, maxDepth]);
  }

  traceCallees(sourceNodeId, maxDepth) {
    return this._scanNodes(`
      WITH RECURSIVE callees(id, depth) AS (
        SELECT to_id, 1 FROM edges WHERE from_id = ? AND kind = 'CALLS'
        UNION ALL
        SELECT e.to_id, c.depth + 1
        FROM edges e
        JOIN callees c ON e.from_id = c.id
        WHERE e.kind = 'CALLS' AND c.depth < ?
      )
      SELECT DISTINCT n.id, n.file_id as fileId, f.path as filePath, n.kind, n.name,
             COALESCE(n.qualified,'') as qualified,
             n.line_start as lineStart, n.line_end as lineEnd,
             COALESCE(n.signature,'') as signature, COALESCE(n.doc_comment,'') as docComment,
             n.is_exported as isExported, n.is_async as isAsync,
             COALESCE(n.metadata,'{}') as metadata
      FROM callees c
      JOIN nodes n ON c.id = n.id
      JOIN files f ON n.file_id = f.id
    `, [sourceNodeId, maxDepth]);
  }

  findImpacted(nodeId, maxDepth) {
    return this._scanNodes(`
      WITH RECURSIVE impacted(id, depth) AS (
        SELECT from_id, 1 FROM edges WHERE to_id = ?
        UNION ALL
        SELECT e.from_id, i.depth + 1
        FROM edges e
        JOIN impacted i ON e.to_id = i.id
        WHERE i.depth < ?
      )
      SELECT DISTINCT n.id, n.file_id as fileId, f.path as filePath, n.kind, n.name,
             COALESCE(n.qualified,'') as qualified,
             n.line_start as lineStart, n.line_end as lineEnd,
             COALESCE(n.signature,'') as signature, COALESCE(n.doc_comment,'') as docComment,
             n.is_exported as isExported, n.is_async as isAsync,
             COALESCE(n.metadata,'{}') as metadata
      FROM impacted i
      JOIN nodes n ON i.id = n.id
      JOIN files f ON n.file_id = f.id
    `, [nodeId, maxDepth]);
  }

  findDeadCode(kind) {
    let q = `
      SELECT n.id, n.file_id as fileId, f.path as filePath, n.kind, n.name,
             COALESCE(n.qualified,'') as qualified,
             n.line_start as lineStart, n.line_end as lineEnd,
             COALESCE(n.signature,'') as signature, COALESCE(n.doc_comment,'') as docComment,
             n.is_exported as isExported, n.is_async as isAsync,
             COALESCE(n.metadata,'{}') as metadata
      FROM nodes n
      JOIN files f ON n.file_id = f.id
      WHERE n.kind != 'FILE'
        AND n.kind != 'PACKAGE'
        AND NOT EXISTS (SELECT 1 FROM edges e WHERE e.to_id = n.id)
    `;
    const args = [];
    if (kind) {
      q += ' AND n.kind = ?';
      args.push(kind);
    }
    return this._scanNodes(q, args);
  }

  // ─── HTTP routes ────────────────────────────────────────────────────────
  insertRoute(method, pattern, handlerNodeId, fileId, lineStart) {
    this.sql.prepare(`
      INSERT OR REPLACE INTO http_routes (method, pattern, handler_node_id, file_id, line_start)
      VALUES (?, ?, ?, ?, ?)
    `).run(method, pattern, handlerNodeId || null, fileId || null, lineStart);
  }

  allRoutes() {
    const rows = this.sql.prepare(`
      SELECT r.id, r.method, r.pattern,
             r.handler_node_id as handlerNodeId, r.file_id as fileId,
             COALESCE(f.path, '') as filePath, COALESCE(n.name, '') as handlerName,
             r.line_start as lineStart
      FROM http_routes r
      LEFT JOIN files f ON r.file_id = f.id
      LEFT JOIN nodes n ON r.handler_node_id = n.id
    `).all();
    return rows;
  }

  // ─── Stats ──────────────────────────────────────────────────────────────
  getStats() {
    const count = (table) => this.sql.prepare(`SELECT COUNT(*) as c FROM ${table}`).get().c;
    return {
      files: count('files'),
      nodes: count('nodes'),
      edges: count('edges'),
      routes: count('http_routes'),
    };
  }
}
