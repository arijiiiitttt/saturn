import { spawn, spawnSync } from 'node:child_process';
import readline from 'node:readline';

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

function hasCloudflared() {
  try {
    const res = spawnSync('cloudflared', ['--version']);
    return res.status === 0;
  } catch {
    return false;
  }
}

export class Tunnel {
  constructor(port) {
    this.port = port;
    this.publicUrl = null;
    this.proc = null;
  }

  // start launches cloudflared and resolves once the public URL is ready.
  static async start(port) {
    if (!hasCloudflared()) {
      throw new Error(
        'cloudflared not installed.\n\n' +
        'Install it with one command:\n' +
        '  macOS:   brew install cloudflared\n' +
        '  Ubuntu:  wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared\n' +
        '  Windows: winget install Cloudflare.cloudflared\n\n' +
        'Then re-run Saturn.'
      );
    }

    const t = new Tunnel(port);
    t.proc = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${port}`, '--no-autoupdate']);

    return new Promise((resolve, reject) => {
      const rl = readline.createInterface({ input: t.proc.stderr });
      const timer = setTimeout(() => {
        t.proc.kill();
        reject(new Error('tunnel startup timed out (30s)'));
      }, 30_000);

      rl.on('line', (line) => {
        const m = line.match(URL_RE);
        if (m) {
          clearTimeout(timer);
          t.publicUrl = m[0];
          resolve(t);
          return;
        }
        const lower = line.toLowerCase();
        if (lower.includes('failed to connect') || lower.includes('connection refused')) {
          clearTimeout(timer);
          t.proc.kill();
          reject(new Error(`cloudflared: ${line}`));
        }
      });
    });
  }

  stop() {
    if (this.proc) this.proc.kill();
  }

  // printInstructions prints the full claude.ai connection guide to stderr.
  printInstructions() {
    const bold = '\x1b[1m', green = '\x1b[32m', cyan = '\x1b[36m', yellow = '\x1b[33m', reset = '\x1b[0m';
    const mcpURL = `${this.publicUrl}/sse`;

    const lines = [
      '',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      `${bold}  Saturn is live — two connections active${reset}`,
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      '',
      `${bold}[1] Terminal agents (Claude Code / Cursor / Aider)${reset}`,
      '    ✅ Already connected via stdio — nothing to do',
      '',
      `${bold}[2] claude.ai browser — connect in 4 steps${reset}`,
      '',
      '    Step 1:  Open claude.ai in your browser',
      '    Step 2:  Go to  Settings → Integrations',
      "    Step 3:  Click  'Add custom integration'",
      '    Step 4:  Paste this URL ↓',
      '',
      `    ${green}${mcpURL}${reset}`,
      '',
      `    ${yellow}Tip:${reset} Name it 'Saturn' and click Connect`,
      '',
      `${bold}[3] Public tunnel${reset}`,
      `    ${cyan}${this.publicUrl}${reset}`,
      '    (free Cloudflare URL — resets on restart)',
      '',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      '',
    ];
    for (const l of lines) console.error(l);
  }
}
