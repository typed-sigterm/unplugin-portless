import type { AddressInfo } from 'node:net';
import type { InlineConfig, PreviewServer, ViteDevServer } from 'vite';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { createLogger, createServer, preview, version } from 'vite';
import portless from '../src/vite.js';

const localUrl = 'https://myapp.localhost:1355';
const tailscaleUrl = 'https://devbox.example.ts.net:8445';
const viteMajor = Number(version.split('.')[0]);
const portlessEnvNames = ['PORT', 'HOST', 'PORTLESS_URL', 'PORTLESS_TAILSCALE_URL', '__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS', 'BROWSER'];
const browserWaitMsMax = 5000;

type Server = ViteDevServer | PreviewServer;

let root: string;
const servers: Server[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'unplugin-portless-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>test</title>');
  await mkdir(join(root, 'dist'));
  await writeFile(join(root, 'dist', 'index.html'), '<!doctype html><title>test</title>');
  return () => rm(root, { recursive: true, force: true });
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()));
  for (const name of portlessEnvNames)
    delete process.env[name];
});

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function runPortless(options: { tailscale?: boolean } = {}): Promise<number> {
  const port = await freePort();
  process.env.PORT = String(port);
  process.env.HOST = '127.0.0.1';
  process.env.PORTLESS_URL = localUrl;
  if (options.tailscale)
    process.env.PORTLESS_TAILSCALE_URL = tailscaleUrl;
  return port;
}

function viteConfig(config: InlineConfig, lines: string[]): InlineConfig {
  const logger = createLogger('info');
  logger.info = (message) => {
    lines.push(...stripVTControlCharacters(message).split('\n'));
  };
  return { root, configFile: false, logLevel: 'info', clearScreen: false, customLogger: logger, plugins: [portless()], ...config };
}

async function startDev(config: InlineConfig = {}) {
  const lines: string[] = [];
  const server = await createServer(viteConfig(config, lines));
  servers.push(server);
  await server.listen();
  return { server, lines };
}

async function startPreview(config: InlineConfig = {}) {
  const lines: string[] = [];
  const server = await preview(viteConfig(config, lines));
  servers.push(server);
  return { server, lines };
}

function printedUrls(server: Server, lines: string[]): string[] {
  lines.length = 0;
  server.printUrls();
  return lines.filter(line => line.includes('➜')).map(line => line.trim().replace(/\s+/g, ' '));
}

function listeningAddress(server: Server): AddressInfo {
  return server.httpServer!.address() as AddressInfo;
}

function statusForHost(port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/', headers: { host } }, (response) => {
      response.resume();
      resolve(response.statusCode!);
    }).on('error', reject).end();
  });
}

async function useRecordingBrowser(): Promise<() => Promise<string>> {
  const output = join(root, `opened-${Date.now()}.txt`);
  const script = join(root, `browser-${Date.now()}.js`);
  await writeFile(script, `require('node:fs').writeFileSync(${JSON.stringify(output)}, process.argv.at(-1));`);
  process.env.BROWSER = script;
  return async () => {
    const deadline = Date.now() + browserWaitMsMax;
    while (Date.now() < deadline) {
      const opened = await readFile(output, 'utf8').catch(() => undefined);
      if (opened)
        return opened;
      await Bun.sleep(50);
    }
    throw new Error(`No browser opened within ${browserWaitMsMax} ms`);
  };
}

