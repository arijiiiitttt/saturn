function schema(properties, required) {
  const s = { type: 'object', properties };
  if (required && required.length) s.required = required;
  return s;
}

export const allTools = [
  {
    name: 'get_architecture',
    description: 'Returns a full structural map of the repository: language breakdown, main entry points, package list, and routing overview. Use this as your first call for any architectural question.',
    inputSchema: schema({
      include_routes: { type: 'boolean', description: 'Include HTTP route map (default: true)' },
    }),
  },
  {
    name: 'find_symbol',
    description: 'Search for any symbol (function, class, struct, interface) by name across the entire codebase. Supports partial matching.',
    inputSchema: schema({
      name: { type: 'string', description: 'Symbol name or partial name to search for' },
      kind: { type: 'string', enum: ['FUNCTION', 'CLASS', 'INTERFACE', 'PACKAGE', 'FILE'], description: 'Filter by node kind (optional)' },
    }, ['name']),
  },
  {
    name: 'trace_callers',
    description: "Traces all callers of a given function — returns the complete reverse call chain across the entire codebase. Answers: 'what calls ProcessOrder?'",
    inputSchema: schema({
      name: { type: 'string', description: 'Function name to trace callers of' },
      max_depth: { type: 'integer', description: 'Maximum traversal depth (default: 10)' },
    }, ['name']),
  },
  {
    name: 'trace_callees',
    description: "Traces all functions that a given function transitively calls (forward call chain). Answers: 'what does ProcessOrder ultimately call?'",
    inputSchema: schema({
      name: { type: 'string', description: 'Function name to trace callees of' },
      max_depth: { type: 'integer', description: 'Maximum traversal depth (default: 10)' },
    }, ['name']),
  },
  {
    name: 'run_impact_analysis',
    description: 'Before changing or deleting a symbol, run this to see every file, module, and route that transitively depends on it. Prevents breaking changes.',
    inputSchema: schema({
      name: { type: 'string', description: 'Symbol name to analyze impact for' },
      max_depth: { type: 'integer', description: 'Traversal depth (default: 5)' },
    }, ['name']),
  },
  {
    name: 'find_dead_code',
    description: 'Detects unreferenced symbols — functions, classes, or files with no incoming edges in the graph. Safe candidates for deletion.',
    inputSchema: schema({
      kind: { type: 'string', enum: ['FUNCTION', 'CLASS', 'FILE'], description: 'Limit dead code search to a specific kind (optional)' },
    }),
  },
  {
    name: 'get_http_routes',
    description: 'Returns the complete HTTP route map: method, pattern, handler function, and source file. Works across Express, Fastify, FastAPI, Flask, net/http, and Actix-web.',
    inputSchema: schema({
      method: { type: 'string', description: 'Filter by HTTP method: GET, POST, PUT, DELETE, PATCH' },
      pattern: { type: 'string', description: 'Filter by route pattern substring' },
    }),
  },
  {
    name: 'get_file_symbols',
    description: 'Lists all symbols defined in a specific file: functions, classes, and their line ranges.',
    inputSchema: schema({
      path: { type: 'string', description: 'File path (relative to repo root or absolute)' },
    }, ['path']),
  },
  {
    name: 'get_dependencies',
    description: 'Returns all modules/files that a given file imports, and all files that import it (reverse dependencies).',
    inputSchema: schema({
      path: { type: 'string', description: 'File path to get dependencies for' },
    }, ['path']),
  },
  {
    name: 'detect_clusters',
    description: 'Runs Louvain community detection on the call graph to identify tightly coupled file clusters — isolates microservice or module boundaries within a monorepo.',
    inputSchema: schema({
      min_size: { type: 'integer', description: 'Minimum cluster size to report (default: 3)' },
    }),
  },
  {
    name: 'get_class_hierarchy',
    description: 'Returns the full inheritance and implementation tree for a class or interface.',
    inputSchema: schema({
      name: { type: 'string', description: 'Class or interface name' },
    }, ['name']),
  },
  {
    name: 'get_stats',
    description: 'Returns database statistics: total files indexed, node count, edge count, and route count.',
    inputSchema: schema({}),
  },
  {
    name: 'validate_patch',
    description: 'Runs a code patch in an ephemeral Docker sandbox and returns compilation/test results without touching the real codebase.',
    inputSchema: schema({
      language: { type: 'string', enum: ['go', 'python', 'javascript', 'typescript', 'rust'], description: 'Language runtime to use' },
      code: { type: 'string', description: 'Source code to compile and test' },
      test_cmd: { type: 'string', description: "Test command to run (optional, e.g. 'go test ./...')" },
    }, ['language', 'code']),
  },
  {
    name: 'refresh_index',
    description: 'Triggers a full re-index of the repository, rebuilding the knowledge graph from scratch.',
    inputSchema: schema({}),
  },
];
