import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FileCode2,
  GitCompareArrows,
  Loader2,
  MapPinPlus,
  RefreshCw,
  Route,
  Sparkles,
  X,
} from 'lucide-react';
import { GitHubIcon } from '../../shared/BrandIcons';
import { matchesImpactedRoute } from '../../shared/diff-analyzer';
import type {
  ImpactAttributeType,
  ImpactSignalKind,
  PrChangedFile,
  PrImpactSummary,
  PrRef,
  PrReviewGuide,
  PrReviewGuideFocus,
} from '../../shared/types';
import type { MatchedImpactElement } from '../impact';

export interface ImpactOverlayProps {
  active: boolean;
  loading: boolean;
  error?: string;
  summary: PrImpactSummary | null;
  matches: MatchedImpactElement[];
  currentRoute: string;
  aiEnabled?: boolean;
  reviewGuide?: PrReviewGuide | null;
  reviewGuideLoading?: boolean;
  reviewGuideError?: string;
  onGenerateReviewGuide?: (force?: boolean) => void;
  onClose: () => void;
  onRefresh: () => void;
  onNavigateRoute: (route: string) => void;
  onPinElement: (match: MatchedImpactElement) => void;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const PANEL_SPRING = { type: 'spring' as const, duration: 0.34, bounce: 0.08 };
const POPOVER_TRANSITION = { duration: 0.16, ease: EASE_OUT };
const BOX_TRANSITION = { duration: 0.15, ease: EASE_OUT };
const HOVER_CLOSE_DELAY_MS = 180;
const DIFF_CARD_WIDTH = 364;
const MAX_DIFF_LINES = 14;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getFileBasename(filename: string): string {
  const normalized = filename.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function getFileDirname(filename: string): string {
  const normalized = filename.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx > 0 ? normalized.slice(0, idx) : '';
}

function getFileDiffUrl(file: PrChangedFile, pr?: PrRef | null): string | null {
  if (file.blobUrl) return file.blobUrl;
  if (!pr) return null;
  return `https://github.com/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/pull/${pr.prNumber}/files`;
}

function getShortKindLabel(kind: ImpactSignalKind): string {
  switch (kind) {
    case 'source':
      return 'Source';
    case 'attribute':
      return 'Attr';
    case 'component':
      return 'Comp';
    case 'copy':
      return 'Copy';
  }
}

function getFullKindLabel(kind: ImpactSignalKind): string {
  switch (kind) {
    case 'source':
      return 'Exact source';
    case 'attribute':
      return 'Attribute';
    case 'component':
      return 'React component';
    case 'copy':
      return 'Copy match';
  }
}

function formatMatchedToken(
  kind: ImpactSignalKind,
  value: string,
  attrType?: ImpactAttributeType
): string {
  if (kind === 'attribute') {
    switch (attrType) {
      case 'testid':
        return `data-testid="${value}"`;
      case 'aria-label':
        return `aria-label="${value}"`;
      case 'placeholder':
        return `placeholder="${value}"`;
      case 'id':
        return `#${value}`;
      case 'css-class':
        return `.${value}`;
      case 'href':
        return `href="${value}"`;
      default:
        return value;
    }
  }
  if (kind === 'copy') return `"${value}"`;
  if (kind === 'component') return `<${value} />`;
  return value;
}

function formatConfidenceLabel(confidence: MatchedImpactElement['confidence']): string {
  switch (confidence) {
    case 'high':
      return 'High';
    case 'medium':
      return 'Medium';
    case 'low':
      return 'Low';
  }
}

function parseDiffLines(snippet?: string): Array<{
  kind: 'add' | 'del' | 'hunk' | 'ctx';
  text: string;
}> {
  if (!snippet) return [];
  const raw = snippet.replace(/\r\n/g, '\n').split('\n');
  const trimmed = raw.slice(0, MAX_DIFF_LINES);
  return trimmed.map((line) => {
    if (line.startsWith('@@')) {
      return { kind: 'hunk' as const, text: line };
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      return { kind: 'add' as const, text: line };
    }
    if (line.startsWith('-') && !line.startsWith('---')) {
      return { kind: 'del' as const, text: line };
    }
    return { kind: 'ctx' as const, text: line };
  });
}

interface PopoverCoords {
  left: number;
  top: number;
  origin: string;
}

function computeDiffPopoverCoords(
  rect: DOMRect,
  cardWidth: number,
  cardHeight: number,
  panelCollapsed: boolean
): PopoverCoords {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const margin = 12;
  const gap = 12;
  const bottomSafe = vh - 76; // Never overlap the bottom floating toolbar
  const panelRightEdge = panelCollapsed ? margin : Math.min(346, vw - cardWidth - margin);

  const clampY = (y: number) =>
    Math.max(margin, Math.min(y, Math.max(margin, bottomSafe - cardHeight)));
  const clampX = (x: number) =>
    Math.max(margin, Math.min(x, Math.max(margin, vw - cardWidth - margin)));

  // 1. Prefer right of the highlighted element
  const rightCandidate = rect.right + gap;
  if (rightCandidate + cardWidth <= vw - margin) {
    return {
      left: rightCandidate,
      top: clampY(rect.top),
      origin: 'top left',
    };
  }

  // 2. Try left of the highlighted element (avoiding top-left Impact Panel if open)
  const leftCandidate = rect.left - cardWidth - gap;
  if (leftCandidate >= panelRightEdge) {
    return {
      left: leftCandidate,
      top: clampY(rect.top),
      origin: 'top right',
    };
  }

  // 3. Try below the highlighted element
  const belowCandidate = rect.bottom + gap;
  if (belowCandidate + cardHeight <= bottomSafe) {
    return {
      left: clampX(Math.max(rect.left, panelRightEdge)),
      top: belowCandidate,
      origin: 'top left',
    };
  }

  // 4. Try above the highlighted element
  const aboveCandidate = rect.top - cardHeight - gap;
  if (aboveCandidate >= margin) {
    return {
      left: clampX(Math.max(rect.left, panelRightEdge)),
      top: aboveCandidate,
      origin: 'bottom left',
    };
  }

  // 5. Clamped fallback inside viewport
  return {
    left: clampX(Math.max(rect.left, panelRightEdge)),
    top: clampY(rect.top),
    origin: 'top left',
  };
}

const GUIDE_FOCUS_LABELS: Record<PrReviewGuideFocus, string> = {
  design: 'Design',
  motion: 'Motion',
  copy: 'Copy',
  interaction: 'Flow',
  a11y: 'A11y',
};

export const ImpactOverlay: React.FC<ImpactOverlayProps> = React.memo(
  ({
    active,
    loading,
    error,
    summary,
    matches,
    currentRoute,
    aiEnabled,
    reviewGuide,
    reviewGuideLoading,
    reviewGuideError,
    onGenerateReviewGuide,
    onClose,
    onRefresh,
    onNavigateRoute,
    onPinElement,
  }) => {
    const [collapsed, setCollapsed] = useState(false);
    const [unmappedOpen, setUnmappedOpen] = useState(false);
    const [checkedGuideIds, setCheckedGuideIds] = useState<Set<string>>(() => new Set());
    const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
    const [hoveredMatchId, setHoveredMatchId] = useState<string | null>(null);
    const hoverCloseTimerRef = useRef<number | null>(null);
    const diffCardRef = useRef<HTMLDivElement | null>(null);
    const [measuredCardHeight, setMeasuredCardHeight] = useState<number>(280);

    const clearHoverCloseTimer = useCallback(() => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      return () => {
        clearHoverCloseTimer();
      };
    }, [clearHoverCloseTimer]);

    // Reset transient selection state when lens closes
    useEffect(() => {
      if (!active) {
        clearHoverCloseTimer();
        setSelectedMatchId(null);
        setHoveredMatchId(null);
      }
    }, [active, clearHoverCloseTimer]);

    // Clear stale selection if matched elements change (e.g. route switch)
    useEffect(() => {
      if (selectedMatchId && !matches.some((m) => m.id === selectedMatchId)) {
        setSelectedMatchId(null);
      }
      if (hoveredMatchId && !matches.some((m) => m.id === hoveredMatchId)) {
        setHoveredMatchId(null);
      }
    }, [matches, selectedMatchId, hoveredMatchId]);

    // Auto-expand unmapped section when there are 0 page matches so user still gets full PR visibility
    useEffect(() => {
      if (summary && matches.length === 0 && summary.files.length > 0) {
        setUnmappedOpen(true);
      }
    }, [summary, matches.length]);

    const handleEnterMatch = useCallback(
      (id: string) => {
        clearHoverCloseTimer();
        setHoveredMatchId(id);
      },
      [clearHoverCloseTimer]
    );

    const handleLeaveMatch = useCallback(
      (id: string) => {
        clearHoverCloseTimer();
        hoverCloseTimerRef.current = window.setTimeout(() => {
          hoverCloseTimerRef.current = null;
          setHoveredMatchId((prev) => (prev === id ? null : prev));
        }, HOVER_CLOSE_DELAY_MS);
      },
      [clearHoverCloseTimer]
    );

    const handleEnterDiffCard = useCallback(() => {
      clearHoverCloseTimer();
    }, [clearHoverCloseTimer]);

    const handleLeaveDiffCard = useCallback(() => {
      clearHoverCloseTimer();
      hoverCloseTimerRef.current = window.setTimeout(() => {
        hoverCloseTimerRef.current = null;
        setHoveredMatchId(null);
      }, HOVER_CLOSE_DELAY_MS);
    }, [clearHoverCloseTimer]);

    const handleSelectMatchFromPanel = useCallback((match: MatchedImpactElement) => {
      setSelectedMatchId((prev) => (prev === match.id ? null : match.id));
      if (match.element.isConnected) {
        try {
          match.element.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'center',
            inline: 'nearest',
          });
        } catch {
          // Ignore scroll errors on detached nodes
        }
      }
    }, []);

