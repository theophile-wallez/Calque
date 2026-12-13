import { analyzePrFiles, buildDemoPrImpact } from '../shared/diff-analyzer';
import {
  mergePinReply,
  sanitizeDrawing,
  serializeDrawingFallbackComment,
  serializeReviewSummaryComment,
  type DrawingFallbackUpdate,
  type PinStatusFallbackPatch,
} from '../shared/protocol';
import {
  getDemoPins,
  getSettings,
  loadPendingPins,
  saveDemoPins,
  savePendingPins,
} from '../shared/storage';
import type {
  AnchorDrawing,
  LinearIssueLink,
  PinReply,
  PinStatus,
  PinThread,
  PrImpactSummary,
  PrRef,
  RuntimeMessage,
  SubmitReviewBatchResult,
  SyncState,
} from '../shared/types';
import { GithubApiError, GithubClient, isPatchForbidden } from './github-client';

const SESSION_CACHE_PREFIX = 'pinpr:cache:';
const IMPACT_CACHE_TTL_MS = 60_000;

export interface PrCacheEntry {
  etag?: string;
  hasNextPage?: boolean;
  pins: PinThread[];
  lastSyncedAt: string;
  rateLimitRemaining?: number;
}

export interface SyncResult {
  pins: PinThread[];
  lastSyncedAt: string;
  notModified: boolean;
  rateLimitRemaining?: number;
}

export interface PinMutationResult {
  pin: PinThread;
  pins: PinThread[];
  lastSyncedAt: string;
  usedFallback?: boolean;
}

export interface DeletePinResult {
  pins: PinThread[];
  lastSyncedAt: string;
}

export interface SyncEngineOptions {
  fetchImpl?: typeof fetch;
  broadcaster?: (
    message: Extract<RuntimeMessage, { type: 'BROADCAST_PINS_UPDATED' }>
  ) => Promise<void>;
  pendingBroadcaster?: (
    message: Extract<RuntimeMessage, { type: 'BROADCAST_PENDING_UPDATED' }>
  ) => Promise<void>;
}

function prCacheKey(pr: PrRef): string {
  return `${pr.isDemo ? 'demo:' : ''}${pr.owner}/${pr.repo}#${pr.prNumber}`;
}

function hasSessionStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.session !== 'undefined' &&
    typeof chrome.storage.session.get === 'function' &&
    typeof chrome.storage.session.set === 'function'
  );
}

async function readSessionCache(key: string): Promise<PrCacheEntry | undefined> {
  if (!hasSessionStorage()) return undefined;
  try {
    const storageKey = `${SESSION_CACHE_PREFIX}${key}`;
    const result = await chrome.storage.session.get(storageKey);
    const entry = result[storageKey] as PrCacheEntry | undefined;
    if (entry && Array.isArray(entry.pins) && typeof entry.lastSyncedAt === 'string') {
      return entry;
    }
  } catch {
    // Best-effort session storage read.
  }
  return undefined;
}

function writeSessionCache(key: string, entry: PrCacheEntry): void {
  if (!hasSessionStorage()) return;
  const storageKey = `${SESSION_CACHE_PREFIX}${key}`;
  void chrome.storage.session.set({ [storageKey]: entry }).catch(() => undefined);
}

function removeSessionCache(key?: string): void {
  if (!hasSessionStorage()) return;
  if (key) {
    if (typeof chrome.storage.session.remove === 'function') {
      void chrome.storage.session.remove(`${SESSION_CACHE_PREFIX}${key}`).catch(() => undefined);
    }
    return;
  }
  if (typeof chrome.storage.session.remove === 'function') {
    void chrome.storage.session
      .get(null)
      .then((all) => {
        const keys = Object.keys(all).filter((k) => k.startsWith(SESSION_CACHE_PREFIX));
        if (keys.length > 0) {
          return chrome.storage.session.remove(keys);
        }
        return undefined;
      })
      .catch(() => undefined);
  }
}

function compareIsoTimestamps(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
    return ta - tb;
  }
  return a.localeCompare(b);
}

function getStatusTimestamp(pin: PinThread): string {
  return pin.statusUpdatedAt ?? pin.resolvedAt ?? pin.fixedAt ?? pin.createdAt;
}

/**
 * After PATCHing a single parent comment, re-applies any folded 403 fallback replies,
 * Linear issue links, or newer fallback status changes already present in cache so they never vanish.
 */
