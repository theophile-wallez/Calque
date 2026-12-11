// Dev-only hot reload, background side. When a build (or a plain edit)
// rewrites the folder the browser loaded unpacked, the extension reloads
// itself the next time a window or tab gets focus, or a content script asks.
// No server, no socket and no permission: the worker reads its own files back.

const CHECK_MESSAGE = 'dev-reload:check';

const LOADED_CACHE = 'dev-reload';
// The Cache API takes only http(s) keys; this one never leaves the browser.
const LOADED_KEY = 'https://dev-reload.invalid/loaded';

// Lets the answer reach the tab before the extension goes down.
const RELOAD_DELAY_MS = 50;

export interface DevReloadOptions {
  /**
   * More files to watch, relative to the extension's root: chunks the entry
   * points import under fixed names, or a stamp the build writes last.
   */
  readonly extraFiles?: readonly string[];
  /** Do nothing unless the extension is loaded unpacked (for builds with no dev flag). */
  readonly onlyUnpacked?: boolean;
}

interface Fingerprint {
  readonly digest: string;
  /** False while a build rewrites the folder: some file is missing. */
  readonly complete: boolean;
}

let extraFiles: readonly string[] = [];
let enabled: Promise<boolean> = Promise.resolve(true);
let remembering: Promise<void> = Promise.resolve();
let checking: Promise<boolean> | null = null;
let reloading = false;

async function readText(path: string): Promise<string | null> {
  try {
    const response = await fetch(chrome.runtime.getURL(path), { cache: 'no-store' });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;

/** A manifest entry as a list of paths: one path, a list of them, or nothing. */
function paths(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function parseManifest(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Chrome accepts comments in a manifest; JSON.parse doesn't.
    return chrome.runtime.getManifest();
  }
}

/** The files the manifest on disk names, so a file it no longer names can't hold a reload up. */
function namedFiles(manifestText: string): string[] {
  const manifest = parseManifest(manifestText);
  const background = field(manifest, 'background');
  // A service worker in Chrome, scripts in Firefox, a page in Manifest V2.
  const workers = ['service_worker', 'scripts', 'page'].flatMap((key) =>
    paths(field(background, key))
  );
  const contentScripts = field(manifest, 'content_scripts');
  const pageFiles = (Array.isArray(contentScripts) ? contentScripts : []).flatMap((script) => [
    ...paths(field(script, 'js')),
    ...paths(field(script, 'css')),
  ]);
  return [...workers, ...pageFiles, ...extraFiles];
}

async function fingerprint(): Promise<Fingerprint> {
  const manifest = await readText('manifest.json');
  if (manifest === null) return { digest: '', complete: false };
  const texts = await Promise.all(namedFiles(manifest).map(readText));
  const joined = [manifest, ...texts.map((text) => text ?? '')].join('\0');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(joined));
  const digest = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0'));
  return { digest: digest.join(''), complete: texts.every((text) => text !== null) };
}

// Kept in the Cache API rather than chrome.storage, which would need a
// permission: it survives the worker's restarts, and onInstalled renews it on
// every reload.
async function storeLoaded(digest: string): Promise<void> {
  const cache = await caches.open(LOADED_CACHE);
  await cache.put(LOADED_KEY, new Response(digest));
}

async function loadedDigest(): Promise<string> {
  const stored = await (await caches.open(LOADED_CACHE)).match(LOADED_KEY);
  if (stored) return stored.text();
  const { digest } = await fingerprint();
  await storeLoaded(digest);
  return digest;
}

/** The files on disk are the ones just loaded: install, reload, browser start. */
function remember(): void {
  remembering = fingerprint().then(({ digest }) => storeLoaded(digest));
}

async function compare(): Promise<boolean> {
  if (!(await enabled)) return false;
  await remembering;
  const [loaded, current] = await Promise.all([loadedDigest(), fingerprint()]);
  if (!current.complete || current.digest === loaded) return false;
  reloading = true;
  setTimeout(() => chrome.runtime.reload(), RELOAD_DELAY_MS);
  return true;
}

/** True when the extension is about to reload. Concurrent checks share one hash. */
function check(): Promise<boolean> {
  if (reloading) return Promise.resolve(true);
  checking ??= compare().finally(() => {
    checking = null;
  });
  return checking;
}

async function isUnpacked(): Promise<boolean> {
  try {
    return (await chrome.management.getSelf()).installType === 'development';
  } catch {
    return false;
  }
}

/**
 * Call once, synchronously, at the top level of the background script, so
 * its listeners are in place when an event wakes the worker.
 */
export function startDevReload(options: DevReloadOptions = {}): void {
  extraFiles = options.extraFiles ?? [];
  if (options.onlyUnpacked === true) enabled = isUnpacked();
  chrome.runtime.onInstalled.addListener(remember);
  chrome.runtime.onStartup.addListener(remember);
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const isCheck =
      typeof message === 'object' &&
      message !== null &&
      Reflect.get(message, 'type') === CHECK_MESSAGE;
    if (!isCheck) return false;
    void check().then((reload) => sendResponse({ reload }));
    // Keeps the channel open for the answer.
    return true;
  });
  // Coming back from the editor focuses a window. Firefox for Android has no windows.
  chrome.windows?.onFocusChanged.addListener((windowId) => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) void check();
  });
  chrome.tabs?.onActivated.addListener(() => void check());
}
