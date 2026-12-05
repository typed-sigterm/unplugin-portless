import type { UnpluginFactory } from 'unplugin';
import type { ResolvedServerUrls, UserConfig, ViteDevServer } from 'vite';
import type { Options } from './types.js';
import process from 'node:process';
import { createUnplugin } from 'unplugin';

const shareEnvs = [
  { name: 'PORTLESS_TAILSCALE_URL', label: 'tailscale' },
] as const;

const portMax = 65535;

interface Share {
  url: URL
  label: string
}

interface PortlessEnv {
  url: URL
  shares: Share[]
  host: string | undefined
  port: number | undefined
}

interface PortlessUrls {
  local: string
  shares: { url: string, label: string }[]
}

type UrlPrinter = Pick<ViteDevServer, 'printUrls' | 'resolvedUrls'>;

export const unpluginFactory: UnpluginFactory<Options | undefined> = (options) => {
  let urls: PortlessUrls | undefined;
  return {
    name: 'unplugin-portless',
    vite: {
      config(config) {
        urls = undefined;
        const env = readPortlessEnv();
        if (!env) {
          if (options?.enforceInPortless)
            throw new Error('Please run dev server in Portless (https://portless.sh)');
          return;
        }
        urls = resolveUrls(env, config.base);
        return portlessConfig(env, urls.local, config);
      },
      configureServer(server) {
        if (urls)
          printPortlessUrls(server, urls);
      },
      configurePreviewServer(server) {
        if (urls)
          printPortlessUrls(server, urls);
      },
    },
  };
};

function readPortlessEnv(): PortlessEnv | undefined {
  const url = readUrl('PORTLESS_URL');
  if (!url)
    return undefined;
  const shares: Share[] = [];
  for (const { name, label } of shareEnvs) {
    const shareUrl = readUrl(name);
    if (shareUrl)
      shares.push({ url: shareUrl, label });
  }
  return { url, shares, host: process.env.HOST || undefined, port: readPort() };
}

function readUrl(name: string): URL | undefined {
  const value = process.env[name];
  if (!value)
    return undefined;
  if (!URL.canParse(value))
    throw new Error(`${name} is not a URL: "${value}"`);
  return new URL(value);
}

function readPort(): number | undefined {
  const value = process.env.PORT;
  if (!value)
    return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > portMax)
    throw new Error(`PORT is not a port number: "${value}"`);
  return port;
}

function resolveUrls(env: PortlessEnv, base: string | undefined): PortlessUrls {
  const path = basePath(base);
  return {
    local: new URL(path, env.url).href,
    shares: env.shares.map(share => ({ url: new URL(path, share.url).href, label: share.label })),
  };
}

// Matches how Vite resolves `base` for the dev and preview servers.
function basePath(base: string | undefined): string {
  if (!base || base.startsWith('.'))
    return '/';
  return new URL(base, 'http://localhost').pathname;
}

function portlessConfig(env: PortlessEnv, localUrl: string, config: UserConfig): UserConfig {
  const hostIsUnset = config.server?.host === undefined;
  const allowedHosts = [env.url, ...env.shares.map(share => share.url)].map(url => url.hostname);
  const port = env.port === undefined ? {} : { port: env.port, strictPort: true };
  return {
    server: {
      ...port,
      host: hostIsUnset ? env.host : undefined,
      allowedHosts,
      open: resolveOpen(config.server?.open, localUrl),
    },
    preview: {
      ...port,
      host: hostIsUnset && config.preview?.host === undefined ? env.host : undefined,
      allowedHosts: Array.isArray(config.preview?.allowedHosts) ? allowedHosts : undefined,
      open: resolveOpen(config.preview?.open ?? config.server?.open, localUrl),
    },
  };
}

function resolveOpen(open: boolean | string | undefined, localUrl: string): boolean | string | undefined {
  if (!open)
    return open;
  return open === true ? localUrl : new URL(open, localUrl).href;
}

function printPortlessUrls(server: UrlPrinter, urls: PortlessUrls): void {
  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => {
    const viteUrls = server.resolvedUrls;
    if (viteUrls)
      server.resolvedUrls = withPortlessUrls(viteUrls, urls);
    try {
      printUrls();
    } finally {
      server.resolvedUrls = viteUrls;
    }
  };
}

function withPortlessUrls(viteUrls: ResolvedServerUrls, urls: PortlessUrls): ResolvedServerUrls {
  return {
    local: [urls.local],
    network: [...urls.shares.map(share => share.url), ...viteUrls.network],
    networkInterfaceNames: [
      ...urls.shares.map(share => share.label),
      ...viteUrls.network.map((_, index) => viteUrls.networkInterfaceNames?.[index]),
    ],
  };
}

export const unplugin = /* #__PURE__ */ createUnplugin(unpluginFactory);

export default unplugin;