function preserveCachedFoldedState(
  patched: PinThread,
  cachedPin: PinThread | undefined,
  mutationKind: 'reply' | 'status' | 'linear' | 'drawing'
): PinThread {
  if (!cachedPin) {
    return patched;
  }

  let merged: PinThread = patched;
  for (const cachedReply of cachedPin.replies) {
    merged = mergePinReply(merged, cachedReply);
  }

  if (mutationKind !== 'linear' && !merged.linearIssue && cachedPin.linearIssue) {
    merged = { ...merged, linearIssue: cachedPin.linearIssue };
  }

  if (mutationKind !== 'drawing' && !merged.anchor.drawing && cachedPin.anchor.drawing) {
    merged = {
      ...merged,
      anchor: {
        ...merged.anchor,
        drawing: cachedPin.anchor.drawing,
      },
    };
  }

  if (
    mutationKind !== 'status' &&
    compareIsoTimestamps(getStatusTimestamp(cachedPin), getStatusTimestamp(merged)) > 0
  ) {
    const next: PinThread = {
      ...merged,
      status: cachedPin.status,
      statusUpdatedAt: getStatusTimestamp(cachedPin),
    };
    if (cachedPin.fixedBy !== undefined) next.fixedBy = cachedPin.fixedBy;
    else delete next.fixedBy;
    if (cachedPin.fixedAt !== undefined) next.fixedAt = cachedPin.fixedAt;
    else delete next.fixedAt;
    if (cachedPin.fixedCommitSha !== undefined) next.fixedCommitSha = cachedPin.fixedCommitSha;
    else delete next.fixedCommitSha;
    if (cachedPin.resolvedBy !== undefined) next.resolvedBy = cachedPin.resolvedBy;
    else delete next.resolvedBy;
    if (cachedPin.resolvedAt !== undefined) next.resolvedAt = cachedPin.resolvedAt;
    else delete next.resolvedAt;
    merged = next;
  }

  return merged;
}

function pinsFingerprint(pins: PinThread[]): string {
  return JSON.stringify(
    pins.map((p) => [
      p.id,
      p.githubCommentId,
      p.status,
      p.fixedCommitSha,
      p.linearIssue?.identifier,
      p.anchor.drawing?.shape,
      p.anchor.drawing?.color,
      p.anchor.drawing?.strokeWidth,
      p.updatedAt,
      p.replies.length,
    ])
  );
}

function upsertPinInList(pins: PinThread[], pin: PinThread): PinThread[] {
  const index = pins.findIndex(
    (existing) =>
      existing.id === pin.id ||
      (pin.githubCommentId !== undefined && existing.githubCommentId === pin.githubCommentId)
  );
  if (index === -1) {
    return [...pins, pin];
  }
  const copy = [...pins];
  copy[index] = pin;
  return copy;
}

function applyPinStatus(
  latest: PinThread,
  status: PinStatus,
  actor: string,
  commitSha?: string,
  now = new Date().toISOString()
): PinThread {
  if (status === 'fixed') {
    const next: PinThread = {
      ...latest,
      status: 'fixed',
      fixedBy: actor,
      fixedAt: now,
      statusUpdatedAt: now,
      updatedAt: now,
    };
    const trimmedSha = commitSha?.trim();
    if (trimmedSha) {
      next.fixedCommitSha = trimmedSha;
    } else {
      delete next.fixedCommitSha;
    }
    delete next.resolvedBy;
    delete next.resolvedAt;
    return next;
  }

  if (status === 'resolved') {
    return {
      ...latest,
      status: 'resolved',
      resolvedBy: actor,
      resolvedAt: now,
      statusUpdatedAt: now,
      updatedAt: now,
    };
  }

  const next: PinThread = {
    ...latest,
    status: 'open',
    statusUpdatedAt: now,
    updatedAt: now,
  };
  delete next.fixedBy;
  delete next.fixedAt;
  delete next.fixedCommitSha;
  delete next.resolvedBy;
  delete next.resolvedAt;
  return next;
}

function applyLinearIssue(
  latest: PinThread,
  linearIssue: LinearIssueLink,
  now = new Date().toISOString()
): PinThread {
  return {
    ...latest,
    linearIssue,
    updatedAt: now,
  };
}

function applyPinDrawing(
  latest: PinThread,
  drawing: AnchorDrawing,
  now = new Date().toISOString()
): PinThread {
  return {
    ...latest,
    anchor: {
      ...latest.anchor,
      drawing,
    },
    updatedAt: now,
  };
}

function toPublishablePin(
  pin: PinThread,
  pr: PrRef,
  now: string
): Omit<PinThread, 'githubCommentId' | 'githubCommentUrl'> {
  const {
    isPending: _isPending,
    githubCommentId: _commentId,
    githubCommentUrl: _commentUrl,
    ...rest
  } = pin;
  return {
    ...rest,
    pr,
    updatedAt: now,
  };
}

interface GenerationSnapshot {
  global: number;
  pr: number;
}

export class SyncEngine {
  private readonly cache = new Map<string, PrCacheEntry>();
  private readonly impactCache = new Map<string, { summary: PrImpactSummary; expiresAt: number }>();
  private readonly mutationQueues = new Map<string, Promise<unknown>>();
  private readonly prGenerations = new Map<string, number>();
  private globalGeneration = 0;
  private readonly fetchImpl?: typeof fetch;
  private readonly broadcaster?: SyncEngineOptions['broadcaster'];
  private readonly pendingBroadcaster?: SyncEngineOptions['pendingBroadcaster'];

