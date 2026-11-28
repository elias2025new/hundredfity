import * as esbuild from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
mkdirSync(resolve(root, 'public'), { recursive: true });

await esbuild.build({
  entryPoints: [resolve(root, 'src/client/app.ts')],
  outfile: resolve(root, 'public/app.js'),
  bundle: true,
  format: 'iife',
  target: ['es2020', 'safari14', 'chrome90'],
  minify: true,
  sourcemap: false,
  logLevel: 'info',
});
