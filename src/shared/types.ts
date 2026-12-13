export type PinStatus = 'open' | 'fixed' | 'resolved';

export type PinCategory = 'design' | 'motion' | 'copy' | 'bug' | 'question';

export type IdeScheme = 'cursor' | 'vscode' | 'zed';

export type ReviewSubmissionMode = 'batch' | 'instant';

export type AiProvider = 'anthropic' | 'mistral' | 'openai' | 'custom';

export interface AiModelOption {
  id: string;
  label: string;
}

export interface AiProviderPreset {
  id: AiProvider;
  label: string;
  defaultModel: string;
  modelSuggestions: readonly AiModelOption[];
  defaultBaseUrl: string;
  hostOriginPattern: string;
  apiKeyPlaceholder: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProvider, AiProviderPreset> = {
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    defaultModel: 'claude-opus-5-5',
    modelSuggestions: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ],
    defaultBaseUrl: 'https://api.anthropic.com',
    hostOriginPattern: 'https://api.anthropic.com/*',
    apiKeyPlaceholder: 'sk-ant-...',
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    defaultModel: 'mistral-medium-latest',
    modelSuggestions: [
      { id: 'mistral-medium-latest', label: 'Mistral Medium' },
      { id: 'mistral-small-latest', label: 'Mistral Small' },
      { id: 'mistral-large-latest', label: 'Mistral Large' },
    ],
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    hostOriginPattern: 'https://api.mistral.ai/*',
    apiKeyPlaceholder: 'mistral-...',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4.1-mini',
    modelSuggestions: [
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
      { id: 'o4-mini', label: 'o4-mini' },
    ],
    defaultBaseUrl: 'https://api.openai.com/v1',
    hostOriginPattern: 'https://api.openai.com/*',
    apiKeyPlaceholder: 'sk-...',
  },
  custom: {
    id: 'custom',
    label: 'Custom',
    defaultModel: '',
    modelSuggestions: [],
    defaultBaseUrl: '',
    hostOriginPattern: 'https://*/*',
    apiKeyPlaceholder: 'Bearer token / API key',
  },
};

export interface AiPolishPinResult {
  body: string;
  suggestedCategory: PinCategory;
  categoryChanged: boolean;
}

export type PrReviewGuideFocus = 'design' | 'motion' | 'copy' | 'interaction' | 'a11y';

export interface PrReviewGuideItem {
  id: string;
  title: string;
  detail: string;
  focus: PrReviewGuideFocus;
  route?: string;
  filename?: string;
}

export interface PrReviewGuide {
  summary: string;
  items: PrReviewGuideItem[];
  generatedAt: string;
}

export interface AiDraftBatchSummaryResult {
  summaryNote: string;
}

export interface AiVerifyResult {
  model: string;
  latencyMs: number;
}

export interface PrRef {
  owner: string;
  repo: string;
  prNumber: number;
  /** True when operating in local Demo / Sandbox mode (stored in chrome.storage.local + BroadcastChannel). */
  isDemo?: boolean;
}

export interface UrlRule {
  id: string;
  name: string;
  enabled: boolean;
  /**
   * Regular expression tested against the full page URL (e.g. `https://pr-(\d+)\.preview\.example\.com`).
   * May use named capture groups `(?<pr>\d+)`, `(?<owner>[^/]+)`, `(?<repo>[^/]+)`
   * or a single positional capture group `(\d+)` for the PR number.
   */
  pattern: string;
  /** Default owner when not captured by the regex. */
  defaultOwner: string;
  /** Default repo when not captured by the regex. */
  defaultRepo: string;
}

export interface DebugSourceInfo {
  fileName: string;
  lineNumber?: number;
  columnNumber?: number;
}

export interface AnchorRegion {
  /** Normalized coordinates (0..1) relative to the anchored element's bounding box. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DrawShapeKind = 'rect' | 'ellipse' | 'arrow' | 'line' | 'freehand';

export const DRAW_COLORS = [
  { id: 'coral', label: 'Coral', hex: '#FA520F' },
  { id: 'red', label: 'Red', hex: '#EF4444' },
  { id: 'amber', label: 'Amber', hex: '#F59E0B' },
  { id: 'emerald', label: 'Emerald', hex: '#10B981' },
  { id: 'sky', label: 'Sky', hex: '#38BDF8' },
  { id: 'violet', label: 'Violet', hex: '#A855F7' },
  { id: 'white', label: 'White', hex: '#FFFFFF' },
] as const;

export interface NormalizedPoint {
  /** Normalized X relative to the anchored element's bounding rect (0..1; may extend outside). */
  x: number;
  /** Normalized Y relative to the anchored element's bounding rect (0..1; may extend outside). */
  y: number;
}

