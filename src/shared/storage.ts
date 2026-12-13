import {
  AI_PROVIDER_PRESETS,
  DEFAULT_SETTINGS,
  type AiProvider,
  type ExtensionSettings,
  type IdeScheme,
  type LearnedRepoEntry,
  type PinThread,
  type PrRef,
  type ReviewSubmissionMode,
  type UrlRule,
} from './types';
import { isValidRepoSegment } from './url-matcher';

const VALID_AI_PROVIDERS = new Set<AiProvider>(['anthropic', 'mistral', 'openai', 'custom']);

function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && VALID_AI_PROVIDERS.has(value as AiProvider);
}

function sanitizeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? trimmed : '';
  } catch {
    return '';
  }
}

const STORAGE_PREFIX = 'pinpr:';
const SETTINGS_KEY = `${STORAGE_PREFIX}settings`;

const memoryFallback = new Map<string, string>();

export interface ManagedSettingsPolicy {
  githubOAuthClientId?: string;
  githubOAuthExchangeUrl?: string;
  urlRules?: UrlRule[];
  linearWorkspaceSlug?: string;
  ideScheme?: IdeScheme;
  pollIntervalMs?: number;
  autoActivate?: boolean;
  reviewMode?: ReviewSubmissionMode;
  aiProvider?: AiProvider;
  aiModel?: string;
  aiBaseUrl?: string;
}

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined' &&
    typeof chrome.storage.local.get === 'function' &&
    typeof chrome.storage.local.set === 'function'
  );
}

function hasChromeManagedStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.managed !== 'undefined' &&
    typeof chrome.storage.managed.get === 'function'
  );
}

function sanitizeManagedUrlRules(raw: unknown): UrlRule[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const rules: UrlRule[] = [];
  for (let idx = 0; idx < raw.length; idx += 1) {
    const item = raw[idx];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const pattern = typeof rec.pattern === 'string' ? rec.pattern.trim() : '';
    if (!pattern) {
      continue;
    }
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
    const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
    const rawOwner = typeof rec.defaultOwner === 'string' ? rec.defaultOwner.trim() : '';
    const rawRepo = typeof rec.defaultRepo === 'string' ? rec.defaultRepo.trim() : '';
    const defaultOwner = rawOwner && isValidRepoSegment(rawOwner) ? rawOwner : '';
    const defaultRepo = rawRepo && isValidRepoSegment(rawRepo) ? rawRepo : '';
    rules.push({
      id: rawId || `managed-rule-${idx + 1}`,
      name: rawName || `Managed Preview Rule ${idx + 1}`,
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
      pattern,
      defaultOwner,
      defaultRepo,
    });
  }
  return rules;
}

function mergeManagedUrlRules(managedRules: UrlRule[], localRules: UrlRule[]): UrlRule[] {
  if (managedRules.length === 0) {
    return localRules;
  }
  const seenIds = new Set(managedRules.map((r) => r.id));
  const seenPatterns = new Set(
    managedRules.map((r) => `${r.pattern}\0${r.defaultOwner}\0${r.defaultRepo}`)
  );
  const rest = localRules.filter(
    (rule) =>
      !seenIds.has(rule.id) &&
      !seenPatterns.has(`${rule.pattern}\0${rule.defaultOwner}\0${rule.defaultRepo}`)
  );
  return [...managedRules, ...rest];
}

