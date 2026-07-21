import { Client } from './client.js';
import { defaultConfig } from './config.js';

export class Manager {
  constructor() {
    this.client = new Client();
    this.config = defaultConfig();
  }

  static async create() {
    const m = new Manager();
    await m.client.ping(); // confirm the Docker daemon is reachable
    return m;
  }

  // run executes a code patch in an isolated container and returns the result.
  async run(req) {
    const cfg = this.config[req.language];
    if (!cfg) throw new Error(`unsupported language: ${req.language}`);

    const testCmd = req.testCmd || cfg.defaultTestCmd;
    const start = Date.now();
    const timeoutMs = cfg.timeoutMs || 30_000;

    const containerId = await this.client.createContainer({
      image: cfg.image,
      memoryMB: cfg.memoryMB,
      cpuQuota: cfg.cpuQuota,
      cmd: buildRunCmd(req.language, req.code, testCmd),
    });

    try {
      await this.client.startContainer(containerId);

      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('__TIMEOUT__')), timeoutMs)
      );

      let exitCode, logs;
      try {
        ({ exitCode, logs } = await Promise.race([this.client.waitAndLogs(containerId), timeout]));
      } catch (err) {
        if (err.message === '__TIMEOUT__') {
          return {
            status: 'timeout',
            stderr: `sandbox timed out after ${timeoutMs}ms`,
            exitCode: -1,
            durationMs: Date.now() - start,
          };
        }
        throw err;
      }

      return {
        status: exitCode === 0 ? 'ok' : 'error',
        stdout: logs,
        stderr: '',
        exitCode,
        durationMs: Date.now() - start,
      };
    } finally {
      try {
        await this.client.removeContainer(containerId);
      } catch (err) {
        console.warn(`sandbox: container cleanup failed: ${err.message}`);
      }
    }
  }
}

// buildRunCmd constructs the shell command injected into the container.
function buildRunCmd(language, code, testCmd) {
  const escaped = code.replaceAll("'", `'"'"'`);
  switch (language) {
    case 'go':
      return ['sh', '-c',
        `set -e; mkdir -p /tmp/patch; cd /tmp/patch; ` +
        `echo 'module patch' > go.mod; echo 'go 1.21' >> go.mod; ` +
        `printf '%s' '${escaped}' > main.go; ` +
        `go build ./...; ${testCmd}`];
    case 'python':
      return ['sh', '-c', `set -e; printf '%s' '${escaped}' > /tmp/patch.py; python3 /tmp/patch.py; ${testCmd}`];
    case 'javascript':
    case 'typescript':
      return ['sh', '-c', `set -e; printf '%s' '${escaped}' > /tmp/patch.js; node /tmp/patch.js; ${testCmd}`];
    case 'rust':
      return ['sh', '-c',
        `set -e; mkdir -p /tmp/patch/src; cd /tmp/patch; ` +
        `printf '%s' '${escaped}' > src/main.rs; ` +
        `echo '[package]\\nname="patch"\\nversion="0.1.0"\\nedition="2021"' > Cargo.toml; ` +
        `cargo build; ${testCmd}`];
    default:
      return ['sh', '-c', "echo 'unsupported language'; exit 1"];
  }
}
