import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  GitPullRequest,
  Layers,
  Link2,
  RefreshCw,
  Settings,
  Unlink,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { GitHubIcon } from '../shared/BrandIcons';
import type {
  DiscoveredPrCandidate,
  ExtensionSettings,
  GithubAuthCheckState,
  GithubUser,
  PrRef,
  RuntimeMessage,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { parsePrInput } from '../shared/url-matcher';

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const PILL_SPRING = { type: 'spring', duration: 0.26, bounce: 0.08 } as const;
const PERSONAS = ['Designer', 'Developer'] as const;
const APP_VERSION = typeof __PINPR_VERSION__ !== 'undefined' ? __PINPR_VERSION__ : '0.2.0';

type PopupMatchSource =
  | 'rule'
  | 'learned'
  | 'discovered'
  | 'manual'
  | 'ambiguous'
  | 'demo'
  | 'none';

const SOURCE_LABELS: Record<Exclude<PopupMatchSource, 'none'>, string> = {
  learned: 'Auto-cached',
  discovered: 'Auto-found',
  rule: 'Rule',
  manual: 'Manual',
  ambiguous: 'Choose repo',
  demo: 'Demo',
};

interface AmbiguousMatchState {
  hostTemplate: string;
  prNumber: number;
  candidates: DiscoveredPrCandidate[];
}

interface RuntimeOkResponse {
  ok: true;
  settings?: ExtensionSettings;
  user?: GithubUser;
  authState?: GithubAuthCheckState;
  error?: string;
  pr?: PrRef | null;
  source?: 'rule' | 'learned' | 'discovered' | 'manual' | 'ambiguous' | 'none';
  matchedRuleId?: string;
  hostTemplate?: string;
  prNumber?: number;
  candidates?: DiscoveredPrCandidate[];
}

interface RuntimeErrResponse {
  ok: false;
  error: string;
  status?: number;
}

type BackgroundResponse = RuntimeOkResponse | RuntimeErrResponse;

function sendRuntimeMessage(message: RuntimeMessage): Promise<BackgroundResponse> {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      resolve({ ok: false, error: 'Extension runtime unavailable' });
      return;
    }
    chrome.runtime.sendMessage(message, (response: BackgroundResponse | undefined) => {
      const lastErr = chrome.runtime.lastError;
      if (lastErr) {
        resolve({ ok: false, error: lastErr.message ?? 'Runtime messaging failed' });
        return;
      }
      resolve(response ?? { ok: false, error: 'Empty response from background worker' });
    });
  });
}

function getOriginFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : null;
  } catch {
    return null;
  }
}

function formatPrRef(pr: PrRef): string {
  return `${pr.owner}/${pr.repo}#${pr.prNumber}`;
}

