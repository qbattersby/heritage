import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Copy only the compact models and one portable engine from the pinned packages.
// Nothing in the main application imports the WebAssembly or language data.
function printedText(): Plugin {
  const resolve = createRequire(import.meta.url).resolve;
  const files = new Map([
    ['assets/ocr-core.js', 'tesseract.js-core/tesseract-core-lstm.js'],
    ['assets/ocr-core.bin', 'tesseract.js-core/tesseract-core-lstm.wasm'],
    ['assets/ocr-license.txt', 'tesseract.js-core/LICENSE'],
    ...['eng', 'fra'].map(lang => ['assets/ocr-' + lang + '.bin',
      '@tesseract.js-data/' + lang + '/4.0.0_best_int/' + lang + '.traineddata.gz'] as const),
  ]);
  function asset(file: string) {
    const bytes = readFileSync(resolve(file));
    return file.endsWith('.wasm') ? gzipSync(bytes, { level: 9 }) : bytes;
  }
  return {
    name: 'heritage-printed-text',
    generateBundle() {
      for (const [fileName, source] of files)
        this.emitFile({ type: 'asset', fileName, source: asset(source) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get(req.url?.slice(1) ?? '');
        if (!file) return next();
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(asset(file));
      });
    },
  };
}

// Private installations should not announce login or setup pages to crawlers.
function privacyPlugin(): Plugin {
  return {
    name: 'heritage-privacy',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: 'User-agent: *\nDisallow: /\n' });
    },
  };
}

// Proxy to the API without Vite's noisy stack traces while NestJS is
// (re)starting: connection errors get a quiet one-liner and a 503 the
// frontend retries on; other proxy errors stay fully logged.
function apiProxy(target: string): ProxyOptions {
  return {
    target,
    configure(proxy) {
      const quiet = (
        err: NodeJS.ErrnoException,
        _req: unknown,
        res: { headersSent?: boolean; writableEnded?: boolean; writeHead?: Function; end?: Function; req?: { url?: string } },
      ) => {
        const connectionError =
          err.code === 'ECONNREFUSED' ||
          (err as { errors?: NodeJS.ErrnoException[] }).errors?.some(
            (e) => e.code === 'ECONNREFUSED',
          );
        if (connectionError) {
          console.log(`[vite] API not ready yet (${res.req?.url ?? '?'})`);
        } else {
          console.error(`[vite] proxy error: ${err.message}`);
        }
        if (res.writeHead && !res.headersSent && !res.writableEnded) {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end?.(JSON.stringify({ message: 'API starting' }));
        }
      };
      proxy.on('error', quiet);
      // Vite registers its verbose logger right after configure(): drop it
      setImmediate(() => {
        for (const listener of proxy.listeners('error')) {
          if (listener !== quiet) proxy.removeListener('error', listener as never);
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Root .env, shared by the whole monorepo. Only VITE_-prefixed vars reach client code.
  const envDir = '../..';
  const env = loadEnv(mode, envDir, '');
  const backendUrl = env.BACKEND_URL ?? 'http://localhost:3000';
  return {
    plugins: [react(), tailwindcss(), privacyPlugin(), printedText()],
    envDir,
    server: {
      port: Number(env.FRONTEND_PORT ?? 5173),
      proxy: {
        '/api': apiProxy(backendUrl),
        '/graphql': apiProxy(backendUrl),
      },
    },
  };
});
