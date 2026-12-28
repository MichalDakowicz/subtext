import { createContext, useContext } from 'react';

export interface NavigateOptions {
  replace?: boolean;
}

export interface RouterContextValue {
  pathname: string;
  search: string;
  navigate: (to: string, options?: NavigateOptions) => void;
}

export const RouterContext = createContext<RouterContextValue | null>(null);

export function useRouter(): RouterContextValue {
  const value = useContext(RouterContext);
  if (!value) {
    throw new Error('useRouter must be used within a RouterProvider');
  }
  return value;
}

export function sanitizeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  if (raw === '/login' || raw.startsWith('/login?')) {
    return '/';
  }
  return raw;
}

export function getNextParam(search: string): string {
  const params = new URLSearchParams(search);
  return sanitizeNextPath(params.get('next'));
}

export function buildLoginRedirect(pathname: string, search: string): string {
  const fullPath = `${pathname}${search}`;
  const safeNext = sanitizeNextPath(fullPath);
  if (safeNext === '/') {
    return '/login';
  }
  return `/login?next=${encodeURIComponent(safeNext)}`;
}

export function matchSpaceRoute(pathname: string): { spaceId: string; subview?: string } | null {
  const match = /^\/spaces\/([^/]+)(?:\/(cast|timeline|subtext))?\/?$/.exec(pathname);
  if (!match) {
    return null;
  }
  return {
    spaceId: decodeURIComponent(match[1] ?? ''),
    subview: match[2],
  };
}
