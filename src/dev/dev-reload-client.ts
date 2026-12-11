// Dev-only hot reload, content script side. When the tab gets focus it asks
// the background worker (dev-reload-worker.ts) whether the extension's files
// changed; once the extension has reloaded, this copy is orphaned and reloads
// the page, so the new content scripts run on a fresh document.

const CHECK_MESSAGE = 'dev-reload:check';

// Shared by every content script of the extension in a frame (one isolated
// world), so only the first to start listens.
const STARTED_KEY = '__devReloadClientStarted';
// Kept in the page's sessionStorage: the document a copy of this script last ran in.
const DOCUMENT_KEY = 'dev-reload:document';

const ORPHAN_POLL_MS = 100;
// How long to wait for the extension to go down: after the worker said it
// would, and after a message that failed as it may have been going down.
const RELOAD_WAIT_MS = 10_000;
const FAILED_WAIT_MS = 3_000;
// Leaves the new version time to load before the page reloads.
const RELOAD_DELAY_MS = 250;

let checking = false;

/** False once the extension has reloaded under this script (Chrome). */
function isConnected(): boolean {
  try {
    return chrome.runtime?.id !== undefined;
  } catch {
    return false;
  }
}

function reloadPage(): void {
  setTimeout(() => location.reload(), RELOAD_DELAY_MS);
}

function reloadOnceOrphaned(waitMs: number): void {
  const started = Date.now();
  const poll = setInterval(() => {
    if (!isConnected()) {
      clearInterval(poll);
      reloadPage();
    } else if (Date.now() - started > waitMs) {
      clearInterval(poll);
    }
  }, ORPHAN_POLL_MS);
}

async function checkForUpdate(): Promise<void> {
  if (document.visibilityState !== 'visible') return;
  // Another tab, or the worker itself, has reloaded the extension.
  if (!isConnected()) {
    reloadPage();
    return;
  }
  try {
    const answer: unknown = await chrome.runtime.sendMessage({ type: CHECK_MESSAGE });
    const reload =
      typeof answer === 'object' && answer !== null && Reflect.get(answer, 'reload') === true;
    if (reload) reloadOnceOrphaned(RELOAD_WAIT_MS);
  } catch {
    reloadOnceOrphaned(FAILED_WAIT_MS);
  }
}

// Coming back to a tab fires both focus and visibilitychange: one check is enough.
function onFocus(): void {
  if (checking) return;
  checking = true;
  void checkForUpdate().finally(() => {
    checking = false;
  });
}

/**
 * Firefox injects the content scripts again into open tabs when the extension
 * reloads, beside what the old copy left on the page: such a document has
 * already seen a copy of this script.
 */
function wasInjectedAgain(): boolean {
  const thisDocument = String(performance.timeOrigin);
  try {
    const seen = sessionStorage.getItem(DOCUMENT_KEY);
    sessionStorage.setItem(DOCUMENT_KEY, thisDocument);
    return seen === thisDocument;
  } catch {
    // Storage blocked on this site.
    return false;
  }
}

/**
 * Call at the start of each content script declared in the manifest (not one
 * injected with scripting.executeScript). True when it is reloading the page:
 * the content script should stop there.
 */
export function startDevReloadClient(): boolean {
  if (Reflect.get(globalThis, STARTED_KEY) === true) return false;
  Reflect.set(globalThis, STARTED_KEY, true);
  if (wasInjectedAgain()) {
    location.reload();
    return true;
  }
  document.addEventListener('visibilitychange', onFocus);
  window.addEventListener('focus', onFocus);
  onFocus();
  return false;
}
