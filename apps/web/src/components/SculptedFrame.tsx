import { useContext, type ReactNode } from 'react';
import { RouterContext } from '../lib/router-context';
import { ErrorBoundary } from './ErrorBoundary';
import './SculptedFrame.css';

export interface SculptedFrameProps {
  children: ReactNode;
  topBar?: ReactNode;
  subHeader?: ReactNode;
  leftRail?: ReactNode;
  bottomDock?: ReactNode;
  /** Lies over the canvas, on top of the dock. On a phone it takes its own room. */
  aboveDock?: ReactNode;
  scrollBody?: boolean;
  bodyClassName?: string;
  canvasLabel?: string;
}

function ConcaveFillet({ className }: { className: string }) {
  return (
    <svg className={`sculpted-fillet ${className}`} viewBox="0 0 17 17" aria-hidden="true">
      <path d="M0 0 L1 0 A16 16 0 0 0 17 16 L17 17 L0 17 Z" fill="var(--chassis)" />
    </svg>
  );
}

export function SculptedFrame({
  children,
  topBar,
  subHeader,
  leftRail,
  bottomDock,
  aboveDock,
  scrollBody = true,
  bodyClassName,
  canvasLabel = 'Subtext workspace',
}: SculptedFrameProps) {
  const pathname = useContext(RouterContext)?.pathname;
  const bodyClasses = [
    'sculpted-body',
    scrollBody ? '' : 'sculpted-body--fixed',
    leftRail ? 'sculpted-body--with-rail' : '',
    bottomDock ? 'sculpted-body--with-dock' : '',
    bodyClassName ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="sculpted-frame">
      <div className="sculpted-canvas">
        {topBar ? <div className="sculpted-top-bar">{topBar}</div> : null}
        {subHeader ? <div className="sculpted-sub-header">{subHeader}</div> : null}

        {leftRail ? (
          <aside className="sculpted-left-rail" aria-label="Workspace navigation">
            <ConcaveFillet className="sculpted-fillet--rail-top" />
            <ConcaveFillet className="sculpted-fillet--rail-bottom" />
            {leftRail}
          </aside>
        ) : null}

        <main className={bodyClasses} aria-label={canvasLabel}>
          {/* What fails in here leaves the bars, the tabs and the rail usable. */}
          <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
        </main>

        {bottomDock ? (
          <div className="sculpted-bottom-dock-wrap">
            {aboveDock}
            <div className="sculpted-bottom-dock">
              <ConcaveFillet className="sculpted-fillet--dock-left" />
              <ConcaveFillet className="sculpted-fillet--dock-right" />
              <ConcaveFillet className="sculpted-fillet--mobile-tl" />
              <ConcaveFillet className="sculpted-fillet--mobile-tr" />
              {bottomDock}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
