import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const API = fileURLToPath(new URL('../../../server/dist/main.api.js', import.meta.url));
const START_LIMIT_MS = 15_000;

/** The compiled `api`, which also serves the compiled web. It comes back at the same address. */
export class ApiProcess {
  private child: ChildProcess | null = null;
  private output = '';

  private constructor(
    private readonly port: number,
    private readonly databaseUrl: string,
  ) {}

  static async start(databaseUrl: string): Promise<ApiProcess> {
    const api = new ApiProcess(await freePort(), databaseUrl);
    await api.start();
    return api;
  }

  get url(): string {
    return `http://localhost:${this.port.toString()}`;
  }

  async start(): Promise<void> {
    if (this.child) {
      return;
    }
    const child = spawn(process.execPath, [API], {
      // Only this: the `.env` of whoever runs the tests must not reach a real service.
      env: {
        NODE_ENV: 'development',
        PORT: this.port.toString(),
        DATABASE_URL: this.databaseUrl,
        // A fixed one, so that a session survives a restart.
        SESSION_SECRET: 'browser-tests-session-secret-value',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    this.output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => (this.output += chunk.toString()));
    }
    const deadline = Date.now() + START_LIMIT_MS;
    while (!(await this.isHealthy())) {
      if (child.exitCode !== null || Date.now() > deadline) {
        await this.stop();
        throw new Error(`La api no arrancó:\n${this.output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async stop(): Promise<void> {
    const { child } = this;
    this.child = null;
    if (child?.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill('SIGTERM');
      await exit;
    }
  }

  private async isHealthy(): Promise<boolean> {
    try {
      return (await fetch(`${this.url}/health`, { signal: AbortSignal.timeout(1_000) })).ok;
    } catch {
      return false;
    }
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
