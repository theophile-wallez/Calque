import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowUpRight,
  Check,
  Clock,
  ExternalLink,
  GitPullRequest,
  Inbox,
  MessageSquare,
  Play,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { GitHubIcon, LinearIcon } from '../../shared/BrandIcons';
import type { PinThread, PrRef, SyncState } from '../../shared/types';
import { normalizeRoute } from '../../shared/url-matcher';
import type { ResolvedAnchor } from '../anchor';

export interface InboxDrawerProps {
  open: boolean;
  pr: PrRef | null;
  pins: PinThread[];
  currentRoute: string;
  resolvedMap: Map<string, ResolvedAnchor>;
  activePinId: string | null;
  syncStatus: SyncState['status'];
  lastSyncedAt?: string;
  pendingCount?: number;
  onClose: () => void;
  onSelectPin: (pin: PinThread) => void;
  onNavigateAndSelect: (pin: PinThread) => void;
  onReplayPin?: (pin: PinThread) => void;
  onSubmitAllPending?: () => void;
  onPostPendingNow?: (pin: PinThread) => void;
  onDiscardPending?: (pinId: string) => void;
  onCopyAllForAi: () => void;
  onRefresh: () => void;
}

type FilterTab = 'pending' | 'open' | 'fixed' | 'resolved' | 'all';

