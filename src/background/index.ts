import { startDevReload } from '../dev/dev-reload-worker';
import { sanitizeDrawing } from '../shared/protocol';
import {
  clearPendingPins,
  forgetLearnedRepo,
  getSettings,
  loadPendingPins,
  removePendingPin,
  saveLearnedRepo,
  saveSettings,
  upsertPendingPin,
} from '../shared/storage';
import {
  DEFAULT_GITHUB_OAUTH_CLIENT_ID,
  type ExtensionSettings,
  type PinThread,
  type PrImpactSummary,
  type PrRef,
  type PrReviewGuide,
  type RuntimeMessage,
} from '../shared/types';
import {
  extractPreviewHostTemplate,
  isValidRepoSegment,
  matchUrlToPr,
  rankPrCandidates,
  type RankedPrCandidatesResult,
} from '../shared/url-matcher';
import {
  AiApiError,
  draftBatchSummaryWithAi,
  generateReviewGuideWithAi,
  polishPinWithAi,
  verifyAiConfig,
  type AiClientConfig,
} from './ai-client';
import { pollGithubDeviceFlow, startGithubDeviceFlow } from './device-flow';
import { GithubApiError, GithubClient } from './github-client';
import { createLinearIssueFromPin, listLinearTeams } from './linear-client';
import { SyncEngine } from './sync-engine';
import { runChromeWebOAuthFlow } from './web-oauth';

if (__PINPR_DEV__) {
  startDevReload({
    extraFiles: ['popup.js', 'popup.html', 'options.js', 'options.html'],
  });
}

// Restrict chrome.storage.local (which stores GitHub & Linear credentials) to trusted extension contexts only.
if (typeof chrome !== 'undefined' && chrome.storage?.local?.setAccessLevel) {
  void chrome.storage.local
    .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(() => undefined);
}

const syncEngine = new SyncEngine();

const DISCOVERY_MISS_TTL_MS = 60_000;
const MAX_REVIEW_GUIDE_CACHE = 16;
const inFlightDiscoveries = new Map<string, Promise<RankedPrCandidatesResult>>();
const discoveryMissCache = new Map<string, number>();
const reviewGuideCache = new Map<string, PrReviewGuide>();

export function clearDiscoveryCaches(): void {
  inFlightDiscoveries.clear();
  discoveryMissCache.clear();
}

export function clearAiCaches(): void {
  reviewGuideCache.clear();
}

function buildReviewGuideCacheKey(
  pr: PrRef,
  impact: PrImpactSummary,
  config: AiClientConfig
): string {
  const filesSig = impact.files
    .map((f) => `${f.filename}:${f.status}:${f.additions}:${f.deletions}`)
    .join('|');
  return `${pr.owner}/${pr.repo}#${pr.prNumber}:${config.provider}:${config.model}:${filesSig}`;
}

function getActiveAiConfig(settings: ExtensionSettings): AiClientConfig | null {
  if (!settings.aiEnabled || !settings.aiApiKey.trim()) {
    return null;
  }
  return {
    provider: settings.aiProvider,
    apiKey: settings.aiApiKey.trim(),
    model: settings.aiModel.trim(),
    baseUrl: settings.aiBaseUrl.trim(),
  };
}

function clearMissCacheForHostTemplate(hostTemplate: string): void {
  const prefix = `${hostTemplate}#`;
  for (const key of discoveryMissCache.keys()) {
    if (key.startsWith(prefix)) {
      discoveryMissCache.delete(key);
    }
  }
}

async function notifyTabsForOrigin(origin: string, payload: RuntimeMessage): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs?.sendMessage) {
    return;
  }
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(
      tabs
        .filter((tab): tab is chrome.tabs.Tab & { id: number; url: string } => {
          if (typeof tab.id !== 'number' || typeof tab.url !== 'string') return false;
          try {
            return new URL(tab.url).origin === origin;
          } catch {
            return false;
          }
        })
        .map((tab) => chrome.tabs.sendMessage(tab.id, payload).catch(() => undefined))
    );
  } catch {
    // Ignore tab notification failures
  }
}