export interface AnchorDrawing {
  shape: DrawShapeKind;
  /** Validated 6-digit hex stroke color (e.g. `#FA520F`). */
  color: string;
  /** Stroke width in px (default 2.5, clamped 1..8). */
  strokeWidth?: number;
  /** Start point for rect, ellipse, arrow, line (and bounding anchor for freehand). */
  start: NormalizedPoint;
  /** End point for rect, ellipse, arrow, line. */
  end: NormalizedPoint;
  /** Simplified normalized polyline points for `freehand` (max 80 points). */
  points?: NormalizedPoint[];
}

export interface ElementAnchor {
  /** Normalized pathname + search (excluding preview origin). */
  route: string;
  /** Stable testing attribute (`data-testid`, `data-test`, `data-cy`). */
  testId?: string;
  /** Stable DOM `id` (auto-generated IDs like `:r1:` are filtered out). */
  id?: string;
  /** ARIA role (explicit or implicit). */
  role?: string;
  /** Accessible name (`aria-label` or labelledby text). */
  ariaLabel?: string;
  /** Shortest resilient CSS selector avoiding ephemeral hash/utility classes. */
  cssSelector: string;
  /** Structural XPath fallback. */
  xpath: string;
  /** Lowercased HTML tag name. */
  tagName: string;
  /** First 80 chars of normalized visible text. */
  textSnippet?: string;
  /** React component hierarchy inferred from Fiber tree, e.g. `MemberRow > RoleMenu > Button`. */
  reactComponent?: string;
  /** Source file & line inferred from React Fiber `_debugSource` when available. */
  debugSource?: DebugSourceInfo;
  /** Relative offset inside the anchored element's bounding rect (0..1). */
  offsetRatio: {
    x: number;
    y: number;
  };
  /** Optional area selection rectangle for region pins (relative 0..1 to anchored element). */
  region?: AnchorRegion;
  /** Optional vector drawing annotation (rect, ellipse, arrow, line, freehand) anchored to this element. */
  drawing?: AnchorDrawing;
  /** Fallback document coordinates when element is completely detached. */
  pageFallback?: {
    x: number;
    y: number;
  };
}

export interface PinContext {
  url: string;
  route: string;
  viewport: {
    width: number;
    height: number;
    dpr: number;
  };
  colorScheme: 'light' | 'dark';
  userAgent: string;
  /** Optional commit SHA extracted from `<meta name="git-sha">` or similar if present on the preview. */
  commitSha?: string;
  /** Key computed design properties of the anchored element at pin creation time. */
  elementStyles?: ElementStyleSnapshot;
}

export interface ElementStyleSnapshot {
  width: number;
  height: number;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  color: string;
  backgroundColor: string;
  borderRadius: string;
  padding: string;
  margin: string;
  gap: string;
  classes: string[];
  cssVariables: Record<string, string>;
}

export type ActionStepType = 'click' | 'keydown' | 'input' | 'navigate';

export interface ActionStep {
  /** Relative timestamp in ms from first step in sequence. */
  t: number;
  type: ActionStepType;
  /** Human-readable label shown in UI & PR Markdown (e.g. `Click "Assign role"`). */
  label: string;
  /** Resilient target locator for replay. */
  target?: {
    testId?: string;
    id?: string;
    role?: string;
    ariaLabel?: string;
    textSnippet?: string;
    cssSelector: string;
    tagName: string;
  };
  /** Key pressed for `keydown` (e.g. `Enter`, `Escape`, `ArrowDown`). */
  key?: string;
  /** Non-sensitive input value (passwords/tokens are always redacted). */
  value?: string;
  /** Route for `navigate` steps. */
  route?: string;
}

export interface MotionPointerSample {
  /** Elapsed ms from clip start. */
  t: number;
  /** Viewport-normalized coordinates (0..1). */
  x: number;
  y: number;
  /** True on click frame. */
  click?: boolean;
}

export interface MotionBoxSample {
  /** Elapsed ms from clip start. */
  t: number;
  /** Bounding rect in viewport px. */
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
}

