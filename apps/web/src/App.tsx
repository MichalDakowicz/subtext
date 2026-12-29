import { lazy, Suspense, useEffect } from 'react';
import { AskDock } from './components/AskDock';
import { IconRail, type IconRailItem } from './components/IconRail';
import {
  CastIcon,
  GraphIcon,
  LogOutIcon,
  SettingsIcon,
  SpacesIcon,
  SubtextLayersIcon,
  TimelineIcon,
} from './components/Icons';
import { SculptedFrame } from './components/SculptedFrame';
import { TopBar } from './components/TopBar';
import { ViewTabs, type ViewTabItem } from './components/ViewTabs';
import { AuthProvider } from './lib/auth';
import { useAuth } from './lib/auth-context';
import { RouterProvider } from './lib/router';
import { buildLoginRedirect, getNextParam, matchSpaceRoute, useRouter } from './lib/router-context';
import { LibraryView } from './views/library/LibraryView';
import { LoginView } from './views/LoginView';
import { SettingsView } from './views/SettingsView';
import { SpaceView } from './views/SpaceView';
import './views/WorkspaceShell.css';

const SPACE_VIEW_TABS: readonly ViewTabItem[] = [
  { id: 'graph', label: 'Graph' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'cast', label: 'Cast' },
  { id: 'subtext', label: 'Subtext' },
];

// The canvas on sample data. The import sits behind DEV so production builds drop it.
const DevCanvasPage = import.meta.env.DEV ? lazy(() => import('./components/canvas/DevCanvasPage')) : null;

function SpaceWorkspace({ spaceId, subview }: { spaceId: string; subview?: string }) {
  const { user, signOut } = useAuth();
  const { navigate } = useRouter();
  const activeSpaceTab = subview ?? 'graph';
  const spacePath = `/spaces/${encodeURIComponent(spaceId)}`;

  const railItems: IconRailItem[] = [
    { id: 'spaces', label: 'Spaces', icon: <SpacesIcon />, onClick: () => navigate('/') },
    {
      id: 'graph',
      label: 'Graph',
      icon: <GraphIcon />,
      active: activeSpaceTab === 'graph',
      onClick: () => navigate(spacePath),
    },
    {
      id: 'timeline',
      label: 'Timeline',
      icon: <TimelineIcon />,
      active: activeSpaceTab === 'timeline',
      onClick: () => navigate(`${spacePath}/timeline`),
    },
    {
      id: 'cast',
      label: 'Cast',
      icon: <CastIcon />,
      active: activeSpaceTab === 'cast',
      onClick: () => navigate(`${spacePath}/cast`),
    },
    {
      id: 'subtext',
      label: 'Subtext',
      icon: <SubtextLayersIcon />,
      active: activeSpaceTab === 'subtext',
      onClick: () => navigate(`${spacePath}/subtext`),
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <SettingsIcon />,
      dividerBefore: true,
      onClick: () => navigate('/settings'),
    },
  ];

  return (
    <SculptedFrame
      topBar={
        <TopBar
          brandHref="/"
          onBrandClick={(event) => {
            event.preventDefault();
            navigate('/');
          }}
          right={
            <>
              {user?.email ? <span className="topbar-account">{user.email}</span> : null}
              <button
                type="button"
                className="topbar-pill"
                onClick={() => {
                  void signOut().then(() => navigate('/login', { replace: true }));
                }}
              >
                <LogOutIcon size={14} />
                <span>Sign out</span>
              </button>
            </>
          }
        />
      }
      subHeader={
        <ViewTabs
          items={SPACE_VIEW_TABS}
          activeId={activeSpaceTab}
          onSelect={(tabId) => navigate(tabId === 'graph' ? spacePath : `${spacePath}/${tabId}`)}
        />
      }
      leftRail={<IconRail items={railItems} />}
      bottomDock={<AskDock disabled statusNote="Wired in 3.6" />}
      canvasLabel="Space"
    >
      <SpaceView key={spaceId} spaceId={spaceId} />
    </SculptedFrame>
  );
}

function AppRoutes() {
  const { session, loading } = useAuth();
  const { pathname, search, navigate } = useRouter();
  const isLoginRoute = pathname === '/login';
  const isKnownProtectedRoute =
    pathname === '/' || pathname === '/settings' || matchSpaceRoute(pathname) !== null;

  useEffect(() => {
    if (loading) {
      return;
    }

    if (isLoginRoute && session) {
      navigate(getNextParam(search), { replace: true });
      return;
    }

    if (!isLoginRoute && !session) {
      navigate(buildLoginRedirect(pathname, search), { replace: true });
      return;
    }

    if (!isLoginRoute && !isKnownProtectedRoute) {
      navigate('/', { replace: true });
    }
  }, [isKnownProtectedRoute, isLoginRoute, loading, navigate, pathname, search, session]);

  if (isLoginRoute) {
    return <LoginView />;
  }

  if (loading || !session) {
    return (
      <SculptedFrame canvasLabel="Loading Subtext">
        <div className="workspace-stage">
          <div className="auth-loading" role="status" aria-live="polite">
            <span className="auth-spinner auth-spinner--light" aria-hidden="true" />
            <span>Checking session...</span>
          </div>
        </div>
      </SculptedFrame>
    );
  }

  const spaceMatch = matchSpaceRoute(pathname);
  if (spaceMatch) {
    return <SpaceWorkspace spaceId={spaceMatch.spaceId} subview={spaceMatch.subview} />;
  }
  return pathname === '/settings' ? <SettingsView /> : <LibraryView />;
}

export function App() {
  if (DevCanvasPage && window.location.pathname === '/dev/canvas') {
    return (
      <Suspense fallback={null}>
        <DevCanvasPage />
      </Suspense>
    );
  }

  return (
    <RouterProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </RouterProvider>
  );
}
