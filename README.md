# unplugin-portless ![Latest version](https://img.shields.io/github/v/release/typed-sigterm/unplugin-portless) ![License](https://img.shields.io/github/license/typed-sigterm/unplugin-portless) ![OSS Lifecycle](https://img.shields.io/osslifecycle?file_url=https%3A%2F%2Fraw.githubusercontent.com%2Ftyped-sigterm%2Funplugin-portless%2Fmain%2FOSSMETADATA) [![GitHub Stars](https://img.shields.io/github/stars/typed-sigterm/unplugin-portless)](https://github.com/typed-sigterm/unplugin-portless)

Out of the box support for Vite + [Portless](https://portless.sh).

## Usage

First follow the instructions on https://portless.sh to get started with Portless.

Install `unplugin-portless` from npm with your preferred package manager, then:

```diff
 // vite.config.js / vite.config.ts
 import { defineConfig } from 'vite';
 import portless from 'unplugin-portless/vite';

 export default defineConfig({
   plugins: [
+    portless(),
   ],
 });
```

The plugin will set corresponding config for you, and print the Portless URLs in place of Vite's internal URL:

```diff
 ❯ bun dev
 $ portless --tailscale
 -- Using port 4931
 $ vite
   VITE v8.2.1  ready in 536 ms

-  ➜  Local:   http://127.0.0.1:4931/
+  ➜  Local:   https://my-app.localhost/
+  ➜  Network: https://devbox.example.ts.net:8443/  tailscale
   ➜  press h + enter to show help
```

The Network line appears when Portless shares the app with `--tailscale` or `--funnel`. `vite preview` and `--open` use the same URLs.

For available options, see [`src/types.ts`](https://github.com/typed-sigterm/portless/blob/main/src/types.ts).

## Compatibility

The plugin is compatible with Portless v0.12+.

Only Vite 7+ is supported currently. Contributions for other build tools are [welcome](http://github.com/typed-sigterm/unplugin-portless)!
