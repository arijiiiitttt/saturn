import Database from 'better-sqlite3';

// Approximate costs per 1M tokens (Claude Sonnet 4 pricing as baseline).
const COST_PER_1M_TOKENS_IN = 3.0;
const COST_PER_1M_TOKENS_OUT = 15.0;

// Approximate output token counts for Saturn tool responses.
const AVG_TOKENS = {
  get_architecture: 800,
  find_symbol: 400,
  trace_callers: 600,
  trace_callees: 600,
  run_impact_analysis: 700,
  find_dead_code: 500,
  get_http_routes: 450,
  get_file_symbols: 500,
  get_dependencies: 400,
  detect_clusters: 600,
  get_class_hierarchy: 400,
  get_stats: 150,
  validate_patch: 300,
  refresh_index: 100,
};

export function estimateTokens(toolName, inputJSON) {
  const inTok = Math.max(50, Math.floor((inputJSON?.length || 0) / 4));
  const outTok = AVG_TOKENS[toolName] ?? 300;
  return { in: inTok, out: outTok };
}

export function calculateCost(tokensIn, tokensOut) {
  return (tokensIn / 1_000_000) * COST_PER_1M_TOKENS_IN + (tokensOut / 1_000_000) * COST_PER_1M_TOKENS_OUT;
}

export class Tracer {
  constructor(dbPath) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.activeSession = null;
    this.pendingReasoning = '';
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trace_sessions (
        id           TEXT    PRIMARY KEY,
        started_at   INTEGER NOT NULL,
        ended_at     INTEGER,
        agent_name   TEXT    NOT NULL DEFAULT 'unknown',
        repo_root    TEXT    NOT NULL DEFAULT '',
        total_cost   REAL    NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        step_count   INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS trace_steps (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id   TEXT    NOT NULL REFERENCES trace_sessions(id) ON DELETE CASCADE,
        tool_name    TEXT    NOT NULL,
        input_params TEXT    NOT NULL DEFAULT '{}',
        output       TEXT    NOT NULL DEFAULT '{}',
        started_at   INTEGER NOT NULL,
        duration_ms  INTEGER NOT NULL DEFAULT 0,
        tokens_in    INTEGER NOT NULL DEFAULT 0,
        tokens_out   INTEGER NOT NULL DEFAULT 0,
        cost_usd     REAL    NOT NULL DEFAULT 0,
        status       TEXT    NOT NULL DEFAULT 'ok',
        error_msg    TEXT    NOT NULL DEFAULT '',
        reasoning    TEXT    NOT NULL DEFAULT '',
        step_index   INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_steps_session ON trace_steps(session_id);
      CREATE INDEX IF NOT EXISTS idx_steps_tool    ON trace_steps(tool_name);
      CREATE INDEX IF NOT EXISTS idx_steps_started ON trace_steps(started_at);
    `);
  }

  startSession(agentName, repoRoot) {
    const id = `sess_${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(`
      INSERT INTO trace_sessions (id, started_at, agent_name, repo_root)
      VALUES (?, ?, ?, ?)
    `).run(id, now, agentName, repoRoot);

    this.activeSession = { id, startedAt: now, agentName, repoRoot };
    console.log(`tracer: session started ${id} (${agentName})`);
    return id;
  }

  endSession() {
    if (!this.activeSession) return;
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare('UPDATE trace_sessions SET ended_at = ? WHERE id = ?').run(now, this.activeSession.id);
    console.log(`tracer: session ended ${this.activeSession.id}`);
    this.activeSession = null;
  }

  activeSessionId() {
    return this.activeSession?.id ?? '';
  }

  recordStep(step) {
    const sessionId = step.sessionId || this.activeSession?.id;
    if (!sessionId) return; // no active session — silently skip

    this.db.prepare(`
      INSERT INTO trace_steps
        (session_id, tool_name, input_params, output,
         started_at, duration_ms, tokens_in, tokens_out,
         cost_usd, status, error_msg, reasoning, step_index)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId, step.toolName, step.inputParams, step.output,
      Math.floor(step.startedAt / 1000), step.durationMs, step.tokensIn, step.tokensOut,
      step.costUSD, step.status, step.errorMsg || '', step.reasoning || '', step.stepIndex || 0
    );

    this.db.prepare(`
      UPDATE trace_sessions SET
        total_cost = total_cost + ?,
        total_tokens = total_tokens + ?,
        step_count = step_count + 1
      WHERE id = ?
    `).run(step.costUSD, step.tokensIn + step.tokensOut, sessionId);
  }

  getSession(sessionId) {
    const row = this.db.prepare(`
      SELECT id, started_at as startedAt, ended_at as endedAt, agent_name as agentName,
             repo_root as repoRoot, total_cost as totalCost, total_tokens as totalTokens,
             step_count as stepCount
      FROM trace_sessions WHERE id = ?
    `).get(sessionId);
    if (!row) throw new Error('session not found');
    const steps = this.querySteps('WHERE session_id = ? ORDER BY step_index ASC', [sessionId]);
    return { session: row, steps };
  }

  listSessions(limit = 20) {
    const rows = this.db.prepare(`
      SELECT id, started_at as startedAt, ended_at as endedAt, agent_name as agentName,
             step_count as stepCount, total_cost as totalCost, total_tokens as totalTokens
      FROM trace_sessions
      ORDER BY started_at DESC
      LIMIT ?
    `).all(limit);

    return rows.map((r) => ({
      id: r.id,
      startedAt: r.startedAt,
      agentName: r.agentName,
      stepCount: r.stepCount,
      totalCostUSD: r.totalCost,
      totalTokens: r.totalTokens,
      durationMs: r.endedAt ? (r.endedAt - r.startedAt) * 1000 : 0,
      status: r.endedAt ? 'completed' : 'active',
    }));
  }

  getCostBreakdown(sessionId) {
    return this.db.prepare(`
      SELECT
        tool_name as toolName,
        COUNT(*) as callCount,
        SUM(tokens_in + tokens_out) as totalTokens,
        SUM(cost_usd) as totalCostUSD,
        AVG(duration_ms) as avgDurationMs,
        CAST(SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END) AS REAL) / COUNT(*) as errorRate
      FROM trace_steps
      WHERE session_id = ?
      GROUP BY tool_name
      ORDER BY totalCostUSD DESC
    `).all(sessionId);
  }

  getTimeline(sessionId) {
    return this.querySteps('WHERE session_id = ? ORDER BY step_index ASC', [sessionId]);
  }

  querySteps(where, args) {
    return this.db.prepare(`
      SELECT id, session_id as sessionId, tool_name as toolName, input_params as inputParams,
             output, started_at as startedAt, duration_ms as durationMs,
             tokens_in as tokensIn, tokens_out as tokensOut, cost_usd as costUSD,
             status, error_msg as errorMsg, reasoning, step_index as stepIndex
      FROM trace_steps ${where}
    `).all(...args);
  }

  close() {
    this.db.close();
  }
}