describe.each([
  ['dev', startDev],
  ['preview', startPreview],
] as const)('%s server', (_mode, start) => {
  test('prints the Portless URL as Local and the Tailscale URL as Network', async () => {
    await runPortless({ tailscale: true });
    const { server, lines } = await start();
    const urls = printedUrls(server, lines);
    expect(urls[0]).toBe('➜ Local: https://myapp.localhost:1355/');
    expect(urls[1]).toStartWith('➜ Network: https://devbox.example.ts.net:8445/');
    if (viteMajor >= 8)
      expect(urls[1]).toEndWith(' tailscale');
  });

  test('prints only the Portless URL without Tailscale', async () => {
    await runPortless();
    const { server, lines } = await start();
    expect(printedUrls(server, lines).filter(line => line.includes('https://'))).toEqual(['➜ Local: https://myapp.localhost:1355/']);
  });

  test('adds the base path to every Portless URL', async () => {
    await runPortless({ tailscale: true });
    const { server, lines } = await start({ base: '/app/' });
    const urls = printedUrls(server, lines);
    expect(urls[0]).toBe('➜ Local: https://myapp.localhost:1355/app/');
    expect(urls[1]).toStartWith('➜ Network: https://devbox.example.ts.net:8445/app/');
  });

  test('keeps Vite\'s own URLs in resolvedUrls for other plugins', async () => {
    const port = await runPortless({ tailscale: true });
    const { server, lines } = await start();
    printedUrls(server, lines);
    expect(server.resolvedUrls?.local).toEqual([`http://127.0.0.1:${port}/`]);
  });

  test('listens on PORT and HOST from Portless', async () => {
    const port = await runPortless();
    const { server } = await start({ server: { port: 5173 }, preview: { port: 4173 } });
    expect(listeningAddress(server)).toMatchObject({ address: '127.0.0.1', port });
  });

  test('fails instead of moving off PORT when PORT is taken', async () => {
    const port = await runPortless();
    const blocker = createNetServer();
    await new Promise<void>(resolve => blocker.listen(port, '127.0.0.1', resolve));
    try {
      await expect(start()).rejects.toThrow(String(port));
    } finally {
      await new Promise(resolve => blocker.close(resolve));
    }
  });

  test('keeps a host the user set and lists Vite\'s direct URLs after the Portless URLs', async () => {
    const port = await runPortless({ tailscale: true });
    const { server, lines } = await start({ server: { host: '0.0.0.0' } });
    expect(listeningAddress(server)).toMatchObject({ address: '0.0.0.0', port });
    const urls = printedUrls(server, lines);
    const directUrls = server.resolvedUrls!.network;
    expect(urls.slice(2).map(line => line.split(' ')[2])).toEqual(directUrls);
  });

  test('allows requests for the Portless and Tailscale hostnames', async () => {
    const port = await runPortless({ tailscale: true });
    await start();
    expect(await statusForHost(port, 'myapp.localhost:1355')).toBe(200);
    expect(await statusForHost(port, 'devbox.example.ts.net:8445')).toBe(200);
    expect(await statusForHost(port, 'evil.example')).toBe(403);
  });

  test('opens the Portless URL when open is set', async () => {
    await runPortless({ tailscale: true });
    const opened = await useRecordingBrowser();
    await start({ base: '/app/', server: { open: true } });
    expect(await opened()).toBe('https://myapp.localhost:1355/app/');
  });

  test('opens a path from open against the Portless URL', async () => {
    await runPortless();
    const opened = await useRecordingBrowser();
    await start({ server: { open: '/docs' } });
    expect(await opened()).toBe('https://myapp.localhost:1355/docs');
  });

  test('leaves open off when the user did not set it', async () => {
    await runPortless();
    const { server } = await start();
    expect(server.config.server.open).toBeFalsy();
    expect(server.config.preview.open).toBeFalsy();
  });

  test('leaves Vite unchanged outside Portless', async () => {
    const { server, lines } = await start();
    const { port } = listeningAddress(server);
    expect(printedUrls(server, lines)[0]).toBe(`➜ Local: http://localhost:${port}/`);
  });
});

describe('preview server', () => {
  test('allows the Portless and Tailscale hostnames alongside a preview.allowedHosts list', async () => {
    const port = await runPortless({ tailscale: true });
    await startPreview({ preview: { allowedHosts: ['other.test'] } });
    expect(await statusForHost(port, 'myapp.localhost:1355')).toBe(200);
    expect(await statusForHost(port, 'devbox.example.ts.net:8445')).toBe(200);
    expect(await statusForHost(port, 'other.test')).toBe(200);
    expect(await statusForHost(port, 'evil.example')).toBe(403);
  });

  test('keeps preview.allowedHosts set to true', async () => {
    const port = await runPortless();
    const { server } = await startPreview({ preview: { allowedHosts: true } });
    expect(server.config.preview.allowedHosts).toBe(true);
    expect(await statusForHost(port, 'any.example')).toBe(200);
  });

  test('opens the Portless URL when preview.open is set', async () => {
    await runPortless({ tailscale: true });
    const opened = await useRecordingBrowser();
    await startPreview({ preview: { open: '/docs' } });
    expect(await opened()).toBe('https://myapp.localhost:1355/docs');
  });
});

describe('enforceInPortless', () => {
  test('throws outside Portless', async () => {
    const config = viteConfig({ plugins: [portless({ enforceInPortless: true })] }, []);
    await expect(createServer(config)).rejects.toThrow('Please run dev server in Portless');
  });

  test('starts inside Portless', async () => {
    const port = await runPortless();
    const { server } = await startDev({ plugins: [portless({ enforceInPortless: true })] });
    expect(listeningAddress(server).port).toBe(port);
  });
});

test('rejects a PORTLESS_URL that is not a URL', async () => {
  await runPortless();
  process.env.PORTLESS_URL = 'myapp.localhost';
  await expect(createServer(viteConfig({}, []))).rejects.toThrow('PORTLESS_URL is not a URL');
});
