import { startDevReload } from '../dev/dev-reload-worker';
import { sanitizeDrawing } from '../shared/protocol';
import {
  clearPendingPins,
  getSettings,
  loadPendingPins,
  removePendingPin,
  saveSettings,
  upsertPendingPin,
} from '../shared/storage';
import type { ExtensionSettings, PinThread, RuntimeMessage } from '../shared/types';
import { matchUrlToPr } from '../shared/url-matcher';
import { pollGithubDeviceFlow, startGithubDeviceFlow } from './device-flow';
import { GithubApiError, GithubClient } from './github-client';
import { createLinearIssueFromPin, listLinearTeams } from './linear-client';
import { SyncEngine } from './sync-engine';

if (__PINPR_DEV__) startDevReload();

// Restrict chrome.storage.local (which stores GitHub & Linear credentials) to trusted extension contexts only.
if (typeof chrome !== 'undefined' && chrome.storage?.local?.setAccessLevel) {
  void chrome.storage.local
    .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(() => undefined);
}

const syncEngine = new SyncEngine();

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
    hasGithubToken: Boolean(settings.githubToken.trim()),
    hasLinearApiKey: Boolean(settings.linearApiKey.trim()),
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
      const settings = await saveSettings((prev) => {
        if (
          message.settings.githubToken !== undefined &&
          message.settings.githubToken !== prev.githubToken
        ) {
          tokenChanged = true;
        }
        return message.settings;
      });
      if (tokenChanged) {
        syncEngine.clearCache();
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
        return { ok: true, status: 'authorized', user, settings };
      }
      return { ok: true, ...result };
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
      const match = matchUrlToPr(message.url, settings.urlRules, settings.manualPrMap);
      return { ok: true, ...match, autoActivate: settings.autoActivate };
    }

    case 'SET_MANUAL_PR': {
      const updated = await saveSettings((current) => {
        const nextManualPrMap = { ...current.manualPrMap };
        if (message.pr === null) {
          delete nextManualPrMap[message.origin];
        } else {
          nextManualPrMap[message.origin] = message.pr;
        }
        return { manualPrMap: nextManualPrMap };
      });
      if (typeof chrome !== 'undefined' && chrome.tabs?.query && chrome.tabs?.sendMessage) {
        try {
          const tabs = await chrome.tabs.query({});
          await Promise.allSettled(
            tabs
              .filter((tab): tab is chrome.tabs.Tab & { id: number; url: string } => {
                if (typeof tab.id !== 'number' || typeof tab.url !== 'string') return false;
                try {
                  return new URL(tab.url).origin === message.origin;
                } catch {
                  return false;
                }
              })
              .map((tab) => chrome.tabs.sendMessage(tab.id, message).catch(() => undefined))
          );
        } catch {
          // Ignore tab notification failures
        }
      }
      return {
        ok: true,
        settings: isExtensionPage ? updated : redactSettingsForContent(updated),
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
            ...(err instanceof GithubApiError ? { status: err.status } : {}),
          };
          sendResponse(response);
        });

      return true;
    }
  );
}