export interface MotionClip {
  /** Total clip duration in ms. */
  durationMs: number;
  /** Viewport size during capture. */
  viewport: { width: number; height: number };
  /** Average FPS across capture. */
  avgFps: number;
  /** Minimum instantaneous FPS observed. */
  minFps: number;
  /** Number of frames exceeding 25ms (< 40fps) — visible jank. */
  droppedFrames: number;
  /** Worst single frame duration in ms. */
  maxFrameMs: number;
  /** Per-frame delta durations in ms (rounded to 1 decimal). */
  frameDeltas: number[];
  /** Timestamps (ms) of DOM mutation bursts during capture. */
  mutationBursts: Array<{ t: number; count: number }>;
  /** Downsampled pointer trajectory. */
  pointer: MotionPointerSample[];
  /** Optional tracked element bounding box trajectory. */
  trackedLabel?: string;
  trackedBoxes?: MotionBoxSample[];
  /** Timestamped DOM actions (clicks, keys, inputs, navigations) captured during the clip for live replay. */
  actions?: ActionStep[];
}

export interface PinReply {
  id: string;
  author: string;
  authorAvatar?: string;
  body: string;
  createdAt: string;
}

export interface LinearIssueLink {
  identifier: string;
  url: string;
  title?: string;
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
}

export interface PinThread {
  /** Unique client-generated UUID for this pin. */
  id: string;
  /** GitHub issue comment ID once persisted on GitHub (undefined before first save or in demo mode). */
  githubCommentId?: number;
  /** Direct HTML URL to the GitHub PR comment. */
  githubCommentUrl?: string;
  pr: PrRef;
  status: PinStatus;
  category: PinCategory;
  author: string;
  authorAvatar?: string;
  createdAt: string;
  updatedAt: string;
  /** Timestamp of the latest explicit status change (`open` / `fixed` / `resolved`), independent of replies. */
  statusUpdatedAt?: string;
  fixedBy?: string;
  fixedAt?: string;
  fixedCommitSha?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  body: string;
  replies: PinReply[];
  anchor: ElementAnchor;
  context: PinContext;
  /** Optional interaction steps recorded right before placing the pin. */
  replaySteps?: ActionStep[];
  /** Optional motion/frame-timing profile attached to this pin. */
  motionClip?: MotionClip;
  /** Optional linked Linear issue created when moving a pin out of scope. */
  linearIssue?: LinearIssueLink;
  /** True when staged locally in a pending review batch (not yet published to GitHub). */
  isPending?: boolean;
}

export interface GithubUser {
  login: string;
  name?: string;
  avatarUrl: string;
}

