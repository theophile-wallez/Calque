import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { currentVersion, releaseVersion, versionAt } from '../../scripts/lib/version';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinpr-version-test-'));
  tempDirs.push(dir);
  const runGit = (args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    });
  runGit(['init', '-b', 'main']);
  runGit(['config', 'commit.gpgsign', 'false']);
  return dir;
}

function commitFile(dir: string, relPath: string, content: string, message: string): void {
  const full = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  execFileSync('git', ['add', relPath], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', message], {
    cwd: dir,
    stdio: 'ignore',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

describe('Automatic commit-counted versioning (scripts/lib/version.ts)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('starts at <BASE_VERSION>.0 on the commit that sets BASE_VERSION and increments per commit', () => {
    const repo = makeTempRepo();

    commitFile(repo, 'src/manifest.ts', "export const BASE_VERSION = '0.2';\n", 'set 0.2');
    expect(releaseVersion(repo)).toBe('0.2.0');

    commitFile(repo, 'README.md', 'hello\n', 'commit 1');
    expect(releaseVersion(repo)).toBe('0.2.1');

    commitFile(repo, 'README.md', 'hello 2\n', 'commit 2');
    expect(releaseVersion(repo)).toBe('0.2.2');
    expect(versionAt('HEAD~1', repo)).toBe('0.2.1');
  });

  it('resets patch to .0 whenever BASE_VERSION is bumped', () => {
    const repo = makeTempRepo();

    commitFile(repo, 'src/manifest.ts', "export const BASE_VERSION = '0.2';\n", 'set 0.2');
    commitFile(repo, 'a.txt', '1', 'c1');
    commitFile(repo, 'a.txt', '2', 'c2');
    expect(releaseVersion(repo)).toBe('0.2.2');

    commitFile(repo, 'src/manifest.ts', "export const BASE_VERSION = '0.3';\n", 'bump to 0.3');
    expect(releaseVersion(repo)).toBe('0.3.0');

    commitFile(repo, 'a.txt', '3', 'c3');
    expect(releaseVersion(repo)).toBe('0.3.1');
  });

  it('refuses releaseVersion() on a shallow clone or non-git directory, while currentVersion() falls back safely', () => {
    const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), 'pinpr-nongit-'));
    tempDirs.push(nonGit);

    expect(() => releaseVersion(nonGit)).toThrow(/no git history/i);
    expect(currentVersion(nonGit)).toMatch(/^\d+\.\d+\.0$/);

    // Create a shallow clone (depth=1) of a 2-commit repo
    const origin = makeTempRepo();
    commitFile(origin, 'src/manifest.ts', "export const BASE_VERSION = '0.2';\n", 'init');
    commitFile(origin, 'a.txt', '1', 'second');

    const shallowDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinpr-shallow-'));
    tempDirs.push(shallowDir);
    execFileSync('git', ['clone', '--depth', '1', `file://${origin}`, shallowDir], {
      stdio: 'ignore',
    });

    expect(() => releaseVersion(shallowDir)).toThrow(/shallow clone/i);
  });
});
