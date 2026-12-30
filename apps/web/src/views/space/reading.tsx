import { useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Confidence } from '../../components/canvas/NodeSummary';
import { safeUrl } from '../../lib/safe-url';
import type { Line } from './subtext';
import { ScrollMemory } from './scroll-memory';
import './reading.css';

/** The scrolling page of Timeline, Cast and Subtext. It comes back where it was left. */
export function Page({ view, wide = false, children }: { view: string; wide?: boolean; children: ReactNode }) {
  const memory: RefObject<Map<string, number>> = useContext(ScrollMemory);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    page.current!.scrollTop = memory.current.get(view) ?? 0;
  }, [memory, view]);
  return (
    <div className="read-page" ref={page} onScroll={(event) => memory.current.set(view, event.currentTarget.scrollTop)}>
      <div className={`read-column${wide ? ' read-column--wide' : ''}`}>{children}</div>
    </div>
  );
}

export function Source({ url, label }: { url: string | null; label: string | null }) {
  const href = safeUrl(url);
  if (!href) return label ? <span>{label}</span> : null;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer">
      {/* Only the site: the rest of an address can tell how it ends. */}
      {label ?? new URL(href).hostname.replace(/^www\./, '')}
    </a>
  );
}

/** One statement with what it rests on. */
export function Statement({ line, className }: { line: Line; className: string }) {
  return (
    <div className={className}>
      <p>{line.text}</p>
      <span className="read-cite">
        <Confidence interpretation={line.confidence === 'interpretation'} />
        {line.sourceTimestamp ? <span className="mono">{line.sourceTimestamp}</span> : null}
        <Source url={line.sourceUrl} label={line.sourceLabel} />
      </span>
    </div>
  );
}

export function OpenInGraph({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button type="button" className="read-link" aria-label={`Open ${name} in graph`} onClick={onOpen}>
      Open in graph
    </button>
  );
}
