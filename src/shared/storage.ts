import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type LearnedRepoEntry,
  type PinThread,
  type PrRef,
} from './types';
import { isValidRepoSegment } from './url-matcher';

const STORAGE_PREFIX = 'pinpr:';
const SETTINGS_KEY = `${STORAGE_PREFIX}settings`;

const memoryFallback = new Map<string, string>();

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined' &&
    typeof chrome.storage.local.get === 'function' &&
    typeof chrome.storage.local.set === 'function'
  );
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Accessing localStorage can throw in restricted/sandboxed contexts.
  }
  return null;
}

async function readKey<T>(key: string): Promise<T | undefined> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(key);
      return result[key] as T | undefined;
    } catch {
      // Content scripts cannot access chrome.storage.local when setAccessLevel is TRUSTED_CONTEXTS.
      // Fall back to localStorage / in-memory storage instead of throwing an uncaught rejection.
    }
  }

  if (memoryFallback.has(key)) {
    const memRaw = memoryFallback.get(key) ?? null;
    if (memRaw === null) {
      return undefined;
    }
    try {
      return JSON.parse(memRaw) as T;
    } catch {
      return undefined;
    }
  }

  const ls = getLocalStorage();
  let raw: string | null = null;
  if (ls) {
    try {
      raw = ls.getItem(key);
    } catch {
      raw = null;
    }
  }
  if (raw === null) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function writeKey<T>(key: string, value: T): Promise<void> {
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [key]: value });
      return;
    } catch {
      // Content scripts cannot access chrome.storage.local when setAccessLevel is TRUSTED_CONTEXTS.
      // Fall back to localStorage / in-memory storage instead of throwing an uncaught rejection.
    }
  }

  const serialized = JSON.stringify(value);
  const ls = getLocalStorage();
  if (ls) {
    try {
      ls.setItem(key, serialized);
      memoryFallback.delete(key);
      return;
    } catch {
      // Fall back to in-memory storage on QuotaExceededError or restricted storage.
    }
  }
  memoryFallback.set(key, serialized);
}

function demoPinsKey(pr: PrRef): string {
  return `${STORAGE_PREFIX}demo:${pr.owner}/${pr.repo}#${pr.prNumber}`;
}

function pendingPinsKey(pr: PrRef): string {
  return `${STORAGE_PREFIX}pending:${pr.isDemo ? 'demo:' : ''}${pr.owner}/${pr.repo}#${pr.prNumber}`;
}

function sanitizeLearnedRepoMap(raw: unknown): Record<string, LearnedRepoEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const sanitized: Record<string, LearnedRepoEntry> = {};
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key || !value || typeof value !== 'object') {
      continue;
    }
    const candidate = value as Partial<Record<keyof LearnedRepoEntry, unknown>>;
    const owner = typeof candidate.owner === 'string' ? candidate.owner.trim() : '';
    const repo = typeof candidate.repo === 'string' ? candidate.repo.trim() : '';
    const learnedAt = typeof candidate.learnedAt === 'string' ? candidate.learnedAt.trim() : '';
    if (!owner || !repo || !learnedAt) {
      continue;
    }
    if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo)) {
      continue;
    }
    sanitized[key] = { owner, repo, learnedAt };
  }
  return sanitized;
}

