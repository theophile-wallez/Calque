import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { startDevReloadClient } from '../dev/dev-reload-client';
import type { PrRef, RuntimeMessage, SyncState } from '../shared/types';
import { PINPR_HOST_ID } from './anchor';
import { App, DEFAULT_DEMO_PR } from './components/App';
import { installMainWorldBridge } from './main-world';
import { disposeAudioContext } from './sound';
import { PINPR_STYLES } from './styles';

const BOOTSTRAP_FLAG = '__PINPR_CONTENT_BOOTSTRAPPED__';

interface MountedOverlay {
  host: HTMLDivElement;
  root: Root;
}

let mounted: MountedOverlay | null = null;

function sendBackgroundMessage<T extends Record<string, unknown>>(
  message: RuntimeMessage
): Promise<({ ok: true } & T) | { ok: false; error: string }> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response: unknown) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message ?? 'Runtime error' });
          return;
        }
        if (response && typeof response === 'object' && 'ok' in response) {
          resolve(response as ({ ok: true } & T) | { ok: false; error: string });
          return;
        }
        resolve({ ok: false, error: 'No response' });
      });
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

export function mountOverlay(options: {
  pr: PrRef | null;
  matchSource?: SyncState['matchSource'];
  standalone?: boolean;
}): void {
  if (mounted) return;

  // Clean up any stale host left behind by hot reload
  const existing = document.getElementById(PINPR_HOST_ID);
  if (existing) {
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = PINPR_HOST_ID;
  host.setAttribute('data-pinpr-ui', 'true');
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = PINPR_STYLES;
  shadow.appendChild(styleEl);

  const mountNode = document.createElement('div');
  shadow.appendChild(mountNode);

  const root = createRoot(mountNode);
  root.render(
    <React.StrictMode>
      <App
        initialPr={options.pr}
        initialMatchSource={options.matchSource ?? (options.pr?.isDemo ? 'demo' : 'none')}
        standalone={options.standalone}
      />
    </React.StrictMode>
  );

  mounted = { host, root };
}

export function unmountOverlay(): void {
  if (!mounted) return;
  try {
    mounted.root.unmount();
  } catch {
    // Ignore unmount errors
  }
  mounted.host.remove();
  mounted = null;
  disposeAudioContext();
}

async function resolveCurrentTabPr(): Promise<{
  pr: PrRef | null;
  source: SyncState['matchSource'];
  autoActivate: boolean;
}> {
  const matchRes = await sendBackgroundMessage<{
    pr: PrRef | null;
    source: 'rule' | 'learned' | 'discovered' | 'manual' | 'ambiguous' | 'none';
    autoActivate?: boolean;
  }>({
    type: 'RESOLVE_PR_FOR_URL',
    url: window.location.href,
  });

  const pr = matchRes.ok ? matchRes.pr : null;
  const rawSource = matchRes.ok ? matchRes.source : 'none';
  const source: SyncState['matchSource'] =
    rawSource === 'ambiguous' ? 'none' : rawSource;
  const autoActivate = matchRes.ok ? (matchRes.autoActivate ?? true) : true;

  return { pr, source, autoActivate };
}

function bootstrap(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const win = window as unknown as Record<string, unknown>;
  if (win[BOOTSTRAP_FLAG]) return;
  win[BOOTSTRAP_FLAG] = true;

  // Standalone Playground Mode: install MAIN-world fiber bridge & mount immediately in Demo PR #42.
  // Checking `__PINPR_STANDALONE__` directly lets esbuild statically dead-code-eliminate this branch
  // and tree-shake `main-world.ts` out of `dist/content.js`.
  if (typeof __PINPR_STANDALONE__ !== 'undefined' && __PINPR_STANDALONE__) {
    installMainWorldBridge();
    const runMount = () =>
      mountOverlay({
        pr: DEFAULT_DEMO_PR,
        matchSource: 'demo',
        standalone: true,
      });

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', runMount, { once: true });
    } else {
      runMount();
    }
    return;
  }

  // Chrome Extension Mode
  if (__PINPR_DEV__ && startDevReloadClient()) {
    return;
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(
      (
        message: RuntimeMessage,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp: { ok: boolean; mounted?: boolean }) => void
      ) => {
        if (!message || typeof message !== 'object') return false;

        if (message.type === 'TOGGLE_OVERLAY') {
          if (mounted) {
            unmountOverlay();
            sendResponse({ ok: true, mounted: false });
            return false;
          }

          void resolveCurrentTabPr().then(({ pr, source }) => {
            mountOverlay({ pr, matchSource: source, standalone: false });
            sendResponse({ ok: true, mounted: true });
          });
          return true;
        }

        if (message.type === 'SET_MANUAL_PR') {
          if (message.origin === window.location.origin && message.pr && !mounted) {
            mountOverlay({
              pr: message.pr,
              matchSource: message.pr.isDemo ? 'demo' : 'manual',
              standalone: false,
            });
          }
          sendResponse({ ok: true, mounted: Boolean(mounted) });
          return false;
        }

        if (message.type === 'CONFIRM_LEARNED_REPO') {
          if (
            (!message.origin || message.origin === window.location.origin) &&
            message.pr &&
            !mounted
          ) {
            mountOverlay({
              pr: message.pr,
              matchSource: 'learned',
              standalone: false,
            });
          }
          sendResponse({ ok: true, mounted: Boolean(mounted) });
          return false;
        }

        return false;
      }
    );

    const autoInit = () => {
      void resolveCurrentTabPr().then(({ pr, source, autoActivate }) => {
        if (pr && autoActivate) {
          mountOverlay({ pr, matchSource: source, standalone: false });
        }
      });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoInit, { once: true });
    } else {
      autoInit();
    }
  }
}

bootstrap();
