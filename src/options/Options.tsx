import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  HelpCircle,
  Info,
  Keyboard,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { getAiOriginPattern } from '../background/ai-client';
import { AiProviderIcon, GitHubIcon, LinearIcon } from '../shared/BrandIcons';
import { saveSettings as saveSettingsDirect } from '../shared/storage';
import type {
  AiProvider,
  DeviceFlowStartResult,
  ExtensionSettings,
  GithubAuthCheckState,
  GithubUser,
  IdeScheme,
  LinearTeam,
  ReviewSubmissionMode,
  RuntimeMessage,
  UrlRule,
} from '../shared/types';
import {
  AI_PROVIDER_PRESETS,
  CALQUE_OAUTH_REDIRECT_URI,
  DEFAULT_GITHUB_OAUTH_CLIENT_ID,
  DEFAULT_GITHUB_OAUTH_EXCHANGE_URL,
  DEFAULT_SETTINGS,
  DEFAULT_URL_RULES,
} from '../shared/types';
import { matchUrlToPr, testUrlRule } from '../shared/url-matcher';

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const PILL_SPRING = { type: 'spring', duration: 0.26, bounce: 0.08 } as const;
const TOAST_SPRING = { type: 'spring', duration: 0.28, bounce: 0.1 } as const;
const RULE_LAYOUT_SPRING = { type: 'spring', duration: 0.28, bounce: 0.06 } as const;
const PERSONAS = ['Designer', 'Developer'] as const;

const APP_VERSION = typeof __PINPR_VERSION__ !== 'undefined' ? __PINPR_VERSION__ : '0.2.0';

type SectionId = 'github' | 'preview-urls' | 'linear' | 'ai' | 'behavior' | 'shortcuts';

const NAV_SECTIONS: ReadonlyArray<{
  id: SectionId;
  label: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}> = [
  { id: 'github', label: 'GitHub', Icon: GitHubIcon },
  { id: 'preview-urls', label: 'Preview URLs', Icon: Link2 },
  { id: 'linear', label: 'Linear', Icon: LinearIcon },
  { id: 'ai', label: 'AI', Icon: Sparkles },
  { id: 'behavior', label: 'Behavior', Icon: Sliders },
  { id: 'shortcuts', label: 'Shortcuts', Icon: Keyboard },
];

const AI_PROVIDERS: readonly AiProvider[] = ['mistral', 'anthropic', 'openai', 'custom'];

interface RuntimeOkResponse {
  ok: true;
  settings?: ExtensionSettings;
  user?: GithubUser;
  authState?: GithubAuthCheckState;
  deviceCode?: string;
  userCode?: string;
  verificationUri?: string;
  expiresIn?: number;
  interval?: number;
  status?: 'authorized' | 'pending' | 'slow_down' | 'expired' | 'denied';
  error?: string;
  teams?: LinearTeam[];
  model?: string;
  latencyMs?: number;
}

interface RuntimeErrResponse {
  ok: false;
  error: string;
  status?: number;
}

type BackgroundResponse = RuntimeOkResponse | RuntimeErrResponse;

type AuthTab = 'oauth' | 'pat';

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

const REVIEW_MODE_OPTIONS: ReadonlyArray<{ label: string; value: ReviewSubmissionMode }> = [
  { label: 'Review batch', value: 'batch' },
  { label: 'Post immediately', value: 'instant' },
];

const KEYBOARD_SHORTCUTS = [
  { key: 'C', label: 'Toggle Pin mode (drag for area pin)' },
  { key: 'A', label: 'Toggle Draw mode (shapes, arrows, freehand)' },
  { key: 'Alt+F', label: 'Freeze dropdowns & hover states' },
  { key: 'S', label: 'Toggle Slow-Motion (Shift+S cycles 0.5× / 0.25× / 0.1×)' },
  { key: 'R', label: 'Record motion & frame drops' },
  { key: 'I', label: 'Toggle Design Inspector (Alt for distances)' },
  { key: 'D', label: 'Toggle PR Impact / Diff Lens' },
  { key: 'B', label: 'Open PR Inbox drawer' },
  { key: 'H', label: 'Toggle pins visibility' },
  { key: 'Esc', label: 'Cancel active tool / close popover' },
] as const;

function inferInitialAuthTab(s: ExtensionSettings): AuthTab {
  const savedToken = s.githubToken.trim();
  if (savedToken && (/^(?:github_pat_|ghp_)/.test(savedToken) || !s.githubOAuthClientId)) {
    return 'pat';
  }
  return 'oauth';
}

export interface OptionsProps {
  /** Pre-loaded settings from chrome.storage.local so the first frame paints with zero layout shift. */
  initialSettings?: ExtensionSettings;
}