export async function getSettings(): Promise<ExtensionSettings> {
  const stored = await readKey<Partial<ExtensionSettings>>(SETTINGS_KEY);
  if (!stored || typeof stored !== 'object') {
    return {
      ...DEFAULT_SETTINGS,
      urlRules: [...DEFAULT_SETTINGS.urlRules],
      manualPrMap: { ...DEFAULT_SETTINGS.manualPrMap },
      learnedRepoMap: { ...DEFAULT_SETTINGS.learnedRepoMap },
    };
  }

  const merged: ExtensionSettings = {
    githubToken: typeof stored.githubToken === 'string' ? stored.githubToken : DEFAULT_SETTINGS.githubToken,
    githubOAuthClientId:
      typeof stored.githubOAuthClientId === 'string' && stored.githubOAuthClientId.trim().length > 0
        ? stored.githubOAuthClientId.trim()
        : DEFAULT_SETTINGS.githubOAuthClientId,
    githubOAuthExchangeUrl:
      typeof stored.githubOAuthExchangeUrl === 'string'
        ? stored.githubOAuthExchangeUrl.trim()
        : DEFAULT_SETTINGS.githubOAuthExchangeUrl,
    ideScheme:
      stored.ideScheme === 'cursor' || stored.ideScheme === 'vscode' || stored.ideScheme === 'zed'
        ? stored.ideScheme
        : DEFAULT_SETTINGS.ideScheme,
    soundNotifications:
      typeof stored.soundNotifications === 'boolean'
        ? stored.soundNotifications
        : DEFAULT_SETTINGS.soundNotifications,
    linearApiKey:
      typeof stored.linearApiKey === 'string' ? stored.linearApiKey : DEFAULT_SETTINGS.linearApiKey,
    linearTeamId:
      typeof stored.linearTeamId === 'string' ? stored.linearTeamId : DEFAULT_SETTINGS.linearTeamId,
    linearWorkspaceSlug:
      typeof stored.linearWorkspaceSlug === 'string'
        ? stored.linearWorkspaceSlug
        : DEFAULT_SETTINGS.linearWorkspaceSlug,
    urlRules: Array.isArray(stored.urlRules) ? stored.urlRules : [...DEFAULT_SETTINGS.urlRules],
    manualPrMap:
      stored.manualPrMap && typeof stored.manualPrMap === 'object'
        ? { ...stored.manualPrMap }
        : { ...DEFAULT_SETTINGS.manualPrMap },
    learnedRepoMap: sanitizeLearnedRepoMap(stored.learnedRepoMap),
    pollIntervalMs:
      typeof stored.pollIntervalMs === 'number' && stored.pollIntervalMs > 0
        ? stored.pollIntervalMs
        : DEFAULT_SETTINGS.pollIntervalMs,
    demoPersona:
      stored.demoPersona === 'Developer' || stored.demoPersona === 'Designer'
        ? stored.demoPersona
        : DEFAULT_SETTINGS.demoPersona,
    autoActivate:
      typeof stored.autoActivate === 'boolean' ? stored.autoActivate : DEFAULT_SETTINGS.autoActivate,
    reviewMode:
      stored.reviewMode === 'instant' || stored.reviewMode === 'batch'
        ? stored.reviewMode
        : DEFAULT_SETTINGS.reviewMode,
  };

  if (stored.githubUser) {
    merged.githubUser = stored.githubUser;
  }

  return merged;
}

let settingsWriteQueue: Promise<unknown> = Promise.resolve();

export function saveSettings(
  partialOrUpdater:
    | Partial<ExtensionSettings>
    | ((current: ExtensionSettings) => Partial<ExtensionSettings>)
): Promise<ExtensionSettings> {
  const run = async (): Promise<ExtensionSettings> => {
    const current = await getSettings();
    const partial =
      typeof partialOrUpdater === 'function' ? partialOrUpdater(current) : partialOrUpdater;
    const next: ExtensionSettings = {
      ...current,
      ...partial,
      githubOAuthExchangeUrl:
        typeof partial.githubOAuthExchangeUrl === 'string'
          ? partial.githubOAuthExchangeUrl.trim()
          : current.githubOAuthExchangeUrl,
      learnedRepoMap:
        partial.learnedRepoMap !== undefined
          ? sanitizeLearnedRepoMap(partial.learnedRepoMap)
          : current.learnedRepoMap,
      reviewMode:
        partial.reviewMode === 'instant' || partial.reviewMode === 'batch'
          ? partial.reviewMode
          : current.reviewMode,
    };

    if (partial.githubUser === undefined && 'githubUser' in partial) {
      delete next.githubUser;
    }

    await writeKey(SETTINGS_KEY, next);
    return next;
  };

  const nextOp = settingsWriteQueue.then(run, run);
  settingsWriteQueue = nextOp.catch(() => undefined);
  return nextOp;
}

