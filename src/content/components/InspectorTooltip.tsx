import React, { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Code2 } from 'lucide-react';
import { buildIdeUrl } from '../../shared/protocol';
import type { DebugSourceInfo, ElementStyleSnapshot, IdeScheme } from '../../shared/types';
import type { DistanceMeasurement } from '../inspector';

export interface InspectorTooltipProps {
  active?: boolean;
  element: HTMLElement | null;
  rect: DOMRect | null;
  styles: ElementStyleSnapshot | null;
  reactComponent?: string;
  lockedElement?: HTMLElement | null;
  lockedRect?: DOMRect | null;
  distanceMeasurement?: DistanceMeasurement | null;
  debugSource?: DebugSourceInfo;
  ideScheme?: IdeScheme;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

function isTransparent(color: string): boolean {
  const c = color.replace(/\s+/g, '').toLowerCase();
  return c === 'transparent' || c === 'rgba(0,0,0,0)' || c === '';
}

function firstFontFamily(fontFamily: string): string {
  const first = fontFamily.split(',')[0];
  return first ? first.trim().replace(/^["']|["']$/g, '') : fontFamily;
}

function formatDebugSourceLabel(source: DebugSourceInfo): string {
  const normalized = source.fileName.replace(/\\/g, '/');
  const base = normalized.split('/').pop() || source.fileName;
  return source.lineNumber ? `${base}:${source.lineNumber}` : base;
}

export const InspectorTooltip: React.FC<InspectorTooltipProps> = React.memo(({
  active = true,
  element,
  rect,
  styles,
  reactComponent,
  lockedElement = null,
  lockedRect = null,
  distanceMeasurement = null,
  debugSource,
  ideScheme = 'cursor',
}) => {
  const hudRef = useRef<HTMLDivElement | null>(null);
  const [measuredHudHeight, setMeasuredHudHeight] = useState<number>(0);

  const hasHud = Boolean(active && element && rect && styles);
  const hasLines = Boolean(active && distanceMeasurement && distanceMeasurement.lines.length > 0);

  useLayoutEffect(() => {
    if (!hasHud) return;
    const el = hudRef.current;
    if (!el) return;
    const h = el.offsetHeight;
    if (h > 0 && h !== measuredHudHeight) {
      setMeasuredHudHeight(h);
    }
  }, [hasHud, element, debugSource, styles, measuredHudHeight]);

  let hudLeft = 12;
  let hudTop = 12;
  let isAbove = false;
  if (rect) {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const hudW = 300;
    const hudH = measuredHudHeight > 0 ? measuredHudHeight : debugSource ? 270 : 245;
    const gap = 14;
    const bottomSafe = vh - 72; // clamp above bottom floating toolbar

    hudTop = rect.bottom + gap;
    if (hudTop + hudH > bottomSafe) {
      const above = rect.top - hudH - gap;
      if (above >= 12) {
        hudTop = above;
        isAbove = true;
      } else {
        hudTop = Math.max(12, Math.min(rect.top, bottomSafe - hudH));
        isAbove = hudTop + hudH / 2 < rect.top + rect.height / 2;
      }
    }

    hudLeft = rect.left;
    if (hudLeft + hudW > vw - 12) {
      hudLeft = vw - hudW - 12;
    }
    if (hudLeft < 12) {
      hudLeft = 12;
    }
  }

  const tag = element ? element.tagName.toLowerCase() : '';
  const cssVarEntries = styles ? Object.entries(styles.cssVariables).slice(0, 6) : [];
  const topClasses = styles ? styles.classes.slice(0, 5) : [];
  const hasGap = Boolean(styles?.gap && styles.gap !== 'normal' && styles.gap !== '0px');
  const hasRadius = Boolean(styles?.borderRadius && styles.borderRadius !== '0px');
  const isHoveringLocked = Boolean(lockedElement && element === lockedElement);
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  return (
    <>
      {/* Locked element outline (1:1 immediate) */}
      {active && lockedRect && (
        <div
          className="pinpr-inspector-locked"
          style={{
            left: lockedRect.left,
            top: lockedRect.top,
            width: Math.max(2, lockedRect.width),
            height: Math.max(2, lockedRect.height),
          }}
        >
          <div
            className={`pinpr-inspector-locked-tag${
              lockedRect.top < 26 ? ' pinpr-inspector-locked-tag--inside' : ''
            }`}
          >
            Locked · {Math.round(lockedRect.width)} × {Math.round(lockedRect.height)}
          </div>
        </div>
      )}

      {/* Blue Figma/Vercel hover highlight box (1:1 immediate) */}
      {active && element && rect && styles && !isHoveringLocked && (
        <div
          className="pinpr-inspector-box"
          style={{
            left: rect.left,
            top: rect.top,
            width: Math.max(2, rect.width),
            height: Math.max(2, rect.height),
          }}
        >
          <div
            className={`pinpr-inspector-dims${
              rect.bottom > vh - 28 ? ' pinpr-inspector-dims--inside' : ''
            }`}
          >
            {Math.round(styles.width)} × {Math.round(styles.height)}
          </div>
        </div>
      )}

      {/* Figma-style Alt Distance Measurement Redlines (1:1 immediate) */}
      {hasLines && distanceMeasurement && (
        <>
          <svg className="pinpr-ruler-svg" aria-hidden="true">
            {distanceMeasurement.lines.map((line, idx) => {
              const isHoriz = line.orientation === 'horizontal';
              const cap = 3.5;
              return (
                <g key={`ruler-${idx}`}>
                  {line.guide && (
                    <line
                      x1={line.guide.x1}
                      y1={line.guide.y1}
                      x2={line.guide.x2}
                      y2={line.guide.y2}
                      stroke="#ef4444"
                      strokeWidth={1}
                      strokeDasharray="3 3"
                      strokeOpacity={0.78}
                    />
                  )}
                  <line
                    x1={line.x1}
                    y1={line.y1}
                    x2={line.x2}
                    y2={line.y2}
                    stroke="#ef4444"
                    strokeWidth={1}
                  />
                  {isHoriz ? (
                    <>
                      <line
                        x1={line.x1}
                        y1={line.y1 - cap}
                        x2={line.x1}
                        y2={line.y1 + cap}
                        stroke="#ef4444"
                        strokeWidth={1}
                      />
                      <line
                        x1={line.x2}
                        y1={line.y2 - cap}
                        x2={line.x2}
                        y2={line.y2 + cap}
                        stroke="#ef4444"
                        strokeWidth={1}
                      />
                    </>
                  ) : (
                    <>
                      <line
                        x1={line.x1 - cap}
                        y1={line.y1}
                        x2={line.x1 + cap}
                        y2={line.y1}
                        stroke="#ef4444"
                        strokeWidth={1}
                      />
                      <line
                        x1={line.x2 - cap}
                        y1={line.y2}
                        x2={line.x2 + cap}
                        y2={line.y2}
                        stroke="#ef4444"
                        strokeWidth={1}
                      />
                    </>
                  )}
                </g>
              );
            })}
          </svg>

          {distanceMeasurement.lines.map((line, idx) => (
            <div
              key={`ruler-pill-${idx}`}
              className="pinpr-ruler-pill"
              style={{
                left: line.labelX,
                top: line.labelY,
              }}
            >
              {line.distance}px
            </div>
          ))}
        </>
      )}

      {/* Floating Inspector HUD */}
      <AnimatePresence>
        {hasHud && element && rect && styles && (
          <motion.div
            ref={hudRef}
            key="inspector-hud"
            className={`pinpr-inspector-hud${lockedElement ? ' pinpr-inspector-hud--locked' : ''}`}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{
              opacity: 0,
              scale: 0.96,
              transition: { duration: 0.1, ease: EASE_OUT },
            }}
            transition={{ duration: 0.14, ease: EASE_OUT }}
            style={{
              left: hudLeft,
              top: hudTop,
              transformOrigin: isAbove ? 'bottom left' : 'top left',
            }}
            onPointerDown={lockedElement ? (e) => e.stopPropagation() : undefined}
            onClick={lockedElement ? (e) => e.stopPropagation() : undefined}
          >
            <div className="pinpr-inspector-title">
              <span className="pinpr-inspector-tag">&lt;{tag}&gt;</span>
              {reactComponent && (
                <span className="pinpr-inspector-comp" title={reactComponent}>
                  · {reactComponent}
                </span>
              )}
            </div>

            {debugSource && (
              <div>
                <a
                  href={buildIdeUrl(debugSource, ideScheme)}
                  className="pinpr-ide-link"
                  title={`Open ${debugSource.fileName} in ${ideScheme}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Code2 size={10} />
                  {formatDebugSourceLabel(debugSource)}
                  <ArrowUpRight size={10} />
                </a>
              </div>
            )}

            <div className="pinpr-inspector-grid">
              <span className="pinpr-inspector-key">Type</span>
              <span className="pinpr-inspector-val" title={styles.fontFamily}>
                {styles.fontSize} / {styles.lineHeight} · {styles.fontWeight} ·{' '}
                {firstFontFamily(styles.fontFamily)}
              </span>

              <span className="pinpr-inspector-key">Color</span>
              <span className="pinpr-inspector-val">
                <span
                  className="pinpr-swatch"
                  style={{ backgroundColor: styles.color }}
                />
                <span>{styles.color}</span>
              </span>

              {!isTransparent(styles.backgroundColor) && (
                <>
                  <span className="pinpr-inspector-key">Fill</span>
                  <span className="pinpr-inspector-val">
                    <span
                      className="pinpr-swatch"
                      style={{ backgroundColor: styles.backgroundColor }}
                    />
                    <span>{styles.backgroundColor}</span>
                  </span>
                </>
              )}

              <span className="pinpr-inspector-key">Padding</span>
              <span className="pinpr-inspector-val">{styles.padding}</span>

              <span className="pinpr-inspector-key">Margin</span>
              <span className="pinpr-inspector-val">{styles.margin}</span>

              {(hasGap || hasRadius) && (
                <>
                  <span className="pinpr-inspector-key">
                    {hasGap && hasRadius ? 'Gap / R' : hasGap ? 'Gap' : 'Radius'}
                  </span>
                  <span className="pinpr-inspector-val">
                    {hasGap && hasRadius
                      ? `${styles.gap} · r ${styles.borderRadius}`
                      : hasGap
                        ? styles.gap
                        : styles.borderRadius}
                  </span>
                </>
              )}
            </div>

            {(cssVarEntries.length > 0 || topClasses.length > 0) && (
              <div className="pinpr-token-list">
                {cssVarEntries.map(([name, val]) => (
                  <span
                    key={name}
                    className="pinpr-token-chip"
                    title={`${name}: ${val}`}
                  >
                    {name}
                  </span>
                ))}
                {topClasses.map((cls) => (
                  <span
                    key={cls}
                    className="pinpr-token-chip"
                    style={{ color: '#cbd5e1' }}
                  >
                    .{cls}
                  </span>
                ))}
              </div>
            )}

            <div className="pinpr-inspector-footer">
              <span>
                {lockedElement
                  ? 'Hold Alt to measure · Click to unlock'
                  : 'Hold Alt to measure · Click to lock target'}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
});

InspectorTooltip.displayName = 'InspectorTooltip';