export async function getManagedSettings(): Promise<ManagedSettingsPolicy> {
  if (!hasChromeManagedStorage()) {
    return {};
  }
  let raw: Record<string, unknown>;
  try {
    const result = await chrome.storage.managed.get(null);
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      return {};
    }
    raw = result as Record<string, unknown>;
  } catch {
    // Managed storage may be unavailable or restricted in content scripts / unmanaged profiles.
    return {};
  }

  const policy: ManagedSettingsPolicy = {};

  if (typeof raw.githubOAuthClientId === 'string' && raw.githubOAuthClientId.trim().length > 0) {
    policy.githubOAuthClientId = raw.githubOAuthClientId.trim();
  }
  if (
    typeof raw.githubOAuthExchangeUrl === 'string' &&
    raw.githubOAuthExchangeUrl.trim().length > 0
  ) {
    policy.githubOAuthExchangeUrl = raw.githubOAuthExchangeUrl.trim();
  }
  if (typeof raw.linearWorkspaceSlug === 'string' && raw.linearWorkspaceSlug.trim().length > 0) {
    policy.linearWorkspaceSlug = raw.linearWorkspaceSlug.trim();
  }
  if (raw.ideScheme === 'cursor' || raw.ideScheme === 'vscode' || raw.ideScheme === 'zed') {
    policy.ideScheme = raw.ideScheme;
  }
  if (
    typeof raw.pollIntervalMs === 'number' &&
    Number.isFinite(raw.pollIntervalMs) &&
    raw.pollIntervalMs >= 1000
  ) {
    policy.pollIntervalMs = Math.round(raw.pollIntervalMs);
  }
  if (typeof raw.autoActivate === 'boolean') {
    policy.autoActivate = raw.autoActivate;
  }
  if (raw.reviewMode === 'instant' || raw.reviewMode === 'batch') {
    policy.reviewMode = raw.reviewMode;
  }
  if (isAiProvider(raw.aiProvider)) {
    policy.aiProvider = raw.aiProvider;
  }
  if (typeof raw.aiModel === 'string' && raw.aiModel.trim().length > 0) {
    policy.aiModel = raw.aiModel.trim();
  }
  const managedAiBaseUrl = sanitizeHttpsUrl(raw.aiBaseUrl);
  if (managedAiBaseUrl) {
    policy.aiBaseUrl = managedAiBaseUrl;
  }
  const managedRules = sanitizeManagedUrlRules(raw.urlRules);
  if (managedRules.length > 0) {
    policy.urlRules = managedRules;
  }

  return policy;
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

