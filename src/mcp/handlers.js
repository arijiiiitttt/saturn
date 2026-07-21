import path from 'node:path';
import { allTools } from './schemas.js';
import { indexRepository } from '../ast/indexer.js';

export class Handlers {
  constructor(cfg) {
    this.db = cfg.database;
    this.pool = cfg.pool;
    this.sandbox = cfg.sandbox;
    this.repoRoot = cfg.repoRoot;
  }

  initialize() {
    return {
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'saturn', version: '1.0.0' },
      capabilities: { tools: { listChanged: false } },
    };
  }

  listTools() {
    return { tools: allTools };
  }

  async callTool(params) {
    const { name, arguments: args } = params;
    const a = args || {};
    switch (name) {
      case 'get_architecture': return this.getArchitecture(a);
      case 'find_symbol': return this.findSymbol(a);
      case 'trace_callers': return this.traceCallers(a);
      case 'trace_callees': return this.traceCallees(a);
      case 'run_impact_analysis': return this.runImpactAnalysis(a);
      case 'find_dead_code': return this.findDeadCode(a);
      case 'get_http_routes': return this.getHTTPRoutes(a);
      case 'get_file_symbols': return this.getFileSymbols(a);
      case 'get_dependencies': return this.getDependencies(a);
      case 'detect_clusters': return this.detectClusters(a);
      case 'get_class_hierarchy': return this.getClassHierarchy(a);
      case 'get_stats': return this.getStats();
      case 'validate_patch': return this.validatePatch(a);
      case 'refresh_index': return this.refreshIndex();
      default: throw new Error(`unknown tool: ${name}`);
    }
  }

  getArchitecture(args) {
    const includeRoutes = args.include_routes === undefined || !!args.include_routes;
    const files = this.db.allFiles();

    const langCount = {};
    for (const f of files) langCount[f.language] = (langCount[f.language] || 0) + 1;

    const entryPoints = this.db.findNodes('PACKAGE', 'main');
    const routes = includeRoutes ? this.db.allRoutes() : [];
    const stats = this.db.getStats();

    return toolResult({
      repo_root: this.repoRoot,
      stats,
      languages: langCount,
      entry_points: nodesSummary(entryPoints),
      http_routes: routesSummary(routes),
    });
  }

  findSymbol(args) {
    if (!args.name) throw new Error('name is required');
    const nodes = this.db.findNodes(args.kind, args.name);
    return toolResult({ query: args.name, count: nodes.length, results: nodesSummary(nodes) });
  }

  traceCallers(args) {
    if (!args.name) throw new Error('name is required');
    const maxDepth = args.max_depth > 0 ? args.max_depth : 10;
    const targets = this.db.findNodes('FUNCTION', args.name);
    if (!targets.length) return toolResult({ target: args.name, callers: [] });

    let allCallers = [];
    for (const t of targets) allCallers = allCallers.concat(this.db.traceCallers(t.id, maxDepth));
    return toolResult({ target: args.name, call_chain: nodesSummary(allCallers), count: allCallers.length });
  }

  traceCallees(args) {
    if (!args.name) throw new Error('name is required');
    const maxDepth = args.max_depth > 0 ? args.max_depth : 10;
    const targets = this.db.findNodes('FUNCTION', args.name);
    if (!targets.length) return toolResult({ source: args.name, callees: [] });

    let allCallees = [];
    for (const t of targets) allCallees = allCallees.concat(this.db.traceCallees(t.id, maxDepth));
    return toolResult({ source: args.name, callees: nodesSummary(allCallees), count: allCallees.length });
  }

  runImpactAnalysis(args) {
    if (!args.name) throw new Error('name is required');
    const maxDepth = args.max_depth > 0 ? args.max_depth : 5;
    const targets = this.db.findNodes('', args.name);
    if (!targets.length) return toolResult({ symbol: args.name, impacted: [] });

    let impacted = [];
    for (const t of targets) impacted = impacted.concat(this.db.findImpacted(t.id, maxDepth));

    const seen = new Set();
    const unique = impacted.filter((n) => {
      if (seen.has(n.id)) return false;
      seen.add(n.id);
      return true;
    });

    return toolResult({
      symbol: args.name,
      impacted: nodesSummary(unique),
      count: unique.length,
      warning: `Changing '${args.name}' may affect ${unique.length} nodes across the codebase.`,
    });
  }

  findDeadCode(args) {
    const nodes = this.db.findDeadCode(args.kind);
    return toolResult({
      dead_code: nodesSummary(nodes),
      count: nodes.length,
      note: 'These symbols have zero incoming edges and may be safe to remove.',
    });
  }

  getHTTPRoutes(args) {
    const routes = this.db.allRoutes();
    const filtered = routes.filter((r) => {
      if (args.method && r.method.toLowerCase() !== args.method.toLowerCase()) return false;
      if (args.pattern && !r.pattern.includes(args.pattern)) return false;
      return true;
    });
    return toolResult({ routes: routesSummary(filtered), count: filtered.length });
  }

  getFileSymbols(args) {
    if (!args.path) throw new Error('path is required');
    const absPath = path.isAbsolute(args.path) ? args.path : path.join(this.repoRoot, args.path);

    const f = this.db.getFile(absPath);
    if (!f) return toolResult({ path: args.path, symbols: [], error: 'file not found in index' });

    const nodes = this.db.findNodes('', '');
    const fileNodes = nodes.filter((n) => n.fileId === f.id).sort((a, b) => a.lineStart - b.lineStart);

    return toolResult({
      path: absPath,
      language: f.language,
      symbols: nodesSummary(fileNodes),
      count: fileNodes.length,
    });
  }

  getDependencies(args) {
    if (!args.path) throw new Error('path is required');
    const absPath = path.isAbsolute(args.path) ? args.path : path.join(this.repoRoot, args.path);

    const f = this.db.getFile(absPath);
    if (!f) return toolResult({ error: 'file not indexed' });

    const fileNodes = this.db.findNodes('FILE', '');
    const fileNode = fileNodes.find((n) => n.fileId === f.id);
    const fileNodeId = fileNode ? fileNode.id : 0;

    const outgoing = this.db.traceCallees(fileNodeId, 1);
    const incoming = this.db.traceCallers(fileNodeId, 1);

    return toolResult({
      path: absPath,
      imports: nodesSummary(outgoing),
      imported_by: nodesSummary(incoming),
    });
  }

  detectClusters(args) {
    const minSize = args.min_size > 0 ? args.min_size : 3;
    const nodes = this.db.allNodes();
    const edges = this.db.allEdges();
    const clusters = louvainClusters(nodes, edges, minSize);
    return toolResult({
      clusters,
      count: clusters.length,
      note: 'Files in the same cluster are tightly coupled and likely belong to the same service or module.',
    });
  }

  getClassHierarchy(args) {
    if (!args.name) throw new Error('name is required');
    const classes = this.db.findNodes('CLASS', args.name);
    const interfaces = this.db.findNodes('INTERFACE', args.name);
    return toolResult({ query: args.name, classes: nodesSummary(classes), interfaces: nodesSummary(interfaces) });
  }

  getStats() {
    return toolResult(this.db.getStats());
  }

  async validatePatch(args) {
    if (!this.sandbox) {
      return toolResult({ status: 'unavailable', error: 'Docker sandbox is not running. Start Docker and restart the server.' });
    }
    if (!args.language || !args.code) throw new Error('language and code are required');

    const result = await this.sandbox.run({ language: args.language, code: args.code, testCmd: args.test_cmd });
    return toolResult({
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      exit_code: result.exitCode,
      duration: `${result.durationMs}ms`,
    });
  }

  async refreshIndex() {
    const count = await indexRepository(this.pool, this.db, this.repoRoot);
    return toolResult({ status: 'ok', files_indexed: count });
  }
}