function formatSyncTime(iso?: string): string {
  if (!iso) return 'Not synced yet';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'Synced just now';
  if (diffSec < 60) return `Synced ${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  return `Synced ${min}m ago`;
}

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

const DRAWER_EASE = [0.32, 0.72, 0, 1] as const;
const ITEM_EASE = [0.23, 1, 0.32, 1] as const;

export const InboxDrawer: React.FC<InboxDrawerProps> = React.memo(({
  open,
  pr,
  pins,
  currentRoute,
  resolvedMap,
  activePinId,
  syncStatus,
  lastSyncedAt,
  pendingCount,
  onClose,
  onSelectPin,
  onNavigateAndSelect,
  onReplayPin,
  onSubmitAllPending,
  onPostPendingNow,
  onDiscardPending,
  onCopyAllForAi,
  onRefresh,
}) => {
  const [tab, setTab] = useState<FilterTab>('open');
  const [query, setQuery] = useState('');
  const [copiedAll, setCopiedAll] = useState(false);
  const copiedAllTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedAllTimerRef.current !== null) {
        window.clearTimeout(copiedAllTimerRef.current);
      }
    };
  }, []);

  const normalizedCurrentRoute = useMemo(() => normalizeRoute(currentRoute), [currentRoute]);

  const pinNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    let publishedIdx = 0;
    for (const p of pins) {
      if (!p.isPending) {
        publishedIdx += 1;
        map.set(p.id, publishedIdx);
      }
    }
    return map;
  }, [pins]);

  const counts = useMemo(() => {
    let pendingLocal = 0;
    let openCount = 0;
    let fixedCount = 0;
    let resolvedCount = 0;
    for (const p of pins) {
      if (p.isPending) {
        pendingLocal += 1;
        continue;
      }
      if (p.status === 'resolved') resolvedCount += 1;
      else if (p.status === 'fixed') fixedCount += 1;
      else openCount += 1;
    }
    return {
      pending: pendingCount ?? pendingLocal,
      open: openCount,
      fixed: fixedCount,
      resolved: resolvedCount,
      all: pins.length,
    };
  }, [pins, pendingCount]);

  // If the last pending pin was submitted/discarded while viewing Pending, switch back to Open
  useEffect(() => {
    if (tab === 'pending' && counts.pending === 0) {
      setTab('open');
    }
  }, [tab, counts.pending]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = pins.filter((p) => {
      if (tab === 'pending' && !p.isPending) return false;
      if (tab === 'open' && (p.isPending || p.status !== 'open')) return false;
      if (tab === 'fixed' && (p.isPending || p.status !== 'fixed')) return false;
      if (tab === 'resolved' && (p.isPending || p.status !== 'resolved')) return false;
      if (!q) return true;
      const haystack = [
        p.body,
        p.author,
        p.category,
        p.isPending ? 'pending draft unsent' : p.status,
        p.anchor.route,
        p.anchor.reactComponent ?? '',
        p.anchor.debugSource?.fileName ?? '',
        p.anchor.textSnippet ?? '',
        p.linearIssue?.identifier ?? '',
        ...p.replies.map((r) => `${r.author} ${r.body}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    const onThisPage: PinThread[] = [];
    const hiddenNeedsReplay: PinThread[] = [];
    const otherPages: PinThread[] = [];
    const detached: PinThread[] = [];

    for (const pin of filtered) {
      const pinRoute = normalizeRoute(pin.anchor.route || pin.context.route || '/');
      if (pinRoute !== normalizedCurrentRoute) {
        otherPages.push(pin);
        continue;
      }

      const resolved = resolvedMap.get(pin.id);
      if (resolved && resolved.status !== 'detached' && resolved.element) {
        onThisPage.push(pin);
      } else if (pin.replaySteps && pin.replaySteps.length > 0) {
        hiddenNeedsReplay.push(pin);
      } else {
        detached.push(pin);
      }
    }

    return { onThisPage, hiddenNeedsReplay, otherPages, detached, totalFiltered: filtered.length };
  }, [pins, tab, query, normalizedCurrentRoute, resolvedMap]);

  const prTitle = pr
    ? pr.isDemo
      ? `Demo PR #${pr.prNumber}`
      : `${pr.owner}/${pr.repo}#${pr.prNumber}`
    : 'No PR linked';

  const handleCopyAll = () => {
    onCopyAllForAi();
    setCopiedAll(true);
    if (copiedAllTimerRef.current !== null) {
      window.clearTimeout(copiedAllTimerRef.current);
    }
    copiedAllTimerRef.current = window.setTimeout(() => {
      setCopiedAll(false);
      copiedAllTimerRef.current = null;
    }, 1800);
  };

  const hasPendingTab = counts.pending > 0;
  const filterTabs: Array<{ id: FilterTab; label: string; isPendingTab?: boolean }> = [
    ...(hasPendingTab
      ? [{ id: 'pending' as const, label: `Pending (${counts.pending})`, isPendingTab: true }]
      : []),
    { id: 'open', label: `Open (${counts.open})` },
    { id: 'fixed', label: `${hasPendingTab ? 'Verify' : 'To verify'} (${counts.fixed})` },
    { id: 'resolved', label: `Resolved (${counts.resolved})` },
    { id: 'all', label: `All (${counts.all})` },
  ];

  let staggerIndex = 0;

  const renderPinCard = (
    pin: PinThread,
    kind: 'page' | 'replay' | 'other' | 'detached'
  ) => {
    const idx = staggerIndex;
    staggerIndex += 1;
    const num = pinNumberMap.get(pin.id) ?? 0;
    const isActive = pin.id === activePinId;
    const isPending = Boolean(pin.isPending);
    const isFixed = !isPending && pin.status === 'fixed';
    const isResolved = !isPending && pin.status === 'resolved';

    const handleClick = () => {
      if (kind === 'other') {
        onNavigateAndSelect(pin);
      } else {
        onSelectPin(pin);
      }
    };

    const statusDotClass = isPending
      ? 'pinpr-drawer-status-dot--pending'
      : isFixed
        ? 'pinpr-drawer-status-dot--fixed'
        : isResolved
          ? 'pinpr-drawer-status-dot--resolved'
          : 'pinpr-drawer-status-dot--open';

    const statusTitle = isPending
      ? 'Pending · unsent draft'
      : isFixed
        ? 'Fixed · awaiting verification'
        : isResolved
          ? 'Resolved'
          : 'Open';

    return (
      <motion.div
        key={`${tab}-${pin.id}`}
        role="button"
        tabIndex={0}
        className={`pinpr-drawer-item ${isPending ? 'pinpr-drawer-item--pending' : ''} ${
          isActive ? 'pinpr-drawer-item--active' : ''
        }`}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: 0.2,
          delay: Math.min(idx, 5) * 0.025,
          ease: ITEM_EASE,
        }}
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleClick();
          }
        }}
      >
        <div className="pinpr-drawer-item-top">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flexWrap: 'wrap' }}>
            <span
              className={`pinpr-drawer-status-dot ${statusDotClass}`}
              title={statusTitle}
            />
            {isPending ? (
              <span className="calque-pending-badge calque-pending-badge--sm">
                <Clock size={9} />
                Pending
              </span>
            ) : (
              <span
                className={`pinpr-drawer-item-num ${
                  isFixed
                    ? 'pinpr-drawer-item-num--fixed'
                    : isResolved
                      ? 'pinpr-drawer-item-num--resolved'
                      : ''
                }`}
              >
                {isResolved || isFixed ? <Check size={11} strokeWidth={3} /> : num}
              </span>
            )}
            <span className={`pinpr-pill pinpr-cat-${pin.category}`}>{pin.category}</span>
            {!isPending && pin.linearIssue && (
              <a
                href={pin.linearIssue.url}
                target="_blank"
                rel="noreferrer"
                className="pinpr-linear-badge"
                title={`Open Linear issue ${pin.linearIssue.identifier}`}
                onClick={(e) => e.stopPropagation()}
              >
                <LinearIcon size={10} />
                {pin.linearIssue.identifier}
                <ExternalLink size={9} />
              </a>
            )}
            {pin.motionClip && (
              <span
                className="pinpr-ctx-badge"
                style={{ color: '#fcd34d', padding: '1px 5px' }}
                title="Has Motion Clip"
              >
                <Activity size={10} />
              </span>
            )}
          </div>

          {kind === 'replay' && pin.replaySteps && pin.replaySteps.length > 0 && (
            <button
              type="button"
              className="pinpr-btn pinpr-btn--sky pinpr-btn--sm"
              onClick={(e) => {
                e.stopPropagation();
                if (onReplayPin) {
                  onReplayPin(pin);
                } else {
                  onSelectPin(pin);
                }
              }}
            >
              <Play size={10} fill="currentColor" />
              Replay
            </button>
          )}

          {kind === 'other' && (
            <span
              className="pinpr-ctx-badge"
              style={{ maxWidth: 135, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              title={`Navigate to ${pin.anchor.route}`}
            >
              {pin.anchor.route}
              <ArrowUpRight size={10} />
            </span>
          )}
        </div>

        <div className="pinpr-drawer-item-body">{pin.body}</div>

        <div className="pinpr-drawer-item-meta">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span className="pinpr-avatar" style={{ width: 17, height: 17, fontSize: 9 }}>
              {pin.authorAvatar ? (
                <img src={pin.authorAvatar} alt={pin.author} />
              ) : (
                getInitials(pin.author)
              )}
            </span>
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {pin.author}
              {pin.anchor.reactComponent ? ` · ${pin.anchor.reactComponent}` : ` · <${pin.anchor.tagName}>`}
            </span>
          </div>
          {isPending ? (
            <div className="calque-drawer-pending-actions">
              {onPostPendingNow && (
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                  style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPostPendingNow(pin);
                  }}
                  title="Publish this draft immediately"
                >
                  <Send size={9} />
                  Post now
                </button>
              )}
              {onDiscardPending && (
                <button
                  type="button"
                  className="pinpr-icon-btn pinpr-icon-btn--danger"
                  style={{ width: 22, height: 22 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDiscardPending(pin.id);
                  }}
                  title="Discard draft"
                  aria-label="Discard draft"
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          ) : (
            pin.replies.length > 0 && (
              <span
                className="pinpr-ctx-badge"
                style={{ padding: '1px 6px', fontSize: 10, gap: 3, flexShrink: 0 }}
                title={`${pin.replies.length} ${pin.replies.length === 1 ? 'reply' : 'replies'}`}
              >
                <MessageSquare size={9} />
                {pin.replies.length}
              </span>
            )
          )}
        </div>
      </motion.div>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="pinpr-drawer-backdrop"
          className="pinpr-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
        />
      )}
      {open && (
        <motion.aside
          key="pinpr-drawer"
          className="pinpr-drawer"
          initial={{ x: 'calc(100% + 24px)' }}
          animate={{ x: 0 }}
          exit={{
            x: 'calc(100% + 24px)',
            transition: { duration: 0.24, ease: DRAWER_EASE },
          }}
          transition={{ duration: 0.34, ease: DRAWER_EASE }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="pinpr-drawer-header">
            <div className="pinpr-drawer-top">
              <div className="pinpr-drawer-pr" title={`${prTitle} — ${formatSyncTime(lastSyncedAt)}`}>
                <span className={`pinpr-status-dot pinpr-status-dot--${syncStatus}`} />
                {pr && !pr.isDemo ? (
                  <GitHubIcon size={13} style={{ color: 'var(--pinpr-text-muted)' }} />
                ) : (
                  <GitPullRequest size={14} style={{ color: 'var(--pinpr-text-muted)', flexShrink: 0 }} />
                )}
                <span className="pinpr-drawer-pr-text">{prTitle}</span>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="pinpr-icon-btn"
                  onClick={onRefresh}
                  disabled={syncStatus === 'syncing'}
                  title={`Refresh pins (${formatSyncTime(lastSyncedAt)})`}
                >
                  <RefreshCw size={13} className={syncStatus === 'syncing' ? 'pinpr-spin' : ''} />
                </button>
                <button
                  type="button"
                  className="pinpr-icon-btn"
                  onClick={onClose}
                  title="Close inbox (Esc)"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Copy all for AI morph button */}
            <button
              type="button"
              className="pinpr-btn pinpr-btn--secondary"
              style={{ width: '100%', overflow: 'hidden' }}
              disabled={counts.open === 0}
              onClick={handleCopyAll}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={copiedAll ? 'copied' : 'idle'}
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ type: 'spring', duration: 0.26, bounce: 0 }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  {copiedAll ? (
                    <>
                      <Check size={13} style={{ color: 'var(--pinpr-emerald)' }} />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} />
                      <span>Copy all for AI ({counts.open})</span>
                    </>
                  )}
                </motion.span>
              </AnimatePresence>
            </button>

            {/* Filter tabs with shared-element gliding indicator */}
            <div className={`pinpr-drawer-tabs ${hasPendingTab ? 'pinpr-drawer-tabs--5' : ''}`}>
              {filterTabs.map((item) => {
                const isActive = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`pinpr-drawer-tab ${isActive ? 'pinpr-drawer-tab--active' : ''}`}
                    onClick={() => setTab(item.id)}
                    style={{
                      position: 'relative',
                      background: 'transparent',
                      boxShadow: 'none',
                      overflow: 'visible',
                      ...(item.id === 'pending' && !isActive
                        ? { color: '#fcd34d' }
                        : item.id === 'fixed' && counts.fixed > 0 && !isActive
                          ? { color: '#d8b4fe' }
                          : {}),
                    }}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="pinpr-inbox-tab"
                        className="pinpr-inbox-tab-pill"
                        style={{ borderRadius: 6 }}
                        transition={{ type: 'spring', duration: 0.3, bounce: 0.1 }}
                      />
                    )}
                    <span
                      style={{
                        position: 'relative',
                        zIndex: 1,
                        display: 'block',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {item.isPendingTab && <span className="calque-pending-tab-dot" />}
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search box */}
            <div className="pinpr-search-wrap">
              <Search size={13} className="pinpr-search-icon" />
              <input
                type="text"
                className="pinpr-input pinpr-search-input"
                placeholder="Filter pins, authors, components…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {/* Grouped pin lists */}
          <div className="pinpr-drawer-list pinpr-scroll">
            {tab === 'pending' && counts.pending > 0 && (
              <div className="calque-drawer-pending-bar">
                <span className="calque-drawer-pending-bar-text">
                  {counts.pending} staged {counts.pending === 1 ? 'comment' : 'comments'} ready to publish
                </span>
                {onSubmitAllPending && (
                  <button
                    type="button"
                    className="calque-submit-review-btn"
                    style={{ height: 26, padding: '0 10px', fontSize: 11 }}
                    onClick={onSubmitAllPending}
                  >
                    <Send size={10} />
                    Submit all
                  </button>
                )}
              </div>
            )}

            {grouped.totalFiltered === 0 ? (
              <div className="pinpr-drawer-empty">
                <Inbox size={22} style={{ opacity: 0.45 }} />
                <span>
                  {pins.length === 0
                    ? 'No pins on this PR yet. Press C to drop your first pin.'
                    : 'No pins match the current filter.'}
                </span>
              </div>
            ) : (
              <>
                {grouped.onThisPage.length > 0 && (
                  <div className="pinpr-drawer-group">
                    <div className="pinpr-drawer-group-title">
                      <span>On this page</span>
                      <span>{grouped.onThisPage.length}</span>
                    </div>
                    {grouped.onThisPage.map((p) => renderPinCard(p, 'page'))}
                  </div>
                )}

                {grouped.hiddenNeedsReplay.length > 0 && (
                  <div className="pinpr-drawer-group">
                    <div className="pinpr-drawer-group-title">
                      <span>Hidden · Needs replay</span>
                      <span>{grouped.hiddenNeedsReplay.length}</span>
                    </div>
                    {grouped.hiddenNeedsReplay.map((p) => renderPinCard(p, 'replay'))}
                  </div>
                )}

                {grouped.otherPages.length > 0 && (
                  <div className="pinpr-drawer-group">
                    <div className="pinpr-drawer-group-title">
                      <span>Other pages</span>
                      <span>{grouped.otherPages.length}</span>
                    </div>
                    {grouped.otherPages.map((p) => renderPinCard(p, 'other'))}
                  </div>
                )}

                {grouped.detached.length > 0 && (
                  <div className="pinpr-drawer-group">
                    <div className="pinpr-drawer-group-title">
                      <span>Detached</span>
                      <span>{grouped.detached.length}</span>
                    </div>
                    {grouped.detached.map((p) => renderPinCard(p, 'detached'))}
                  </div>
                )}
              </>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
});

InboxDrawer.displayName = 'InboxDrawer';
