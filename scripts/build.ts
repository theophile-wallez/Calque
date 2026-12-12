import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import zlib from 'node:zlib';
import { currentVersion, releaseVersion } from './lib/version';

const { values } = parseArgs({
  options: {
    watch: { type: 'boolean', default: false },
    dev: { type: 'boolean', default: false },
    release: { type: 'boolean', default: false },
    version: { type: 'string' },
  },
});

const root = process.cwd();
const distDir = path.join(root, 'dist');
const watch = values.watch;
const isDev = watch || values.dev;
const isRelease = values.release;
const buildVersion = values.version ?? (isRelease ? releaseVersion(root) : currentVersion(root));

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Generates a crisp RGBA PNG icon with zero native dependencies:
 * rounded dark-indigo badge with a vibrant orange-coral Calque pin mark.
 */
function generateIconPng(size: number): Buffer {
  const width = size;
  const height = size;
  const raw = Buffer.alloc((width * 4 + 1) * height);

  const radius = size * 0.24;
  const cx = size / 2;
  const cy = size * 0.43;
  const pinR = size * 0.23;

  function insideRoundedRect(x: number, y: number): boolean {
    const pad = size * 0.04;
    const x0 = pad;
    const y0 = pad;
    const x1 = size - pad;
    const y1 = size - pad;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const rx = Math.max(x0 + radius - x, 0, x - (x1 - radius));
    const ry = Math.max(y0 + radius - y, 0, y - (y1 - radius));
    return rx * rx + ry * ry <= radius * radius;
  }

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 4;
      const px = x + 0.5;
      const py = y + 0.5;

      if (!insideRoundedRect(px, py)) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Background gradient: deep slate #14151a -> #1f2129
      const t = py / height;
      let r = Math.round(20 + t * 14);
      let g = Math.round(21 + t * 15);
      let b = Math.round(27 + t * 18);
      const a = 255;

      // Pin head circle
      const dx = px - cx;
      const dy = py - cy;
      const dist = Math.hypot(dx, dy);

      // Pin tail triangle pointing to (cx, size * 0.80)
      const tipY = size * 0.80;
      const tailTopY = cy + pinR * 0.38;
      let inTail = false;
      if (py >= tailTopY && py <= tipY) {
        const frac = (py - tailTopY) / (tipY - tailTopY);
        const halfW = pinR * 0.88 * (1 - frac);
        if (Math.abs(dx) <= halfW) inTail = true;
      }

      if (dist <= pinR || inTail) {
        // Vibrant coral-orange (#FA520F -> #FF8205 gradient)
        const gt = Math.min(1, Math.max(0, (py - (cy - pinR)) / (tipY - (cy - pinR))));
        r = Math.round(255 - gt * 5);
        g = Math.round(130 - gt * 48);
        b = Math.round(5 + gt * 10);
      }

      // Inner white dot of pin
      if (dist <= pinR * 0.42) {
        r = 255;
        g = 255;
        b = 255;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i]!;
      for (let k = 0; k < 8; k++) {
        c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function chunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function copyStaticAssets() {
  ensureDir(distDir);
  ensureDir(path.join(distDir, 'icons'));

  const manifestRaw = fs.readFileSync(path.join(root, 'public', 'manifest.json'), 'utf8');
  const manifestObj = JSON.parse(manifestRaw) as Record<string, unknown>;
  manifestObj.version = buildVersion;
  fs.writeFileSync(
    path.join(distDir, 'manifest.json'),
    `${JSON.stringify(manifestObj, null, 2)}\n`,
    'utf8'
  );

  const managedSchemaPath = path.join(root, 'public', 'managed_schema.json');
  if (fs.existsSync(managedSchemaPath)) {
    fs.copyFileSync(managedSchemaPath, path.join(distDir, 'managed_schema.json'));
  }

  for (const size of [16, 32, 48, 128]) {
    const png = generateIconPng(size);
    fs.writeFileSync(path.join(distDir, 'icons', `icon-${size}.png`), png);
  }

  // Copy HTML shells for popup & options
  fs.copyFileSync(
    path.join(root, 'src', 'popup', 'index.html'),
    path.join(distDir, 'popup.html')
  );
  fs.copyFileSync(
    path.join(root, 'src', 'options', 'index.html'),
    path.join(distDir, 'options.html')
  );
}

const commonOptions: esbuild.BuildOptions = {
  bundle: true,
  minify: !isDev,
  sourcemap: true,
  target: 'chrome120',
  define: {
    'process.env.NODE_ENV': JSON.stringify(isDev ? 'development' : 'production'),
    '__PINPR_DEV__': JSON.stringify(isDev),
    '__PINPR_STANDALONE__': 'false',
    '__PINPR_VERSION__': JSON.stringify(buildVersion),
  },
  logLevel: 'info',
};

const targets: esbuild.BuildOptions[] = [
  // 1. Background service worker (ESM)
  {
    ...commonOptions,
    entryPoints: [path.join(root, 'src/background/index.ts')],
    outfile: path.join(distDir, 'background.js'),
    format: 'esm',
  },
  // 2. Content script (self-contained IIFE for MV3)
  {
    ...commonOptions,
    entryPoints: [path.join(root, 'src/content/index.tsx')],
    outfile: path.join(distDir, 'content.js'),
    format: 'iife',
  },
  // 3. MAIN-world React Fiber & token bridge (tiny IIFE)
  {
    ...commonOptions,
    entryPoints: [path.join(root, 'src/content/main-world-entry.ts')],
    outfile: path.join(distDir, 'main-world.js'),
    format: 'iife',
  },
  // 4. Extension Popup UI
  {
    ...commonOptions,
    entryPoints: [path.join(root, 'src/popup/main.tsx')],
    outfile: path.join(distDir, 'popup.js'),
    format: 'esm',
  },
  // 5. Extension Options UI
  {
    ...commonOptions,
    entryPoints: [path.join(root, 'src/options/main.tsx')],
    outfile: path.join(distDir, 'options.js'),
    format: 'esm',
  },
  // 6. Standalone playground bundle (lets anyone try Calque in playground without installing extension first)
  {
    ...commonOptions,
    entryPoints: [path.join(root, 'src/content/index.tsx')],
    outfile: path.join(root, 'playground', 'calque-standalone.js'),
    format: 'iife',
    define: {
      'process.env.NODE_ENV': JSON.stringify(isDev ? 'development' : 'production'),
      '__PINPR_DEV__': 'false',
      '__PINPR_STANDALONE__': 'true',
      '__PINPR_VERSION__': JSON.stringify(buildVersion),
    },
  },
];

async function run() {
  copyStaticAssets();

  if (watch) {
    const contexts = await Promise.all(targets.map((t) => esbuild.context(t)));
    await Promise.all(contexts.map((c) => c.watch()));

    // Keep manifest.json and HTML shells in sync during watch builds too.
    let staticTimer: NodeJS.Timeout | undefined;
    const syncStatic = () => {
      clearTimeout(staticTimer);
      staticTimer = setTimeout(() => {
        try {
          copyStaticAssets();
          console.log('[Calque] Static assets synced -> dist/');
        } catch (err) {
          console.error('[Calque] Failed syncing static assets:', err);
        }
      }, 80);
    };
    fs.watch(path.join(root, 'public'), { recursive: true }, syncStatic);
    fs.watch(path.join(root, 'src', 'popup', 'index.html'), syncStatic);
    fs.watch(path.join(root, 'src', 'options', 'index.html'), syncStatic);

    console.log(`[Calque] Dev watch running v${buildVersion} (extension hot reload enabled) -> dist/`);
  } else {
    await Promise.all(targets.map((t) => esbuild.build(t)));
    console.log(`[Calque] ${isDev ? 'Dev' : 'Release'} build v${buildVersion} complete -> dist/`);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
