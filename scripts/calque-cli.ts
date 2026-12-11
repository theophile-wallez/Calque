#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  foldPinComments,
  formatAllPinsForAiAgent,
  mergePinReply,
  serializePinComment,
  serializeReplyFallbackComment,
  serializeStatusFallbackComment,
} from '../src/shared/protocol';
import type { PinReply, PinStatus, PinThread, PrRef } from '../src/shared/types';
import { parsePrInput } from '../src/shared/url-matcher';

interface GhCommentDto {
  id: number;
  html_url?: string;
  body?: string | null;
  user?: {
    login?: string;
    avatar_url?: string;
  } | null;
}

type StatusFilter = PinStatus | 'all';

const VALID_STATUS_FILTERS = new Set<StatusFilter>(['open', 'fixed', 'resolved', 'all']);

function printUsage(): void {
  const usage = `Calque CLI — inspect and update Calque design review annotations via gh api

Usage:
  calque-cli list <owner/repo#pr | pr-url | pr-number> [--status open|fixed|resolved|all] [--json]
  calque-cli mark-fixed <owner/repo#pr | pr-url | pr-number> <pinId> [--sha <commitSha>] [--reply <message>]

Examples:
  npx tsx scripts/calque-cli.ts list acme/web-app#1234
  npx tsx scripts/calque-cli.ts list https://github.com/acme/web-app/pull/1234 --status all --json
  npx tsx scripts/calque-cli.ts mark-fixed acme/web-app#1234 pin-uuid-001 --reply "Tightened padding to 12px"
`;
  process.stdout.write(usage);
}

interface ExecErrorLike {
  message?: string;
  stderr?: Buffer | string;
  stdout?: Buffer | string;
  status?: number;
}

function getExecErrorText(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return String(err);
  }
  const e = err as ExecErrorLike;
  const stderr =
    typeof e.stderr === 'string'
      ? e.stderr
      : Buffer.isBuffer(e.stderr)
        ? e.stderr.toString('utf8')
        : '';
  return [stderr.trim(), e.message ?? ''].filter(Boolean).join('\n');
}

function isForbiddenError(err: unknown): boolean {
  const text = getExecErrorText(err);
  if (/rate limit|abuse/i.test(text)) {
    return false;
  }
  return /\b403\b|HTTP 403|Forbidden|Resource not accessible/i.test(text);
}

function runGh(args: string[], stdin?: string): string {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    input: stdin,
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  });
}

function resolvePrRef(raw: string): PrRef {
  const direct = parsePrInput(raw);
  if (direct) {
    return direct;
  }

  const numMatch = /^#?(\d+)$/.exec(raw.trim());
  if (numMatch?.[1]) {
    const prNumber = Number.parseInt(numMatch[1], 10);
    if (Number.isSafeInteger(prNumber) && prNumber > 0) {
      let nameWithOwner = '';
      try {
        nameWithOwner = runGh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
      } catch (err) {
        throw new Error(
          `Could not infer owner/repo for PR #${prNumber}. Pass owner/repo#${prNumber} explicitly.\n${getExecErrorText(err)}`
        );
      }
      const [owner, repo] = nameWithOwner.split('/');
      if (owner && repo) {
        return { owner, repo, prNumber };
      }
    }
  }

  throw new Error(
    `Invalid PR reference "${raw}". Expected owner/repo#123, a GitHub PR URL, or a PR number.`
  );
}

function fetchPrComments(pr: PrRef): GhCommentDto[] {
  const endpoint = `repos/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/issues/${pr.prNumber}/comments`;
  const raw = runGh(['api', '--paginate', '--slurp', endpoint]);
  if (!raw.trim()) {
    return [];
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    return [];
  }
  const flattened: GhCommentDto[] = [];
  for (const item of parsed) {
    if (Array.isArray(item)) {
      for (const comment of item) {
        if (comment && typeof comment === 'object') {
          flattened.push(comment as GhCommentDto);
        }
      }
    } else if (item && typeof item === 'object') {
      flattened.push(item as GhCommentDto);
    }
  }
  return flattened;
}

function getAuthenticatedGithubLogin(): string {
  const login = runGh(['api', 'user', '--jq', '.login']).trim();
  if (!login) {
    throw new Error('Could not determine authenticated GitHub login via `gh api user`.');
  }
  return login;
}

function getLocalGitShortSha(): string | undefined {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return sha || undefined;
  } catch {
    return undefined;
  }
}

function patchGithubComment(pr: PrRef, commentId: number, body: string): void {
  const endpoint = `repos/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/issues/comments/${commentId}`;
  runGh(
    ['api', '--method', 'PATCH', endpoint, '--input', '-'],
    JSON.stringify({ body })
  );
}

function postGithubIssueComment(pr: PrRef, body: string): void {
  const endpoint = `repos/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/issues/${pr.prNumber}/comments`;
  runGh(
    ['api', '--method', 'POST', endpoint, '--input', '-'],
    JSON.stringify({ body })
  );
}