function resolveSettingsWithManaged(
  stored: Partial<ExtensionSettings> | undefined,
  managed: ManagedSettingsPolicy
): ExtensionSettings {
  const local = stored && typeof stored === 'object' ? stored : {};
  const managedKeys: string[] = [];

  const localClientId =
    typeof local.githubOAuthClientId === 'string' && local.githubOAuthClientId.trim().length > 0
      ? local.githubOAuthClientId.trim()
      : '';
  // Treat the built-in default client ID as not user-customized so an org policy can take over cleanly.
  const hasCustomLocalClientId =
    localClientId.length > 0 && localClientId !== DEFAULT_SETTINGS.githubOAuthClientId;

  let githubOAuthClientId: string;
  if (hasCustomLocalClientId) {
    githubOAuthClientId = localClientId;
  } else if (managed.githubOAuthClientId) {
    githubOAuthClientId = managed.githubOAuthClientId;
    managedKeys.push('githubOAuthClientId');
  } else {
    githubOAuthClientId = DEFAULT_SETTINGS.githubOAuthClientId;
  }

  const localExchangeUrl =
    typeof local.githubOAuthExchangeUrl === 'string' ? local.githubOAuthExchangeUrl.trim() : '';
  let githubOAuthExchangeUrl: string;
  if (localExchangeUrl.length > 0) {
    githubOAuthExchangeUrl = localExchangeUrl;
  } else if (managed.githubOAuthExchangeUrl) {
    githubOAuthExchangeUrl = managed.githubOAuthExchangeUrl;
    managedKeys.push('githubOAuthExchangeUrl');
  } else {
    githubOAuthExchangeUrl = DEFAULT_SETTINGS.githubOAuthExchangeUrl;
  }

  const localLinearSlug =
    typeof local.linearWorkspaceSlug === 'string' ? local.linearWorkspaceSlug.trim() : '';
  let linearWorkspaceSlug: string;
  if (localLinearSlug.length > 0) {
    linearWorkspaceSlug = localLinearSlug;
  } else if (managed.linearWorkspaceSlug) {
    linearWorkspaceSlug = managed.linearWorkspaceSlug;
    managedKeys.push('linearWorkspaceSlug');
  } else {
    linearWorkspaceSlug = DEFAULT_SETTINGS.linearWorkspaceSlug;
  }

  let ideScheme: IdeScheme;
  if (local.ideScheme === 'cursor' || local.ideScheme === 'vscode' || local.ideScheme === 'zed') {
    ideScheme = local.ideScheme;
  } else if (managed.ideScheme) {
    ideScheme = managed.ideScheme;
    managedKeys.push('ideScheme');
  } else {
    ideScheme = DEFAULT_SETTINGS.ideScheme;
  }

  let pollIntervalMs: number;
  if (typeof local.pollIntervalMs === 'number' && local.pollIntervalMs > 0) {
    pollIntervalMs = local.pollIntervalMs;
  } else if (managed.pollIntervalMs !== undefined) {
    pollIntervalMs = managed.pollIntervalMs;
    managedKeys.push('pollIntervalMs');
  } else {
    pollIntervalMs = DEFAULT_SETTINGS.pollIntervalMs;
  }

  let autoActivate: boolean;
  if (typeof local.autoActivate === 'boolean') {
    autoActivate = local.autoActivate;
  } else if (managed.autoActivate !== undefined) {
    autoActivate = managed.autoActivate;
    managedKeys.push('autoActivate');
  } else {
    autoActivate = DEFAULT_SETTINGS.autoActivate;
  }

  let reviewMode: ReviewSubmissionMode;
  if (local.reviewMode === 'instant' || local.reviewMode === 'batch') {
    reviewMode = local.reviewMode;
  } else if (managed.reviewMode) {
    reviewMode = managed.reviewMode;
    managedKeys.push('reviewMode');
  } else {
    reviewMode = DEFAULT_SETTINGS.reviewMode;
  }

  let aiProvider: AiProvider;
  if (isAiProvider(local.aiProvider)) {
    aiProvider = local.aiProvider;
  } else if (managed.aiProvider) {
    aiProvider = managed.aiProvider;
    managedKeys.push('aiProvider');
  } else {
    aiProvider = DEFAULT_SETTINGS.aiProvider;
  }

  const managedProviderMatches = !managed.aiProvider || aiProvider === managed.aiProvider;
  const localAiModel = typeof local.aiModel === 'string' ? local.aiModel.trim() : '';
  let aiModel: string;
  if (localAiModel.length > 0) {
    aiModel = localAiModel;
  } else if (managed.aiModel && managedProviderMatches) {
    aiModel = managed.aiModel;
    managedKeys.push('aiModel');
  } else {
    aiModel = AI_PROVIDER_PRESETS[aiProvider].defaultModel;
  }

  const localAiBaseUrl = typeof local.aiBaseUrl === 'string' ? local.aiBaseUrl.trim() : '';
  let aiBaseUrl: string;
  if (localAiBaseUrl.length > 0) {
    aiBaseUrl = localAiBaseUrl;
  } else if (managed.aiBaseUrl && aiProvider === 'custom') {
    aiBaseUrl = managed.aiBaseUrl;
    managedKeys.push('aiBaseUrl');
  } else {
    aiBaseUrl = DEFAULT_SETTINGS.aiBaseUrl;
  }

  const baseRules = Array.isArray(local.urlRules) ? local.urlRules : [...DEFAULT_SETTINGS.urlRules];
  let urlRules: UrlRule[];
  if (managed.urlRules && managed.urlRules.length > 0) {
    urlRules = mergeManagedUrlRules(managed.urlRules, baseRules);
    managedKeys.push('urlRules');
  } else {
    urlRules = baseRules;
  }

  const merged: ExtensionSettings = {
    githubToken:
      typeof local.githubToken === 'string' ? local.githubToken : DEFAULT_SETTINGS.githubToken,
    githubOAuthClientId,
    githubOAuthExchangeUrl,
    ideScheme,
    soundNotifications:
      typeof local.soundNotifications === 'boolean'
        ? local.soundNotifications
        : DEFAULT_SETTINGS.soundNotifications,
    linearApiKey:
      typeof local.linearApiKey === 'string' ? local.linearApiKey : DEFAULT_SETTINGS.linearApiKey,
    linearTeamId:
      typeof local.linearTeamId === 'string' ? local.linearTeamId : DEFAULT_SETTINGS.linearTeamId,
    linearWorkspaceSlug,
    urlRules,
    manualPrMap:
      local.manualPrMap && typeof local.manualPrMap === 'object'
        ? { ...local.manualPrMap }
        : { ...DEFAULT_SETTINGS.manualPrMap },
    learnedRepoMap: sanitizeLearnedRepoMap(local.learnedRepoMap),
    pollIntervalMs,
    demoPersona:
      local.demoPersona === 'Developer' || local.demoPersona === 'Designer'
        ? local.demoPersona
        : DEFAULT_SETTINGS.demoPersona,
    autoActivate,
    reviewMode,
    aiEnabled:
      typeof local.aiEnabled === 'boolean' ? local.aiEnabled : DEFAULT_SETTINGS.aiEnabled,
    aiProvider,
    aiApiKey: typeof local.aiApiKey === 'string' ? local.aiApiKey : DEFAULT_SETTINGS.aiApiKey,
    aiModel,
    aiBaseUrl,
  };

  if (local.githubUser) {
    merged.githubUser = local.githubUser;
  }
  if (managedKeys.length > 0) {
    merged.managedKeys = managedKeys;
  }

  return merged;
}

