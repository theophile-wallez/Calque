import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  HelpCircle,
  KeyRound,
  Keyboard,
  Layers,
  Link2,
  LogIn,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { saveSettings as saveSettingsDirect } from '../shared/storage';
import type {
  DeviceFlowStartResult,
  ExtensionSettings,
  GithubUser,
  IdeScheme,
  LinearTeam,
  RuntimeMessage,
  UrlRule,
} from '../shared/types';
import { DEFAULT_SETTINGS, DEFAULT_URL_RULES } from '../shared/types';
import { matchUrlToPr, testUrlRule } from '../shared/url-matcher';

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const PILL_SPRING = { type: 'spring', duration: 0.28, bounce: 0.1 } as const;
const TAB_SPRING = { type: 'spring', duration: 0.3, bounce: 0.1 } as const;
const TOAST_SPRING = { type: 'spring', duration: 0.32, bounce: 0.14 } as const;
const RULE_LAYOUT_SPRING = { type: 'spring', duration: 0.3, bounce: 0.08 } as const;
const PERSONAS = ['Designer', 'Developer'] as const;

interface RuntimeOkResponse {
  ok: true;
  settings?: ExtensionSettings;
  user?: GithubUser;
  deviceCode?: string;
  userCode?: string;
  verificationUri?: string;
  expiresIn?: number;
  interval?: number;
  status?: 'authorized' | 'pending' | 'slow_down' | 'expired' | 'denied';
  error?: string;
  teams?: LinearTeam[];
}

interface RuntimeErrResponse {
  ok: false;
  error: string;
  status?: number;
}

type BackgroundResponse = RuntimeOkResponse | RuntimeErrResponse;

type AuthTab = 'device' | 'pat';

interface ActiveDeviceSession extends DeviceFlowStartResult {
  clientId: string;
  expiresAt: number;
}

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

const POLL_INTERVAL_OPTIONS = [
  { label: '5 seconds', value: 5000 },
  { label: '8 seconds (default)', value: 8000 },
  { label: '15 seconds', value: 15000 },
  { label: '30 seconds', value: 30000 },
] as const;

const IDE_OPTIONS: Array<{ label: string; value: IdeScheme }> = [
  { label: 'Cursor', value: 'cursor' },
  { label: 'VS Code', value: 'vscode' },
  { label: 'Zed', value: 'zed' },
];

const KEYBOARD_SHORTCUTS = [
  { key: 'C', label: 'Toggle Pin mode (drag for area pin)' },
  { key: 'Alt+F', label: 'Freeze dropdowns & hover states' },
  { key: 'S', label: 'Toggle Slow-Motion (Shift+S cycles 0.5× / 0.25× / 0.1×)' },
  { key: 'R', label: 'Record motion & frame drops' },
  { key: 'I', label: 'Toggle Design Inspector (Alt for distances)' },
  { key: 'D', label: 'Toggle PR Impact / Diff Lens' },
  { key: 'B', label: 'Open PR Inbox drawer' },
  { key: 'H', label: 'Toggle pins visibility' },
  { key: 'Esc', label: 'Cancel active tool / close popover' },
] as const;