const CONTENT_ALLOWED_SETTING_KEYS = new Set<string>([
  'soundNotifications',
  'demoPersona',
  'reviewMode',
]);

function isExtensionPageSender(sender?: chrome.runtime.MessageSender): boolean {
  if (!sender) {
    return true;
  }
  const extensionPrefix =
    typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function'
      ? chrome.runtime.getURL('')
      : '';
  if (!extensionPrefix) {
    return false;
  }
  if (!sender.url?.startsWith(extensionPrefix)) {
    return false;
  }
  // Popup has no sender.tab; options_ui with open_in_tab: true has sender.tab pointing to an extension URL.
  if (sender.tab && (!sender.tab.url || !sender.tab.url.startsWith(extensionPrefix))) {
    return false;
  }
  return true;
}

function redactSettingsForContent(settings: ExtensionSettings): ExtensionSettings {
  return {
    ...settings,
    githubToken: '',
    linearApiKey: '',
    aiApiKey: '',
    hasGithubToken: Boolean(settings.githubToken.trim()),
    hasLinearApiKey: Boolean(settings.linearApiKey.trim()),
    hasAiApiKey: Boolean(settings.aiApiKey.trim()),
  };
}

export type RuntimeResponse =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; error: string; status?: number };

export async function handleRuntimeMessage(
  message: RuntimeMessage,
  sender?: chrome.runtime.MessageSender
): Promise<RuntimeResponse> {
  const isExtensionPage = isExtensionPageSender(sender);

  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await getSettings();
      return {
        ok: true,
        settings: isExtensionPage ? settings : redactSettingsForContent(settings),
      };
    }

    case 'SAVE_SETTINGS': {
      if (!isExtensionPage) {
        const incoming = message.settings;
        if (!incoming || typeof incoming !== 'object') {
          return { ok: false, error: 'Invalid settings payload.' };
        }
        const keys = Object.keys(incoming);
        const disallowed = keys.filter((k) => !CONTENT_ALLOWED_SETTING_KEYS.has(k));
        if (disallowed.length > 0) {
          return {
            ok: false,
            error: `Settings ${disallowed.join(', ')} can only be modified from Calque extension pages.`,
          };
        }
        const safePartial: Partial<ExtensionSettings> = {};
        if (typeof incoming.soundNotifications === 'boolean') {
          safePartial.soundNotifications = incoming.soundNotifications;
        }
        if (incoming.demoPersona === 'Designer' || incoming.demoPersona === 'Developer') {
          safePartial.demoPersona = incoming.demoPersona;
        }
        if (incoming.reviewMode === 'batch' || incoming.reviewMode === 'instant') {
          safePartial.reviewMode = incoming.reviewMode;
        }
        const settings = await saveSettings(safePartial);
        return { ok: true, settings: redactSettingsForContent(settings) };
      }

      let tokenChanged = false;
      let aiConfigChanged = false;
      const settings = await saveSettings((prev) => {
        if (
          message.settings.githubToken !== undefined &&
          message.settings.githubToken !== prev.githubToken
        ) {
          tokenChanged = true;
        }
        if (
          (message.settings.aiProvider !== undefined &&
            message.settings.aiProvider !== prev.aiProvider) ||
          (message.settings.aiModel !== undefined && message.settings.aiModel !== prev.aiModel) ||
          (message.settings.aiBaseUrl !== undefined &&
            message.settings.aiBaseUrl !== prev.aiBaseUrl) ||
          (message.settings.aiApiKey !== undefined &&
            message.settings.aiApiKey !== prev.aiApiKey)
        ) {
          aiConfigChanged = true;
        }
        return message.settings;
      });
      if (tokenChanged) {
        syncEngine.clearCache();
        discoveryMissCache.clear();
      }
      if (aiConfigChanged) {
        reviewGuideCache.clear();
      }
      return { ok: true, settings };
    }

    case 'VERIFY_TOKEN': {
      if (!isExtensionPage) {
        return { ok: false, error: 'VERIFY_TOKEN is only allowed from Calque extension pages.' };
      }
      const token = message.token.trim();
      if (!token) {
        return { ok: false, error: 'Please enter a GitHub Personal Access Token.' };
      }
      const client = new GithubClient(token);
      const user = await client.verifyToken();
      return { ok: true, user };
    }

    case 'CHECK_AUTH_STATUS': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'CHECK_AUTH_STATUS is only allowed from Calque extension pages.',
        };
      }
      const settings = await getSettings();
      const token = settings.githubToken.trim();
      if (!token) {
        return {
          ok: true,
          authState: settings.githubUser ? 'expired' : 'disconnected',
          ...(settings.githubUser
            ? { error: 'GitHub token is missing. Please sign in again.' }
            : {}),
        };
      }
      try {
        const client = new GithubClient(token);
        const user = await client.verifyToken();
        let updatedSettings = settings;
        if (
          !settings.githubUser ||
          settings.githubUser.login !== user.login ||
          settings.githubUser.avatarUrl !== user.avatarUrl ||
          settings.githubUser.name !== user.name
        ) {
          updatedSettings = await saveSettings({ githubUser: user });
        }
        return { ok: true, authState: 'valid', user, settings: updatedSettings };
      } catch (err: unknown) {
        if (err instanceof GithubApiError && err.status === 401) {
          return {
            ok: true,
            authState: 'expired',
            status: 401,
            error: err.message,
          };
        }
        const errMessage = err instanceof Error ? err.message : String(err);
        return {
          ok: true,
          authState: 'error',
          ...(err instanceof GithubApiError ? { status: err.status } : {}),
          error: errMessage,
        };
      }
    }

    case 'START_DEVICE_FLOW': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'START_DEVICE_FLOW is only allowed from Calque extension pages.',
        };
      }
      const result = await startGithubDeviceFlow(message.clientId);
      return { ok: true, ...result };
    }

    case 'POLL_DEVICE_FLOW': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'POLL_DEVICE_FLOW is only allowed from Calque extension pages.',
        };
      }
      const result = await pollGithubDeviceFlow(message.clientId, message.deviceCode);
      if (result.status === 'authorized' && result.accessToken) {
        const client = new GithubClient(result.accessToken);
        const user = await client.verifyToken();
        const settings = await saveSettings({
          githubToken: result.accessToken,
          githubUser: user,
        });
        syncEngine.clearCache();
        discoveryMissCache.clear();
        return { ok: true, status: 'authorized', user, settings };
      }
      return { ok: true, ...result };
    }

    case 'START_WEB_OAUTH_FLOW': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'START_WEB_OAUTH_FLOW is only allowed from Calque extension pages.',
        };
      }
      const settings = await getSettings();
      const clientId = (
        message.clientId?.trim() ||
        settings.githubOAuthClientId.trim() ||
        DEFAULT_GITHUB_OAUTH_CLIENT_ID
      ).trim();
      const exchangeUrl = (message.exchangeUrl ?? settings.githubOAuthExchangeUrl).trim();
      if (!exchangeUrl) {
        return {
          ok: false,
          error: 'OAuth exchange worker URL is not configured yet.',
        };
      }
      const { accessToken } = await runChromeWebOAuthFlow({ clientId, exchangeUrl });
      const client = new GithubClient(accessToken);
      const user = await client.verifyToken();
      const updated = await saveSettings({
        githubToken: accessToken,
        githubUser: user,
        githubOAuthClientId: clientId,
        githubOAuthExchangeUrl: exchangeUrl,
      });
      syncEngine.clearCache();
      discoveryMissCache.clear();
      return { ok: true, user, settings: updated };
    }

    case 'LIST_LINEAR_TEAMS': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'LIST_LINEAR_TEAMS is only allowed from Calque extension pages.',
        };
      }
      const apiKey = message.apiKey.trim();
      if (!apiKey) {
        return { ok: false, error: 'Please enter a Linear API key.' };
      }
      const teams = await listLinearTeams(apiKey);
      return { ok: true, teams };
    }

    case 'CREATE_LINEAR_ISSUE': {
      const settings = await getSettings();
      const apiKey = settings.linearApiKey.trim();
      if (!apiKey) {
        return {
          ok: false,
          error: 'Linear API key is not configured. Open Calque settings to add one.',
        };
      }
      const teamId = (message.teamId ?? settings.linearTeamId).trim();
      if (!teamId) {
        return {
          ok: false,
          error: 'Linear team is not configured. Open Calque settings to select a team.',
        };
      }

      const linearIssue = await createLinearIssueFromPin(apiKey, teamId, message.pin);
      const actor = message.pr.isDemo
        ? settings.demoPersona
        : settings.githubUser?.login || message.pin.author || 'calque';

      try {
        const mutation = await syncEngine.attachLinearIssue(
          message.pr,
          message.pin.id,
          linearIssue,
          actor,
          message.pin.githubCommentId
        );

        return {
          ok: true,
          linearIssue,
          pin: mutation.pin,
          pins: mutation.pins,
          lastSyncedAt: mutation.lastSyncedAt,
          ...(mutation.usedFallback ? { usedFallback: true } : {}),
        };
      } catch (err: unknown) {
        const linkError = err instanceof Error ? err.message : String(err);
        return {
          ok: true,
          linearIssue,
          linkError,
        };
      }
    }

    case 'FETCH_PR_FILES': {
      const impact = await syncEngine.getPrImpact(message.pr, message.force);
      return { ok: true, impact };
    }

    case 'RESOLVE_PR_FOR_URL': {
      const settings = await getSettings();
      const match = matchUrlToPr(
        message.url,
        settings.urlRules,
        settings.manualPrMap,
        settings.learnedRepoMap
      );

      if (match.pr) {
        return {
          ok: true,
          pr: match.pr,
          source: match.source,
          ...(match.matchedRuleId !== undefined ? { matchedRuleId: match.matchedRuleId } : {}),
          ...(match.hostTemplate !== undefined ? { hostTemplate: match.hostTemplate } : {}),
          autoActivate: settings.autoActivate,
        };
      }

      if (match.pendingDiscovery) {
        const { prNumber, hostTemplate, matchedRuleId } = match.pendingDiscovery;
        const token = settings.githubToken.trim();
        if (!token) {
          return {
            ok: true,
            pr: null,
            source: 'none',
            matchedRuleId,
            hostTemplate,
            prNumber,
            autoActivate: settings.autoActivate,
          };
        }

        const cacheKey = `${hostTemplate}#${prNumber}`;
        const missedAt = discoveryMissCache.get(cacheKey);
        if (missedAt !== undefined && Date.now() - missedAt < DISCOVERY_MISS_TTL_MS) {
          return {
            ok: true,
            pr: null,
            source: 'none',
            matchedRuleId,
            hostTemplate,
            prNumber,
            autoActivate: settings.autoActivate,
          };
        }

        let pending = inFlightDiscoveries.get(cacheKey);
        if (!pending) {
          const client = new GithubClient(token);
          pending = client
            .discoverPrByNumber(prNumber)
            .then((candidates) => rankPrCandidates(candidates, message.url))
            .finally(() => {
              inFlightDiscoveries.delete(cacheKey);
            });
          inFlightDiscoveries.set(cacheKey, pending);
        }

        let outcome: RankedPrCandidatesResult;
        try {
          outcome = await pending;
        } catch {
          return {
            ok: true,
            pr: null,
            source: 'none',
            matchedRuleId,
            hostTemplate,
            prNumber,
            autoActivate: settings.autoActivate,
          };
        }

        if (outcome.best && !outcome.ambiguous) {
          discoveryMissCache.delete(cacheKey);
          await saveLearnedRepo(hostTemplate, outcome.best.owner, outcome.best.repo);
          return {
            ok: true,
            pr: {
              owner: outcome.best.owner,
              repo: outcome.best.repo,
              prNumber,
            },
            source: 'discovered',
            matchedRuleId,
            hostTemplate,
            autoActivate: settings.autoActivate,
          };
        }

        if (outcome.ambiguous && outcome.ranked.length > 0) {
          return {
            ok: true,
            pr: null,
            source: 'ambiguous',
            matchedRuleId,
            hostTemplate,
            prNumber,
            candidates: outcome.ranked.slice(0, 6),
            autoActivate: settings.autoActivate,
          };
        }

        discoveryMissCache.set(cacheKey, Date.now());
        return {
          ok: true,
          pr: null,
          source: 'none',
          matchedRuleId,
          hostTemplate,
          prNumber,
          autoActivate: settings.autoActivate,
        };
      }

      return { ok: true, ...match, autoActivate: settings.autoActivate };
    }

    case 'SET_MANUAL_PR': {
      let learnedTemplateToClear: string | null = null;
      const updated = await saveSettings((current) => {
        const nextManualPrMap = { ...current.manualPrMap };
        if (message.pr === null) {
          delete nextManualPrMap[message.origin];
          return { manualPrMap: nextManualPrMap };
        }

        nextManualPrMap[message.origin] = message.pr;

        if (!message.pr.isDemo && typeof message.url === 'string' && message.url.trim().length > 0) {
          const owner = message.pr.owner.trim();
          const repo = message.pr.repo.trim();
          if (isValidRepoSegment(owner) && isValidRepoSegment(repo)) {
            const ruleMatch = matchUrlToPr(message.url, current.urlRules);
            let learnedTemplate: string | null = ruleMatch.pendingDiscovery?.hostTemplate ?? null;
            if (!learnedTemplate) {
              const extracted = extractPreviewHostTemplate(message.url, message.pr.prNumber);
              if (extracted && extracted.includes('<pr>')) {
                learnedTemplate = extracted;
              }
            }
            if (learnedTemplate) {
              learnedTemplateToClear = learnedTemplate;
              return {
                manualPrMap: nextManualPrMap,
                learnedRepoMap: {
                  ...current.learnedRepoMap,
                  [learnedTemplate]: {
                    owner,
                    repo,
                    learnedAt: new Date().toISOString(),
                  },
                },
              };
            }
          }
        }

        return { manualPrMap: nextManualPrMap };
      });

      if (learnedTemplateToClear) {
        clearMissCacheForHostTemplate(learnedTemplateToClear);
      }

      await notifyTabsForOrigin(message.origin, message);
      return {
        ok: true,
        settings: isExtensionPage ? updated : redactSettingsForContent(updated),
      };
    }

    case 'CONFIRM_LEARNED_REPO': {
      const hostTemplate =
        typeof message.hostTemplate === 'string' ? message.hostTemplate.trim() : '';
      if (!hostTemplate) {
        return { ok: false, error: 'Invalid host template.' };
      }
      if (!message.pr || typeof message.pr !== 'object' || message.pr.isDemo) {
        return { ok: false, error: 'Invalid PR reference.' };
      }
      const owner = typeof message.pr.owner === 'string' ? message.pr.owner.trim() : '';
      const repo = typeof message.pr.repo === 'string' ? message.pr.repo.trim() : '';
      const prNumber = message.pr.prNumber;
      if (
        !isValidRepoSegment(owner) ||
        !isValidRepoSegment(repo) ||
        !Number.isSafeInteger(prNumber) ||
        prNumber <= 0
      ) {
        return { ok: false, error: 'Invalid owner, repo, or PR number.' };
      }

      const normalizedPr: PrRef = { owner, repo, prNumber };
      const updated = await saveLearnedRepo(hostTemplate, owner, repo);
      clearMissCacheForHostTemplate(hostTemplate);

      if (typeof message.origin === 'string' && message.origin.trim().length > 0) {
        await notifyTabsForOrigin(message.origin.trim(), {
          type: 'SET_MANUAL_PR',
          origin: message.origin.trim(),
          pr: normalizedPr,
        });
      }

      return {
        ok: true,
        settings: isExtensionPage ? updated : redactSettingsForContent(updated),
        pr: normalizedPr,
      };
    }

    case 'FORGET_LEARNED_REPO': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'FORGET_LEARNED_REPO is only allowed from Calque extension pages.',
        };
      }
      const hostTemplate =
        typeof message.hostTemplate === 'string' ? message.hostTemplate.trim() : '';
      if (!hostTemplate) {
        return { ok: false, error: 'Invalid host template.' };
      }
      const updated = await forgetLearnedRepo(hostTemplate);
      clearMissCacheForHostTemplate(hostTemplate);
      return {
        ok: true,
        settings: updated,
      };
    }

    case 'SYNC_NOW': {
      const result = await syncEngine.sync(message.pr, message.force);
      return { ok: true, ...result };
    }

    case 'CREATE_PIN': {
      const result = await syncEngine.createPin(message.pr, message.pin);
      return { ok: true, ...result };
    }

    case 'REPLY_PIN': {
      const result = await syncEngine.replyPin(
        message.pr,
        message.pinId,
        message.reply,
        message.githubCommentId
      );
      return { ok: true, ...result };
    }

    case 'SET_PIN_STATUS': {
      const result = await syncEngine.setPinStatus(
        message.pr,
        message.pinId,
        message.status,
        message.actor,
        message.githubCommentId,
        message.commitSha
      );
      return { ok: true, ...result };
    }

    case 'UPDATE_PIN_DRAWING': {
      const cleanDrawing = sanitizeDrawing(message.drawing);
      if (!cleanDrawing) {
        return { ok: false, error: 'Invalid drawing payload' };
      }
      const result = await syncEngine.updatePinDrawing(
        message.pr,
        message.pinId,
        message.githubCommentId,
        cleanDrawing,
        message.actor
      );
      return { ok: true, ...result };
    }

    case 'DELETE_PIN': {
      const result = await syncEngine.deletePin(
        message.pr,
        message.pinId,
        message.githubCommentId
      );
      return { ok: true, ...result };
    }

    case 'GET_PENDING_PINS': {
      const pendingPins = await loadPendingPins(message.pr);
      return { ok: true, pendingPins };
    }

    case 'SAVE_PENDING_PIN': {
      if (!message.pin || typeof message.pin.id !== 'string' || message.pin.id.trim().length === 0) {
        return { ok: false, error: 'Invalid pending pin: missing id.' };
      }

      let nextAnchor = message.pin.anchor;
      if (message.pin.anchor?.drawing !== undefined) {
        const cleanDrawing = sanitizeDrawing(message.pin.anchor.drawing);
        if (!cleanDrawing) {
          return { ok: false, error: 'Invalid drawing payload' };
        }
        nextAnchor = {
          ...message.pin.anchor,
          drawing: cleanDrawing,
        };
      }

      const normalizedPin: PinThread = {
        ...message.pin,
        id: message.pin.id.trim(),
        pr: message.pr,
        anchor: nextAnchor,
        isPending: true,
      };
      const pendingPins = await upsertPendingPin(message.pr, normalizedPin);
      await syncEngine.broadcastPendingPins(message.pr, pendingPins);
      return { ok: true, pendingPins };
    }

    case 'DELETE_PENDING_PIN': {
      const pendingPins = await removePendingPin(message.pr, message.pinId);
      await syncEngine.broadcastPendingPins(message.pr, pendingPins);
      return { ok: true, pendingPins };
    }

    case 'CLEAR_PENDING_PINS': {
      const pendingPins = await clearPendingPins(message.pr);
      await syncEngine.broadcastPendingPins(message.pr, pendingPins);
      return { ok: true, pendingPins };
    }

    case 'SUBMIT_REVIEW_BATCH': {
      const result = await syncEngine.submitReviewBatch(message.pr, {
        ...(message.pinIds !== undefined ? { pinIds: message.pinIds } : {}),
        ...(message.summaryNote !== undefined ? { summaryNote: message.summaryNote } : {}),
      });
      return { ok: true, ...result };
    }

    case 'VERIFY_AI_CONFIG': {
      if (!isExtensionPage) {
        return {
          ok: false,
          error: 'VERIFY_AI_CONFIG is only allowed from Calque extension pages.',
        };
      }
      const result = await verifyAiConfig({
        provider: message.provider,
        apiKey: message.apiKey,
        model: message.model,
        ...(message.baseUrl !== undefined ? { baseUrl: message.baseUrl } : {}),
      });
      return { ok: true, ...result };
    }

    case 'AI_POLISH_PIN': {
      const settings = await getSettings();
      const config = getActiveAiConfig(settings);
      if (!config) {
        return {
          ok: false,
          error: 'AI is not enabled. Configure your API key under Calque Settings → AI.',
        };
      }
      const result = await polishPinWithAi(config, {
        draftBody: message.draftBody,
        currentCategory: message.currentCategory,
        anchor: message.anchor,
        context: message.context,
        ...(message.motionClip ? { motionClip: message.motionClip } : {}),
        ...(message.replayStepLabels ? { replayStepLabels: message.replayStepLabels } : {}),
      });
      return { ok: true, result };
    }

    case 'AI_GENERATE_REVIEW_GUIDE': {
      const settings = await getSettings();
      const config = getActiveAiConfig(settings);
      if (!config) {
        return {
          ok: false,
          error: 'AI is not enabled. Configure your API key under Calque Settings → AI.',
        };
      }
      const cacheKey = buildReviewGuideCacheKey(message.pr, message.impact, config);
      if (!message.force) {
        const cached = reviewGuideCache.get(cacheKey);
        if (cached) {
          // Refresh LRU recency
          reviewGuideCache.delete(cacheKey);
          reviewGuideCache.set(cacheKey, cached);
          return { ok: true, guide: cached, cached: true };
        }
      }
      const guide = await generateReviewGuideWithAi(config, message.pr, message.impact);
      if (reviewGuideCache.size >= MAX_REVIEW_GUIDE_CACHE) {
        const oldestKey = reviewGuideCache.keys().next().value;
        if (oldestKey !== undefined) {
          reviewGuideCache.delete(oldestKey);
        }
      }
      reviewGuideCache.set(cacheKey, guide);
      return { ok: true, guide, cached: false };
    }

    case 'AI_DRAFT_BATCH_SUMMARY': {
      const settings = await getSettings();
      const config = getActiveAiConfig(settings);
      if (!config) {
        return {
          ok: false,
          error: 'AI is not enabled. Configure your API key under Calque Settings → AI.',
        };
      }
      const result = await draftBatchSummaryWithAi(config, message.pr, message.pendingPins);
      return { ok: true, result };
    }

    case 'BROADCAST_PINS_UPDATED':
    case 'BROADCAST_PENDING_UPDATED': {
      return { ok: true };
    }

    case 'OPEN_OPTIONS': {
      if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
        await chrome.runtime.openOptionsPage();
      }
      return { ok: true };
    }

    case 'TOGGLE_OVERLAY': {
      if (typeof chrome !== 'undefined' && chrome.tabs?.sendMessage) {
        let targetTabId = sender?.tab?.id;
        if (targetTabId === undefined && chrome.tabs.query) {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          targetTabId = activeTab?.id;
        }
        if (targetTabId !== undefined) {
          await chrome.tabs.sendMessage(targetTabId, { type: 'TOGGLE_OVERLAY' }).catch(() => undefined);
        }
      }
      return { ok: true };
    }

    default: {
      const exhaustive: never = message;
      return {
        ok: false,
        error: `Unknown runtime message type: ${String((exhaustive as { type?: unknown })?.type)}`,
      };
    }
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
  chrome.runtime.onMessage.addListener(
    (
      message: RuntimeMessage,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: RuntimeResponse) => void
    ) => {
      if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
        return false;
      }

      // Let dev-reload-worker handle its own check messages without interfering.
      if (__PINPR_DEV__ && (message.type as string) === 'dev-reload:check') {
        return false;
      }

      void handleRuntimeMessage(message, sender)
        .then((response) => {
          sendResponse(response);
        })
        .catch((err: unknown) => {
          const errorMessage = err instanceof Error ? err.message : String(err);
          const response: RuntimeResponse = {
            ok: false,
            error: errorMessage,
            ...(err instanceof GithubApiError
              ? { status: err.status }
              : err instanceof AiApiError && err.status !== undefined
                ? { status: err.status }
                : {}),
          };
          sendResponse(response);
        });

      return true;
    }
  );
}
