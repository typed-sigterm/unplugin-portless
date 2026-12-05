import type { UnpluginFactory } from 'unplugin';
import type { Options } from './types.js';
import process from 'node:process';
import colors from 'picocolors';
import { createUnplugin } from 'unplugin';

function inPortless(options?: Options | undefined) {
  const t = !!process.env.PORTLESS_URL;
  if (options?.enforceInPortless && !t)
    throw new Error('Please run dev server in Portless (https://portless.sh)');
  return t;
}

export const unpluginFactory: UnpluginFactory<Options | undefined> = options => ({
  name: 'unplugin-portless',
  vite: {
    config() {
      if (!inPortless(options))
        return;
      return {
        server: {
          host: process.env.HOST,
          port: Number(process.env.PORT),
          allowedHosts: [process.env.PORTLESS_URL!],
        },
      };
    },
    configureServer(server) {
      if (!inPortless())
        return;
      return () => {
        server.httpServer?.once('listening', () => {
          setImmediate(() => {
            const url = process.env.PORTLESS_URL;
            if (!url)
              return;
            server.config.logger.info(
              `\n  ${colors.green('➜')}  ${colors.bold('Portless')}: ${colors.cyan(url)}\n`,
              { clear: server.config.clearScreen },
            );
          });
        });
      };
    },
  },
});

export const unplugin = /* #__PURE__ */ createUnplugin(unpluginFactory);

export default unplugin;