export function Options({ initialSettings }: OptionsProps = {}): React.ReactElement {
  const boot = initialSettings ?? DEFAULT_SETTINGS;
  const [settings, setSettings] = useState<ExtensionSettings>(boot);
  const [activeSection, setActiveSection] = useState<SectionId>('github');
  const [authTab, setAuthTab] = useState<AuthTab>(() => inferInitialAuthTab(boot));

  // PAT auth state
  const [tokenInput, setTokenInput] = useState<string>(boot.githubToken);
  const [showToken, setShowToken] = useState<boolean>(false);
  const [verifying, setVerifying] = useState<boolean>(false);

  // GitHub OAuth (1-click Web OAuth + Device Flow fallback) state
  const [oauthClientIdInput, setOauthClientIdInput] = useState<string>(
    boot.githubOAuthClientId || DEFAULT_GITHUB_OAUTH_CLIENT_ID
  );
  const [oauthExchangeUrlInput, setOauthExchangeUrlInput] = useState<string>(
    boot.githubOAuthExchangeUrl ?? DEFAULT_GITHUB_OAUTH_EXCHANGE_URL
  );
  const [signingInWebOAuth, setSigningInWebOAuth] = useState<boolean>(false);
  const [copiedRedirectUri, setCopiedRedirectUri] = useState<boolean>(false);
  const [startingDeviceFlow, setStartingDeviceFlow] = useState<boolean>(false);
  const [deviceSession, setDeviceSession] = useState<ActiveDeviceSession | null>(null);
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(5);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollCancelledRef = useRef<boolean>(false);
  const clientIdSaveTimerRef = useRef<number | null>(null);
  const exchangeUrlSaveTimerRef = useRef<number | null>(null);
  const savedToastTimerRef = useRef<number | null>(null);
  const copiedCodeTimerRef = useRef<number | null>(null);
  const copiedRedirectTimerRef = useRef<number | null>(null);

  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccess, setAuthSuccess] = useState<string | null>(null);
  const [authCheckState, setAuthCheckState] = useState<
    'idle' | 'checking' | 'valid' | 'expired' | 'error'
  >(() => (boot.githubToken.trim() || boot.githubUser ? 'checking' : 'idle'));
  const [authCheckError, setAuthCheckError] = useState<string | null>(null);
  const authCheckGenRef = useRef<number>(0);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  // Linear integration state
  const [linearSlugInput, setLinearSlugInput] = useState<string>(boot.linearWorkspaceSlug);
  const [linearApiKeyInput, setLinearApiKeyInput] = useState<string>(boot.linearApiKey);
  const [showLinearKey, setShowLinearKey] = useState<boolean>(false);
  const [linearTeams, setLinearTeams] = useState<LinearTeam[]>([]);
  const [loadingLinearTeams, setLoadingLinearTeams] = useState<boolean>(false);
  const [linearError, setLinearError] = useState<string | null>(null);
  const [linearSuccess, setLinearSuccess] = useState<string | null>(null);
  const linearSaveTimerRef = useRef<number | null>(null);

  // Optional BYOK AI state
  const [aiApiKeyInput, setAiApiKeyInput] = useState<string>(boot.aiApiKey);
  const [aiModelInput, setAiModelInput] = useState<string>(boot.aiModel);
  const [customAiModelMode, setCustomAiModelMode] = useState<boolean>(() => {
    const preset = AI_PROVIDER_PRESETS[boot.aiProvider];
    if (preset.modelSuggestions.length === 0) return true;
    const trimmed = boot.aiModel.trim();
    return trimmed.length > 0 && !preset.modelSuggestions.some((m) => m.id === trimmed);
  });
  const [aiBaseUrlInput, setAiBaseUrlInput] = useState<string>(boot.aiBaseUrl);
  const aiModelInputRef = useRef<HTMLInputElement | null>(null);
  const [showAiKey, setShowAiKey] = useState<boolean>(false);
  const [testingAi, setTestingAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuccess, setAiSuccess] = useState<string | null>(null);
  const aiSaveTimerRef = useRef<number | null>(null);
  const aiTestGenRef = useRef<number>(0);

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

  const runAuthCheck = useCallback(async () => {
    const gen = ++authCheckGenRef.current;
    setAuthCheckState('checking');
    setAuthCheckError(null);
    const res = await sendRuntimeMessage({ type: 'CHECK_AUTH_STATUS' });
    if (authCheckGenRef.current !== gen) return;
    if (!res.ok) {
      setAuthCheckState('error');
      setAuthCheckError(res.error);
      return;
    }
    if (res.authState === 'valid') {
      if (res.settings) {
        setSettings(res.settings);
      } else if (res.user) {
        setSettings((prev) => ({ ...prev, githubUser: res.user }));
      }
      setAuthCheckState('valid');
      setAuthCheckError(null);
    } else if (res.authState === 'expired') {
      setAuthCheckState('expired');
      setAuthCheckError(res.error ?? 'Bad credentials');
    } else if (res.authState === 'disconnected') {
      setAuthCheckState('idle');
      setAuthCheckError(null);
    } else {
      setAuthCheckState('error');
      setAuthCheckError(res.error ?? 'Could not verify GitHub session');
    }
  }, []);

  const hasInitialSettingsRef = useRef<boolean>(Boolean(initialSettings));
  const initialShouldCheckAuthRef = useRef<boolean>(
    Boolean(boot.githubToken.trim() || boot.githubUser)
  );

  useEffect(() => {
    void (async () => {
      if (hasInitialSettingsRef.current) {
        if (initialShouldCheckAuthRef.current) {
          void runAuthCheck();
        }
        return;
      }

      const res = await sendRuntimeMessage({ type: 'GET_SETTINGS' });
      if (res.ok && res.settings) {
        setSettings(res.settings);
        setTokenInput(res.settings.githubToken);
        setOauthClientIdInput(res.settings.githubOAuthClientId);
        setOauthExchangeUrlInput(res.settings.githubOAuthExchangeUrl ?? '');
        setLinearSlugInput(res.settings.linearWorkspaceSlug);
        setLinearApiKeyInput(res.settings.linearApiKey);
        setAiApiKeyInput(res.settings.aiApiKey);
        setAiModelInput(res.settings.aiModel);
        const loadedAiPreset = AI_PROVIDER_PRESETS[res.settings.aiProvider];
        const loadedModel = res.settings.aiModel.trim();
        setCustomAiModelMode(
          loadedAiPreset.modelSuggestions.length === 0 ||
            (loadedModel.length > 0 &&
              !loadedAiPreset.modelSuggestions.some((m) => m.id === loadedModel))
        );
        setAiBaseUrlInput(res.settings.aiBaseUrl);
        setAuthTab(inferInitialAuthTab(res.settings));
        if (res.settings.githubToken.trim() || res.settings.githubUser) {
          void runAuthCheck();
        }
      }
    })();

    return () => {
      authCheckGenRef.current += 1;
      stopDevicePolling();
      if (clientIdSaveTimerRef.current !== null) {
        window.clearTimeout(clientIdSaveTimerRef.current);
      }
      if (exchangeUrlSaveTimerRef.current !== null) {
        window.clearTimeout(exchangeUrlSaveTimerRef.current);
      }
      if (linearSaveTimerRef.current !== null) {
        window.clearTimeout(linearSaveTimerRef.current);
      }
      if (aiSaveTimerRef.current !== null) {
        window.clearTimeout(aiSaveTimerRef.current);
      }
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
      if (copiedCodeTimerRef.current !== null) {
        window.clearTimeout(copiedCodeTimerRef.current);
      }
      if (copiedRedirectTimerRef.current !== null) {
        window.clearTimeout(copiedRedirectTimerRef.current);
      }
    };
  }, [runAuthCheck, stopDevicePolling]);

  // Scroll-spy for sidebar navigation
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;

    const elements = NAV_SECTIONS.map((sec) => document.getElementById(`section-${sec.id}`)).filter(
      (el): el is HTMLElement => el !== null
    );
    if (elements.length === 0) return;

    const visible = new Set<SectionId>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id.replace(/^section-/, '') as SectionId;
          if (entry.isIntersecting) {
            visible.add(id);
          } else {
            visible.delete(id);
          }
        }
        const firstVisible = NAV_SECTIONS.find((sec) => visible.has(sec.id));
        if (firstVisible) {
          setActiveSection(firstVisible.id);
        }
      },
      { rootMargin: '-12% 0px -65% 0px', threshold: 0 }
    );

    for (const el of elements) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, []);

  const handleJumpToSection = (id: SectionId) => {
    setActiveSection(id);
    const el = document.getElementById(`section-${id}`);
    if (!el) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  // ---- Section 1: GitHub Authentication (Web OAuth, Device Flow fallback & PAT) ----
  const handleOAuthClientIdChange = (nextVal: string) => {
    setOauthClientIdInput(nextVal);
    setSettings((prev) => ({ ...prev, githubOAuthClientId: nextVal }));
    if (authError) setAuthError(null);
    if (clientIdSaveTimerRef.current !== null) {
      window.clearTimeout(clientIdSaveTimerRef.current);
    }
    clientIdSaveTimerRef.current = window.setTimeout(() => {
      clientIdSaveTimerRef.current = null;
      void persistPartial({ githubOAuthClientId: nextVal.trim() }, 'Client ID saved').then(
        (saved) => {
          setOauthClientIdInput(saved.githubOAuthClientId);
        }
      );
    }, 350);
  };

  const handleOAuthExchangeUrlChange = (nextVal: string) => {
    setOauthExchangeUrlInput(nextVal);
    setSettings((prev) => ({ ...prev, githubOAuthExchangeUrl: nextVal }));
    if (authError) setAuthError(null);
    if (exchangeUrlSaveTimerRef.current !== null) {
      window.clearTimeout(exchangeUrlSaveTimerRef.current);
    }
    exchangeUrlSaveTimerRef.current = window.setTimeout(() => {
      exchangeUrlSaveTimerRef.current = null;
      void persistPartial({ githubOAuthExchangeUrl: nextVal.trim() }, 'Worker URL saved');
    }, 350);
  };

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(CALQUE_OAUTH_REDIRECT_URI);
      setCopiedRedirectUri(true);
      if (copiedRedirectTimerRef.current !== null) {
        window.clearTimeout(copiedRedirectTimerRef.current);
      }
      copiedRedirectTimerRef.current = window.setTimeout(() => {
        copiedRedirectTimerRef.current = null;
        setCopiedRedirectUri(false);
      }, 1800);
    } catch {
      // Fallback: read-only input can be selected and copied manually.
    }
  };

  const handleStartWebOAuth = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setAuthError(null);
    setAuthSuccess(null);
    stopDevicePolling();
    setDeviceSession(null);

    const trimmedClientId = oauthClientIdInput.trim() || DEFAULT_GITHUB_OAUTH_CLIENT_ID;
    const trimmedExchangeUrl = oauthExchangeUrlInput.trim();

    if (clientIdSaveTimerRef.current !== null) {
      window.clearTimeout(clientIdSaveTimerRef.current);
      clientIdSaveTimerRef.current = null;
    }
    if (exchangeUrlSaveTimerRef.current !== null) {
      window.clearTimeout(exchangeUrlSaveTimerRef.current);
      exchangeUrlSaveTimerRef.current = null;
    }

    setSigningInWebOAuth(true);
    try {
      await persistPartial({
        githubOAuthClientId: trimmedClientId,
        githubOAuthExchangeUrl: trimmedExchangeUrl,
      });
      const res = await sendRuntimeMessage({
        type: 'START_WEB_OAUTH_FLOW',
        clientId: trimmedClientId,
        exchangeUrl: trimmedExchangeUrl,
      });

      if (!res.ok) {
        setAuthError(res.error);
        return;
      }

      if (res.settings) {
        setSettings(res.settings);
        setTokenInput(res.settings.githubToken);
      }
      authCheckGenRef.current += 1;
      setAuthCheckState('valid');
      setAuthCheckError(null);
      const login = res.user?.login ?? res.settings?.githubUser?.login;
      setAuthSuccess(login ? `Signed in with GitHub as @${login}` : 'Signed in with GitHub');
      flashSaved('GitHub connected');
    } finally {
      setSigningInWebOAuth(false);
    }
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
            authCheckGenRef.current += 1;
            setAuthCheckState('valid');
            setAuthCheckError(null);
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

  const handleStartDeviceFlow = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setAuthError(null);
    setAuthSuccess(null);
    stopDevicePolling();

    const trimmedClientId =
      oauthClientIdInput.trim() || settings.githubOAuthClientId.trim() || DEFAULT_GITHUB_OAUTH_CLIENT_ID;

    if (clientIdSaveTimerRef.current !== null) {
      window.clearTimeout(clientIdSaveTimerRef.current);
      clientIdSaveTimerRef.current = null;
    }

    setStartingDeviceFlow(true);
    try {
      await persistPartial({ githubOAuthClientId: trimmedClientId });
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

      // Auto-copy code and open GitHub's device page so signing in is a single paste.
      try {
        await navigator.clipboard.writeText(session.userCode);
        setCopiedCode(true);
        if (copiedCodeTimerRef.current !== null) {
          window.clearTimeout(copiedCodeTimerRef.current);
        }
        copiedCodeTimerRef.current = window.setTimeout(() => {
          copiedCodeTimerRef.current = null;
          setCopiedCode(false);
        }, 4000);
      } catch {
        // Clipboard permission unavailable; user can click Copy.
      }

      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        void chrome.tabs.create({ url: session.verificationUri, active: true });
      }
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
      authCheckGenRef.current += 1;
      setAuthCheckState('valid');
      setAuthCheckError(null);
      setAuthSuccess(`Verified and connected as @${verifyRes.user.login}`);
    } finally {
      setVerifying(false);
    }
  };

  const handleClearToken = async () => {
    stopDevicePolling();
    setDeviceSession(null);
    authCheckGenRef.current += 1;
    setAuthCheckState('idle');
    setAuthCheckError(null);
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

  // ---- Section 2: URL Rules ----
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

  const handleForgetLearnedRepo = async (hostTemplate: string) => {
    const res = await sendRuntimeMessage({
      type: 'FORGET_LEARNED_REPO',
      hostTemplate,
    });
    if (res.ok && res.settings) {
      setSettings(res.settings);
      flashSaved('Host forgotten');
      return;
    }
    const nextMap = { ...(settings.learnedRepoMap ?? {}) };
    delete nextMap[hostTemplate];
    const saved = await saveSettingsDirect({ learnedRepoMap: nextMap });
    setSettings(saved);
    flashSaved('Host forgotten');
  };

  // ---- Section 3: Linear Integration ----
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

  // Live URL Regex Tester results
  const liveMatch = useMemo(() => {
    if (!testUrl.trim()) {
      return null;
    }
    const overall = matchUrlToPr(
      testUrl,
      settings.urlRules,
      undefined,
      settings.learnedRepoMap
    );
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
  }, [testUrl, settings.urlRules, settings.learnedRepoMap]);

  const learnedHostEntries = useMemo(
    () =>
      Object.entries(settings.learnedRepoMap ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    [settings.learnedRepoMap]
  );

  const urlRulesOrderKey = useMemo(
    () => settings.urlRules.map((rule) => rule.id).join(','),
    [settings.urlRules]
  );

  const learnedHostsOrderKey = useMemo(
    () => learnedHostEntries.map(([host]) => host).join(','),
    [learnedHostEntries]
  );

  const isGithubConnected = Boolean(settings.githubUser || settings.githubToken.trim());
  const hasWebOAuth = Boolean(oauthExchangeUrlInput.trim());

  const linearTeamOptions = useMemo(() => {
    if (linearTeams.length > 0) {
      return linearTeams;
    }
    if (settings.linearTeamId) {
      return [{ id: settings.linearTeamId, key: 'SAVED', name: `Team (${settings.linearTeamId})` }];
    }
    return [];
  }, [linearTeams, settings.linearTeamId]);

  // ---- Section 4: Optional BYOK AI ----
  const aiPreset = AI_PROVIDER_PRESETS[settings.aiProvider];
  const isAiConfigured = Boolean(settings.aiApiKey.trim());
  const hasUnsavedAiBaseUrl =
    settings.aiProvider === 'custom' &&
    isAiConfigured &&
    aiBaseUrlInput.trim() !== settings.aiBaseUrl.trim();

  const clearPendingAiSave = () => {
    if (aiSaveTimerRef.current !== null) {
      window.clearTimeout(aiSaveTimerRef.current);
      aiSaveTimerRef.current = null;
    }
  };

  const handleAiProviderChange = (provider: AiProvider) => {
    if (testingAi || provider === settings.aiProvider) return;
    aiTestGenRef.current += 1;
    clearPendingAiSave();
    setAiError(null);
    setAiSuccess(null);
    const nextPreset = AI_PROVIDER_PRESETS[provider];
    const nextModel = nextPreset.defaultModel;
    setAiModelInput(nextModel);
    setCustomAiModelMode(nextPreset.modelSuggestions.length === 0);
    // Clear the previous provider's key and pause AI until the new provider is tested,
    // preventing credentials from one provider from ever being sent to another.
    setAiApiKeyInput('');
    void persistPartial(
      { aiProvider: provider, aiModel: nextModel, aiApiKey: '', aiEnabled: false },
      `${nextPreset.label} selected — enter a key to connect`
    );
  };

  const handleAiModelChange = (nextModel: string) => {
    setAiModelInput(nextModel);
    setAiError(null);
    setAiSuccess(null);
    clearPendingAiSave();
    aiSaveTimerRef.current = window.setTimeout(() => {
      aiSaveTimerRef.current = null;
      void persistPartial({ aiModel: nextModel.trim() }, 'AI model saved');
    }, 350);
  };

  const handleAiBaseUrlChange = (nextUrl: string) => {
    // Do not auto-save custom base URL while an API key is configured — persist only after
    // Test & Save requests host permission and verifies the new endpoint, so an existing key
    // is never sent to a newly typed host unexpectedly.
    setAiBaseUrlInput(nextUrl);
    setAiError(null);
    setAiSuccess(null);
  };

  const handleTestAndSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    clearPendingAiSave();
    setAiError(null);
    setAiSuccess(null);

    const providerAtStart = settings.aiProvider;
    const presetAtStart = AI_PROVIDER_PRESETS[providerAtStart];

    const trimmedKey = aiApiKeyInput.trim();
    if (!trimmedKey) {
      setAiError('Please enter an API key first.');
      return;
    }

    const trimmedModel = aiModelInput.trim() || presetAtStart.defaultModel;
    if (!trimmedModel) {
      setAiError('Please enter a model ID.');
      return;
    }

    const trimmedBaseUrl = aiBaseUrlInput.trim();
    let originPattern: string;
    try {
      originPattern = getAiOriginPattern(providerAtStart, trimmedBaseUrl);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'Invalid custom base URL.');
      return;
    }

    const gen = ++aiTestGenRef.current;
    setTestingAi(true);
    try {
      // Request minimal MV3 optional host permission for the selected provider origin.
      if (typeof chrome !== 'undefined' && chrome.permissions?.request) {
        const granted = await chrome.permissions.request({ origins: [originPattern] });
        if (aiTestGenRef.current !== gen) return;
        if (!granted) {
          setAiError(
            `Browser permission for ${originPattern} was declined. Calque needs host access to contact ${presetAtStart.label}.`
          );
          return;
        }
      }

      const verifyRes = await sendRuntimeMessage({
        type: 'VERIFY_AI_CONFIG',
        provider: providerAtStart,
        apiKey: trimmedKey,
        model: trimmedModel,
        ...(providerAtStart === 'custom' ? { baseUrl: trimmedBaseUrl } : {}),
      });
      if (aiTestGenRef.current !== gen) return;

      if (!verifyRes.ok) {
        setAiError(verifyRes.error);
        return;
      }

      const saved = await persistPartial(
        {
          aiEnabled: true,
          aiProvider: providerAtStart,
          aiApiKey: trimmedKey,
          aiModel: trimmedModel,
          ...(providerAtStart === 'custom' ? { aiBaseUrl: trimmedBaseUrl } : {}),
        },
        'AI connected'
      );
      if (aiTestGenRef.current !== gen) return;
      setAiApiKeyInput(saved.aiApiKey);
      setAiModelInput(saved.aiModel);
      setAiBaseUrlInput(saved.aiBaseUrl);
      const latencyLabel =
        typeof verifyRes.latencyMs === 'number' ? ` (${verifyRes.latencyMs}ms)` : '';
      setAiSuccess(
        `Connected to ${presetAtStart.label} · ${verifyRes.model ?? trimmedModel}${latencyLabel}`
      );
    } catch (err: unknown) {
      if (aiTestGenRef.current !== gen) return;
      setAiError(err instanceof Error ? err.message : 'Failed to test AI configuration.');
    } finally {
      if (aiTestGenRef.current === gen) {
        setTestingAi(false);
      }
    }
  };

  const handleRemoveAiKey = async () => {
    if (testingAi) return;
    aiTestGenRef.current += 1;
    clearPendingAiSave();
    setAiError(null);
    setAiSuccess(null);
    setAiApiKeyInput('');
    await persistPartial({ aiApiKey: '', aiEnabled: false }, 'AI key removed');
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="settings-shell">
        {/* Floating Saved status pill */}
        <AnimatePresence>
          {savedToast && (
            <motion.div
              key="saved-status-pill"
              className="saved-pill"
              role="status"
              initial={{ opacity: 0, y: -8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.96 }}
              transition={TOAST_SPRING}
            >
              <span className="saved-pill-icon" aria-hidden="true">
                <CheckCircle2 size={14} />
              </span>
              <span>{savedToast}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Left Sidebar */}
        <aside className="settings-sidebar" aria-label="Settings navigation">
          <div className="sidebar-brand">
            <img
              className="brand-logo"
              src="icons/icon-128.png"
              width={26}
              height={26}
              alt=""
              aria-hidden="true"
            />
            <div className="brand-text">
              <span className="brand-name">Calque</span>
              <span className="brand-sub">Settings</span>
            </div>
          </div>

          <div className="sidebar-group-label">Configuration</div>
          <nav className="sidebar-nav" role="navigation" aria-label="Settings sections">
            {NAV_SECTIONS.map(({ id, label, Icon }) => {
              const isActive = activeSection === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'location' : undefined}
                  onClick={() => handleJumpToSection(id)}
                >
                  <Icon size={15} strokeWidth={1.9} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="sidebar-footer">
            <div className="sidebar-status">
              <span
                className={`status-dot ${
                  authCheckState === 'expired'
                    ? 'expired'
                    : authCheckState === 'error'
                      ? 'warning'
                      : authCheckState === 'checking'
                        ? 'checking'
                        : authCheckState === 'valid'
                          ? 'connected'
                          : ''
                }`}
                aria-hidden="true"
              />
              <span className="sidebar-status-label">
                {authCheckState === 'expired'
                  ? 'Session expired'
                  : settings.githubUser
                    ? `@${settings.githubUser.login}`
                    : 'Not connected'}
              </span>
            </div>
            <span className="sidebar-version">v{APP_VERSION}</span>
          </div>
        </aside>

        {/* Right Main Content */}
        <main className="settings-main">
          <div className="settings-container">
            <header className="page-header">
              <h1 className="page-title">Settings</h1>
              <p className="page-subtitle">
                Zero-backend DOM design review synced directly to GitHub Pull Requests.
              </p>
            </header>

            {/* Section 1: GitHub Authentication */}
            <section id="section-github" className="settings-section">
              <div className="settings-section-head">
                <div className="settings-section-heading">
                  <h2 className="settings-section-title">
                    <GitHubIcon size={15} />
                    <span>GitHub</span>
                  </h2>
                  <p className="settings-section-desc">
                    Authenticate directly with the GitHub API from your browser. Credentials never
                    leave <span className="inline-code">chrome.storage.local</span>.
                  </p>
                </div>
              </div>

              <div className="settings-group">
                <AnimatePresence initial={false}>
                  {settings.githubUser && (
                    <motion.div
                      key="github-connected-row"
                      className="settings-row"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: EASE_OUT }}
                    >
                      <div className="connected-user">
                        <img
                          src={settings.githubUser.avatarUrl}
                          alt={settings.githubUser.login}
                          className="connected-avatar"
                        />
                        <div>
                          <div className="connected-name">
                            <span>@{settings.githubUser.login}</span>
                            {settings.githubUser.name && (
                              <span className="connected-fullname">{settings.githubUser.name}</span>
                            )}
                          </div>
                          {authCheckState === 'expired' ? (
                            <div className="connected-meta expired">
                              <span className="status-dot expired" aria-hidden="true" />
                              <span>
                                Session expired ({authCheckError ?? 'Bad credentials'}) —
                                re-authenticate below
                              </span>
                            </div>
                          ) : authCheckState === 'error' ? (
                            <div className="connected-meta warning">
                              <span className="status-dot warning" aria-hidden="true" />
                              <span>
                                Could not verify session
                                {authCheckError ? ` (${authCheckError})` : ''}
                              </span>
                            </div>
                          ) : authCheckState === 'checking' ? (
                            <div className="connected-meta checking">
                              <span className="status-dot checking" aria-hidden="true" />
                              <span>Verifying GitHub session…</span>
                            </div>
                          ) : (
                            <div className="connected-meta">
                              <span className="status-dot connected" aria-hidden="true" />
                              <span>Connected to GitHub API</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="connected-actions">
                        {authCheckState === 'error' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void runAuthCheck()}
                          >
                            <RefreshCw size={12} />
                            <span>Retry</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void handleClearToken()}
                        >
                          <Trash2 size={13} />
                          <span>Disconnect</span>
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Authentication method</div>
                    <div className="settings-row-desc">
                      Use GitHub OAuth for zero-PAT onboarding or paste a fine-grained token.
                    </div>
                  </div>
                  <div className="settings-row-control">
                    <div
                      className="segmented"
                      role="tablist"
                      aria-label="GitHub authentication method"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authTab === 'oauth'}
                        className={authTab === 'oauth' ? 'active' : ''}
                        onClick={() => {
                          setAuthTab('oauth');
                          setAuthError(null);
                        }}
                      >
                        {authTab === 'oauth' && (
                          <motion.span
                            layoutId="options-auth-tab"
                            layoutDependency={authTab}
                            className="segmented-pill"
                            style={{ borderRadius: 6 }}
                            transition={PILL_SPRING}
                            aria-hidden="true"
                          />
                        )}
                        <span className="segmented-label">
                          <GitHubIcon size={12.5} />
                          <span>GitHub OAuth</span>
                          <span className="rec-badge">Recommended</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={authTab === 'pat'}
                        className={authTab === 'pat' ? 'active' : ''}
                        onClick={() => {
                          setAuthTab('pat');
                          setAuthError(null);
                        }}
                      >
                        {authTab === 'pat' && (
                          <motion.span
                            layoutId="options-auth-tab"
                            layoutDependency={authTab}
                            className="segmented-pill"
                            style={{ borderRadius: 6 }}
                            transition={PILL_SPRING}
                            aria-hidden="true"
                          />
                        )}
                        <span className="segmented-label">
                          <span>PAT</span>
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="settings-block">
                  <AnimatePresence mode="wait" initial={false}>
                    {authTab === 'oauth' ? (
                      <motion.div
                        key="auth-panel-oauth"
                        className="auth-panel"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <div className="device-signin-row">
                          <div className="settings-row-info">
                            <div className="settings-row-title">Sign in with GitHub</div>
                            <div className="settings-row-desc">
                              {hasWebOAuth ? (
                                <>
                                  Opens GitHub in a 1-click OAuth popup via{' '}
                                  <span className="inline-code">chrome.identity</span> — no codes or
                                  tokens to paste.
                                </>
                              ) : (
                                <>
                                  Copies an 8-character code and opens{' '}
                                  <span className="inline-code">github.com/login/device</span> —
                                  just paste and authorize. Configure an OAuth Exchange Worker URL
                                  below for 1-click redirect sign-in.
                                </>
                              )}
                            </div>
                          </div>
                          {hasWebOAuth ? (
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={signingInWebOAuth}
                              onClick={() => void handleStartWebOAuth()}
                            >
                              {signingInWebOAuth ? (
                                <>
                                  <RefreshCw size={13} className="spin" />
                                  <span>Signing in...</span>
                                </>
                              ) : (
                                <>
                                  <GitHubIcon size={14} />
                                  <span>
                                    {settings.githubUser ? 'Re-authenticate' : 'Sign in with GitHub'}
                                  </span>
                                </>
                              )}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={startingDeviceFlow || Boolean(deviceSession)}
                              onClick={() => void handleStartDeviceFlow()}
                            >
                              {startingDeviceFlow ? (
                                <>
                                  <RefreshCw size={13} className="spin" />
                                  <span>Starting...</span>
                                </>
                              ) : (
                                <>
                                  <GitHubIcon size={14} />
                                  <span>
                                    {settings.githubUser ? 'Re-authenticate' : 'Sign in with GitHub'}
                                  </span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        <AnimatePresence initial={false}>
                          {deviceSession && (
                            <motion.div
                              key={deviceSession.deviceCode}
                              className="device-code-card"
                              role="region"
                              aria-label="GitHub Device Flow code"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.18, ease: EASE_OUT }}
                            >
                              <div className="device-code-heading">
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
                                          style={{ minWidth: 68 }}
                                          initial={{ opacity: 0, scale: 0.9 }}
                                          animate={{ opacity: 1, scale: 1 }}
                                          exit={{ opacity: 0, scale: 0.9 }}
                                          transition={{ duration: 0.12, ease: EASE_OUT }}
                                        >
                                          <Check size={13} />
                                          <span>Copied</span>
                                        </motion.span>
                                      ) : (
                                        <motion.span
                                          key="code-copy"
                                          className="btn-morph-content"
                                          style={{ minWidth: 68 }}
                                          initial={{ opacity: 0, scale: 0.9 }}
                                          animate={{ opacity: 1, scale: 1 }}
                                          exit={{ opacity: 0, scale: 0.9 }}
                                          transition={{ duration: 0.12, ease: EASE_OUT }}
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
                                  >
                                    <GitHubIcon size={12.5} />
                                    <span>Open GitHub</span>
                                    <ExternalLink size={12} />
                                  </a>
                                </div>
                              </div>

                              <div className="device-polling-status">
                                <span className="device-polling-left">
                                  <RefreshCw size={13} className="spin" />
                                  <span>
                                    Waiting for authorization at{' '}
                                    <span className="inline-code">
                                      {deviceSession.verificationUri}
                                    </span>{' '}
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
                            <HelpCircle size={13} />
                            <span>
                              Advanced — 1-click redirect worker &amp; custom OAuth Client ID
                            </span>
                          </summary>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <div>
                              <label htmlFor="github-oauth-redirect-uri" className="field-label">
                                Redirect URI
                              </label>
                              <div className="input-group">
                                <div className="input-wrap">
                                  <input
                                    id="github-oauth-redirect-uri"
                                    type="text"
                                    className="text-input mono"
                                    value={CALQUE_OAUTH_REDIRECT_URI}
                                    readOnly
                                    onFocus={(e) => e.currentTarget.select()}
                                    aria-label="GitHub OAuth Redirect URI"
                                  />
                                </div>
                                <button
                                  type="button"
                                  className={`btn btn-secondary btn-sm btn-copy ${copiedRedirectUri ? 'copied' : ''}`}
                                  onClick={() => void handleCopyRedirectUri()}
                                >
                                  <AnimatePresence mode="popLayout" initial={false}>
                                    {copiedRedirectUri ? (
                                      <motion.span
                                        key="redirect-copied"
                                        className="btn-morph-content"
                                        style={{ minWidth: 68 }}
                                        initial={{ opacity: 0, scale: 0.9 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.9 }}
                                        transition={{ duration: 0.12, ease: EASE_OUT }}
                                      >
                                        <Check size={13} />
                                        <span>Copied</span>
                                      </motion.span>
                                    ) : (
                                      <motion.span
                                        key="redirect-copy"
                                        className="btn-morph-content"
                                        style={{ minWidth: 68 }}
                                        initial={{ opacity: 0, scale: 0.9 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.9 }}
                                        transition={{ duration: 0.12, ease: EASE_OUT }}
                                      >
                                        <Copy size={13} />
                                        <span>Copy</span>
                                      </motion.span>
                                    )}
                                  </AnimatePresence>
                                </button>
                              </div>
                              <div className="field-hint">
                                Deterministic callback URL for your GitHub OAuth App settings.
                              </div>
                            </div>

                            <div>
                              <label htmlFor="github-oauth-exchange-url" className="field-label">
                                OAuth Exchange Worker URL (optional)
                              </label>
                              <div className="input-group">
                                <div className="input-wrap">
                                  <input
                                    id="github-oauth-exchange-url"
                                    type="url"
                                    className="text-input mono"
                                    placeholder="https://calque-oauth-exchange.<you>.workers.dev"
                                    value={oauthExchangeUrlInput}
                                    onChange={(e) => handleOAuthExchangeUrlChange(e.target.value)}
                                    autoComplete="off"
                                    aria-label="OAuth Exchange Worker URL"
                                  />
                                </div>
                              </div>
                              <div className="field-hint">
                                Stateless code-to-token worker from{' '}
                                <span className="inline-code">workers/oauth-exchange/</span>. When
                                set, Sign in with GitHub uses 1-click{' '}
                                <span className="inline-code">chrome.identity</span> redirect
                                instead of Device Flow.
                              </div>
                            </div>

                            <div>
                              <label htmlFor="github-oauth-client-id" className="field-label">
                                Custom GitHub App / OAuth Client ID
                                {settings.managedKeys?.includes('githubOAuthClientId') && (
                                  <span
                                    className="rec-badge"
                                    style={{ marginLeft: 8 }}
                                    title="Configured automatically by your organization via Chrome managed storage"
                                  >
                                    Org policy
                                  </span>
                                )}
                              </label>
                              <div className="input-group">
                                <div className="input-wrap">
                                  <input
                                    id="github-oauth-client-id"
                                    type="text"
                                    className="text-input mono"
                                    placeholder={DEFAULT_GITHUB_OAUTH_CLIENT_ID}
                                    value={oauthClientIdInput}
                                    onChange={(e) => handleOAuthClientIdChange(e.target.value)}
                                    autoComplete="off"
                                    aria-label="Custom GitHub App or OAuth Client ID"
                                  />
                                </div>
                                {oauthClientIdInput.trim() !== DEFAULT_GITHUB_OAUTH_CLIENT_ID &&
                                  !settings.managedKeys?.includes('githubOAuthClientId') && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => {
                                        handleOAuthClientIdChange('');
                                      }}
                                    >
                                      <RotateCcw size={12} />
                                      <span>Reset default</span>
                                    </button>
                                  )}
                              </div>
                              <div className="field-hint">
                                {settings.managedKeys?.includes('githubOAuthClientId')
                                  ? 'Pre-configured by your organization via Chrome managed policy. Clear or type a custom Client ID to override locally.'
                                  : 'Calque ships with its built-in OAuth Client ID. Override it (or push via Chrome managed policy) if your organization hosts its own GitHub App.'}
                              </div>
                            </div>
                          </div>
                        </details>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="auth-panel-pat"
                        className="auth-panel"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <div className="helper-box">
                          <div className="helper-title">
                            <ShieldCheck size={14} style={{ color: 'var(--success-dot)' }} />
                            <span>Minimal permission scope</span>
                          </div>
                          <p>
                            Create a Fine-grained Personal Access Token granting only{' '}
                            <span className="inline-code">Pull requests: Read and write</span> on
                            the repositories you review. No admin access or code write permission
                            required.
                          </p>
                          <div>
                            <a
                              href="https://github.com/settings/personal-access-tokens/new"
                              target="_blank"
                              rel="noreferrer"
                            >
                              <GitHubIcon size={12.5} />
                              <span>Generate Fine-grained PAT on GitHub</span>
                              <ExternalLink size={12} />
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
                                {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                              </button>
                            </div>

                            <button
                              type="submit"
                              className="btn btn-primary"
                              disabled={verifying || !tokenInput.trim()}
                            >
                              {verifying ? (
                                <>
                                  <RefreshCw size={13} className="spin" />
                                  <span>Verifying...</span>
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 size={13} />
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
                    {!authError && authCheckState === 'expired' && (
                      <motion.div
                        key="auth-expired"
                        className="alert alert-error"
                        role="alert"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <AlertCircle size={14} style={{ flexShrink: 0 }} />
                        <span>
                          Your stored GitHub token was rejected by GitHub (
                          {authCheckError ?? 'Bad credentials'}). Click{' '}
                          <strong>Re-authenticate</strong> or paste a new PAT to resume syncing.
                        </span>
                      </motion.div>
                    )}
                    {authError && (
                      <motion.div
                        key="auth-error"
                        className="alert alert-error"
                        role="alert"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <AlertCircle size={14} style={{ flexShrink: 0 }} />
                        <span>{authError}</span>
                      </motion.div>
                    )}
                    {authSuccess && (
                      <motion.div
                        key="auth-success"
                        className="alert alert-success"
                        role="status"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
                        <span>{authSuccess}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </section>

            {/* Section 2: Preview URLs */}
            <section id="section-preview-urls" className="settings-section">
              <div className="settings-section-head">
                <div className="settings-section-heading">
                  <h2 className="settings-section-title">Preview URLs</h2>
                  <p className="settings-section-desc">
                    Rules evaluate top-to-bottom. Capture PR numbers via{' '}
                    <span className="inline-code">{'(?<pr>\\d+)'}</span> and optionally{' '}
                    <span className="inline-code">{'(?<owner>[^/]+)'}</span> /{' '}
                    <span className="inline-code">{'(?<repo>[^/]+)'}</span>.
                  </p>
                </div>
                <div className="settings-section-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleResetDefaultRules}
                  >
                    <RotateCcw size={12} />
                    <span>Reset defaults</span>
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleAddRule}>
                    <Plus size={13} />
                    <span>Add rule</span>
                  </button>
                </div>
              </div>

              <div className="settings-group">
                {/* Live URL Regex Tester */}
                <div className="settings-block subtle">
                  <div className="tester-header">
                    <FlaskConical size={13} />
                    <span>Live URL regex tester</span>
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
                          <span>
                            {liveMatch.overall.source === 'learned' ? (
                              <>
                                Matched via <strong>learned host cache</strong>
                              </>
                            ) : (
                              <>
                                Matched rule:{' '}
                                <strong>
                                  {liveMatch.matchedRule?.name ?? liveMatch.overall.matchedRuleId}
                                </strong>
                              </>
                            )}
                          </span>
                          <span className="pr-chip">
                            {liveMatch.overall.pr.owner}/{liveMatch.overall.pr.repo}#
                            {liveMatch.overall.pr.prNumber}
                          </span>
                        </div>
                      ) : liveMatch.overall.pendingDiscovery || liveMatch.missingOwnerRepoHit ? (
                        <div className="alert alert-info">
                          <Info size={14} style={{ flexShrink: 0 }} />
                          <span>
                            {(() => {
                              const prNum =
                                liveMatch.overall.pendingDiscovery?.prNumber ??
                                liveMatch.missingOwnerRepoHit?.result.capturedPrNumber;
                              const capturedLabel =
                                prNum !== undefined ? `Captured PR #${prNum}` : 'Captured a PR number';
                              return isGithubConnected ? (
                                <>
                                  <strong>{capturedLabel}</strong> — Calque will auto-discover the
                                  repository from your GitHub PRs on first visit and cache this
                                  preview host locally. (Or set a Default Owner &amp; Repo below to
                                  override.)
                                </>
                              ) : (
                                <>
                                  <strong>{capturedLabel}</strong> — connect GitHub above to
                                  auto-discover repositories automatically, or set a Default Owner
                                  &amp; Repo below.
                                </>
                              );
                            })()}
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
                  {settings.urlRules.length === 0 ? (
                    <div className="rules-empty">
                      No preview URL rules configured. Click &ldquo;Add rule&rdquo; to create one.
                    </div>
                  ) : (
                    <AnimatePresence mode="popLayout" initial={false}>
                      {settings.urlRules.map((rule) => {
                        const validation = testUrlRule(rule, testUrl || 'https://example.com');
                        const isMatched = liveMatch?.overall.matchedRuleId === rule.id;

                        return (
                          <motion.div
                            key={rule.id}
                            layout="position"
                            layoutDependency={urlRulesOrderKey}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: rule.enabled ? 1 : 0.6, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{
                              layout: RULE_LAYOUT_SPRING,
                              duration: 0.18,
                              ease: EASE_OUT,
                            }}
                            className={`rule-row ${isMatched ? 'matched' : ''}`}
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
                                {isMatched && <span className="rule-matched-badge">Matched</span>}
                              </div>
                              <button
                                type="button"
                                className="btn btn-danger btn-icon"
                                onClick={() => handleDeleteRule(rule.id)}
                                aria-label={`Delete rule ${rule.name}`}
                                title={`Delete rule ${rule.name}`}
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
                                  onChange={(e) =>
                                    updateRule(rule.id, { defaultOwner: e.target.value })
                                  }
                                  placeholder="e.g. acme"
                                />
                              </div>
                              <div>
                                <label className="field-label">Default Repo</label>
                                <input
                                  type="text"
                                  className="text-input mono"
                                  value={rule.defaultRepo}
                                  onChange={(e) =>
                                    updateRule(rule.id, { defaultRepo: e.target.value })
                                  }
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
                  )}
                </div>

                {/* Learned Preview Hosts Cache */}
                {learnedHostEntries.length > 0 && (
                  <div className="settings-block subtle">
                    <div className="learned-hosts-head">
                      <div className="learned-hosts-title">
                        <span>Learned preview hosts</span>
                        <span className="learned-hosts-count">{learnedHostEntries.length}</span>
                      </div>
                    </div>
                    <div className="learned-hosts-desc">
                      Cached locally after auto-discovery or manual linking. Future PRs on these
                      hosts resolve instantly.
                    </div>
                    <div className="learned-hosts-list">
                      <AnimatePresence initial={false}>
                        {learnedHostEntries.map(([hostTemplate, entry]) => (
                          <motion.div
                            key={hostTemplate}
                            layout="position"
                            layoutDependency={learnedHostsOrderKey}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16, ease: EASE_OUT }}
                            className="learned-host-row"
                          >
                            <div className="learned-host-main">
                              <span className="learned-host-template" title={hostTemplate}>
                                {hostTemplate}
                              </span>
                              <span className="learned-host-arrow" aria-hidden="true">
                                <ArrowRight size={12} />
                              </span>
                              <span className="learned-repo-badge">
                                {entry.owner}/{entry.repo}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-quiet-forget"
                              onClick={() => void handleForgetLearnedRepo(hostTemplate)}
                              aria-label={`Forget learned host ${hostTemplate}`}
                              title={`Forget ${hostTemplate}`}
                            >
                              <Trash2 size={12} />
                              <span>Forget</span>
                            </button>
                          </motion.div>
                        ))}
                      </AnimatePresence>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Section 3: Linear Integration */}
            <section id="section-linear" className="settings-section">
              <div className="settings-section-head">
                <div className="settings-section-heading">
                  <h2 className="settings-section-title">
                    <LinearIcon size={15} />
                    <span>Linear</span>
                  </h2>
                  <p className="settings-section-desc">
                    Turn any out-of-scope pin into a Linear issue — zero-config via pre-filled URL,
                    or 1-click in the background with a Personal API key.
                  </p>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <label htmlFor="linear-slug-input" className="settings-row-title">
                      Workspace slug
                    </label>
                    <div className="settings-row-desc">
                      Used for <span className="inline-code">linear.app/&lt;slug&gt;/new</span>{' '}
                      pre-filled links when no API key is set.
                    </div>
                  </div>
                  <div className="settings-row-control" style={{ width: 220 }}>
                    <input
                      id="linear-slug-input"
                      type="text"
                      className="text-input mono"
                      placeholder="e.g. acme"
                      value={linearSlugInput}
                      onChange={(e) => handleLinearSlugChange(e.target.value)}
                      autoComplete="off"
                    />
                  </div>
                </div>

                <div className="settings-block">
                  <form onSubmit={(e) => void handleLoadLinearTeams(e)}>
                    <label htmlFor="linear-apikey-input" className="field-label">
                      Personal API key (optional)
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
                          {showLinearKey ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>

                      <button
                        type="submit"
                        className="btn btn-secondary"
                        disabled={loadingLinearTeams || !linearApiKeyInput.trim()}
                      >
                        <RefreshCw size={13} className={loadingLinearTeams ? 'spin' : undefined} />
                        <span>{loadingLinearTeams ? 'Loading...' : 'Load Teams'}</span>
                      </button>
                    </div>
                    <div className="field-hint">
                      Stored locally only. Enables 1-click issue creation and automatic pin backlinks.
                    </div>
                  </form>

                  <AnimatePresence initial={false}>
                    {linearError && (
                      <motion.div
                        key="linear-error"
                        className="alert alert-error"
                        role="alert"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <AlertCircle size={14} style={{ flexShrink: 0 }} />
                        <span>{linearError}</span>
                      </motion.div>
                    )}
                    {linearSuccess && (
                      <motion.div
                        key="linear-success"
                        className="alert alert-success"
                        role="status"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
                        <span>{linearSuccess}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <label htmlFor="linear-team-select" className="settings-row-title">
                      Default team
                    </label>
                    <div className="settings-row-desc">
                      Receives 1-click issues and links them back to the pin automatically.
                    </div>
                  </div>
                  <div className="settings-row-control" style={{ width: 220 }}>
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
                        <option value="">Load teams above...</option>
                      ) : (
                        linearTeamOptions.map((team) => (
                          <option key={team.id} value={team.id}>
                            {team.key} — {team.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 4: Optional BYOK AI */}
            <section id="section-ai" className="settings-section">
              <div className="settings-section-head">
                <div className="settings-section-heading">
                  <h2 className="settings-section-title">AI (Optional · BYOK)</h2>
                  <p className="settings-section-desc">
                    Bring your own API key to unlock explicit, click-only AI helpers: polish draft
                    pins, generate a PR Review Guide in Diff Lens, and draft batch review summaries.
                    Off by default.
                  </p>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Enable AI actions</div>
                    <div className="settings-row-desc">
                      Show opt-in AI buttons in the pin composer, Diff Lens, and review batch sheet.
                      {!isAiConfigured && ' Add and test an API key below to activate.'}
                    </div>
                  </div>
                  <div className="settings-row-control">
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={settings.aiEnabled && isAiConfigured}
                      disabled={!isAiConfigured}
                      aria-label="Enable AI actions"
                      onClick={() =>
                        void persistPartial(
                          { aiEnabled: !settings.aiEnabled },
                          !settings.aiEnabled ? 'AI enabled' : 'AI disabled'
                        )
                      }
                    />
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Provider</div>
                    <div className="settings-row-desc">
                      Requests go directly from your browser to your selected provider.
                    </div>
                  </div>
                  <div className="settings-row-control">
                    <div className="segmented" role="group" aria-label="AI provider">
                      {AI_PROVIDERS.map((providerId) => {
                        const preset = AI_PROVIDER_PRESETS[providerId];
                        const isActive = settings.aiProvider === providerId;
                        return (
                          <button
                            key={providerId}
                            type="button"
                            className={isActive ? 'active' : ''}
                            aria-pressed={isActive}
                            disabled={testingAi}
                            onClick={() => handleAiProviderChange(providerId)}
                          >
                            {isActive && (
                              <motion.span
                                layoutId="options-ai-provider-pill"
                                layoutDependency={settings.aiProvider}
                                className="segmented-pill"
                                style={{ borderRadius: 6 }}
                                transition={PILL_SPRING}
                                aria-hidden="true"
                              />
                            )}
                            <span className="segmented-label">
                              <AiProviderIcon provider={providerId} size={13} colored={isActive} />
                              <span>{preset.label}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {settings.aiProvider === 'custom' && (
                  <div className="settings-row">
                    <div className="settings-row-info">
                      <label htmlFor="ai-baseurl-input" className="settings-row-title">
                        OpenAI-compatible Base URL
                      </label>
                      <div className="settings-row-desc">
                        HTTPS endpoint serving <span className="inline-code">/chat/completions</span>{' '}
                        (e.g. an internal gateway).
                        {hasUnsavedAiBaseUrl && (
                          <>
                            {' '}
                            <strong>Click Test &amp; Save below to apply the new endpoint.</strong>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="settings-row-control" style={{ width: 280 }}>
                      <input
                        id="ai-baseurl-input"
                        type="url"
                        className="text-input mono"
                        placeholder="https://llm.internal.example.com/v1"
                        value={aiBaseUrlInput}
                        disabled={testingAi}
                        onChange={(e) => handleAiBaseUrlChange(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                  </div>
                )}

                <div className="settings-block">
                  {(() => {
                    const hasPresets = aiPreset.modelSuggestions.length > 0;
                    const trimmedModel = aiModelInput.trim();
                    const matchedPreset = aiPreset.modelSuggestions.find(
                      (m) => m.id === trimmedModel
                    );
                    const showCustomInput =
                      !hasPresets || customAiModelMode || (trimmedModel.length > 0 && !matchedPreset);

                    return (
                      <>
                        <div className="model-field-head">
                          <label htmlFor="ai-model-input" className="field-label" style={{ marginBottom: 0 }}>
                            {hasPresets ? 'Model' : 'Model ID'}
                          </label>
                          {matchedPreset && !customAiModelMode && (
                            <span className="model-id-caption">{matchedPreset.id}</span>
                          )}
                        </div>

                        {hasPresets && (
                          <div className="model-pills" role="group" aria-label="Model presets">
                            {aiPreset.modelSuggestions.map((option) => {
                              const selected = !customAiModelMode && trimmedModel === option.id;
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-secondary'}`}
                                  title={option.id}
                                  aria-pressed={selected}
                                  disabled={testingAi}
                                  onClick={() => {
                                    setCustomAiModelMode(false);
                                    handleAiModelChange(option.id);
                                  }}
                                >
                                  <span>{option.label}</span>
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              className={`btn btn-sm ${showCustomInput ? 'btn-primary' : 'btn-secondary'}`}
                              aria-pressed={showCustomInput}
                              disabled={testingAi}
                              onClick={() => {
                                setCustomAiModelMode(true);
                                window.requestAnimationFrame(() => {
                                  aiModelInputRef.current?.focus();
                                  aiModelInputRef.current?.select();
                                });
                              }}
                            >
                              <span>Custom</span>
                            </button>
                          </div>
                        )}

                        <AnimatePresence initial={false}>
                          {showCustomInput && (
                            <motion.div
                              key="ai-custom-model-input"
                              initial={hasPresets ? { opacity: 0, height: 0 } : false}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.16, ease: EASE_OUT }}
                              style={{ overflow: 'hidden' }}
                            >
                              <div style={{ marginTop: hasPresets ? 10 : 6 }}>
                                <input
                                  ref={aiModelInputRef}
                                  id="ai-model-input"
                                  type="text"
                                  className="text-input mono"
                                  placeholder={aiPreset.defaultModel || 'e.g. claude-opus-5-5'}
                                  value={aiModelInput}
                                  disabled={testingAi}
                                  onChange={(e) => handleAiModelChange(e.target.value)}
                                  autoComplete="off"
                                />
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </>
                    );
                  })()}
                </div>

                <div className="settings-block">
                  <form onSubmit={(e) => void handleTestAndSaveAi(e)}>
                    <label
                      htmlFor="ai-apikey-input"
                      className="field-label"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <AiProviderIcon provider={settings.aiProvider} size={12.5} colored />
                      <span>{aiPreset.label} API key</span>
                    </label>
                    <div className="input-group">
                      <div className="input-wrap">
                        <input
                          id="ai-apikey-input"
                          type={showAiKey ? 'text' : 'password'}
                          className="text-input mono with-icon-right"
                          placeholder={aiPreset.apiKeyPlaceholder}
                          value={aiApiKeyInput}
                          onChange={(e) => {
                            setAiApiKeyInput(e.target.value);
                            setAiError(null);
                            setAiSuccess(null);
                          }}
                          autoComplete="off"
                        />
                        <button
                          type="button"
                          className="icon-toggle-btn"
                          onClick={() => setShowAiKey((prev) => !prev)}
                          aria-label={showAiKey ? 'Hide AI API key' : 'Show AI API key'}
                          title={showAiKey ? 'Hide AI API key' : 'Show AI API key'}
                        >
                          {showAiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>

                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={testingAi || !aiApiKeyInput.trim()}
                      >
                        <Sparkles size={13} className={testingAi ? 'spin' : undefined} />
                        <span>{testingAi ? 'Testing...' : 'Test & Save'}</span>
                      </button>

                      {isAiConfigured && (
                        <button
                          type="button"
                          className="btn btn-danger btn-icon"
                          disabled={testingAi}
                          onClick={() => void handleRemoveAiKey()}
                          aria-label="Remove AI API key"
                          title="Remove API key and disable AI"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                    <div className="field-hint">
                      Stored locally in <span className="inline-code">chrome.storage.local</span>{' '}
                      only (never exposed to page scripts). Only the active pin&apos;s DOM context or
                      PR diff snippets are sent when you click an AI button.
                    </div>
                  </form>

                  <AnimatePresence initial={false}>
                    {aiError && (
                      <motion.div
                        key="ai-error"
                        className="alert alert-error"
                        role="alert"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <AlertCircle size={14} style={{ flexShrink: 0 }} />
                        <span>{aiError}</span>
                      </motion.div>
                    )}
                    {aiSuccess && (
                      <motion.div
                        key="ai-success"
                        className="alert alert-success"
                        role="status"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: EASE_OUT }}
                      >
                        <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
                        <span>{aiSuccess}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </section>

            {/* Section 5: Behavior */}
            <section id="section-behavior" className="settings-section">
              <div className="settings-section-head">
                <div className="settings-section-heading">
                  <h2 className="settings-section-title">Behavior</h2>
                  <p className="settings-section-desc">
                    ETag-cached GitHub polling, IDE deep links, sound notifications, and Demo mode
                    defaults.
                  </p>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Submission mode</div>
                    <div className="settings-row-desc">
                      Stage comments locally and submit your review as a batch (default), or post
                      each comment immediately.
                    </div>
                  </div>
                  <div className="settings-row-control">
                    <div className="segmented" role="group" aria-label="Submission mode">
                      {REVIEW_MODE_OPTIONS.map((opt) => {
                        const isActive = settings.reviewMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            className={isActive ? 'active' : ''}
                            aria-pressed={isActive}
                            onClick={() =>
                              void persistPartial(
                                { reviewMode: opt.value },
                                'Submission mode updated'
                              )
                            }
                          >
                            {isActive && (
                              <motion.span
                                layoutId="options-review-mode-pill"
                                layoutDependency={settings.reviewMode}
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
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Polling interval</div>
                    <div className="settings-row-desc">
                      Uses conditional <span className="inline-code">If-None-Match</span> ETag
                      requests so unchanged polls cost 0 GitHub rate limit.
                    </div>
                  </div>
                  <div className="settings-row-control" style={{ width: 190 }}>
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

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Preferred IDE</div>
                    <div className="settings-row-desc">
                      URL scheme used when opening React{' '}
                      <span className="inline-code">_debugSource</span>{' '}
                      <span className="inline-code">file:line</span> links from pins and the
                      inspector.
                    </div>
                  </div>
                  <div className="settings-row-control">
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
                              void persistPartial(
                                { ideScheme: opt.value },
                                `IDE set to ${opt.label}`
                              )
                            }
                          >
                            {isActive && (
                              <motion.span
                                layoutId="options-ide-pill"
                                layoutDependency={settings.ideScheme}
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
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Sound notifications</div>
                    <div className="settings-row-desc">
                      Play a subtle chime when incoming collaborator pins or replies sync to this
                      tab.
                    </div>
                  </div>
                  <div className="settings-row-control">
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
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Auto-activate overlay</div>
                    <div className="settings-row-desc">
                      Automatically mount the floating Calque toolbar whenever a page URL matches a
                      PR rule.
                    </div>
                  </div>
                  <div className="settings-row-control">
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={settings.autoActivate}
                      aria-label="Toggle auto-activate overlay"
                      onClick={() =>
                        void persistPartial(
                          { autoActivate: !settings.autoActivate },
                          'Preference saved'
                        )
                      }
                    />
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Demo mode default persona</div>
                    <div className="settings-row-desc">
                      Identity used when posting annotations or replies in local Demo Sandbox mode.
                    </div>
                  </div>
                  <div className="settings-row-control">
                    <div
                      className="segmented"
                      role="group"
                      aria-label="Demo mode default persona"
                    >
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
                                layoutDependency={settings.demoPersona}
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
              </div>
            </section>

            {/* Section 5: Keyboard Shortcuts */}
            <section id="section-shortcuts" className="settings-section">
              <div className="settings-section-head">
                <div className="settings-section-heading">
                  <h2 className="settings-section-title">Shortcuts</h2>
                  <p className="settings-section-desc">
                    Available whenever the Calque overlay is active (ignored while typing inside
                    form inputs).
                  </p>
                </div>
              </div>

              <div className="settings-group">
                {KEYBOARD_SHORTCUTS.map((item) => (
                  <div key={item.key} className="shortcut-row">
                    <span className="shortcut-label">{item.label}</span>
                    <kbd className="kbd">{item.key}</kbd>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </main>
      </div>
    </MotionConfig>
  );
}
