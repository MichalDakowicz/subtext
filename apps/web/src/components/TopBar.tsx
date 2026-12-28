import type { MouseEventHandler, ReactNode } from 'react';
import { SubtextMarkIcon } from './Icons';
import './ShellChrome.css';

export interface WordmarkProps {
  size?: 'md' | 'lg';
  href?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export function Wordmark({ size = 'md', href, onClick }: WordmarkProps) {
  const iconSize = size === 'lg' ? 16 : 14;
  const className = `subtext-wordmark${size === 'lg' ? ' subtext-wordmark--lg' : ''}`;
  const content = (
    <>
      <span className="subtext-wordmark-mark" aria-hidden="true">
        <SubtextMarkIcon size={iconSize} />
      </span>
      <span>
        Subtext
        <span className="subtext-wordmark-stop" aria-hidden="true" />
      </span>
    </>
  );

  if (href) {
    return (
      <a href={href} className={className} onClick={onClick} aria-label="Subtext home">
        {content}
      </a>
    );
  }

  return <span className={className}>{content}</span>;
}

export interface TopBarProps {
  brandHref?: string;
  onBrandClick?: MouseEventHandler<HTMLAnchorElement>;
  left?: ReactNode;
  center?: ReactNode;
  right?: ReactNode;
}

export function TopBar({ brandHref = '/', onBrandClick, left, center, right }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <Wordmark href={brandHref} onClick={onBrandClick} />
        {left}
      </div>
      <div className="topbar-center">{center}</div>
      <div className="topbar-right">{right}</div>
    </header>
  );
}