// ─── Result builders ────────────────────────────────────────────────────────

function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function nodesSummary(nodes) {
  return nodes.map((n) => {
    const m = {
      name: n.name,
      kind: n.kind,
      file: relativePath(n.filePath),
      line_start: n.lineStart,
      line_end: n.lineEnd,
    };
    if (n.signature) m.signature = n.signature;
    if (n.qualified) m.qualified = n.qualified;
    if (n.isExported) m.exported = true;
    if (n.docComment) m.doc = n.docComment;
    return m;
  });
}

function routesSummary(routes) {
  return routes.map((r) => {
    const m = { method: r.method, pattern: r.pattern, file: relativePath(r.filePath), line: r.lineStart };
    if (r.handlerName) m.handler = r.handlerName;
    return m;
  });
}

function relativePath(p) {
  const idx = p.indexOf('/src/');
  return idx >= 0 ? p.slice(idx + 1) : p;
}

// ─── Louvain cluster approximation ─────────────────────────────────────────
// A lightweight greedy modularity approach — sufficient for code clustering.

function louvainClusters(nodes, edges, minSize) {
  const adj = new Map();
  for (const n of nodes) adj.set(n.id, new Map());
  for (const e of edges) {
    adj.get(e.fromId).set(e.toId, (adj.get(e.fromId).get(e.toId) || 0) + e.weight);
    adj.get(e.toId).set(e.fromId, (adj.get(e.toId).get(e.fromId) || 0) + e.weight);
  }

  const community = new Map();
  for (const n of nodes) community.set(n.id, n.id);

  let changed = true;
  for (let pass = 0; pass < 10 && changed; pass++) {
    changed = false;
    for (const n of nodes) {
      let bestComm = community.get(n.id);
      let bestGain = 0;
      const commWeights = new Map();
      for (const [neighborId, w] of adj.get(n.id)) {
        const c = community.get(neighborId);
        commWeights.set(c, (commWeights.get(c) || 0) + w);
      }
      for (const [comm, w] of commWeights) {
        if (w > bestGain) {
          bestGain = w;
          bestComm = comm;
        }
      }
      if (bestComm !== community.get(n.id)) {
        community.set(n.id, bestComm);
        changed = true;
      }
    }
  }

  const commNodes = new Map();
  for (const n of nodes) {
    const c = community.get(n.id);
    if (!commNodes.has(c)) commNodes.set(c, []);
    commNodes.get(c).push(n);
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const clusters = [];
  for (const [commId, members] of commNodes) {
    if (members.length < minSize) continue;
    const files = new Set(members.map((m) => relativePath(m.filePath)));
    const fileList = [...files].sort();
    const label = nodeById.get(commId)?.name ?? '';
    clusters.push({ id: commId, label, files: fileList, symbol_count: members.length });
  }

  clusters.sort((a, b) => b.symbol_count - a.symbol_count);
  return clusters;
}
