import Docker from 'dockerode';

export class Client {
  constructor() {
    this.docker = new Docker();
  }

  async ping() {
    await this.docker.ping();
  }

  // createContainer pulls (if necessary) and creates an isolated container.
  // Returns the container ID.
  async createContainer(opts) {
    await new Promise((resolve, reject) => {
      this.docker.pull(opts.image, (err, stream) => {
        if (err) return reject(err);
        this.docker.modem.followProgress(stream, (err2) => (err2 ? reject(err2) : resolve()));
      });
    });

    const container = await this.docker.createContainer({
      Image: opts.image,
      Cmd: opts.cmd,
      NetworkDisabled: true,
      AttachStdout: true,
      AttachStderr: true,
      HostConfig: {
        Memory: opts.memoryMB * 1024 * 1024,
        CpuQuota: opts.cpuQuota,
        AutoRemove: false,
        NetworkMode: 'none',
        SecurityOpt: ['no-new-privileges:true'],
      },
    });
    return container.id;
  }

  async startContainer(containerId) {
    const container = this.docker.getContainer(containerId);
    await container.start();
  }

  // waitAndLogs blocks until the container exits, then returns the exit code
  // and combined stdout/stderr log text.
  async waitAndLogs(containerId) {
    const container = this.docker.getContainer(containerId);
    const result = await container.wait();
    const logBuf = await container.logs({ stdout: true, stderr: true, timestamps: false });
    return { exitCode: result.StatusCode, logs: demux(logBuf) };
  }

  async removeContainer(containerId) {
    const container = this.docker.getContainer(containerId);
    await container.remove({ force: true, v: true });
  }
}

// Docker multiplexes stdout/stderr with an 8-byte frame header per chunk.
function demux(buf) {
  let out = '';
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset + 4);
    const start = offset + 8;
    out += buf.slice(start, start + size).toString('utf8');
    offset = start + size;
  }
  return out;
}
