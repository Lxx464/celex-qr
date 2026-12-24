import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const password = 'test-password-for-celex-qr';

/** Starts the real server on a free port with its own empty data directory. */
export async function startServer(settings = {}) {
  const port = await new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const data = mkdtempSync(path.join(tmpdir(), 'celex-qr-'));
  let child;
  const start = async (extra = {}) => {
    child = spawn(process.execPath, ['server.mjs'], {
      cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ORIGIN: base, ADMIN_PASSWORD: password, DATA_DIR: data, PUBLIC_CREATE: '1', THREAT_DNS: 'off', LINK_CHECK: '0', ...settings, ...extra },
    });
    for (let i = 0; i < 200; i++) {
      try { if ((await fetch(base + '/health')).ok) return; } catch { /* not up yet */ }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Server did not start');
  };
  const stop = () => new Promise((resolve) => { child.once('exit', resolve); child.kill(); });
  await start();
  return { base, data, start, stopChild: stop, restart: async (extra) => { await stop(); await start(extra); }, stop: async () => { await stop(); rmSync(data, { recursive: true, force: true }); } };
}