export function saveLearnedRepo(
  hostTemplate: string,
  owner: string,
  repo: string
): Promise<ExtensionSettings> {
  const cleanTemplate = hostTemplate.trim();
  const cleanOwner = owner.trim();
  const cleanRepo = repo.trim();
  if (!cleanTemplate || !isValidRepoSegment(cleanOwner) || !isValidRepoSegment(cleanRepo)) {
    return getSettings();
  }
  return saveSettings((current) => ({
    learnedRepoMap: {
      ...current.learnedRepoMap,
      [cleanTemplate]: {
        owner: cleanOwner,
        repo: cleanRepo,
        learnedAt: new Date().toISOString(),
      },
    },
  }));
}

export function forgetLearnedRepo(hostTemplate: string): Promise<ExtensionSettings> {
  const cleanTemplate = hostTemplate.trim();
  if (!cleanTemplate) {
    return getSettings();
  }
  return saveSettings((current) => {
    if (!(cleanTemplate in current.learnedRepoMap)) {
      return {};
    }
    const nextMap = { ...current.learnedRepoMap };
    delete nextMap[cleanTemplate];
    return { learnedRepoMap: nextMap };
  });
}

export async function getDemoPins(pr: PrRef): Promise<PinThread[]> {
  const stored = await readKey<PinThread[]>(demoPinsKey(pr));
  return Array.isArray(stored) ? stored : [];
}

export async function saveDemoPins(pr: PrRef, pins: PinThread[]): Promise<void> {
  await writeKey(demoPinsKey(pr), pins);
}

const pendingPinsWriteQueues = new Map<string, Promise<unknown>>();

function enqueuePendingWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = pendingPinsWriteQueues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  const tail = next.catch(() => undefined);
  pendingPinsWriteQueues.set(key, tail);
  void tail.finally(() => {
    if (pendingPinsWriteQueues.get(key) === tail) {
      pendingPinsWriteQueues.delete(key);
    }
  });
  return next;
}

function normalizePendingPin(pin: PinThread, pr: PrRef): PinThread {
  return {
    ...pin,
    pr: pin.pr ?? pr,
    isPending: true,
  };
}

async function readPendingPinsRaw(pr: PrRef): Promise<PinThread[]> {
  const stored = await readKey<PinThread[]>(pendingPinsKey(pr));
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.map((pin) => normalizePendingPin(pin, pr));
}

export async function loadPendingPins(pr: PrRef): Promise<PinThread[]> {
  return readPendingPinsRaw(pr);
}

export function savePendingPins(pr: PrRef, pins: PinThread[]): Promise<PinThread[]> {
  const key = pendingPinsKey(pr);
  return enqueuePendingWrite(key, async () => {
    const normalized = pins.map((pin) => normalizePendingPin(pin, pr));
    await writeKey(key, normalized);
    return normalized;
  });
}

export function upsertPendingPin(pr: PrRef, pin: PinThread): Promise<PinThread[]> {
  const key = pendingPinsKey(pr);
  return enqueuePendingWrite(key, async () => {
    const current = await readPendingPinsRaw(pr);
    const normalized: PinThread = { ...pin, pr, isPending: true };
    const existingIndex = current.findIndex((existing) => existing.id === normalized.id);
    const next =
      existingIndex === -1
        ? [...current, normalized]
        : current.map((existing, idx) => (idx === existingIndex ? normalized : existing));
    await writeKey(key, next);
    return next;
  });
}

export function removePendingPin(pr: PrRef, pinId: string): Promise<PinThread[]> {
  const key = pendingPinsKey(pr);
  return enqueuePendingWrite(key, async () => {
    const current = await readPendingPinsRaw(pr);
    const next = current.filter((existing) => existing.id !== pinId);
    await writeKey(key, next);
    return next;
  });
}

export function clearPendingPins(pr: PrRef): Promise<PinThread[]> {
  const key = pendingPinsKey(pr);
  return enqueuePendingWrite(key, async () => {
    await writeKey<PinThread[]>(key, []);
    return [];
  });
}