export function Options(): React.ReactElement {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [authTab, setAuthTab] = useState<AuthTab>('device');

  // PAT auth state
  const [tokenInput, setTokenInput] = useState<string>('');
  const [showToken, setShowToken] = useState<boolean>(false);
  const [verifying, setVerifying] = useState<boolean>(false);

  // Device Flow auth state
  const [oauthClientIdInput, setOauthClientIdInput] = useState<string>('');
  const [startingDeviceFlow, setStartingDeviceFlow] = useState<boolean>(false);
  const [deviceSession, setDeviceSession] = useState<ActiveDeviceSession | null>(null);
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(5);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollCancelledRef = useRef<boolean>(false);
  const clientIdSaveTimerRef = useRef<number | null>(null);
  const savedToastTimerRef = useRef<number | null>(null);
  const copiedCodeTimerRef = useRef<number | null>(null);

  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccess, setAuthSuccess] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  // Linear integration state
  const [linearSlugInput, setLinearSlugInput] = useState<string>('');
  const [linearApiKeyInput, setLinearApiKeyInput] = useState<string>('');
  const [showLinearKey, setShowLinearKey] = useState<boolean>(false);
  const [linearTeams, setLinearTeams] = useState<LinearTeam[]>([]);
  const [loadingLinearTeams, setLoadingLinearTeams] = useState<boolean>(false);
  const [linearError, setLinearError] = useState<string | null>(null);
  const [linearSuccess, setLinearSuccess] = useState<string | null>(null);
  const linearSaveTimerRef = useRef<number | null>(null);

  const [testUrl, setTestUrl] = useState<string>(
    'https://pr-1234.preview.example.com/settings/members'
  );

  const flashSaved = useCallback((label = 'Saved') => {
    setSavedToast(label);
    if (savedToastTimerRef.current !== null) {
      window.clearTimeout(savedToastTimerRef.current);
    }
    savedToastTimerRef.current = window.setTimeout(() => {
      savedToastTimerRef.current = null;
      setSavedToast((cur) => (cur === label ? null : cur));
    }, 2000);
  }, []);

  const persistPartial = useCallback(
    async (partial: Partial<ExtensionSettings>, label?: string): Promise<ExtensionSettings> => {
      const res = await sendRuntimeMessage({ type: 'SAVE_SETTINGS', settings: partial });
      if (res.ok && res.settings) {
        setSettings(res.settings);
        flashSaved(label);
        return res.settings;
      }
      // Fallback when opened outside active service worker context
      const saved = await saveSettingsDirect(partial);
      setSettings(saved);
      flashSaved(label);
      return saved;
    },
    [flashSaved]
  );

  const stopDevicePolling = useCallback(() => {
    pollCancelledRef.current = true;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await sendRuntimeMessage({ type: 'GET_SETTINGS' });
      if (res.ok && res.settings) {
        setSettings(res.settings);
        setTokenInput(res.settings.githubToken);
        setOauthClientIdInput(res.settings.githubOAuthClientId);
        setLinearSlugInput(res.settings.linearWorkspaceSlug);
        setLinearApiKeyInput(res.settings.linearApiKey);
        if (res.settings.githubToken && !res.settings.githubOAuthClientId) {
          setAuthTab('pat');
        }
      }
    })();

    return () => {
      stopDevicePolling();
      if (clientIdSaveTimerRef.current !== null) {
        window.clearTimeout(clientIdSaveTimerRef.current);
      }
      if (linearSaveTimerRef.current !== null) {
        window.clearTimeout(linearSaveTimerRef.current);
      }
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
      if (copiedCodeTimerRef.current !== null) {
        window.clearTimeout(copiedCodeTimerRef.current);
      }
    };
  }, [stopDevicePolling]);

  // ---- Section 1: GitHub Authentication (Device Flow + PAT) ----
  const handleOAuthClientIdChange = (nextVal: string) => {
    setOauthClientIdInput(nextVal);
    setSettings((prev) => ({ ...prev, githubOAuthClientId: nextVal }));
    if (authError) setAuthError(null);
    if (clientIdSaveTimerRef.current !== null) {
      window.clearTimeout(clientIdSaveTimerRef.current);
    }
    clientIdSaveTimerRef.current = window.setTimeout(() => {
      void persistPartial({ githubOAuthClientId: nextVal.trim() }, 'Client ID saved');
    }, 350);
  };

  const scheduleDevicePoll = useCallback(
    (session: ActiveDeviceSession, delaySec: number) => {
      if (pollCancelledRef.current) return;

      pollTimerRef.current = window.setTimeout(() => {
        void (async () => {
          if (pollCancelledRef.current) return;

          if (Date.now() >= session.expiresAt) {
            stopDevicePolling();
            setDeviceSession(null);
            setAuthError('Device code expired. Click "Sign in with GitHub" to try again.');
            return;
          }

          const res = await sendRuntimeMessage({
            type: 'POLL_DEVICE_FLOW',
            clientId: session.clientId,
            deviceCode: session.deviceCode,
          });

          if (pollCancelledRef.current) return;

          if (!res.ok) {
            stopDevicePolling();
            setDeviceSession(null);
            setAuthError(res.error);
            return;
          }

          if (res.status === 'authorized') {
            stopDevicePolling();
            setDeviceSession(null);
            if (res.settings) {
              setSettings(res.settings);
              setTokenInput(res.settings.githubToken);
            }
            const login = res.user?.login ?? res.settings?.githubUser?.login;
            setAuthSuccess(
              login ? `Signed in with GitHub as @${login}` : 'Signed in with GitHub'
            );
            flashSaved('GitHub connected');
            return;
          }

          if (res.status === 'pending') {
            scheduleDevicePoll(session, delaySec);
            return;
          }

          if (res.status === 'slow_down') {
            const nextSec =
              typeof res.interval === 'number' && res.interval > 0
                ? res.interval
                : delaySec + 5;
            setPollIntervalSec(nextSec);
            scheduleDevicePoll(session, nextSec);
            return;
          }

          if (res.status === 'expired') {
            stopDevicePolling();
            setDeviceSession(null);
            setAuthError(res.error ?? 'The device code expired. Please sign in again.');
            return;
          }

          if (res.status === 'denied') {
            stopDevicePolling();
            setDeviceSession(null);
            setAuthError(res.error ?? 'GitHub authorization was denied.');
            return;
          }

          stopDevicePolling();
          setDeviceSession(null);
          setAuthError('Unexpected response while polling GitHub Device Flow.');
        })();
      }, delaySec * 1000);
    },
    [flashSaved, stopDevicePolling]
  );

  const handleStartDeviceFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccess(null);
    stopDevicePolling();

    const trimmedClientId = oauthClientIdInput.trim();
    if (!trimmedClientId) {
      setAuthError('Enter your GitHub OAuth App Client ID first.');
      return;
    }

    if (clientIdSaveTimerRef.current !== null) {
      window.clearTimeout(clientIdSaveTimerRef.current);
      clientIdSaveTimerRef.current = null;
    }

    setStartingDeviceFlow(true);
    try {
      await persistPartial({ githubOAuthClientId: trimmedClientId }, 'Client ID saved');
      const res = await sendRuntimeMessage({
        type: 'START_DEVICE_FLOW',
        clientId: trimmedClientId,
      });

      if (!res.ok || !res.deviceCode || !res.userCode || !res.verificationUri) {
        setAuthError(res.ok ? 'GitHub Device Flow returned an incomplete response.' : res.error);
        return;
      }

      const interval = typeof res.interval === 'number' && res.interval > 0 ? res.interval : 5;
      const expiresIn = typeof res.expiresIn === 'number' && res.expiresIn > 0 ? res.expiresIn : 900;
      const session: ActiveDeviceSession = {
        clientId: trimmedClientId,
        deviceCode: res.deviceCode,
        userCode: res.userCode,
        verificationUri: res.verificationUri,
        expiresIn,
        interval,
        expiresAt: Date.now() + expiresIn * 1000,
      };

      setDeviceSession(session);
      setPollIntervalSec(interval);
      setCopiedCode(false);
      pollCancelledRef.current = false;
      scheduleDevicePoll(session, interval);
    } finally {
      setStartingDeviceFlow(false);
    }
  };

  const handleCancelDeviceFlow = () => {
    stopDevicePolling();
    setDeviceSession(null);
    setCopiedCode(false);
  };

  const handleCopyDeviceCode = async () => {
    if (!deviceSession) return;
    try {
      await navigator.clipboard.writeText(deviceSession.userCode);
      setCopiedCode(true);
      if (copiedCodeTimerRef.current !== null) {
        window.clearTimeout(copiedCodeTimerRef.current);
      }
      copiedCodeTimerRef.current = window.setTimeout(() => {
        copiedCodeTimerRef.current = null;
        setCopiedCode(false);
      }, 1800);
    } catch {
      // Fallback: user can still highlight-copy via user-select: all
    }
  };

  const handleVerifyAndSaveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccess(null);

    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setAuthError('Please paste a GitHub fine-grained Personal Access Token.');
      return;
    }

    setVerifying(true);
    try {
      const verifyRes = await sendRuntimeMessage({ type: 'VERIFY_TOKEN', token: trimmed });
      if (!verifyRes.ok || !verifyRes.user) {
        setAuthError(verifyRes.ok ? 'Could not verify token.' : verifyRes.error);
        return;
      }

      await persistPartial(
        { githubToken: trimmed, githubUser: verifyRes.user },
        'GitHub connected'
      );
      setAuthSuccess(`Verified and connected as @${verifyRes.user.login}`);
    } finally {
      setVerifying(false);
    }
  };

  const handleClearToken = async () => {
    stopDevicePolling();
    setDeviceSession(null);
    setAuthError(null);
    setAuthSuccess(null);
    setTokenInput('');

    await sendRuntimeMessage({
      type: 'SAVE_SETTINGS',
      settings: { githubToken: '', githubUser: undefined },
    });
    const cleaned = await saveSettingsDirect({ githubToken: '', githubUser: undefined });
    setSettings(cleaned);
    flashSaved('Disconnected');
  };

  // ---- Section 2: Linear Integration ----
  const handleLinearSlugChange = (val: string) => {
    setLinearSlugInput(val);
    setSettings((prev) => ({ ...prev, linearWorkspaceSlug: val }));
    if (linearSaveTimerRef.current !== null) {
      window.clearTimeout(linearSaveTimerRef.current);
    }
    linearSaveTimerRef.current = window.setTimeout(() => {
      void persistPartial({ linearWorkspaceSlug: val.trim() }, 'Linear slug saved');
    }, 350);
  };

  const handleLinearApiKeyChange = (val: string) => {
    setLinearApiKeyInput(val);
    setSettings((prev) => ({ ...prev, linearApiKey: val }));
    if (linearError) setLinearError(null);
    if (linearSaveTimerRef.current !== null) {
      window.clearTimeout(linearSaveTimerRef.current);
    }
    linearSaveTimerRef.current = window.setTimeout(() => {
      void persistPartial({ linearApiKey: val.trim() }, 'Linear key saved');
    }, 400);
  };

  const handleLoadLinearTeams = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinearError(null);
    setLinearSuccess(null);

    const trimmedKey = linearApiKeyInput.trim();
    if (!trimmedKey) {
      setLinearError('Paste a Linear Personal API key to load teams.');
      return;
    }

    if (linearSaveTimerRef.current !== null) {
      window.clearTimeout(linearSaveTimerRef.current);
      linearSaveTimerRef.current = null;
    }

    setLoadingLinearTeams(true);
    try {
      await persistPartial({ linearApiKey: trimmedKey }, 'Linear key saved');
      const res = await sendRuntimeMessage({ type: 'LIST_LINEAR_TEAMS', apiKey: trimmedKey });
      if (!res.ok) {
        setLinearError(res.error);
        return;
      }

      const teams = Array.isArray(res.teams) ? res.teams : [];
      setLinearTeams(teams);

      if (teams.length === 0) {
        setLinearError('No Linear teams found for this API key.');
        return;
      }

      const hasCurrentTeam = teams.some((t) => t.id === settings.linearTeamId);
      if (!hasCurrentTeam && teams[0]) {
        await persistPartial({ linearTeamId: teams[0].id }, 'Linear team selected');
      }
      setLinearSuccess(`Loaded ${teams.length} Linear ${teams.length === 1 ? 'team' : 'teams'}.`);
    } finally {
      setLoadingLinearTeams(false);
    }
  };

  // ---- Section 3: URL Rules ----
  const updateRule = (id: string, patch: Partial<UrlRule>) => {
    const nextRules = settings.urlRules.map((rule) =>
      rule.id === id ? { ...rule, ...patch } : rule
    );
    setSettings((prev) => ({ ...prev, urlRules: nextRules }));
    void persistPartial({ urlRules: nextRules }, 'Rules saved');
  };

  const handleAddRule = () => {
    const newRule: UrlRule = {
      id: `rule-${Date.now().toString(36)}`,
      name: 'Custom Preview Rule',
      enabled: true,
      pattern: 'https?://pr-(?<pr>\\d+)\\.preview\\.example\\.com',
      defaultOwner: '',
      defaultRepo: '',
    };
    const nextRules = [...settings.urlRules, newRule];
    setSettings((prev) => ({ ...prev, urlRules: nextRules }));
    void persistPartial({ urlRules: nextRules }, 'Rule added');
  };

  const handleDeleteRule = (id: string) => {
    const nextRules = settings.urlRules.filter((r) => r.id !== id);
    setSettings((prev) => ({ ...prev, urlRules: nextRules }));
    void persistPartial({ urlRules: nextRules }, 'Rule deleted');
  };

  const handleResetDefaultRules = () => {
    const defaults = DEFAULT_URL_RULES.map((r) => ({ ...r }));
    setSettings((prev) => ({ ...prev, urlRules: defaults }));
    void persistPartial({ urlRules: defaults }, 'Defaults restored');
  };

  // Live URL Regex Tester results
  const liveMatch = useMemo(() => {
    if (!testUrl.trim()) {
      return null;
    }
    const overall = matchUrlToPr(testUrl, settings.urlRules);
    const perRule = settings.urlRules.map((rule) => ({
      rule,
      result: testUrlRule(rule, testUrl),
    }));
    const matchedRule = overall.matchedRuleId
      ? settings.urlRules.find((r) => r.id === overall.matchedRuleId)
      : undefined;
    const missingOwnerRepoHit = perRule.find(
      ({ rule, result }) =>
        rule.enabled && !result.matched && result.error === 'Missing default owner/repo'
    );
    return { overall, perRule, matchedRule, missingOwnerRepoHit };
  }, [testUrl, settings.urlRules]);

  const linearTeamOptions = useMemo(() => {
    if (linearTeams.length > 0) {
      return linearTeams;
    }
    if (settings.linearTeamId) {
      return [{ id: settings.linearTeamId, key: 'SAVED', name: `Team (${settings.linearTeamId})` }];
    }
    return [];
  }, [linearTeams, settings.linearTeamId]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="options-page">
        {/* Floating Saved status pill */}
        <AnimatePresence>
          {savedToast && (
            <motion.div
              key="saved-status-pill"
              className="saved-pill"
              role="status"
              initial={{ opacity: 0, y: -8, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.96 }}
              transition={TOAST_SPRING}
            >
              <CheckCircle2 size={14} />
              <span>{savedToast}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header */}
        <header className="top-header">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <MapPin size={20} color="#ffffff" strokeWidth={2.5} />
            </div>
            <div>
              <h1 className="brand-title">Calque Settings</h1>
              <p className="brand-subtitle">
                Zero-backend DOM design review synced directly to GitHub Pull Requests.
              </p>
            </div>
          </div>
        </header>

        {/* Section 1: GitHub Authentication */}
        <section className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title-row">
                <span className="section-icon">
                  <KeyRound size={17} />
                </span>
                <span>GitHub Authentication</span>
              </h2>
              <p className="section-desc">
                Authenticate directly with the GitHub API from your browser — your token never
                leaves <span className="inline-code">chrome.storage.local</span>.
              </p>
            </div>
          </div>

          <div className="section-body">
            <AnimatePresence initial={false}>
              {settings.githubUser && (
                <motion.div
                  key="github-connected-box"
                  className="connected-box"
                  initial={{ opacity: 0, y: -6, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.985 }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                >
                  <div className="connected-user">
                    <img
                      src={settings.githubUser.avatarUrl}
                      alt={settings.githubUser.login}
                      className="connected-avatar"
                    />
                    <div>
                      <div className="connected-name">
                        @{settings.githubUser.login}
                        {settings.githubUser.name ? ` (${settings.githubUser.name})` : ''}
                      </div>
                      <div className="connected-meta">Connected to GitHub API</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => void handleClearToken()}
                  >
                    <Trash2 size={13} />
                    <span>Disconnect</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Auth method toggle */}
            <div className="auth-tabs" role="tablist" aria-label="GitHub authentication method">
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'device'}
                className={`auth-tab ${authTab === 'device' ? 'active' : ''}`}
                onClick={() => {
                  setAuthTab('device');
                  setAuthError(null);
                }}
              >
                {authTab === 'device' && (
                  <motion.span
                    layoutId="options-auth-tab"
                    className="auth-tab-pill"
                    style={{ borderRadius: 8 }}
                    transition={TAB_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span className="auth-tab-content">
                  <LogIn size={14} />
                  <span>GitHub Device Flow</span>
                  <span className="rec-badge">Recommended · zero PAT</span>
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'pat'}
                className={`auth-tab ${authTab === 'pat' ? 'active' : ''}`}
                onClick={() => {
                  setAuthTab('pat');
                  setAuthError(null);
                }}
              >
                {authTab === 'pat' && (
                  <motion.span
                    layoutId="options-auth-tab"
                    className="auth-tab-pill"
                    style={{ borderRadius: 8 }}
                    transition={TAB_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span className="auth-tab-content">
                  <KeyRound size={14} />
                  <span>Personal Access Token (PAT)</span>
                </span>
              </button>
            </div>

            <AnimatePresence mode="wait" initial={false}>
              {authTab === 'device' ? (
                <motion.div
                  key="auth-panel-device"
                  className="auth-panel"
                  initial={{ opacity: 0, y: 6, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                >
                  <form onSubmit={(e) => void handleStartDeviceFlow(e)}>
                    <label htmlFor="github-oauth-client-id" className="field-label">
                      GitHub OAuth App Client ID
                    </label>
                    <div className="input-group">
                      <div className="input-wrap">
                        <input
                          id="github-oauth-client-id"
                          type="text"
                          className="text-input mono"
                          placeholder="Ov23li..."
                          value={oauthClientIdInput}
                          onChange={(e) => handleOAuthClientIdChange(e.target.value)}
                          autoComplete="off"
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={
                          startingDeviceFlow ||
                          !oauthClientIdInput.trim() ||
                          Boolean(deviceSession)
                        }
                      >
                        {startingDeviceFlow ? (
                          <>
                            <RefreshCw size={14} className="spin" />
                            <span>Starting...</span>
                          </>
                        ) : (
                          <>
                            <LogIn size={14} />
                            <span>Sign in with GitHub</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>

                  <AnimatePresence initial={false}>
                    {deviceSession && (
                      <motion.div
                        key={deviceSession.deviceCode}
                        className="device-code-card"
                        role="region"
                        aria-label="GitHub Device Flow code"
                        initial={{ opacity: 0, y: 8, scale: 0.985, filter: 'blur(2px)' }}
                        animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                        exit={{ opacity: 0, y: -6, scale: 0.985, filter: 'blur(2px)' }}
                        transition={{ duration: 0.22, ease: EASE_OUT }}
                      >
                        <div style={{ fontSize: 13, color: '#f4f5f8', fontWeight: 600 }}>
                          Enter this code on GitHub to authorize Calque:
                        </div>

                        <div className="device-code-row">
                          <span className="device-code-value" data-testid="device-user-code">
                            {deviceSession.userCode}
                          </span>
                          <div className="device-actions">
                            <button
                              type="button"
                              className={`btn btn-secondary btn-sm btn-copy ${copiedCode ? 'copied' : ''}`}
                              onClick={() => void handleCopyDeviceCode()}
                            >
                              <AnimatePresence mode="popLayout" initial={false}>
                                {copiedCode ? (
                                  <motion.span
                                    key="code-copied"
                                    className="btn-morph-content"
                                    style={{ minWidth: 78 }}
                                    initial={{ opacity: 0, scale: 0.88 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.88 }}
                                    transition={{ duration: 0.13, ease: EASE_OUT }}
                                  >
                                    <Check size={13} />
                                    <span>Copied!</span>
                                  </motion.span>
                                ) : (
                                  <motion.span
                                    key="code-copy"
                                    className="btn-morph-content"
                                    style={{ minWidth: 78 }}
                                    initial={{ opacity: 0, scale: 0.88 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.88 }}
                                    transition={{ duration: 0.13, ease: EASE_OUT }}
                                  >
                                    <Copy size={13} />
                                    <span>Copy</span>
                                  </motion.span>
                                )}
                              </AnimatePresence>
                            </button>
                            <a
                              href={deviceSession.verificationUri}
                              target="_blank"
                              rel="noreferrer"
                              className="btn btn-primary btn-sm"
                              style={{ textDecoration: 'none' }}
                            >
                              <span>Open GitHub</span>
                              <ExternalLink size={13} />
                            </a>
                          </div>
                        </div>

                        <div className="device-polling-status">
                          <span className="device-polling-left">
                            <RefreshCw size={13} className="spin" color="#fa520f" />
                            <span>
                              Waiting for authorization at{' '}
                              <span className="inline-code">{deviceSession.verificationUri}</span>{' '}
                              (polling every {pollIntervalSec}s)
                            </span>
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={handleCancelDeviceFlow}
                          >
                            <X size={13} />
                            <span>Cancel</span>
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <details className="collapsible-note">
                    <summary>
                      <HelpCircle size={14} color="#fa520f" />
                      <span>One-time setup (20s) — how to get a free Client ID</span>
                    </summary>
                    <p>
                      One-time setup (20s): create a free GitHub OAuth App at{' '}
                      <a
                        href="https://github.com/settings/developers"
                        target="_blank"
                        rel="noreferrer"
                      >
                        github.com/settings/developers
                      </a>
                      , check <strong>Enable Device Flow</strong>, and paste the Client ID here — no
                      Client Secret needed. Designers on your team can all reuse the same Client ID.
                    </p>
                  </details>
                </motion.div>
              ) : (
                <motion.div
                  key="auth-panel-pat"
                  className="auth-panel"
                  initial={{ opacity: 0, y: 6, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                >
                  <div className="helper-box">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        color: '#f4f5f8',
                        fontWeight: 600,
                      }}
                    >
                      <ShieldCheck size={15} color="#22c55e" />
                      <span>Minimal permission scope</span>
                    </div>
                    <p>
                      Create a Fine-grained Personal Access Token granting only{' '}
                      <span className="inline-code">Pull requests: Read and write</span> on the
                      repositories you review. No admin access, no repository code write permission
                      required.
                    </p>
                    <div>
                      <a
                        href="https://github.com/settings/personal-access-tokens/new"
                        target="_blank"
                        rel="noreferrer"
                      >
                        <span>Generate Fine-grained PAT on GitHub</span>
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  </div>

                  <form onSubmit={(e) => void handleVerifyAndSaveToken(e)}>
                    <label htmlFor="github-pat-input" className="field-label">
                      Fine-grained Personal Access Token
                    </label>
                    <div className="input-group">
                      <div className="input-wrap">
                        <input
                          id="github-pat-input"
                          type={showToken ? 'text' : 'password'}
                          className="text-input mono with-icon-right"
                          placeholder="github_pat_..."
                          value={tokenInput}
                          onChange={(e) => {
                            setTokenInput(e.target.value);
                            if (authError) setAuthError(null);
                          }}
                          autoComplete="off"
                        />
                        <button
                          type="button"
                          className="icon-toggle-btn"
                          onClick={() => setShowToken((prev) => !prev)}
                          aria-label={showToken ? 'Hide token' : 'Show token'}
                          title={showToken ? 'Hide token' : 'Show token'}
                        >
                          {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>

                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={verifying || !tokenInput.trim()}
                      >
                        {verifying ? (
                          <>
                            <RefreshCw size={14} className="spin" />
                            <span>Verifying...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={14} />
                            <span>Verify &amp; Save</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence initial={false}>
              {authError && (
                <motion.div
                  key="auth-error"
                  className="alert alert-error"
                  role="alert"
                  initial={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                >
                  <AlertCircle size={15} style={{ flexShrink: 0 }} />
                  <span>{authError}</span>
                </motion.div>
              )}
              {authSuccess && (
                <motion.div
                  key="auth-success"
                  className="alert alert-success"
                  role="status"
                  initial={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                >
                  <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                  <span>{authSuccess}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>

        {/* Section 2: Linear Integration */}
        <section className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title-row">
                <span className="section-icon">
                  <Layers size={17} />
                </span>
                <span>Linear Integration</span>
              </h2>
              <p className="section-desc">
                Turn any out-of-scope pin into a Linear issue — zero-config via pre-filled URL, or
                1-click in the background with a Personal API key.
              </p>
            </div>
          </div>

          <div className="section-body">
            <div className="field-grid-2">
              <div>
                <label htmlFor="linear-slug-input" className="field-label">
                  Linear Workspace Slug (optional)
                </label>
                <input
                  id="linear-slug-input"
                  type="text"
                  className="text-input mono"
                  placeholder="e.g. mistral-ai"
                  value={linearSlugInput}
                  onChange={(e) => handleLinearSlugChange(e.target.value)}
                  autoComplete="off"
                />
                <div className="field-hint">
                  Used for zero-config <span className="inline-code">linear.app/&lt;slug&gt;/new</span>{' '}
                  pre-filled issue links when no API key is set.
                </div>
              </div>

              <div>
                <label htmlFor="linear-team-select" className="field-label">
                  Default Linear Team (1-click creation)
                </label>
                <select
                  id="linear-team-select"
                  className="select-input"
                  value={settings.linearTeamId}
                  disabled={linearTeamOptions.length === 0}
                  onChange={(e) =>
                    void persistPartial({ linearTeamId: e.target.value }, 'Linear team saved')
                  }
                  aria-label="Default Linear team"
                >
                  {linearTeamOptions.length === 0 ? (
                    <option value="">Load teams with API key below...</option>
                  ) : (
                    linearTeamOptions.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.key} — {team.name}
                      </option>
                    ))
                  )}
                </select>
                <div className="field-hint">
                  Selected team receives 1-click issues and links them back to the pin
                  automatically.
                </div>
              </div>
            </div>

            <form onSubmit={(e) => void handleLoadLinearTeams(e)}>
              <label htmlFor="linear-apikey-input" className="field-label">
                Linear Personal API Key (optional)
              </label>
              <div className="input-group">
                <div className="input-wrap">
                  <input
                    id="linear-apikey-input"
                    type={showLinearKey ? 'text' : 'password'}
                    className="text-input mono with-icon-right"
                    placeholder="lin_api_..."
                    value={linearApiKeyInput}
                    onChange={(e) => handleLinearApiKeyChange(e.target.value)}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="icon-toggle-btn"
                    onClick={() => setShowLinearKey((prev) => !prev)}
                    aria-label={showLinearKey ? 'Hide Linear API key' : 'Show Linear API key'}
                    title={showLinearKey ? 'Hide Linear API key' : 'Show Linear API key'}
                  >
                    {showLinearKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                <button
                  type="submit"
                  className="btn btn-secondary"
                  disabled={loadingLinearTeams || !linearApiKeyInput.trim()}
                >
                  {loadingLinearTeams ? (
                    <>
                      <RefreshCw size={14} className="spin" />
                      <span>Loading...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw size={14} />
                      <span>Load Teams</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            <AnimatePresence initial={false}>
              {linearError && (
                <motion.div
                  key="linear-error"
                  className="alert alert-error"
                  role="alert"
                  initial={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                >
                  <AlertCircle size={15} style={{ flexShrink: 0 }} />
                  <span>{linearError}</span>
                </motion.div>
              )}
              {linearSuccess && (
                <motion.div
                  key="linear-success"
                  className="alert alert-success"
                  role="status"
                  initial={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -4, filter: 'blur(2px)' }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                >
                  <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                  <span>{linearSuccess}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>

        {/* Section 3: Preview URL -> PR Mapping Rules */}
        <section className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title-row">
                <span className="section-icon">
                  <Link2 size={17} />
                </span>
                <span>Preview URL → PR Mapping Rules</span>
              </h2>
              <p className="section-desc">
                Rules run top-to-bottom. Capture PR numbers via{' '}
                <span className="inline-code">{'(?<pr>\\d+)'}</span> and optionally{' '}
                <span className="inline-code">{'(?<owner>[^/]+)'}</span> /{' '}
                <span className="inline-code">{'(?<repo>[^/]+)'}</span>.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleResetDefaultRules}
              >
                <RotateCcw size={13} />
                <span>Reset Defaults</span>
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleAddRule}>
                <Plus size={14} />
                <span>Add Rule</span>
              </button>
            </div>
          </div>

          <div className="section-body">
            {/* Live URL Regex Tester */}
            <div className="tester-box">
              <div className="tester-title">
                <FlaskConical size={15} color="#fa520f" />
                <span>Live URL Regex Tester</span>
              </div>
              <input
                type="text"
                className="text-input mono"
                placeholder="Paste any preview deployment URL to test against your rules..."
                value={testUrl}
                onChange={(e) => setTestUrl(e.target.value)}
                aria-label="Test preview URL"
              />
              {liveMatch && (
                <>
                  {liveMatch.overall.pr ? (
                    <div className="tester-result match">
                      <div>
                        <strong>Matched rule:</strong>{' '}
                        {liveMatch.matchedRule?.name ?? liveMatch.overall.matchedRuleId}
                      </div>
                      <span className="pr-chip">
                        {liveMatch.overall.pr.owner}/{liveMatch.overall.pr.repo}#
                        {liveMatch.overall.pr.prNumber}
                      </span>
                    </div>
                  ) : liveMatch.missingOwnerRepoHit ? (
                    <div className="alert alert-warning">
                      <AlertCircle size={15} style={{ flexShrink: 0 }} />
                      <span>
                        Rule <strong>{liveMatch.missingOwnerRepoHit.rule.name}</strong> captured a
                        PR number, but needs a <strong>Default Owner</strong> and{' '}
                        <strong>Default Repo</strong> below.
                      </span>
                    </div>
                  ) : (
                    <div className="tester-result nomatch">
                      <span>No enabled rule matched this URL.</span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Editable Rules List */}
            <div className="rules-list">
              <AnimatePresence mode="popLayout" initial={false}>
                {settings.urlRules.map((rule) => {
                  const validation = testUrlRule(rule, testUrl || 'https://example.com');
                  const isMatched = liveMatch?.overall.matchedRuleId === rule.id;

                  return (
                    <motion.div
                      key={rule.id}
                      layout
                      initial={{ opacity: 0, y: 8, scale: 0.99 }}
                      animate={{ opacity: rule.enabled ? 1 : 0.62, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97 }}
                      transition={{
                        layout: RULE_LAYOUT_SPRING,
                        duration: 0.2,
                        ease: EASE_OUT,
                      }}
                      style={{ borderRadius: 10 }}
                      className={`rule-card ${rule.enabled ? '' : 'disabled'} ${isMatched ? 'matched' : ''}`}
                    >
                      <div className="rule-top">
                        <div className="rule-top-left">
                          <button
                            type="button"
                            role="switch"
                            className="switch"
                            aria-checked={rule.enabled}
                            aria-label={`Toggle rule ${rule.name}`}
                            onClick={() => updateRule(rule.id, { enabled: !rule.enabled })}
                          />
                          <input
                            type="text"
                            className="text-input"
                            value={rule.name}
                            onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                            placeholder="Rule name"
                            aria-label="Rule name"
                          />
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteRule(rule.id)}
                          aria-label={`Delete rule ${rule.name}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      <div className="rule-grid">
                        <div>
                          <label className="field-label">Regex Pattern</label>
                          <input
                            type="text"
                            className="text-input mono"
                            value={rule.pattern}
                            onChange={(e) => updateRule(rule.id, { pattern: e.target.value })}
                            placeholder="https?://pr-(?<pr>\d+)\.preview\.example\.com"
                          />
                        </div>
                        <div>
                          <label className="field-label">Default Owner</label>
                          <input
                            type="text"
                            className="text-input mono"
                            value={rule.defaultOwner}
                            onChange={(e) => updateRule(rule.id, { defaultOwner: e.target.value })}
                            placeholder="e.g. acme"
                          />
                        </div>
                        <div>
                          <label className="field-label">Default Repo</label>
                          <input
                            type="text"
                            className="text-input mono"
                            value={rule.defaultRepo}
                            onChange={(e) => updateRule(rule.id, { defaultRepo: e.target.value })}
                            placeholder="e.g. web-app"
                          />
                        </div>
                      </div>

                      {!validation.valid && validation.error && (
                        <div className="alert alert-error">
                          <AlertCircle size={14} style={{ flexShrink: 0 }} />
                          <span>Invalid regex: {validation.error}</span>
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* Section 4: Sync & Behavior */}
        <section className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title-row">
                <span className="section-icon">
                  <Sliders size={17} />
                </span>
                <span>Sync &amp; Behavior</span>
              </h2>
              <p className="section-desc">
                Configure ETag-cached GitHub polling, IDE deep links, sound notifications, and Demo
                mode defaults.
              </p>
            </div>
          </div>

          <div className="section-body">
            <div className="setting-row">
              <div>
                <div className="setting-title">Polling Interval</div>
                <div className="setting-desc">
                  Uses conditional <span className="inline-code">If-None-Match</span> ETag requests
                  so unchanged polls cost 0 GitHub rate limit.
                </div>
              </div>
              <div style={{ width: 200 }}>
                <select
                  className="select-input"
                  value={settings.pollIntervalMs}
                  onChange={(e) => {
                    const val = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(val)) {
                      void persistPartial({ pollIntervalMs: val }, 'Sync interval updated');
                    }
                  }}
                  aria-label="Polling interval"
                >
                  {POLL_INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Preferred IDE</div>
                <div className="setting-desc">
                  URL scheme used when clicking React{' '}
                  <span className="inline-code">_debugSource</span>{' '}
                  <span className="inline-code">file:line</span> links in pins and the inspector.
                </div>
              </div>
              <div className="segmented" role="group" aria-label="Preferred IDE">
                {IDE_OPTIONS.map((opt) => {
                  const isActive = settings.ideScheme === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={isActive ? 'active' : ''}
                      aria-pressed={isActive}
                      onClick={() =>
                        void persistPartial({ ideScheme: opt.value }, `IDE set to ${opt.label}`)
                      }
                    >
                      {isActive && (
                        <motion.span
                          layoutId="options-ide-pill"
                          className="segmented-pill"
                          style={{ borderRadius: 6 }}
                          transition={PILL_SPRING}
                          aria-hidden="true"
                        />
                      )}
                      <span className="segmented-label">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div
                  className="setting-title"
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Volume2 size={14} color="#fa520f" />
                  <span>Sound Notifications</span>
                </div>
                <div className="setting-desc">
                  Play a subtle chime when incoming collaborator pins or replies sync to this tab.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={settings.soundNotifications}
                aria-label="Toggle sound notifications"
                onClick={() =>
                  void persistPartial(
                    { soundNotifications: !settings.soundNotifications },
                    settings.soundNotifications ? 'Sound muted' : 'Sound enabled'
                  )
                }
              />
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Auto-activate Overlay</div>
                <div className="setting-desc">
                  Automatically mount the floating Calque toolbar whenever a page URL matches a PR
                  rule.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={settings.autoActivate}
                aria-label="Toggle auto-activate overlay"
                onClick={() =>
                  void persistPartial({ autoActivate: !settings.autoActivate }, 'Preference saved')
                }
              />
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Demo Mode Default Persona</div>
                <div className="setting-desc">
                  Identity used when posting annotations or replies in local Demo Sandbox mode.
                </div>
              </div>
              <div className="segmented" role="group" aria-label="Demo mode default persona">
                {PERSONAS.map((persona) => {
                  const isActive = settings.demoPersona === persona;
                  return (
                    <button
                      key={persona}
                      type="button"
                      className={isActive ? 'active' : ''}
                      aria-pressed={isActive}
                      onClick={() =>
                        void persistPartial({ demoPersona: persona }, 'Persona saved')
                      }
                    >
                      {isActive && (
                        <motion.span
                          layoutId="options-persona-pill"
                          className="segmented-pill"
                          style={{ borderRadius: 6 }}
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
          </div>
        </section>

        {/* Section 5: Keyboard Shortcuts Reference */}
        <section className="section-card">
          <div className="section-header">
            <div>
              <h2 className="section-title-row">
                <span className="section-icon">
                  <Keyboard size={17} />
                </span>
                <span>Keyboard Shortcuts</span>
              </h2>
              <p className="section-desc">
                Available whenever the Calque overlay is active (ignored while typing inside form
                inputs).
              </p>
            </div>
          </div>

          <div className="section-body">
            <div className="shortcuts-grid">
              {KEYBOARD_SHORTCUTS.map((item) => (
                <div key={item.key} className="shortcut-item">
                  <span className="shortcut-label">{item.label}</span>
                  <kbd className="kbd">{item.key}</kbd>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </MotionConfig>
  );
}
