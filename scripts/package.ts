import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const artifactsDir = path.join(root, 'artifacts');

interface ManifestLike {
  version?: string;
}

function readManifestVersion(): string {
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('dist/manifest.json not found. Run `pnpm build` first.');
  }
  const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ManifestLike;
  if (!parsed.version || typeof parsed.version !== 'string') {
    throw new Error('dist/manifest.json is missing a valid "version" field.');
  }
  return parsed.version;
}

function assertReleaseInvariants(): void {
  const checks: Array<{ file: string; forbidden: string; reason: string }> = [
    {
      file: path.join(distDir, 'background.js'),
      forbidden: 'dev-reload:check',
      reason: 'Dev hot-reload code leaked into release background.js',
    },
    {
      file: path.join(distDir, 'content.js'),
      forbidden: 'dev-reload:check',
      reason: 'Dev hot-reload code leaked into release content.js',
    },
    {
      file: path.join(distDir, 'content.js'),
      forbidden: '__PINPR_MAIN_WORLD_INSTALLED__',
      reason: 'MAIN-world bridge leaked into isolated-world content.js',
    },
  ];

  for (const check of checks) {
    const content = fs.readFileSync(check.file, 'utf8');
    if (content.includes(check.forbidden)) {
      throw new Error(`Release invariant failed: ${check.reason}`);
    }
  }
}

function collectDistFiles(dir: string, baseDir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectDistFiles(full, baseDir));
    } else if (!entry.name.endsWith('.map')) {
      files.push(path.relative(baseDir, full));
    }
  }
  return files.sort();
}

function main(): void {
  const version = readManifestVersion();
  assertReleaseInvariants();

  fs.mkdirSync(artifactsDir, { recursive: true });
  const tagArg = process.argv[2]?.trim();
  const label = tagArg ? tagArg.replace(/^v/, '') : version;
  const zipName = `calque-chrome-v${label}.zip`;
  const zipPath = path.join(artifactsDir, zipName);

  if (fs.existsSync(zipPath)) {
    fs.rmSync(zipPath);
  }

  const files = collectDistFiles(distDir, distDir);
  if (files.length === 0) {
    throw new Error('No files found in dist/ to package.');
  }

  execFileSync('zip', ['-X', '-q', zipPath, ...files], {
    cwd: distDir,
    stdio: 'inherit',
  });

  const zipBytes = fs.readFileSync(zipPath);
  const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');
  const sumsPath = path.join(artifactsDir, 'SHA256SUMS.txt');
  fs.writeFileSync(sumsPath, `${sha256}  ${zipName}\n`, 'utf8');

  const sizeKb = (zipBytes.length / 1024).toFixed(1);
  console.log(`[Calque] Packaged ${files.length} files -> artifacts/${zipName} (${sizeKb} KB)`);
  console.log(`[Calque] SHA-256: ${sha256}`);
}

main();