async function handleListCommand(args: string[]): Promise<void> {
  let prArg: string | undefined;
  let statusFilter: StatusFilter = 'open';
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token) continue;
    if (token === '--json') {
      asJson = true;
    } else if (token === '--status') {
      const next = args[i + 1];
      if (!next || !VALID_STATUS_FILTERS.has(next as StatusFilter)) {
        throw new Error(`Invalid --status value "${next ?? ''}". Use open, fixed, resolved, or all.`);
      }
      statusFilter = next as StatusFilter;
      i += 1;
    } else if (token.startsWith('--status=')) {
      const val = token.slice('--status='.length);
      if (!VALID_STATUS_FILTERS.has(val as StatusFilter)) {
        throw new Error(`Invalid --status value "${val}". Use open, fixed, resolved, or all.`);
      }
      statusFilter = val as StatusFilter;
    } else if (!token.startsWith('-') && !prArg) {
      prArg = token;
    } else {
      throw new Error(`Unknown option: ${token}`);
    }
  }

  if (!prArg) {
    throw new Error('Missing PR reference. Usage: calque-cli list <owner/repo#pr | pr-url>');
  }

  const pr = resolvePrRef(prArg);
  const comments = fetchPrComments(pr);
  const allPins = await foldPinComments(comments, pr);
  const filtered =
    statusFilter === 'all' ? allPins : allPins.filter((pin) => pin.status === statusFilter);

  if (asJson) {
    process.stdout.write(`${JSON.stringify(filtered, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${formatAllPinsForAiAgent(filtered, pr)}\n`);
}

function findPinByIdOrPrefix(pins: PinThread[], pinIdQuery: string): PinThread {
  const exact = pins.find((p) => p.id === pinIdQuery);
  if (exact) {
    return exact;
  }
  const prefixMatches = pins.filter((p) => p.id.startsWith(pinIdQuery));
  if (prefixMatches.length === 1 && prefixMatches[0]) {
    return prefixMatches[0];
  }
  if (prefixMatches.length > 1) {
    throw new Error(
      `Ambiguous pin ID prefix "${pinIdQuery}" matched ${prefixMatches.length} pins: ${prefixMatches.map((p) => p.id).join(', ')}`
    );
  }
  throw new Error(`Pin "${pinIdQuery}" was not found on this PR.`);
}

async function handleMarkFixedCommand(args: string[]): Promise<void> {
  let prArg: string | undefined;
  let pinIdArg: string | undefined;
  let shaArg: string | undefined;
  let replyArg: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token) continue;
    if (token === '--sha') {
      const next = args[i + 1];
      if (!next) {
        throw new Error('Missing value for --sha');
      }
      shaArg = next.trim();
      i += 1;
    } else if (token.startsWith('--sha=')) {
      shaArg = token.slice('--sha='.length).trim();
    } else if (token === '--reply') {
      const next = args[i + 1];
      if (!next) {
        throw new Error('Missing value for --reply');
      }
      replyArg = next.trim();
      i += 1;
    } else if (token.startsWith('--reply=')) {
      replyArg = token.slice('--reply='.length).trim();
    } else if (!token.startsWith('-')) {
      if (!prArg) {
        prArg = token;
      } else if (!pinIdArg) {
        pinIdArg = token;
      } else {
        throw new Error(`Unexpected positional argument: ${token}`);
      }
    } else {
      throw new Error(`Unknown option: ${token}`);
    }
  }

  if (!prArg || !pinIdArg) {
    throw new Error(
      'Missing arguments. Usage: calque-cli mark-fixed <owner/repo#pr | pr-url> <pinId> [--sha <sha>] [--reply <message>]'
    );
  }

  const pr = resolvePrRef(prArg);
  const comments = fetchPrComments(pr);
  const pins = await foldPinComments(comments, pr);
  const pin = findPinByIdOrPrefix(pins, pinIdArg);

  const actor = getAuthenticatedGithubLogin();
  const commitSha = shaArg || getLocalGitShortSha();
  const now = new Date().toISOString();

  let reply: PinReply | undefined;
  if (replyArg) {
    reply = {
      id: `reply-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
      author: actor,
      body: replyArg,
      createdAt: now,
    };
  }

  let updatedPin: PinThread = {
    ...pin,
    status: 'fixed',
    fixedBy: actor,
    fixedAt: now,
    statusUpdatedAt: now,
    updatedAt: now,
    ...(commitSha ? { fixedCommitSha: commitSha } : {}),
  };
  delete updatedPin.resolvedBy;
  delete updatedPin.resolvedAt;
  if (!commitSha) {
    delete updatedPin.fixedCommitSha;
  }
  if (reply) {
    updatedPin = mergePinReply(updatedPin, reply);
  }

  let usedFallback = false;

  if (pin.githubCommentId !== undefined) {
    const markdown = await serializePinComment(updatedPin);
    try {
      patchGithubComment(pr, pin.githubCommentId, markdown);
    } catch (err) {
      if (!isForbiddenError(err)) {
        throw err;
      }
      usedFallback = true;
    }
  } else {
    usedFallback = true;
  }

  if (usedFallback) {
    const statusBody = serializeStatusFallbackComment({
      pinId: pin.id,
      status: 'fixed',
      actor,
      updatedAt: now,
      ...(commitSha ? { commitSha } : {}),
    });
    postGithubIssueComment(pr, statusBody);

    if (reply) {
      const replyBody = serializeReplyFallbackComment(pin.id, reply);
      postGithubIssueComment(pr, replyBody);
    }
  }

  const shaNote = commitSha ? ` (commit ${commitSha.slice(0, 7)})` : '';
  const modeNote = usedFallback ? ' via 403 fallback comment' : ' by patching PR comment';
  process.stdout.write(
    `Marked pin ${pin.id} as fixed by @${actor}${shaNote}${modeNote}.\n`
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (!command || command === '-h' || command === '--help') {
    printUsage();
    return;
  }

  if (command === 'list') {
    await handleListCommand(argv.slice(1));
    return;
  }

  if (command === 'mark-fixed') {
    await handleMarkFixedCommand(argv.slice(1));
    return;
  }

  throw new Error(`Unknown command "${command}". Expected "list" or "mark-fixed".`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
});
