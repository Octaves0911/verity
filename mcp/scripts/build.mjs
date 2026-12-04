// Bundles the server into one file. The engine (TypeScript source) and the vendored SheetJS are
// bundled in; packages with their own Node builds stay external.
import { build } from 'esbuild';
import { fileURLToPath, URL } from 'node:url';

const app = fileURLToPath(new URL('../../app/src', import.meta.url));

await build({
  entryPoints: [fileURLToPath(new URL('../src/main.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('../dist/verity-mcp.mjs', import.meta.url)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  alias: { '@': app },
  external: ['@modelcontextprotocol/sdk', 'zod'],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
