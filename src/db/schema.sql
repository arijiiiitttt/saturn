-- internal/db/schema.sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Semantic Knowledge Graph — table definitions
-- WAL mode and all PRAGMA tuning are applied at connection time in sqlite.go.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── File registry ─────────────────────────────────────────────────────────────
-- Tracks every indexed source file with its content hash so the watcher can
-- skip unchanged files during incremental re-indexing.
CREATE TABLE IF NOT EXISTS files (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    path        TEXT    NOT NULL UNIQUE,
    language    TEXT    NOT NULL,
    xxh3_hash   TEXT    NOT NULL,
    size_bytes  INTEGER NOT NULL DEFAULT 0,
    indexed_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ── Graph nodes ───────────────────────────────────────────────────────────────
-- Every structural landmark extracted by the AST parser becomes a node.
-- kind ∈ { FILE, PACKAGE, FUNCTION, CLASS, INTERFACE, HTTP_ROUTE }
CREATE TABLE IF NOT EXISTS nodes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id     INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL,
    name        TEXT    NOT NULL,
    qualified   TEXT,                   -- e.g. "pkg.Receiver.MethodName"
    line_start  INTEGER NOT NULL DEFAULT 0,
    line_end    INTEGER NOT NULL DEFAULT 0,
    signature   TEXT,                   -- raw human-readable signature
    doc_comment TEXT,
    is_exported INTEGER NOT NULL DEFAULT 0,
    is_async    INTEGER NOT NULL DEFAULT 0,
    metadata    TEXT                    -- JSON blob for language-specific extras
);

CREATE INDEX IF NOT EXISTS idx_nodes_kind     ON nodes(kind);
CREATE INDEX IF NOT EXISTS idx_nodes_name     ON nodes(name);
CREATE INDEX IF NOT EXISTS idx_nodes_file_id  ON nodes(file_id);
CREATE INDEX IF NOT EXISTS idx_nodes_qual     ON nodes(qualified);

-- ── Graph edges ───────────────────────────────────────────────────────────────
-- Directed relationships between nodes.
-- kind ∈ { CALLS, IMPORTS, IMPLEMENTS, INHERITS, HANDLES, EXPORTS, REFERENCES }
CREATE TABLE IF NOT EXISTS edges (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id  INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    to_id    INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    kind     TEXT    NOT NULL,
    weight   REAL    NOT NULL DEFAULT 1.0,
    metadata TEXT,
    UNIQUE(from_id, to_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_edges_from_id ON edges(from_id);
CREATE INDEX IF NOT EXISTS idx_edges_to_id   ON edges(to_id);
CREATE INDEX IF NOT EXISTS idx_edges_kind    ON edges(kind);

-- ── HTTP route map ────────────────────────────────────────────────────────────
-- Flat lookup table for cross-service route bridging.
-- Populated from framework-specific patterns found in the AST.
CREATE TABLE IF NOT EXISTS http_routes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    method          TEXT    NOT NULL,   -- GET | POST | PUT | DELETE | PATCH | ANY
    pattern         TEXT    NOT NULL,
    handler_node_id INTEGER REFERENCES nodes(id) ON DELETE SET NULL,
    file_id         INTEGER REFERENCES files(id) ON DELETE CASCADE,
    line_start      INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_routes_pattern ON http_routes(pattern);
CREATE INDEX IF NOT EXISTS idx_routes_method  ON http_routes(method);
