// Hardened container isolation profiles for each supported language runtime.
// Resource limits are deliberately conservative to prevent runaway builds.

export function defaultConfig() {
  return {
    go: {
      image: 'golang:1.23-alpine',
      memoryMB: 512,
      cpuQuota: 50_000,
      timeoutMs: 60_000,
      defaultTestCmd: 'go test ./... 2>&1 || true',
    },
    python: {
      image: 'python:3.12-alpine',
      memoryMB: 256,
      cpuQuota: 50_000,
      timeoutMs: 30_000,
      defaultTestCmd: 'python3 -m pytest /tmp/patch.py -v 2>&1 || true',
    },
    javascript: {
      image: 'node:22-alpine',
      memoryMB: 256,
      cpuQuota: 50_000,
      timeoutMs: 30_000,
      defaultTestCmd: "node --check /tmp/patch.js && echo 'syntax OK'",
    },
    typescript: {
      image: 'node:22-alpine',
      memoryMB: 256,
      cpuQuota: 50_000,
      timeoutMs: 45_000,
      defaultTestCmd: 'npx tsc --noEmit /tmp/patch.ts 2>&1 || true',
    },
    rust: {
      image: 'rust:1.80-alpine',
      memoryMB: 1024,
      cpuQuota: 80_000,
      timeoutMs: 120_000,
      defaultTestCmd: 'cargo test 2>&1 || true',
    },
  };
}
