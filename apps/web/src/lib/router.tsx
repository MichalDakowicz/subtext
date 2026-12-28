import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { RouterContext, type NavigateOptions, type RouterContextValue } from './router-context';

export interface RouterProviderProps {
  children: ReactNode;
}

function readWindowLocation(): { pathname: string; search: string } {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

export function RouterProvider({ children }: RouterProviderProps) {
  const [location, setLocation] = useState(readWindowLocation);

  useEffect(() => {
    const handlePopState = () => {
      setLocation(readWindowLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: string, options?: NavigateOptions) => {
    const target = new URL(to, window.location.origin);
    const nextUrl = `${target.pathname}${target.search}${target.hash}`;

    if (options?.replace) {
      window.history.replaceState(null, '', nextUrl);
    } else {
      window.history.pushState(null, '', nextUrl);
    }

    setLocation({
      pathname: target.pathname || '/',
      search: target.search || '',
    });
  }, []);

  const value = useMemo<RouterContextValue>(
    () => ({
      pathname: location.pathname,
      search: location.search,
      navigate,
    }),
    [location.pathname, location.search, navigate],
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}