export function Popup(): React.ReactElement {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [tabUrl, setTabUrl] = useState<string>('');
  const [tabOrigin, setTabOrigin] = useState<string | null>(null);
  const [matchedPr, setMatchedPr] = useState<PrRef | null>(null);
  const [matchSource, setMatchSource] = useState<PopupMatchSource>('none');
  const [ambiguousMatch, setAmbiguousMatch] = useState<AmbiguousMatchState | null>(null);
  const [prInput, setPrInput] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [signingIn, setSigningIn] = useState<boolean>(false);
  const [authExpired, setAuthExpired] = useState<boolean>(false);
  const authCheckGenRef = useRef<number>(0);

  const loadState = useCallback(async () => {
    const [settingsRes, activeTabs] = await Promise.all([
      sendRuntimeMessage({ type: 'GET_SETTINGS' }),
      typeof chrome !== 'undefined' && chrome.tabs?.query
        ? chrome.tabs.query({ active: true, currentWindow: true })
        : Promise.resolve([] as chrome.tabs.Tab[]),
    ]);

    if (settingsRes.ok && settingsRes.settings) {
      setSettings(settingsRes.settings);
      if (settingsRes.settings.githubToken.trim() || settingsRes.settings.githubUser) {
        const gen = ++authCheckGenRef.current;
        void sendRuntimeMessage({ type: 'CHECK_AUTH_STATUS' }).then((checkRes) => {
          if (authCheckGenRef.current !== gen || !checkRes.ok) return;
          if (checkRes.authState === 'expired') {
            setAuthExpired(true);
          } else if (checkRes.authState === 'valid') {
            setAuthExpired(false);
            if (checkRes.settings) {
              setSettings(checkRes.settings);
            }
          }
        });
      } else {
        authCheckGenRef.current += 1;
        setAuthExpired(false);
      }
    }

    const activeTab = activeTabs[0];
    const url = activeTab?.url ?? '';
    setTabUrl(url);
    setTabOrigin(getOriginFromUrl(url));

    if (url) {
      const resolveRes = await sendRuntimeMessage({ type: 'RESOLVE_PR_FOR_URL', url });
      if (resolveRes.ok) {
        const pr = resolveRes.pr ?? null;
        setMatchedPr(pr);
        if (pr?.isDemo) {
          setMatchSource('demo');
          setAmbiguousMatch(null);
        } else if (
          resolveRes.source === 'ambiguous' &&
          resolveRes.hostTemplate &&
          Array.isArray(resolveRes.candidates) &&
          resolveRes.candidates.length > 0
        ) {
          setMatchSource('ambiguous');
          setAmbiguousMatch({
            hostTemplate: resolveRes.hostTemplate,
            prNumber: resolveRes.prNumber ?? resolveRes.candidates[0]!.prNumber,
            candidates: resolveRes.candidates,
          });
        } else {
          setMatchSource(resolveRes.source ?? 'none');
          setAmbiguousMatch(null);
        }
        if (pr && !pr.isDemo) {
          setPrInput(formatPrRef(pr));
        }
      }
    }
  }, []);

  useEffect(() => {
    void loadState();
    return () => {
      authCheckGenRef.current += 1;
    };
  }, [loadState]);

  const openOptions = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      void chrome.runtime.openOptionsPage();
    }
  };

  const handleConnectGithub = async () => {
    const exchangeUrl = settings.githubOAuthExchangeUrl?.trim() ?? '';
    if (!exchangeUrl) {
      openOptions();
      return;
    }

    setErrorMsg(null);
    setInfoMsg(null);
    setSigningIn(true);
    try {
      const clientId = settings.githubOAuthClientId?.trim() || undefined;
      const res = await sendRuntimeMessage({
        type: 'START_WEB_OAUTH_FLOW',
        ...(clientId ? { clientId } : {}),
        exchangeUrl,
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      if (res.settings) {
        setSettings(res.settings);
      }
      authCheckGenRef.current += 1;
      setAuthExpired(false);
      const login = res.user?.login ?? res.settings?.githubUser?.login;
      setInfoMsg(login ? `Connected as @${login}` : 'Connected to GitHub');
      await loadState();
    } finally {
      setSigningIn(false);
    }
  };

  const triggerOverlay = async () => {
    await sendRuntimeMessage({ type: 'TOGGLE_OVERLAY' });
  };

  const handleLinkPr = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!tabOrigin) {
      setErrorMsg('Cannot link a PR on this browser page. Open an http(s) preview URL.');
      return;
    }

    const parsed = parsePrInput(prInput);
    if (!parsed) {
      setErrorMsg('Enter owner/repo#123 or https://github.com/owner/repo/pull/123');
      return;
    }

    setBusy(true);
    try {
      const res = await sendRuntimeMessage({
        type: 'SET_MANUAL_PR',
        origin: tabOrigin,
        pr: parsed,
        ...(tabUrl ? { url: tabUrl } : {}),
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      if (res.settings) setSettings(res.settings);
      setMatchedPr(parsed);
      setMatchSource('manual');
      setAmbiguousMatch(null);
      setPrInput(formatPrRef(parsed));
      setInfoMsg(`Linked ${formatPrRef(parsed)} to this origin`);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCandidate = async (candidate: DiscoveredPrCandidate) => {
    if (!ambiguousMatch) return;
    setErrorMsg(null);
    setInfoMsg(null);

    const targetPr: PrRef = {
      owner: candidate.owner,
      repo: candidate.repo,
      prNumber: candidate.prNumber,
    };

    setBusy(true);
    try {
      const res = await sendRuntimeMessage({
        type: 'CONFIRM_LEARNED_REPO',
        hostTemplate: ambiguousMatch.hostTemplate,
        pr: targetPr,
        ...(tabOrigin ? { origin: tabOrigin } : {}),
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      if (res.settings) setSettings(res.settings);
      const confirmedPr = res.pr ?? targetPr;
      setMatchedPr(confirmedPr);
      setMatchSource('learned');
      setAmbiguousMatch(null);
      setPrInput(formatPrRef(confirmedPr));
      setInfoMsg(`Linked ${formatPrRef(confirmedPr)} & cached host`);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlinkPr = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!tabOrigin) return;

    setBusy(true);
    try {
      const res = await sendRuntimeMessage({
        type: 'SET_MANUAL_PR',
        origin: tabOrigin,
        pr: null,
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      if (res.settings) setSettings(res.settings);
      setPrInput('');
      setInfoMsg('Manual PR link removed');
      await loadState();
    } finally {
      setBusy(false);
    }
  };

  const handleDemoSandbox = async () => {
    setErrorMsg(null);
    setInfoMsg(null);

    if (!tabOrigin) {
      setErrorMsg('Open any http(s) page or the local playground to launch Demo Sandbox.');
      return;
    }

    const demoPr: PrRef = {
      owner: 'demo',
      repo: 'preview',
      prNumber: 42,
      isDemo: true,
    };

    setBusy(true);
    try {
      const res = await sendRuntimeMessage({
        type: 'SET_MANUAL_PR',
        origin: tabOrigin,
        pr: demoPr,
      });
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      if (res.settings) setSettings(res.settings);
      setMatchedPr(demoPr);
      setMatchSource('demo');
      setAmbiguousMatch(null);
      setInfoMsg('Demo Sandbox active (demo/preview#42)');
    } finally {
      setBusy(false);
    }
  };

  const handlePersonaChange = async (persona: 'Designer' | 'Developer') => {
    setSettings((prev) => ({ ...prev, demoPersona: persona }));
    const res = await sendRuntimeMessage({
      type: 'SAVE_SETTINGS',
      settings: { demoPersona: persona },
    });
    if (res.ok && res.settings) {
      setSettings(res.settings);
    }
  };

  const handleToggleSound = async () => {
    const next = !settings.soundNotifications;
    setSettings((prev) => ({ ...prev, soundNotifications: next }));
    const res = await sendRuntimeMessage({
      type: 'SAVE_SETTINGS',
      settings: { soundNotifications: next },
    });
    if (res.ok && res.settings) {
      setSettings(res.settings);
    }
  };

  const handleToggleOverlay = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await triggerOverlay();
    } finally {
      setBusy(false);
    }
  };

  const hasManualOverride = Boolean(tabOrigin && settings.manualPrMap[tabOrigin]);

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        className="popup-shell"
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: EASE_OUT }}
      >
        {/* Header */}
        <header className="header">
          <div className="brand">
            <img
              className="brand-logo"
              src="icons/icon-128.png"
              width={26}
              height={26}
              alt=""
              aria-hidden="true"
            />
            <div>
              <span className="brand-name">Calque</span>
              <span className="brand-sub">Live PR Design Review</span>
            </div>
          </div>

          <div className="header-right">
            <button
              type="button"
              className={`sound-icon-btn ${settings.soundNotifications ? '' : 'muted'}`}
              onClick={() => void handleToggleSound()}
              aria-label={
                settings.soundNotifications
                  ? 'Mute sound notifications'
                  : 'Enable sound notifications'
              }
              aria-pressed={settings.soundNotifications}
              title={
                settings.soundNotifications
                  ? 'Sound notifications ON — click to mute'
                  : 'Sound notifications OFF — click to enable'
              }
            >
              <AnimatePresence mode="popLayout" initial={false}>
                {settings.soundNotifications ? (
                  <motion.span
                    key="sound-on"
                    className="sound-icon-glyph"
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.88 }}
                    transition={{ duration: 0.12, ease: EASE_OUT }}
                  >
                    <Volume2 size={14} />
                  </motion.span>
                ) : (
                  <motion.span
                    key="sound-off"
                    className="sound-icon-glyph"
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.88 }}
                    transition={{ duration: 0.12, ease: EASE_OUT }}
                  >
                    <VolumeX size={14} />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            {settings.githubUser && !authExpired ? (
              <button
                type="button"
                className="auth-chip"
                onClick={openOptions}
                title={`Connected as @${settings.githubUser.login} — click to manage auth`}
              >
                <img
                  src={settings.githubUser.avatarUrl}
                  alt={settings.githubUser.login}
                  className="auth-avatar"
                />
                <span className="auth-login">@{settings.githubUser.login}</span>
              </button>
            ) : authExpired ? (
              <button
                type="button"
                className="auth-chip expired"
                onClick={openOptions}
                title="GitHub session expired — click to re-authenticate in Settings"
              >
                <span className="status-dot expired" aria-hidden="true" />
                <span>Session expired</span>
              </button>
            ) : (
              <button
                type="button"
                className="auth-chip disconnected"
                onClick={openOptions}
                title="Sign in with GitHub OAuth or PAT in Settings"
              >
                <span className="status-dot" aria-hidden="true" />
                <span>Not connected</span>
              </button>
            )}
          </div>
        </header>

        {(!settings.githubUser || authExpired) && (
          <button
            type="button"
            className={`connect-cta ${authExpired ? 'expired' : ''}`}
            disabled={signingIn || busy}
            onClick={() => void handleConnectGithub()}
            style={signingIn ? { opacity: 0.7, cursor: 'wait' } : undefined}
          >
            <span className="connect-cta-left">
              {signingIn ? (
                <motion.span
                  style={{ display: 'inline-flex', alignItems: 'center' }}
                  animate={{ rotate: 360 }}
                  transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
                  aria-hidden="true"
                >
                  <RefreshCw size={13} />
                </motion.span>
              ) : authExpired ? (
                <AlertCircle size={13} />
              ) : (
                <GitHubIcon size={13.5} />
              )}
              <span>
                {signingIn
                  ? 'Signing in...'
                  : authExpired
                    ? 'GitHub session expired — Re-authenticate'
                    : 'Connect with GitHub'}
              </span>
            </span>
            <span className="connect-cta-arrow" aria-hidden="true">
              <ArrowRight size={13} />
            </span>
          </button>
        )}

        {/* Active Tab & Matched PR */}
        <section className="card">
          <div className="card-label">
            <span>Active tab</span>
            {matchSource !== 'none' && (
              <span
                className={`source-tag ${
                  matchSource === 'learned' ||
                  matchSource === 'discovered' ||
                  matchSource === 'ambiguous'
                    ? 'auto'
                    : ''
                }`}
              >
                {SOURCE_LABELS[matchSource]}
              </span>
            )}
          </div>

          <div className="url-pill" title={tabUrl || 'No active tab URL'}>
            {tabUrl || 'No active tab detected'}
          </div>

          {matchSource === 'ambiguous' && ambiguousMatch ? (
            <div className="candidate-picker" role="region" aria-label="Choose matching repository">
              <div className="candidate-picker-head">
                <span>Choose repository for PR #{ambiguousMatch.prNumber}</span>
              </div>
              <div className="candidate-list">
                {ambiguousMatch.candidates.map((candidate) => (
                  <button
                    key={`${candidate.owner}/${candidate.repo}#${candidate.prNumber}`}
                    type="button"
                    className="candidate-btn"
                    disabled={busy}
                    onClick={() => void handleConfirmCandidate(candidate)}
                    title={`${candidate.owner}/${candidate.repo}#${candidate.prNumber} — ${candidate.title}`}
                  >
                    <span className="candidate-top">
                      <span className="candidate-repo">
                        {candidate.owner}/{candidate.repo}
                      </span>
                      <span
                        className={`candidate-state ${candidate.state === 'OPEN' ? 'open' : ''}`}
                      >
                        {candidate.state}
                      </span>
                    </span>
                    {candidate.title && <span className="candidate-title">{candidate.title}</span>}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="pr-status-row">
              {matchedPr ? (
                <span
                  className={`pr-badge ${matchedPr.isDemo ? 'demo' : ''}`}
                  title={formatPrRef(matchedPr)}
                >
                  {matchedPr.isDemo ? <GitPullRequest size={12} /> : <GitHubIcon size={12} />}
                  <span>{formatPrRef(matchedPr)}</span>
                </span>
              ) : (
                <span className="pr-badge none">No PR matched</span>
              )}

              {hasManualOverride && (
                <button
                  type="button"
                  className="btn btn-danger-ghost"
                  onClick={() => void handleUnlinkPr()}
                  disabled={busy}
                  title="Unlink manual PR override for this origin"
                >
                  <Unlink size={12} />
                  <span>Unlink</span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* Quick Manual PR Linker */}
        <section className="card">
          <div className="card-label">
            <span>Manual PR link</span>
          </div>
          <form onSubmit={(e) => void handleLinkPr(e)} className="form-stack">
            <div className="input-row">
              <input
                type="text"
                className="text-input"
                placeholder="owner/repo#123 or GitHub PR URL"
                value={prInput}
                onChange={(e) => {
                  setPrInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                aria-label="GitHub Pull Request URL or reference"
              />
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={busy || !prInput.trim()}
              >
                <Link2 size={13} />
                <span>Link PR</span>
              </button>
            </div>
            <AnimatePresence>
              {errorMsg && (
                <motion.div
                  key="error-banner"
                  className="error-text"
                  role="alert"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: EASE_OUT }}
                >
                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                  <span>{errorMsg}</span>
                </motion.div>
              )}
              {infoMsg && (
                <motion.div
                  key="info-banner"
                  className="info-text"
                  role="status"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: EASE_OUT }}
                >
                  <CheckCircle2 size={13} style={{ flexShrink: 0 }} />
                  <span>{infoMsg}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </form>
        </section>

        {/* Demo Sandbox Mode */}
        <section className="card">
          <div className="card-label">
            <span>Demo sandbox</span>
            <span className="card-sublabel">No token needed</span>
          </div>

          <div className="demo-row">
            <button
              type="button"
              className="btn btn-demo"
              onClick={() => void handleDemoSandbox()}
              disabled={busy}
            >
              <FlaskConical size={12} />
              <span>Try Demo #42</span>
            </button>

            <div className="segmented" role="group" aria-label="Demo persona">
              {PERSONAS.map((persona) => {
                const isActive = settings.demoPersona === persona;
                return (
                  <button
                    key={persona}
                    type="button"
                    className={isActive ? 'active' : ''}
                    aria-pressed={isActive}
                    onClick={() => void handlePersonaChange(persona)}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="popup-persona-pill"
                        layoutDependency={settings.demoPersona}
                        className="segmented-pill"
                        style={{ borderRadius: 5 }}
                        transition={PILL_SPRING}
                        aria-hidden="true"
                      />
                    )}
                    <span className="segmented-label">{persona}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Primary Actions */}
        <div className="actions-stack">
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => void handleToggleOverlay()}
            disabled={busy || !tabOrigin}
          >
            <Layers size={14} />
            <span>Open Overlay</span>
          </button>

          <button type="button" className="btn btn-secondary btn-full" onClick={openOptions}>
            <Settings size={14} />
            <span>Settings &amp; URL Rules</span>
          </button>
        </div>

        <div className="footer-hint">
          <span>
            <span className="kbd">C</span> Pin · <span className="kbd">A</span> Draw ·{' '}
            <span className="kbd">D</span> Impact · <span className="kbd">I</span> Inspect
          </span>
          <span className="version-num">v{APP_VERSION}</span>
        </div>
      </motion.div>
    </MotionConfig>
  );
}
