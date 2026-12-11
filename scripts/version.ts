import { releaseVersion } from './lib/version';

const ref = process.argv[2] ?? 'HEAD';
process.stdout.write(`${releaseVersion(process.cwd(), ref)}\n`);