export async function getSettings(): Promise<ExtensionSettings> {
  const [stored, managed] = await Promise.all([
    readKey<Partial<ExtensionSettings>>(SETTINGS_KEY),
    getManagedSettings(),
  ]);
  return resolveSettingsWithManaged(stored, managed);
}

let settingsWriteQueue: Promise<unknown> = Promise.resolve();

export function saveSettings(
  partialOrUpdater:
    | Partial<ExtensionSettings>
    | ((current: ExtensionSettings) => Partial<ExtensionSettings>)
): Promise<ExtensionSettings> {
  const run = async (): Promise<ExtensionSettings> => {
    const [stored, managed] = await Promise.all([
      readKey<Partial<ExtensionSettings>>(SETTINGS_KEY),
      getManagedSettings(),
    ]);
    const current = resolveSettingsWithManaged(stored, managed);
    const partial =
      typeof partialOrUpdater === 'function' ? partialOrUpdater(current) : partialOrUpdater;

    const nextStored: Partial<ExtensionSettings> =
      stored && typeof stored === 'object' ? { ...stored } : {};

    for (const [key, value] of Object.entries(partial)) {
      if (
        key === 'managedKeys' ||
        key === 'hasGithubToken' ||
        key === 'hasLinearApiKey' ||
        key === 'hasAiApiKey'
      ) {
        continue;
      }
      if (key === 'githubUser') {
        if (value === undefined) {
          delete nextStored.githubUser;
        } else {
          nextStored.githubUser = value as ExtensionSettings['githubUser'];
        }
        continue;
      }
      if (key === 'githubOAuthClientId') {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (
          !trimmed ||
          (managed.githubOAuthClientId && trimmed === managed.githubOAuthClientId)
        ) {
          delete nextStored.githubOAuthClientId;
        } else {
          nextStored.githubOAuthClientId = trimmed;
        }
        continue;
      }
      if (key === 'githubOAuthExchangeUrl') {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (
          !trimmed ||
          (managed.githubOAuthExchangeUrl && trimmed === managed.githubOAuthExchangeUrl)
        ) {
          delete nextStored.githubOAuthExchangeUrl;
        } else {
          nextStored.githubOAuthExchangeUrl = trimmed;
        }
        continue;
      }
      if (key === 'linearWorkspaceSlug') {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (
          !trimmed ||
          (managed.linearWorkspaceSlug && trimmed === managed.linearWorkspaceSlug)
        ) {
          delete nextStored.linearWorkspaceSlug;
        } else {
          nextStored.linearWorkspaceSlug = trimmed;
        }
        continue;
      }
      if (key === 'learnedRepoMap') {
        nextStored.learnedRepoMap = sanitizeLearnedRepoMap(value);
        continue;
      }
      if (key === 'reviewMode') {
        if (value === 'instant' || value === 'batch') {
          nextStored.reviewMode = value;
        }
        continue;
      }
      if (key === 'aiProvider') {
        if (isAiProvider(value)) {
          if (managed.aiProvider && value === managed.aiProvider) {
            delete nextStored.aiProvider;
          } else {
            nextStored.aiProvider = value;
          }
        }
        continue;
      }
      if (key === 'aiModel') {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (!trimmed || (managed.aiModel && trimmed === managed.aiModel)) {
          delete nextStored.aiModel;
        } else {
          nextStored.aiModel = trimmed;
        }
        continue;
      }
      if (key === 'aiBaseUrl') {
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (!trimmed || (managed.aiBaseUrl && trimmed === managed.aiBaseUrl)) {
          delete nextStored.aiBaseUrl;
        } else {
          nextStored.aiBaseUrl = trimmed;
        }
        continue;
      }
      if (key === 'aiApiKey') {
        nextStored.aiApiKey = typeof value === 'string' ? value.trim() : '';
        continue;
      }
      (nextStored as Record<string, unknown>)[key] = value;
    }

    await writeKey(SETTINGS_KEY, nextStored);
    return resolveSettingsWithManaged(nextStored, managed);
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
