import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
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
    const filename = `icon-${size}.png`;
    fs.copyFileSync(
      path.join(root, 'public', 'icons', filename),
      path.join(distDir, 'icons', filename)
    );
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