export interface DeviceFlowStartResult {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface LearnedRepoEntry {
  owner: string;
  repo: string;
  learnedAt: string;
}

export interface DiscoveredPrCandidate {
  owner: string;
  repo: string;
  prNumber: number;
  title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  updatedAt?: string;
  htmlUrl?: string;
}

export interface ExtensionSettings {
  githubToken: string;
  githubUser?: GithubUser;
  /** Optional safe capability flags populated when secrets are redacted for content scripts. */
  hasGithubToken?: boolean;
  hasLinearApiKey?: boolean;
  hasAiApiKey?: boolean;
  /** Setting keys currently supplied via organization Chrome policy (`chrome.storage.managed`). */
  managedKeys?: string[];
  /** Optional GitHub OAuth App / GitHub App Client ID for Device Flow / Web OAuth sign-in. */
  githubOAuthClientId: string;
  /** Optional stateless OAuth code-exchange worker URL for 1-click chrome.identity sign-in. */
  githubOAuthExchangeUrl: string;
  /** Preferred IDE URL scheme when clicking React `_debugSource` file:line links. */
  ideScheme: IdeScheme;
  /** Play a subtle chime when new incoming pins or replies sync from collaborators. */
  soundNotifications: boolean;
  /** Optional Linear personal API key for 1-click issue creation (falls back to linear.app/new if empty). */
  linearApiKey: string;
  /** Default Linear team ID when creating issues via API. */
  linearTeamId: string;
  /** Optional Linear workspace slug for fallback URLs (e.g. `https://linear.app/<slug>/new`). */
  linearWorkspaceSlug: string;
  /** Custom URL -> PR mapping rules evaluated in order. */
  urlRules: UrlRule[];
  /** Per-origin manual PR overrides (`https://my-preview.app` -> PrRef). */
  manualPrMap: Record<string, PrRef>;
  /** Learned preview host template -> owner/repo cache (e.g. `pr-<pr>.preview.example.com` -> acme/web). */
  learnedRepoMap: Record<string, LearnedRepoEntry>;
  /** Polling interval in ms when tab is visible (default 8000). */
  pollIntervalMs: number;
  /** Active persona name in Demo mode (`Designer` or `Developer`). */
  demoPersona: 'Designer' | 'Developer';
  /** Whether the floating toolbar is shown automatically on matched pages. */
  autoActivate: boolean;
  /** Default pin/drawing submission behavior: 'batch' (Pending review, default) or 'instant' (post directly). */
  reviewMode: ReviewSubmissionMode;
  /** Explicit opt-in switch for BYOK AI actions in the overlay (off by default). */
  aiEnabled: boolean;
  /** Selected BYOK AI provider. */
  aiProvider: AiProvider;
  /** User-supplied BYOK API key stored locally in chrome.storage.local only. */
  aiApiKey: string;
  /** Model identifier for the selected AI provider. */
  aiModel: string;
  /** Optional custom HTTPS OpenAI-compatible base URL (used when aiProvider === 'custom'). */
  aiBaseUrl: string;
}

export type PrFileStatus = 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed';

export interface PrChangedFile {
  filename: string;
  previousFilename?: string;
  status: PrFileStatus;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  blobUrl?: string;
}

export type ImpactSignalKind = 'source' | 'component' | 'attribute' | 'copy';

export type ImpactAttributeType =
  | 'testid'
  | 'aria-label'
  | 'placeholder'
  | 'id'
  | 'css-class'
  | 'href';

export interface ImpactSignal {
  kind: ImpactSignalKind;
  /** Matched value (file suffix, PascalCase component name, attribute value, or visible copy string). */
  value: string;
  /** Subtype when `kind === 'attribute'`. */
  attrType?: ImpactAttributeType;
  /** File path in the PR that produced this signal. */
  filename: string;
  /** Optional new-file line number from the diff hunk. */
  lineNumber?: number;
  /** Compact unified diff hunk preview (`+`/`-` lines) for tooltip inspection. */
  hunkSnippet?: string;
}

export interface ImpactedRoute {
  /** Normalized route path (e.g. `/prototype/groups` or `/groups/[id]`). */
  route: string;
  /** Changed filenames contributing to this route. */
  files: string[];
  /** True when the route contains dynamic segments like `[id]`. */
  isDynamic?: boolean;
}

export interface PrImpactSummary {
  pr: PrRef;
  files: PrChangedFile[];
  signals: ImpactSignal[];
  routes: ImpactedRoute[];
  fetchedAt: string;
  /** True when the PR had more files than the pagination cap. */
  truncated?: boolean;
}

export interface SyncState {
  pr: PrRef | null;
  pins: PinThread[];
  status: 'idle' | 'syncing' | 'synced' | 'error' | 'unauthenticated';
  lastSyncedAt?: string;
  error?: string;
  rateLimitRemaining?: number;
  /** True when matched via rule vs learned host cache vs discovered vs manual override vs demo. */
  matchSource?: 'rule' | 'learned' | 'discovered' | 'manual' | 'demo' | 'none';
}

export interface SubmitReviewBatchResult {
  state: SyncState;
  pendingPins: PinThread[];
  submittedIds: string[];
  failed: Array<{ pinId: string; error: string }>;
  summaryPosted?: boolean;
}

export type GithubAuthCheckState = 'disconnected' | 'valid' | 'expired' | 'error';

export type RuntimeMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: Partial<ExtensionSettings> }
  | { type: 'VERIFY_TOKEN'; token: string }
  | { type: 'CHECK_AUTH_STATUS' }
  | { type: 'START_DEVICE_FLOW'; clientId: string }
  | { type: 'POLL_DEVICE_FLOW'; clientId: string; deviceCode: string }
  | { type: 'START_WEB_OAUTH_FLOW'; clientId?: string; exchangeUrl?: string }
  | { type: 'LIST_LINEAR_TEAMS'; apiKey: string }
  | { type: 'CREATE_LINEAR_ISSUE'; pr: PrRef; pin: PinThread; teamId?: string }
  | { type: 'FETCH_PR_FILES'; pr: PrRef; force?: boolean }
  | { type: 'RESOLVE_PR_FOR_URL'; url: string }
  | { type: 'SET_MANUAL_PR'; origin: string; pr: PrRef | null; url?: string }
  | { type: 'CONFIRM_LEARNED_REPO'; hostTemplate: string; pr: PrRef; origin?: string }
  | { type: 'FORGET_LEARNED_REPO'; hostTemplate: string }
  | { type: 'SYNC_NOW'; pr: PrRef; force?: boolean }
  | { type: 'CREATE_PIN'; pr: PrRef; pin: Omit<PinThread, 'githubCommentId' | 'githubCommentUrl'> }
  | { type: 'REPLY_PIN'; pr: PrRef; pinId: string; githubCommentId?: number; reply: PinReply }
  | {
      type: 'SET_PIN_STATUS';
      pr: PrRef;
      pinId: string;
      githubCommentId?: number;
      status: PinStatus;
      actor: string;
      commitSha?: string;
    }
  | {
      type: 'UPDATE_PIN_DRAWING';
      pr: PrRef;
      pinId: string;
      githubCommentId?: number;
      drawing: AnchorDrawing;
      actor: string;
    }
  | { type: 'DELETE_PIN'; pr: PrRef; pinId: string; githubCommentId?: number }
  | { type: 'GET_PENDING_PINS'; pr: PrRef }
  | { type: 'SAVE_PENDING_PIN'; pr: PrRef; pin: PinThread }
  | { type: 'DELETE_PENDING_PIN'; pr: PrRef; pinId: string }
  | { type: 'CLEAR_PENDING_PINS'; pr: PrRef }
  | { type: 'SUBMIT_REVIEW_BATCH'; pr: PrRef; pinIds?: string[]; summaryNote?: string }
  | {
      type: 'VERIFY_AI_CONFIG';
      provider: AiProvider;
      apiKey: string;
      model: string;
      baseUrl?: string;
    }
  | {
      type: 'AI_POLISH_PIN';
      draftBody: string;
      currentCategory: PinCategory;
      anchor: ElementAnchor;
      context: PinContext;
      motionClip?: Pick<
        MotionClip,
        'durationMs' | 'avgFps' | 'minFps' | 'droppedFrames' | 'maxFrameMs'
      >;
      replayStepLabels?: string[];
    }
  | {
      type: 'AI_GENERATE_REVIEW_GUIDE';
      pr: PrRef;
      impact: PrImpactSummary;
      force?: boolean;
    }
  | {
      type: 'AI_DRAFT_BATCH_SUMMARY';
      pr: PrRef;
      pendingPins: PinThread[];
    }
  | { type: 'BROADCAST_PINS_UPDATED'; pr: PrRef; pins: PinThread[]; lastSyncedAt: string }
  | { type: 'BROADCAST_PENDING_UPDATED'; pr: PrRef; pendingPins: PinThread[] }
  | { type: 'OPEN_OPTIONS' }
  | { type: 'TOGGLE_OVERLAY' };

