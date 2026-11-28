import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, resolve, normalize } from 'node:path';

// Compile TS handlers on the fly for zero-setup local dev without needing Vercel CLI
import * as esbuild from 'esbuild';

const root = process.cwd();
const outDir = resolve(root, '.tmp-dev');

await esbuild.build({
  entryPoints: [
    resolve(root, 'src/db.ts'),
    resolve(root, 'src/server/config.ts'),
    resolve(root, 'src/server/handlers.ts'),
  ],
  outdir: outDir,
  outbase: resolve(root, 'src'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outExtension: { '.js': '.mjs' },
});

const { createPostgresSubscriberStore } = await import(
  new URL('../.tmp-dev/db.mjs', import.meta.url).href
);
const { readEnvConfig } = await import(
  new URL('../.tmp-dev/server/config.mjs', import.meta.url).href
);
const {
  handleHealthRequest,
  handleRuntimeRequest,
  handleWebhookRequest,
  handleCronRequest,
} = await import(
  new URL('../.tmp-dev/server/handlers.mjs', import.meta.url).href
);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const publicDir = resolve(root, 'public');
const port = Number(process.env.PORT ?? 3000);

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  const config = readEnvConfig();

  let response;
  try {
    if (url.pathname === '/api/health' || url.pathname === '/health') {
      response = handleHealthRequest(config);
    } else if (url.pathname === '/api/runtime') {
      response = handleRuntimeRequest(config);
    } else if (url.pathname === '/api/webhook' || url.pathname === '/webhook') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers: req.headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      response = await handleWebhookRequest(
        webReq,
        config,
        createPostgresSubscriberStore,
      );
    } else if (url.pathname === '/api/cron') {
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers: req.headers,
      });
      response = await handleCronRequest(
        webReq,
        config,
        createPostgresSubscriberStore,
        undefined,
        false,
      );
    } else {
      const relPath =
        url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const filePath = resolve(publicDir, normalize(relPath));
      if (!filePath.startsWith(publicDir) || !existsSync(filePath)) {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }
      const ext = extname(filePath);
      res.statusCode = 200;
      res.setHeader(
        'Content-Type',
        CONTENT_TYPES[ext] ?? 'application/octet-stream',
      );
      res.end(readFileSync(filePath));
      return;
    }

    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error('[dev-server] Error:', err);
    res.statusCode = 500;
    res.end('Internal Server Error');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Local Vercel preview listening at http://127.0.0.1:${port}`);
});
