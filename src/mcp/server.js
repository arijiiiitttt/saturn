import readline from 'node:readline';
import http from 'node:http';
import { Handlers } from './handlers.js';

const ERR_PARSE = -32700;
const ERR_NOT_FOUND = -32601;
const ERR_INTERNAL = -32603;
const MCP_PROTOCOL_VERSION = '2025-06-18';

export class Server {
  constructor(cfg) {
    this.cfg = cfg;
    this.handlers = new Handlers(cfg);
    this.sessions = new Set();
    this.stepCount = 0;
  }

  async run() {
    if (this.cfg.transport === 'sse') return this.runSSE();
    return this.runStdio();
  }

  // ─── stdio transport (terminal agents) ───────────────────────────────────
  runStdio() {
    return new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, terminal: false });
      rl.on('line', async (line) => {
        if (!line) return;
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          process.stdout.write(JSON.stringify(errResp(null, ERR_PARSE, 'parse error')) + '\n');
          return;
        }
        const resp = await this.dispatch(req);
        if (resp) process.stdout.write(JSON.stringify(resp) + '\n');
      });
      rl.on('close', resolve);
    });
  }

  // ─── SSE transport (claude.ai compatible) ────────────────────────────────
  runSSE() {
    const srv = http.createServer((req, res) => this.handleRoot(req, res));
    return new Promise((resolve) => {
      srv.listen(this.cfg.port, () => resolve(srv));
    });
  }

  handleRoot(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id, Authorization');

    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"status":"ok","name":"saturn"}');
      return;
    }

    switch (req.method) {
      case 'OPTIONS':
        res.writeHead(204);
        res.end();
        break;

      case 'HEAD':
        res.setHeader('MCP-Protocol-Version', MCP_PROTOCOL_VERSION);
        res.setHeader('Content-Type', 'application/json');
        res.writeHead(200);
        res.end();
        break;

      case 'POST':
        this.handleJSONRPC(req, res);
        break;

      case 'GET': {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
        });
        res.write(': saturn-ping\n\n');
        req.on('close', () => res.end());
        break;
      }

      default:
        res.writeHead(405);
        res.end('method not allowed');
    }
  }

  handleJSONRPC(req, res) {
    let sessionId = req.headers['mcp-session-id'];
    if (!sessionId) sessionId = `sess-${++this.stepCount}`;
    this.sessions.add(sessionId);
    res.setHeader('Mcp-Session-Id', sessionId);
    res.setHeader('MCP-Protocol-Version', MCP_PROTOCOL_VERSION);
    res.setHeader('Content-Type', 'application/json');

    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400);
        res.end(JSON.stringify(errResp(null, ERR_PARSE, 'parse error')));
        return;
      }
      const resp = await this.dispatch(parsed);
      if (!resp) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.end(JSON.stringify(resp));
    });
  }

  // ─── Dispatcher ───────────────────────────────────────────────────────────
  async dispatch(req) {
    switch (req.method) {
      case 'initialize':
        return okResp(req.id, this.handlers.initialize());
      case 'notifications/initialized':
        return null; // fire-and-forget
      case 'tools/list':
        return okResp(req.id, this.handlers.listTools());
      case 'tools/call':
        try {
          const result = await this.handlers.callTool(req.params || {});
          return okResp(req.id, result);
        } catch (err) {
          return errResp(req.id, ERR_INTERNAL, err.message);
        }
      case 'resources/list':
        return okResp(req.id, { resources: [] });
      case 'prompts/list':
        return okResp(req.id, { prompts: [] });
      case 'ping':
        return okResp(req.id, {});
      default:
        return errResp(req.id, ERR_NOT_FOUND, `method not found: ${req.method}`);
    }
  }
}

function okResp(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function errResp(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