  constructor(options: SyncEngineOptions = {}) {
    this.fetchImpl = options.fetchImpl;
    this.broadcaster = options.broadcaster;
    this.pendingBroadcaster = options.pendingBroadcaster;
  }

  private getGeneration(key: string): GenerationSnapshot {
    return {
      global: this.globalGeneration,
      pr: this.prGenerations.get(key) ?? 0,
    };
  }

  private bumpGeneration(key?: string): void {
    if (key) {
      this.prGenerations.set(key, (this.prGenerations.get(key) ?? 0) + 1);
    } else {
      this.globalGeneration += 1;
    }
  }

  private isStaleGeneration(key: string, snapshot: GenerationSnapshot): boolean {
    return (
      this.globalGeneration !== snapshot.global ||
      (this.prGenerations.get(key) ?? 0) !== snapshot.pr
    );
  }

  private setCacheEntry(key: string, entry: PrCacheEntry): void {
    this.cache.set(key, entry);
    writeSessionCache(key, entry);
  }

  private enqueueMutation<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.mutationQueues.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    const tail = next.catch(() => undefined);
    this.mutationQueues.set(key, tail);
    void tail.finally(() => {
      if (this.mutationQueues.get(key) === tail) {
        this.mutationQueues.delete(key);
      }
    });
    return next;
  }

  private async hydrateCache(pr: PrRef, syncIfMissing: boolean): Promise<void> {
    const key = prCacheKey(pr);
    if (this.cache.has(key)) {
      return;
    }

    const fromSession = await readSessionCache(key);
    if (fromSession && !this.cache.has(key)) {
      this.cache.set(key, fromSession);
      return;
    }

    if (syncIfMissing && !this.cache.has(key)) {
      await this.sync(pr, true);
    }
  }

  clearCache(pr?: PrRef): void {
    if (pr) {
      const key = prCacheKey(pr);
      this.cache.delete(key);
      this.impactCache.delete(key);
      this.bumpGeneration(key);
      removeSessionCache(key);
    } else {
      this.cache.clear();
      this.impactCache.clear();
      this.bumpGeneration();
      removeSessionCache();
    }
  }

  getCached(pr: PrRef): PrCacheEntry | undefined {
    return this.cache.get(prCacheKey(pr));
  }

  async getPrImpact(pr: PrRef, force = false): Promise<PrImpactSummary> {
    if (pr.isDemo) {
      return buildDemoPrImpact(pr);
    }

    const key = prCacheKey(pr);
    const cached = this.impactCache.get(key);
    if (!force && cached && cached.expiresAt > Date.now()) {
      return cached.summary;
    }

    const startGen = this.getGeneration(key);
    const client = await this.getGithubClient();
    const { files, truncated } = await client.listPrFiles(pr);
    const summary = analyzePrFiles(pr, files, truncated);

    if (!this.isStaleGeneration(key, startGen)) {
      this.impactCache.set(key, {
        summary,
        expiresAt: Date.now() + IMPACT_CACHE_TTL_MS,
      });
    }

    return summary;
  }

  private async getGithubClient(): Promise<GithubClient> {
    const settings = await getSettings();
    const token = settings.githubToken.trim();
    if (!token) {
      throw new Error(
        'GitHub token is not configured. Open Calque settings to add a Personal Access Token.'
      );
    }
    return new GithubClient(token, this.fetchImpl);
  }

  private async postRawPrComment(pr: PrRef, body: string): Promise<void> {
    const settings = await getSettings();
    const token = settings.githubToken.trim();
    if (!token) {
      throw new Error(
        'GitHub token is not configured. Open Calque settings to add a Personal Access Token.'
      );
    }
    const fetchFn = this.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    const url = `https://api.github.com/repos/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/issues/${pr.prNumber}/comments`;
    const response = await fetchFn(url, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body }),
    });
    if (!response.ok) {
      const rawRateLimit = response.headers.get('x-ratelimit-remaining');
      const parsedRateLimit = rawRateLimit !== null ? Number.parseInt(rawRateLimit, 10) : NaN;
      const rateLimitRemaining = Number.isNaN(parsedRateLimit) ? undefined : parsedRateLimit;
      let message = response.statusText || `GitHub API error (${response.status})`;
      try {
        const data = (await response.json()) as { message?: unknown };
        if (typeof data.message === 'string' && data.message.trim().length > 0) {
          message = data.message;
        }
      } catch {
        // Ignore JSON parse failures on non-JSON error bodies.
      }
      throw new GithubApiError(response.status, message, rateLimitRemaining, 'POST');
    }
  }

  private async resolveCommentId(
    pr: PrRef,
    pinId: string,
    githubCommentId?: number
  ): Promise<number> {
    if (githubCommentId !== undefined) {
      return githubCommentId;
    }

    const key = prCacheKey(pr);
    const cached = this.cache.get(key);
    const fromCache = cached?.pins.find((p) => p.id === pinId)?.githubCommentId;
    if (fromCache !== undefined) {
      return fromCache;
    }

    const refreshed = await this.sync(pr, true);
    const fromRefresh = refreshed.pins.find((p) => p.id === pinId)?.githubCommentId;
    if (fromRefresh !== undefined) {
      return fromRefresh;
    }

    throw new Error(`Could not resolve GitHub comment ID for pin ${pinId}`);
  }

  private async broadcastPinsUpdated(
    pr: PrRef,
    pins: PinThread[],
    lastSyncedAt: string
  ): Promise<void> {
    const message: Extract<RuntimeMessage, { type: 'BROADCAST_PINS_UPDATED' }> = {
      type: 'BROADCAST_PINS_UPDATED',
      pr,
      pins,
      lastSyncedAt,
    };

    if (this.broadcaster) {
      await this.broadcaster(message);
      return;
    }

    if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs?.sendMessage) {
      return;
    }

    try {
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(
        tabs
          .filter((tab): tab is chrome.tabs.Tab & { id: number } => typeof tab.id === 'number')
          .map((tab) => chrome.tabs.sendMessage(tab.id, message).catch(() => undefined))
      );
    } catch {
      // Ignore broadcast errors when tab messaging is unavailable.
    }
  }

  async broadcastPendingPins(pr: PrRef, pendingPins: PinThread[]): Promise<void> {
    const message: Extract<RuntimeMessage, { type: 'BROADCAST_PENDING_UPDATED' }> = {
      type: 'BROADCAST_PENDING_UPDATED',
      pr,
      pendingPins,
    };

    if (this.pendingBroadcaster) {
      await this.pendingBroadcaster(message);
      return;
    }

    if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs?.sendMessage) {
      return;
    }

    try {
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(
        tabs
          .filter((tab): tab is chrome.tabs.Tab & { id: number } => typeof tab.id === 'number')
          .map((tab) => chrome.tabs.sendMessage(tab.id, message).catch(() => undefined))
      );
    } catch {
      // Ignore broadcast errors when tab messaging is unavailable.
    }
  }

  async sync(pr: PrRef, force = false): Promise<SyncResult> {
    const key = prCacheKey(pr);
    await this.hydrateCache(pr, false);
    const gen = this.getGeneration(key);
    const existing = this.cache.get(key);
    const lastSyncedAt = new Date().toISOString();

    if (pr.isDemo) {
      const pins = await getDemoPins(pr);
      if (this.isStaleGeneration(key, gen)) {
        const latest = this.cache.get(key);
        return {
          pins: latest?.pins ?? pins,
          lastSyncedAt: latest?.lastSyncedAt ?? lastSyncedAt,
          notModified: false,
        };
      }
      const changed = !existing || pinsFingerprint(existing.pins) !== pinsFingerprint(pins);
      this.setCacheEntry(key, { pins, lastSyncedAt });
      if (changed && existing) {
        await this.broadcastPinsUpdated(pr, pins, lastSyncedAt);
      }
      return {
        pins,
        lastSyncedAt,
        notModified: false,
      };
    }

    const client = await this.getGithubClient();
    const etagToSend = !force && existing && !existing.hasNextPage ? existing.etag : undefined;
    const response = await client.listPinComments(pr, etagToSend);

    if (this.isStaleGeneration(key, gen)) {
      const latest = this.cache.get(key);
      const rateLimitRemaining = latest?.rateLimitRemaining ?? response.rateLimitRemaining;
      return {
        pins: latest?.pins ?? response.pins,
        lastSyncedAt: latest?.lastSyncedAt ?? lastSyncedAt,
        notModified: false,
        ...(rateLimitRemaining !== undefined ? { rateLimitRemaining } : {}),
      };
    }

    if (response.notModified && existing) {
      const rateLimitRemaining = response.rateLimitRemaining ?? existing.rateLimitRemaining;
      const updatedEntry: PrCacheEntry = {
        ...existing,
        lastSyncedAt,
        ...(response.etag !== undefined ? { etag: response.etag } : {}),
        ...(rateLimitRemaining !== undefined ? { rateLimitRemaining } : {}),
      };
      this.setCacheEntry(key, updatedEntry);
      return {
        pins: existing.pins,
        lastSyncedAt,
        notModified: true,
        ...(rateLimitRemaining !== undefined ? { rateLimitRemaining } : {}),
      };
    }

    const changed = !existing || pinsFingerprint(existing.pins) !== pinsFingerprint(response.pins);
    const nextEntry: PrCacheEntry = {
      pins: response.pins,
      lastSyncedAt,
      hasNextPage: Boolean(response.hasNextPage),
      ...(response.etag !== undefined ? { etag: response.etag } : {}),
      ...(response.rateLimitRemaining !== undefined
        ? { rateLimitRemaining: response.rateLimitRemaining }
        : {}),
    };
    this.setCacheEntry(key, nextEntry);

    if (changed) {
      await this.broadcastPinsUpdated(pr, response.pins, lastSyncedAt);
    }

    return {
      pins: response.pins,
      lastSyncedAt,
      notModified: false,
      ...(response.rateLimitRemaining !== undefined
        ? { rateLimitRemaining: response.rateLimitRemaining }
        : {}),
    };
  }

  async createPin(
    pr: PrRef,
    pin: Omit<PinThread, 'githubCommentId' | 'githubCommentUrl'>
  ): Promise<PinMutationResult> {
    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const startGlobalGen = this.globalGeneration;
      const lastSyncedAt = new Date().toISOString();

      if (pr.isDemo) {
        const current = await getDemoPins(pr);
        const created: PinThread = { ...pin, pr };
        const nextPins = upsertPinInList(current, created);
        await saveDemoPins(pr, nextPins);
        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        return { pin: created, pins: nextPins, lastSyncedAt };
      }

      await this.hydrateCache(pr, true);
      const client = await this.getGithubClient();
      const created = await client.createPinComment(pr, pin);
      const existing = this.cache.get(key);
      const nextPins = upsertPinInList(existing?.pins ?? [], created);

      if (this.globalGeneration === startGlobalGen) {
        this.bumpGeneration(key);
        // Clear cached ETag so the next poll fetches the updated list cleanly.
        this.setCacheEntry(key, {
          pins: nextPins,
          lastSyncedAt,
          ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
          ...(existing?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: existing.rateLimitRemaining }
            : {}),
        });
        await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
      }
      return { pin: created, pins: nextPins, lastSyncedAt };
    });
  }

  async replyPin(
    pr: PrRef,
    pinId: string,
    reply: PinReply,
    githubCommentId?: number
  ): Promise<PinMutationResult> {
    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const startGlobalGen = this.globalGeneration;
      const lastSyncedAt = new Date().toISOString();

      if (pr.isDemo) {
        const current = await getDemoPins(pr);
        const target = current.find((p) => p.id === pinId);
        if (!target) {
          throw new Error(`Demo pin ${pinId} not found`);
        }
        const updated = mergePinReply(target, reply);
        const nextPins = upsertPinInList(current, updated);
        await saveDemoPins(pr, nextPins);
        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        return { pin: updated, pins: nextPins, lastSyncedAt };
      }

      await this.hydrateCache(pr, true);
      const commentId = await this.resolveCommentId(pr, pinId, githubCommentId);
      const client = await this.getGithubClient();

      const cachedPinBefore = this.cache
        .get(key)
        ?.pins.find((p) => p.id === pinId || p.githubCommentId === commentId);

      let candidatePin: PinThread | undefined;
      let updated: PinThread;
      let usedFallback = false;

      try {
        const patched = await client.updatePinComment(pr, commentId, (latest) => {
          const next = mergePinReply(latest, reply);
          candidatePin = next;
          return next;
        });
        updated = preserveCachedFoldedState(patched, cachedPinBefore, 'reply');
      } catch (err) {
        if (!isPatchForbidden(err)) {
          throw err;
        }

        await client.createReplyFallbackComment(pr, pinId, reply);
        if (cachedPinBefore) {
          updated = mergePinReply(cachedPinBefore, reply);
        } else if (candidatePin) {
          updated = candidatePin;
        } else {
          throw err;
        }
        usedFallback = true;
      }

      const existing = this.cache.get(key);
      const nextPins = upsertPinInList(existing?.pins ?? [], updated);
      if (this.globalGeneration === startGlobalGen) {
        this.bumpGeneration(key);
        this.setCacheEntry(key, {
          pins: nextPins,
          lastSyncedAt,
          ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
          ...(existing?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: existing.rateLimitRemaining }
            : {}),
        });
        await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
      }

      return {
        pin: updated,
        pins: nextPins,
        lastSyncedAt,
        ...(usedFallback ? { usedFallback: true } : {}),
      };
    });
  }

  async setPinStatus(
    pr: PrRef,
    pinId: string,
    status: PinStatus,
    actor: string,
    githubCommentId?: number,
    commitSha?: string
  ): Promise<PinMutationResult> {
    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const startGlobalGen = this.globalGeneration;
      const lastSyncedAt = new Date().toISOString();

      if (pr.isDemo) {
        const current = await getDemoPins(pr);
        const target = current.find((p) => p.id === pinId);
        if (!target) {
          throw new Error(`Demo pin ${pinId} not found`);
        }
        const updated = applyPinStatus(target, status, actor, commitSha, lastSyncedAt);
        const nextPins = upsertPinInList(current, updated);
        await saveDemoPins(pr, nextPins);
        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        return { pin: updated, pins: nextPins, lastSyncedAt };
      }

      await this.hydrateCache(pr, true);
      const commentId = await this.resolveCommentId(pr, pinId, githubCommentId);
      const client = await this.getGithubClient();

      const cachedPinBefore = this.cache
        .get(key)
        ?.pins.find((p) => p.id === pinId || p.githubCommentId === commentId);

      let candidatePin: PinThread | undefined;
      let updated: PinThread;
      let usedFallback = false;

      try {
        const patched = await client.updatePinComment(pr, commentId, (latest) => {
          const next = applyPinStatus(latest, status, actor, commitSha, lastSyncedAt);
          candidatePin = next;
          return next;
        });
        updated = preserveCachedFoldedState(patched, cachedPinBefore, 'status');
      } catch (err) {
        if (!isPatchForbidden(err)) {
          throw err;
        }

        const trimmedSha = commitSha?.trim();
        const patch: PinStatusFallbackPatch = {
          pinId,
          status,
          actor,
          updatedAt: lastSyncedAt,
          ...(trimmedSha ? { commitSha: trimmedSha } : {}),
        };
        await client.createStatusFallbackComment(pr, patch);

        if (cachedPinBefore) {
          updated = applyPinStatus(cachedPinBefore, status, actor, commitSha, lastSyncedAt);
        } else if (candidatePin) {
          updated = candidatePin;
        } else {
          throw err;
        }
        usedFallback = true;
      }

      const existing = this.cache.get(key);
      const nextPins = upsertPinInList(existing?.pins ?? [], updated);
      if (this.globalGeneration === startGlobalGen) {
        this.bumpGeneration(key);
        this.setCacheEntry(key, {
          pins: nextPins,
          lastSyncedAt,
          ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
          ...(existing?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: existing.rateLimitRemaining }
            : {}),
        });
        await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
      }

      return {
        pin: updated,
        pins: nextPins,
        lastSyncedAt,
        ...(usedFallback ? { usedFallback: true } : {}),
      };
    });
  }

  async attachLinearIssue(
    pr: PrRef,
    pinId: string,
    linearIssue: LinearIssueLink,
    actor: string,
    githubCommentId?: number
  ): Promise<PinMutationResult> {
    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const startGlobalGen = this.globalGeneration;
      const lastSyncedAt = new Date().toISOString();

      if (pr.isDemo) {
        const current = await getDemoPins(pr);
        const target = current.find((p) => p.id === pinId);
        if (!target) {
          throw new Error(`Demo pin ${pinId} not found`);
        }
        const updated = applyLinearIssue(target, linearIssue, lastSyncedAt);
        const nextPins = upsertPinInList(current, updated);
        await saveDemoPins(pr, nextPins);
        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        return { pin: updated, pins: nextPins, lastSyncedAt };
      }

      await this.hydrateCache(pr, true);
      const commentId = await this.resolveCommentId(pr, pinId, githubCommentId);
      const client = await this.getGithubClient();

      const cachedPinBefore = this.cache
        .get(key)
        ?.pins.find((p) => p.id === pinId || p.githubCommentId === commentId);

      let candidatePin: PinThread | undefined;
      let updated: PinThread;
      let usedFallback = false;

      try {
        const patched = await client.updatePinComment(pr, commentId, (latest) => {
          const next = applyLinearIssue(latest, linearIssue, lastSyncedAt);
          candidatePin = next;
          return next;
        });
        updated = preserveCachedFoldedState(patched, cachedPinBefore, 'linear');
      } catch (err) {
        if (!isPatchForbidden(err)) {
          throw err;
        }

        const patch: PinStatusFallbackPatch = {
          pinId,
          actor,
          updatedAt: lastSyncedAt,
          linearIssue,
        };
        await client.createStatusFallbackComment(pr, patch);

        if (cachedPinBefore) {
          updated = applyLinearIssue(cachedPinBefore, linearIssue, lastSyncedAt);
        } else if (candidatePin) {
          updated = candidatePin;
        } else {
          throw err;
        }
        usedFallback = true;
      }

      const existing = this.cache.get(key);
      const nextPins = upsertPinInList(existing?.pins ?? [], updated);
      if (this.globalGeneration === startGlobalGen) {
        this.bumpGeneration(key);
        this.setCacheEntry(key, {
          pins: nextPins,
          lastSyncedAt,
          ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
          ...(existing?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: existing.rateLimitRemaining }
            : {}),
        });
        await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
      }

      return {
        pin: updated,
        pins: nextPins,
        lastSyncedAt,
        ...(usedFallback ? { usedFallback: true } : {}),
      };
    });
  }

  async updatePinDrawing(
    pr: PrRef,
    pinId: string,
    githubCommentId: number | undefined,
    drawing: AnchorDrawing,
    actor: string
  ): Promise<PinMutationResult> {
    const cleanDrawing = sanitizeDrawing(drawing);
    if (!cleanDrawing) {
      throw new Error('Invalid drawing payload');
    }

    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const startGlobalGen = this.globalGeneration;
      const lastSyncedAt = new Date().toISOString();

      if (pr.isDemo) {
        const current = await getDemoPins(pr);
        const target = current.find((p) => p.id === pinId);
        if (!target) {
          throw new Error(`Demo pin ${pinId} not found`);
        }
        const updated = applyPinDrawing(target, cleanDrawing, lastSyncedAt);
        const nextPins = upsertPinInList(current, updated);
        await saveDemoPins(pr, nextPins);
        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        return { pin: updated, pins: nextPins, lastSyncedAt };
      }

      await this.hydrateCache(pr, true);
      const commentId = await this.resolveCommentId(pr, pinId, githubCommentId);
      const client = await this.getGithubClient();

      const cachedPinBefore = this.cache
        .get(key)
        ?.pins.find((p) => p.id === pinId || p.githubCommentId === commentId);

      let candidatePin: PinThread | undefined;
      let updated: PinThread;
      let usedFallback = false;

      try {
        const patched = await client.updatePinComment(pr, commentId, (latest) => {
          const next = applyPinDrawing(latest, cleanDrawing, lastSyncedAt);
          candidatePin = next;
          return next;
        });
        updated = preserveCachedFoldedState(patched, cachedPinBefore, 'drawing');
      } catch (err) {
        if (!isPatchForbidden(err)) {
          throw err;
        }

        const fallbackUpdate: DrawingFallbackUpdate = {
          pinId,
          drawing: cleanDrawing,
          actor,
          updatedAt: lastSyncedAt,
        };
        await this.postRawPrComment(pr, serializeDrawingFallbackComment(fallbackUpdate));

        if (cachedPinBefore) {
          updated = applyPinDrawing(cachedPinBefore, cleanDrawing, lastSyncedAt);
        } else if (candidatePin) {
          updated = candidatePin;
        } else {
          throw err;
        }
        usedFallback = true;
      }

      const existing = this.cache.get(key);
      const nextPins = upsertPinInList(existing?.pins ?? [], updated);
      if (this.globalGeneration === startGlobalGen) {
        this.bumpGeneration(key);
        this.setCacheEntry(key, {
          pins: nextPins,
          lastSyncedAt,
          ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
          ...(existing?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: existing.rateLimitRemaining }
            : {}),
        });
        await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
      }

      return {
        pin: updated,
        pins: nextPins,
        lastSyncedAt,
        ...(usedFallback ? { usedFallback: true } : {}),
      };
    });
  }

  async deletePin(
    pr: PrRef,
    pinId: string,
    githubCommentId?: number
  ): Promise<DeletePinResult> {
    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const startGlobalGen = this.globalGeneration;
      const lastSyncedAt = new Date().toISOString();

      if (pr.isDemo) {
        const current = await getDemoPins(pr);
        const nextPins = current.filter((p) => p.id !== pinId);
        await saveDemoPins(pr, nextPins);
        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        return { pins: nextPins, lastSyncedAt };
      }

      await this.hydrateCache(pr, true);
      const commentId = await this.resolveCommentId(pr, pinId, githubCommentId);
      const client = await this.getGithubClient();
      await client.deletePinComment(pr, commentId);

      const existing = this.cache.get(key);
      const nextPins = (existing?.pins ?? []).filter(
        (p) => p.id !== pinId && p.githubCommentId !== commentId
      );
      if (this.globalGeneration === startGlobalGen) {
        this.bumpGeneration(key);
        this.setCacheEntry(key, {
          pins: nextPins,
          lastSyncedAt,
          ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
          ...(existing?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: existing.rateLimitRemaining }
            : {}),
        });
        await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
      }

      return { pins: nextPins, lastSyncedAt };
    });
  }

  async submitReviewBatch(
    pr: PrRef,
    opts?: { pinIds?: string[]; summaryNote?: string; actor?: string }
  ): Promise<SubmitReviewBatchResult> {
    const key = prCacheKey(pr);
    return this.enqueueMutation(key, async () => {
      const pendingPins = await loadPendingPins(pr);
      const targetIdSet =
        opts?.pinIds && opts.pinIds.length > 0 ? new Set(opts.pinIds) : null;
      const targets = targetIdSet
        ? pendingPins.filter((pin) => targetIdSet.has(pin.id))
        : pendingPins;

      if (targets.length === 0) {
        await this.hydrateCache(pr, false);
        const cached = this.cache.get(key);
        const currentPins = cached?.pins ?? (pr.isDemo ? await getDemoPins(pr) : []);
        const state: SyncState = {
          pr,
          pins: currentPins,
          status: cached ? 'synced' : 'idle',
          ...(cached?.lastSyncedAt ? { lastSyncedAt: cached.lastSyncedAt } : {}),
          ...(cached?.rateLimitRemaining !== undefined
            ? { rateLimitRemaining: cached.rateLimitRemaining }
            : {}),
          ...(pr.isDemo ? { matchSource: 'demo' } : {}),
        };
        return {
          state,
          pendingPins,
          submittedIds: [],
          failed: [],
        };
      }

      const startGlobalGen = this.globalGeneration;

      if (pr.isDemo) {
        const now = new Date().toISOString();
        const currentDemoPins = await getDemoPins(pr);
        let nextPins = [...currentDemoPins];
        const submittedIds: string[] = [];
        const submittedIdSet = new Set<string>();

        for (const target of targets) {
          const cleanPin: PinThread = toPublishablePin(target, pr, now);
          nextPins = upsertPinInList(nextPins, cleanPin);
          submittedIds.push(cleanPin.id);
          submittedIdSet.add(cleanPin.id);
        }

        await saveDemoPins(pr, nextPins);
        const remainingPending = await savePendingPins(
          pr,
          pendingPins.filter((pin) => !submittedIdSet.has(pin.id))
        );

        if (this.globalGeneration === startGlobalGen) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, { pins: nextPins, lastSyncedAt: now });
          await this.broadcastPinsUpdated(pr, nextPins, now);
          await this.broadcastPendingPins(pr, remainingPending);
        }

        return {
          state: {
            pr,
            pins: nextPins,
            status: 'synced',
            lastSyncedAt: now,
            matchSource: 'demo',
          },
          pendingPins: remainingPending,
          submittedIds,
          failed: [],
        };
      }

      const settings = await getSettings();
      const token = settings.githubToken.trim();
      if (!token) {
        const authError =
          'GitHub token is not configured. Open Calque settings to add a Personal Access Token.';
        await this.hydrateCache(pr, false);
        const cached = this.cache.get(key);
        return {
          state: {
            pr,
            pins: cached?.pins ?? [],
            status: 'unauthenticated',
            error: authError,
            ...(cached?.lastSyncedAt ? { lastSyncedAt: cached.lastSyncedAt } : {}),
            ...(cached?.rateLimitRemaining !== undefined
              ? { rateLimitRemaining: cached.rateLimitRemaining }
              : {}),
          },
          pendingPins,
          submittedIds: [],
          failed: targets.map((pin) => ({ pinId: pin.id, error: authError })),
        };
      }

      try {
        await this.hydrateCache(pr, true);
      } catch {
        // Best-effort cold-start hydration; continue submitting targets so per-pin outcomes are preserved.
      }

      const client = new GithubClient(token, this.fetchImpl);
      const existingBefore = this.cache.get(key);
      let nextPins = [...(existingBefore?.pins ?? [])];
      const submittedIds: string[] = [];
      const submittedPins: PinThread[] = [];
      const submittedIdSet = new Set<string>();
      const failed: Array<{ pinId: string; error: string }> = [];
      let sawUnauthorized = false;
      let lastSyncedAt = existingBefore?.lastSyncedAt ?? new Date().toISOString();

      for (const target of targets) {
        const now = new Date().toISOString();
        const cleanPin = toPublishablePin(target, pr, now);
        try {
          const created = await client.createPinComment(pr, cleanPin);
          submittedIds.push(created.id);
          submittedPins.push(created);
          submittedIdSet.add(created.id);
          nextPins = upsertPinInList(nextPins, created);
          lastSyncedAt = now;
        } catch (err: unknown) {
          if (err instanceof GithubApiError && err.status === 401) {
            sawUnauthorized = true;
          }
          const errorMessage = err instanceof Error ? err.message : String(err);
          failed.push({ pinId: target.id, error: errorMessage });
        }
      }

      const remainingPending = await savePendingPins(
        pr,
        pendingPins.filter((pin) => !submittedIdSet.has(pin.id))
      );

      let summaryPosted: boolean | undefined;
      const trimmedSummary = opts?.summaryNote?.trim() ?? '';
      if (trimmedSummary.length > 0 && submittedPins.length > 0) {
        const actor =
          opts?.actor?.trim() ||
          settings.githubUser?.login ||
          submittedPins[0]?.author ||
          'calque';
        const summaryBody = serializeReviewSummaryComment({
          pr,
          pins: submittedPins,
          summaryNote: trimmedSummary,
          actor,
        });
        try {
          await this.postRawPrComment(pr, summaryBody);
          summaryPosted = true;
        } catch {
          summaryPosted = false;
        }
      }

      const existing = this.cache.get(key);
      if (this.globalGeneration === startGlobalGen) {
        if (submittedPins.length > 0) {
          this.bumpGeneration(key);
          this.setCacheEntry(key, {
            pins: nextPins,
            lastSyncedAt,
            ...(existing?.hasNextPage !== undefined ? { hasNextPage: existing.hasNextPage } : {}),
            ...(existing?.rateLimitRemaining !== undefined
              ? { rateLimitRemaining: existing.rateLimitRemaining }
              : {}),
          });
          await this.broadcastPinsUpdated(pr, nextPins, lastSyncedAt);
        }
        await this.broadcastPendingPins(pr, remainingPending);
      }

      const state: SyncState = {
        pr,
        pins: nextPins,
        status:
          failed.length > 0 && submittedPins.length === 0
            ? sawUnauthorized
              ? 'unauthenticated'
              : 'error'
            : 'synced',
        lastSyncedAt,
        ...(failed.length > 0
          ? {
              error:
                submittedPins.length > 0
                  ? `Submitted ${submittedPins.length} pin(s); ${failed.length} failed.`
                  : failed[0]?.error ?? 'Failed to submit review batch.',
            }
          : {}),
        ...(existing?.rateLimitRemaining !== undefined
          ? { rateLimitRemaining: existing.rateLimitRemaining }
          : {}),
      };

      return {
        state,
        pendingPins: remainingPending,
        submittedIds,
        failed,
        ...(summaryPosted !== undefined ? { summaryPosted } : {}),
      };
    });
  }
}
