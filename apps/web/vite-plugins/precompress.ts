import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Plugin, ResolvedConfig } from "vite";

/** Text assets worth compressing; images and fonts are already compressed. */
const COMPRESSIBLE = /\.(js|mjs|css|html|json|svg|txt|webmanifest|map|wasm)$/;
/** Below this size the encoded copy saves less than its header costs. */
const MIN_BYTES = 1024;

/**
 * Writes `<file>.br` and `<file>.gz` beside every compressible build output so
 * the Go web handler can serve an encoded copy without compressing per request.
 * index.html is skipped: the server renders it with a boot payload per request.
 */
export function precompressAssets(outDir: string): string[] {
  const written: string[] = [];
  for (const file of listFiles(outDir)) {
    const rel = path.relative(outDir, file);
    if (rel === "index.html" || !COMPRESSIBLE.test(file)) continue;
    const data = fs.readFileSync(file);
    if (data.length < MIN_BYTES) continue;
    const br = zlib.brotliCompressSync(data, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      },
    });
    const gz = zlib.gzipSync(data, { level: 9 });
    if (br.length < data.length) {
      fs.writeFileSync(`${file}.br`, br);
      written.push(`${rel}.br`);
    }
    if (gz.length < data.length) {
      fs.writeFileSync(`${file}.gz`, gz);
      written.push(`${rel}.gz`);
    }
  }
  return written;
}

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

/** Runs after every other build hook, so the service worker is compressed too. */
export function precompressPlugin(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "kandev:precompress",
    apply: "build",
    configResolved(resolved) {
      config = resolved;
    },
    closeBundle: {
      order: "post",
      sequential: true,
      handler() {
        precompressAssets(path.resolve(config.root, config.build.outDir));
      },
    },
  };
}