export const DEFAULT_URL_RULES: UrlRule[] = [
  {
    id: 'rule-pr-subdomain',
    name: 'Subdomain with pr-<id> (e.g. pr-1234.preview.example.com)',
    enabled: true,
    pattern: 'https?://(?:[^/]*?\\bpr-(?<pr>\\d+)\\b[^/]*)',
    defaultOwner: '',
    defaultRepo: '',
  },
  {
    id: 'rule-pr-path',
    name: 'Path with /pr/<id> (e.g. preview.example.com/pr/1234)',
    enabled: true,
    pattern: 'https?://[^/]+/pr/(?<pr>\\d+)(?:/|\\?|#|$)',
    defaultOwner: '',
    defaultRepo: '',
  },
  {
    id: 'rule-pr-query',
    name: 'Query param ?pr=<id>',
    enabled: true,
    pattern: '[?&]pr=(?<pr>\\d+)(?:&|#|$)',
    defaultOwner: '',
    defaultRepo: '',
  },
];

export const CALQUE_EXTENSION_ID = 'gnpmmikjnlkkolmaoanmdalcdciijpjn';
export const CALQUE_OAUTH_REDIRECT_URI = `https://${CALQUE_EXTENSION_ID}.chromiumapp.org/github`;
export const DEFAULT_GITHUB_OAUTH_CLIENT_ID = 'Ov23lircxfpP3gvVGHwq';
export const DEFAULT_GITHUB_OAUTH_EXCHANGE_URL = '';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  githubToken: '',
  githubOAuthClientId: DEFAULT_GITHUB_OAUTH_CLIENT_ID,
  githubOAuthExchangeUrl: DEFAULT_GITHUB_OAUTH_EXCHANGE_URL,
  ideScheme: 'cursor',
  soundNotifications: true,
  linearApiKey: '',
  linearTeamId: '',
  linearWorkspaceSlug: '',
  urlRules: DEFAULT_URL_RULES,
  manualPrMap: {},
  learnedRepoMap: {},
  pollIntervalMs: 8000,
  demoPersona: 'Designer',
  autoActivate: true,
  reviewMode: 'batch',
  aiEnabled: false,
  aiProvider: 'anthropic',
  aiApiKey: '',
  aiModel: AI_PROVIDER_PRESETS.anthropic.defaultModel,
  aiBaseUrl: '',
};