    const handleSelectMatchFromPill = useCallback((match: MatchedImpactElement) => {
      setSelectedMatchId((prev) => (prev === match.id ? null : match.id));
    }, []);

    const toggleGuideItem = useCallback((id: string) => {
      setCheckedGuideIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    }, []);

    // Reset checklist state when a new guide is generated
    const guideGeneratedAt = reviewGuide?.generatedAt;
    useEffect(() => {
      setCheckedGuideIds(new Set());
    }, [guideGeneratedAt]);

    const focusMatchByFilename = useCallback(
      (filename: string) => {
        const found = matches.find((m) => m.file.filename === filename);
        if (!found) return;
        setSelectedMatchId(found.id);
        try {
          found.element.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'center',
            inline: 'nearest',
          });
        } catch {
          // Ignore scroll failures on detached elements
        }
      },
      [matches]
    );

    const unmappedFiles = useMemo(() => {
      if (!summary) return [];
      const matchedFilenames = new Set<string>();
      for (const m of matches) {
        matchedFilenames.add(m.file.filename);
      }
      return summary.files.filter((f) => !matchedFilenames.has(f.filename));
    }, [summary, matches]);

    const activeMatchId = selectedMatchId ?? hoveredMatchId;
    const activeMatch = useMemo(
      () => (activeMatchId ? matches.find((m) => m.id === activeMatchId) ?? null : null),
      [activeMatchId, matches]
    );

    const activeDiffLines = useMemo(() => {
      if (!activeMatch) return [];
      return parseDiffLines(activeMatch.hunkSnippet || activeMatch.file.patch);
    }, [activeMatch]);

    useLayoutEffect(() => {
      if (!active || !activeMatch) return;
      const el = diffCardRef.current;
      if (!el) return;
      const h = el.offsetHeight;
      if (h > 0 && h !== measuredCardHeight) {
        setMeasuredCardHeight(h);
      }
    }, [active, activeMatch, activeDiffLines.length, measuredCardHeight]);

    const diffCardCoords = useMemo<PopoverCoords | null>(() => {
      if (!activeMatch) return null;
      return computeDiffPopoverCoords(
        activeMatch.rect,
        DIFF_CARD_WIDTH,
        measuredCardHeight,
        collapsed
      );
    }, [activeMatch, measuredCardHeight, collapsed]);

    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

    const panelTitle = summary
      ? summary.pr.isDemo
        ? `Demo #${summary.pr.prNumber} Impact`
        : `PR #${summary.pr.prNumber} Impact`
      : 'PR Impact';

    return (
      <div className="pinpr-impact-layer" aria-hidden={!active}>
        {/* 1. Live DOM Highlight Boxes */}
        <AnimatePresence>
          {active &&
            matches.map((match) => {
              const { rect, file } = match;
              if (
                rect.width <= 0 ||
                rect.height <= 0 ||
                rect.right < -40 ||
                rect.bottom < -40 ||
                rect.left > vw + 40 ||
                rect.top > vh + 40
              ) {
                return null;
              }

              const isAdded = file.status === 'added';
              const isSelected =
                match.id === selectedMatchId || match.id === hoveredMatchId;
              const pillInside = rect.top < 28;
              const basename = getFileBasename(file.filename);

              const boxClasses = [
                'pinpr-impact-box',
                isAdded ? 'pinpr-impact-box--added' : 'pinpr-impact-box--modified',
                isSelected ? 'pinpr-impact-box--selected' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <motion.div
                  key={match.id}
                  className={boxClasses}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={BOX_TRANSITION}
                  style={{
                    transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
                    width: Math.max(4, rect.width),
                    height: Math.max(4, rect.height),
                  }}
                >
                  <button
                    type="button"
                    className={`pinpr-impact-pill${
                      isAdded ? ' pinpr-impact-pill--added' : ' pinpr-impact-pill--modified'
                    }${pillInside ? ' pinpr-impact-pill--inside' : ''}${
                      isSelected ? ' pinpr-impact-pill--selected' : ''
                    }`}
                    title={`${file.filename} (+${file.additions} -${file.deletions}) — click to inspect diff`}
                    aria-label={`Inspect PR change in ${basename}`}
                    aria-pressed={match.id === selectedMatchId}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelectMatchFromPill(match);
                    }}
                    onMouseEnter={() => handleEnterMatch(match.id)}
                    onMouseLeave={() => handleLeaveMatch(match.id)}
                    onFocus={() => handleEnterMatch(match.id)}
                    onBlur={() => handleLeaveMatch(match.id)}
                  >
                    <span className="pinpr-impact-pill-dot" aria-hidden="true" />
                    <span className="pinpr-impact-pill-name">{basename}</span>
                  </button>
                </motion.div>
              );
            })}
        </AnimatePresence>

        {/* 2. Interactive Diff Hunk Popover */}
        <AnimatePresence>
          {active && activeMatch && diffCardCoords && (
            <motion.div
              ref={diffCardRef}
              key={`diff-${activeMatch.id}`}
              className="pinpr-impact-diff-card"
              role="dialog"
              aria-label={`Diff preview for ${getFileBasename(activeMatch.file.filename)}`}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{
                opacity: 0,
                scale: 0.96,
                transition: { duration: 0.11, ease: EASE_OUT },
              }}
              transition={POPOVER_TRANSITION}
              style={{
                left: diffCardCoords.left,
                top: diffCardCoords.top,
                transformOrigin: diffCardCoords.origin,
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onMouseEnter={handleEnterDiffCard}
              onMouseLeave={handleLeaveDiffCard}
            >
              <div className="pinpr-impact-diff-header">
                <div className="pinpr-impact-diff-title-wrap">
                  <span
                    className={`pinpr-impact-status-dot ${
                      activeMatch.file.status === 'added'
                        ? 'pinpr-impact-status-dot--added'
                        : 'pinpr-impact-status-dot--modified'
                    }`}
                    aria-hidden="true"
                  />
                  <span
                    className="pinpr-impact-diff-filename"
                    title={activeMatch.file.filename}
                  >
                    {getFileBasename(activeMatch.file.filename)}
                  </span>
                  {activeMatch.lineNumber !== undefined && (
                    <span className="pinpr-impact-diff-line-num">
                      :{activeMatch.lineNumber}
                    </span>
                  )}
                </div>

                <div className="pinpr-impact-diff-header-right">
                  <span className="pinpr-impact-stats" aria-label={`${activeMatch.file.additions} additions, ${activeMatch.file.deletions} deletions`}>
                    <span className="pinpr-impact-stat-add">+{activeMatch.file.additions}</span>
                    <span className="pinpr-impact-stat-del">-{activeMatch.file.deletions}</span>
                  </span>
                  <button
                    type="button"
                    className="pinpr-icon-btn"
                    onClick={() => {
                      setSelectedMatchId(null);
                      setHoveredMatchId(null);
                    }}
                    aria-label="Close diff preview"
                    title="Close preview"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {getFileDirname(activeMatch.file.filename) && (
                <div
                  className="pinpr-impact-diff-path"
                  title={activeMatch.file.filename}
                >
                  {activeMatch.file.filename}
                </div>
              )}

              <div className="pinpr-impact-signal-row">
                <span
                  className={`pinpr-impact-kind-chip pinpr-impact-kind-chip--${activeMatch.kind}`}
                >
                  {getFullKindLabel(activeMatch.kind)}
                </span>
                <span
                  className="pinpr-impact-token-chip"
                  title={formatMatchedToken(
                    activeMatch.kind,
                    activeMatch.matchedValue,
                    activeMatch.attrType
                  )}
                >
                  {formatMatchedToken(
                    activeMatch.kind,
                    activeMatch.matchedValue,
                    activeMatch.attrType
                  )}
                </span>
                {formatConfidenceLabel(activeMatch.confidence) && (
                  <span className="pinpr-impact-conf-chip">
                    {formatConfidenceLabel(activeMatch.confidence)}
                  </span>
                )}
              </div>

              {activeDiffLines.length > 0 ? (
                <pre className="pinpr-diff-pre pinpr-scroll">
                  {activeDiffLines.map((line, idx) => (
                    <span
                      key={idx}
                      className={`pinpr-diff-line pinpr-diff-line--${line.kind}`}
                    >
                      {line.text || ' '}
                    </span>
                  ))}
                </pre>
              ) : (
                <div className="pinpr-impact-diff-empty">
                  Diff preview unavailable for this file.
                </div>
              )}

              <div className="pinpr-impact-diff-footer">
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--primary pinpr-btn--sm"
                  onClick={() => onPinElement(activeMatch)}
                >
                  <MapPinPlus size={12} />
                  <span>Pin this change</span>
                </button>

                {getFileDiffUrl(activeMatch.file, summary?.pr) && (
                  <a
                    href={getFileDiffUrl(activeMatch.file, summary?.pr) ?? '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm pinpr-impact-diff-link"
                  >
                    <GitHubIcon size={11} />
                    <span>View diff</span>
                    <ExternalLink size={10} />
                  </a>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 3. Compact Collapsible PR Impact Panel (Top-Left) */}
        <AnimatePresence>
          {active && (
            <motion.aside
              key="impact-panel"
              className="pinpr-impact-panel"
              role="region"
              aria-label="PR Impact Lens"
              initial={{ opacity: 0, x: -16, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{
                opacity: 0,
                x: -14,
                scale: 0.98,
                transition: { duration: 0.16, ease: EASE_OUT },
              }}
              transition={PANEL_SPRING}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Panel Header */}
              <div className="pinpr-impact-panel-header">
                <div className="pinpr-impact-panel-title-group">
                  <span className="pinpr-impact-panel-icon" aria-hidden="true">
                    <GitCompareArrows size={14} />
                  </span>
                  <span className="pinpr-impact-panel-title">{panelTitle}</span>
                  {summary && (
                    <span className="pinpr-impact-count-pill">
                      {summary.files.length}
                      {summary.truncated ? '+' : ''}{' '}
                      {summary.files.length === 1 ? 'file' : 'files'}
                    </span>
                  )}
                </div>

                <div className="pinpr-impact-panel-actions">
                  <button
                    type="button"
                    className="pinpr-icon-btn"
                    onClick={onRefresh}
                    disabled={loading}
                    title="Refresh PR impact"
                    aria-label="Refresh PR impact"
                  >
                    <RefreshCw size={13} className={loading ? 'pinpr-spin' : ''} />
                  </button>
                  <button
                    type="button"
                    className="pinpr-icon-btn"
                    onClick={() => setCollapsed((c) => !c)}
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? 'Expand PR Impact panel' : 'Collapse PR Impact panel'}
                    title={collapsed ? 'Expand panel' : 'Collapse panel'}
                  >
                    {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                  </button>
                  <button
                    type="button"
                    className="pinpr-icon-btn"
                    onClick={onClose}
                    aria-label="Close PR Impact Lens (Esc)"
                    title="Close (Esc)"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {/* Panel Body */}
              {!collapsed && (
                <div className="pinpr-impact-panel-body pinpr-scroll">
                  {loading && !summary && (
                    <div className="pinpr-impact-skeleton-list" aria-busy="true">
                      <div className="pinpr-impact-skeleton" style={{ width: '62%' }} />
                      <div className="pinpr-impact-skeleton" style={{ width: '100%', height: 42 }} />
                      <div className="pinpr-impact-skeleton" style={{ width: '100%', height: 42 }} />
                      <div className="pinpr-impact-skeleton" style={{ width: '84%', height: 34 }} />
                    </div>
                  )}

                  {error && (
                    <div className="pinpr-impact-error" role="alert">
                      <AlertCircle
                        size={14}
                        style={{ color: 'var(--pinpr-red)', flexShrink: 0, marginTop: 1 }}
                      />
                      <div className="pinpr-impact-error-content">
                        <span>{error}</span>
                        <button
                          type="button"
                          className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                          onClick={onRefresh}
                        >
                          Retry
                        </button>
                      </div>
                    </div>
                  )}

                  {!loading && !error && !summary && (
                    <div className="pinpr-impact-empty">
                      Link a GitHub PR from the toolbar to highlight changed UI components on this page.
                    </div>
                  )}

                  {summary && (
                    <>
                      {summary.truncated && (
                        <div className="pinpr-impact-truncation-note">
                          Showing first {summary.files.length} changed files in this PR.
                        </div>
                      )}

                      {/* Optional BYOK AI Review Guide */}
                      {aiEnabled && onGenerateReviewGuide && (
                        <section className="pinpr-impact-section pinpr-guide-section">
                          <div className="pinpr-impact-section-title">
                            <span className="pinpr-impact-section-label">
                              <Sparkles size={11} />
                              <span>Review Guide</span>
                            </span>
                            {reviewGuide && (
                              <button
                                type="button"
                                className="pinpr-icon-btn"
                                disabled={reviewGuideLoading}
                                onClick={() => onGenerateReviewGuide(true)}
                                title="Regenerate review guide"
                                aria-label="Regenerate review guide"
                              >
                                <RefreshCw
                                  size={11}
                                  className={reviewGuideLoading ? 'pinpr-spin' : ''}
                                />
                              </button>
                            )}
                          </div>

                          {!reviewGuide && !reviewGuideLoading && !reviewGuideError && (
                            <button
                              type="button"
                              className="pinpr-guide-generate-btn"
                              onClick={() => onGenerateReviewGuide(false)}
                            >
                              <Sparkles size={12} />
                              <span>Generate review guide</span>
                            </button>
                          )}

                          {reviewGuideLoading && (
                            <div className="pinpr-guide-loading" aria-busy="true">
                              <Loader2 size={12} className="pinpr-spin" />
                              <span>Summarizing visual changes…</span>
                            </div>
                          )}

                          {reviewGuideError && !reviewGuideLoading && (
                            <div className="pinpr-guide-error" role="alert">
                              <span>{reviewGuideError}</span>
                              <button
                                type="button"
                                className="pinpr-ai-chip"
                                onClick={() => onGenerateReviewGuide(true)}
                              >
                                Retry
                              </button>
                            </div>
                          )}

                          {reviewGuide && !reviewGuideLoading && (
                            <div className="pinpr-guide-body">
                              <p className="pinpr-guide-summary">{reviewGuide.summary}</p>
                              {reviewGuide.items.length > 0 && (
                                <ul className="pinpr-guide-list">
                                  {reviewGuide.items.map((item) => {
                                    const checked = checkedGuideIds.has(item.id);
                                    const routeInfo = item.route
                                      ? summary.routes.find((r) => r.route === item.route)
                                      : undefined;
                                    const isCurrentRoute = item.route
                                      ? matchesImpactedRoute(currentRoute, item.route)
                                      : false;
                                    const canJumpRoute = Boolean(
                                      item.route && !routeInfo?.isDynamic && !isCurrentRoute
                                    );
                                    const hasPageMatch = Boolean(
                                      item.filename &&
                                        matches.some((m) => m.file.filename === item.filename)
                                    );

                                    return (
                                      <li
                                        key={item.id}
                                        className={`pinpr-guide-item${
                                          checked ? ' pinpr-guide-item--checked' : ''
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          className="pinpr-guide-check"
                                          role="checkbox"
                                          aria-checked={checked}
                                          aria-label={`Mark "${item.title}" as checked`}
                                          onClick={() => toggleGuideItem(item.id)}
                                        >
                                          {checked && <Check size={9} strokeWidth={3} />}
                                        </button>
                                        <div className="pinpr-guide-item-content">
                                          <div className="pinpr-guide-item-top">
                                            <span className="pinpr-guide-item-title">
                                              {item.title}
                                            </span>
                                            <span
                                              className={`pinpr-guide-focus pinpr-guide-focus--${item.focus}`}
                                            >
                                              {GUIDE_FOCUS_LABELS[item.focus]}
                                            </span>
                                          </div>
                                          <div className="pinpr-guide-item-detail">
                                            {item.detail}
                                          </div>
                                          {(item.route || hasPageMatch) && (
                                            <div className="pinpr-guide-item-links">
                                              {item.route && (
                                                <button
                                                  type="button"
                                                  className="pinpr-guide-link-chip"
                                                  disabled={!canJumpRoute}
                                                  onClick={() => {
                                                    if (canJumpRoute && item.route) {
                                                      onNavigateRoute(item.route);
                                                    }
                                                  }}
                                                  title={
                                                    isCurrentRoute
                                                      ? `${item.route} (current route)`
                                                      : canJumpRoute
                                                        ? `Navigate to ${item.route}`
                                                        : item.route
                                                  }
                                                >
                                                  <Route size={10} />
                                                  <span>{item.route}</span>
                                                </button>
                                              )}
                                              {hasPageMatch && item.filename && (
                                                <button
                                                  type="button"
                                                  className="pinpr-guide-link-chip pinpr-guide-link-chip--focus"
                                                  onClick={() =>
                                                    focusMatchByFilename(item.filename!)
                                                  }
                                                  title={`Highlight ${item.filename} on this page`}
                                                >
                                                  <FileCode2 size={10} />
                                                  <span>{getFileBasename(item.filename)}</span>
                                                </button>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          )}
                        </section>
                      )}

                      {/* Impacted Routes */}
                      {summary.routes.length > 0 && (
                        <section className="pinpr-impact-section">
                          <div className="pinpr-impact-section-title">
                            <span className="pinpr-impact-section-label">
                              <Route size={11} />
                              <span>Impacted Routes</span>
                            </span>
                            <span className="pinpr-impact-section-count">
                              {summary.routes.length}
                            </span>
                          </div>

                          <div className="pinpr-impact-routes">
                            {summary.routes.map((r) => {
                              const isCurrent = matchesImpactedRoute(currentRoute, r.route);
                              const canNavigate = !r.isDynamic && !isCurrent;
                              return (
                                <button
                                  key={r.route}
                                  type="button"
                                  className={`pinpr-impact-route-chip${
                                    isCurrent ? ' pinpr-impact-route-chip--current' : ''
                                  }${r.isDynamic ? ' pinpr-impact-route-chip--dynamic' : ''}`}
                                  disabled={!canNavigate && !isCurrent}
                                  title={
                                    isCurrent
                                      ? `${r.route} (current route)`
                                      : r.isDynamic
                                        ? `Dynamic route pattern: ${r.route}`
                                        : `Navigate to ${r.route}`
                                  }
                                  onClick={() => {
                                    if (canNavigate) {
                                      onNavigateRoute(r.route);
                                    }
                                  }}
                                >
                                  <span className="pinpr-impact-route-path">{r.route}</span>
                                  {isCurrent && (
                                    <span className="pinpr-impact-route-current-tag">
                                      · current
                                    </span>
                                  )}
                                  <span className="pinpr-impact-route-badge">
                                    {r.files.length}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      )}

                      {/* Highlighted on this page */}
                      <section className="pinpr-impact-section">
                        <div className="pinpr-impact-section-title">
                          <span>Highlighted on this page</span>
                          <span className="pinpr-impact-section-count">{matches.length}</span>
                        </div>

                        {matches.length === 0 ? (
                          <div className="pinpr-impact-empty">
                            No changed elements matched on this route.
                          </div>
                        ) : (
                          <div className="pinpr-impact-list">
                            {matches.map((match) => {
                              const isAdded = match.file.status === 'added';
                              const isActive =
                                match.id === selectedMatchId || match.id === hoveredMatchId;
                              const tokenText = formatMatchedToken(
                                match.kind,
                                match.matchedValue,
                                match.attrType
                              );
                              return (
                                <button
                                  key={match.id}
                                  type="button"
                                  className={`pinpr-impact-row${
                                    isActive ? ' pinpr-impact-row--active' : ''
                                  }`}
                                  aria-pressed={match.id === selectedMatchId}
                                  onClick={() => handleSelectMatchFromPanel(match)}
                                  onMouseEnter={() => handleEnterMatch(match.id)}
                                  onMouseLeave={() => handleLeaveMatch(match.id)}
                                >
                                  <div className="pinpr-impact-row-top">
                                    <span className="pinpr-impact-row-file">
                                      <span
                                        className={`pinpr-impact-status-dot ${
                                          isAdded
                                            ? 'pinpr-impact-status-dot--added'
                                            : 'pinpr-impact-status-dot--modified'
                                        }`}
                                        aria-hidden="true"
                                      />
                                      <span
                                        className="pinpr-impact-row-filename"
                                        title={match.file.filename}
                                      >
                                        {getFileBasename(match.file.filename)}
                                      </span>
                                    </span>
                                    <span
                                      className={`pinpr-impact-kind-chip pinpr-impact-kind-chip--${match.kind}`}
                                    >
                                      {getShortKindLabel(match.kind)}
                                    </span>
                                  </div>

                                  <div className="pinpr-impact-row-bottom">
                                    <span className="pinpr-impact-row-token" title={tokenText}>
                                      {tokenText}
                                    </span>
                                    <span className="pinpr-impact-stats">
                                      <span className="pinpr-impact-stat-add">
                                        +{match.file.additions}
                                      </span>
                                      <span className="pinpr-impact-stat-del">
                                        -{match.file.deletions}
                                      </span>
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </section>

                      {/* Other / Unmapped files */}
                      {unmappedFiles.length > 0 && (
                        <section className="pinpr-impact-section">
                          <button
                            type="button"
                            className="pinpr-impact-collapsible-btn"
                            aria-expanded={unmappedOpen}
                            onClick={() => setUnmappedOpen((o) => !o)}
                          >
                            <span className="pinpr-impact-section-label">
                              {unmappedOpen ? (
                                <ChevronDown size={12} />
                              ) : (
                                <ChevronRight size={12} />
                              )}
                              <span>Other / Unmapped files</span>
                            </span>
                            <span className="pinpr-impact-section-count">
                              {unmappedFiles.length}
                            </span>
                          </button>

                          {unmappedOpen && (
                            <div className="pinpr-impact-unmapped-list">
                              {unmappedFiles.map((file) => {
                                const url = getFileDiffUrl(file, summary.pr);
                                const isAdded = file.status === 'added';
                                return (
                                  <div key={file.filename} className="pinpr-impact-unmapped-row">
                                    <div className="pinpr-impact-unmapped-left">
                                      <FileCode2
                                        size={12}
                                        className={
                                          isAdded
                                            ? 'pinpr-impact-file-icon--added'
                                            : 'pinpr-impact-file-icon--modified'
                                        }
                                      />
                                      <span
                                        className="pinpr-impact-unmapped-name"
                                        title={file.filename}
                                      >
                                        {getFileBasename(file.filename)}
                                      </span>
                                    </div>
                                    <div className="pinpr-impact-unmapped-right">
                                      <span className="pinpr-impact-stats">
                                        <span className="pinpr-impact-stat-add">
                                          +{file.additions}
                                        </span>
                                        <span className="pinpr-impact-stat-del">
                                          -{file.deletions}
                                        </span>
                                      </span>
                                      {url && (
                                        <a
                                          href={url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="pinpr-impact-unmapped-link"
                                          title={`Open ${file.filename} on GitHub`}
                                          aria-label={`View ${file.filename} on GitHub`}
                                        >
                                          <GitHubIcon size={11.5} />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </section>
                      )}
                    </>
                  )}
                </div>
              )}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    );
  }
);

ImpactOverlay.displayName = 'ImpactOverlay';
