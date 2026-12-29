import { lazy, Suspense, useEffect } from 'react';
import { NOT_STARTED_COORD } from '@subtext/shared';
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
import { LoginView } from './views/LoginView';
import './views/WorkspaceShell.css';

const SPACE_VIEW_TABS: readonly ViewTabItem[] = [
  { id: 'graph', label: 'Graph' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'cast', label: 'Cast' },
  { id: 'subtext', label: 'Subtext' },
];

// The canvas on sample data. The import sits behind DEV so production builds drop it.
const DevCanvasPage = import.meta.env.DEV ? lazy(() => import('./components/canvas/DevCanvasPage')) : null;

function AuthenticatedWorkspace() {
  const { user, signOut } = useAuth();
  const { pathname, navigate } = useRouter();
  const spaceMatch = matchSpaceRoute(pathname);
  const isSettings = pathname === '/settings';
  const activeSpaceTab = spaceMatch?.subview ?? 'graph';
  const [season, episode] = NOT_STARTED_COORD;

  const railItems: IconRailItem[] = spaceMatch
    ? [
        {
          id: 'spaces',
          label: 'Spaces',
          icon: <SpacesIcon />,
          onClick: () => navigate('/'),
        },
        {
          id: 'graph',
          label: 'Graph',
          icon: <GraphIcon />,
          active: activeSpaceTab === 'graph',
          onClick: () => navigate(`/spaces/${encodeURIComponent(spaceMatch.spaceId)}`),
        },
        {
          id: 'timeline',
          label: 'Timeline',
          icon: <TimelineIcon />,
          active: activeSpaceTab === 'timeline',
          onClick: () => navigate(`/spaces/${encodeURIComponent(spaceMatch.spaceId)}/timeline`),
        },
        {
          id: 'cast',
          label: 'Cast',
          icon: <CastIcon />,
          active: activeSpaceTab === 'cast',
          onClick: () => navigate(`/spaces/${encodeURIComponent(spaceMatch.spaceId)}/cast`),
        },
        {
          id: 'subtext',
          label: 'Subtext',
          icon: <SubtextLayersIcon />,
          active: activeSpaceTab === 'subtext',
          onClick: () => navigate(`/spaces/${encodeURIComponent(spaceMatch.spaceId)}/subtext`),
        },
        {
          id: 'settings',
          label: 'Settings',
          icon: <SettingsIcon />,
          dividerBefore: true,
          onClick: () => navigate('/settings'),
        },
      ]
    : [
        {
          id: 'spaces',
          label: 'Spaces',
          icon: <SpacesIcon />,
          active: !isSettings,
          onClick: () => navigate('/'),
        },
        {
          id: 'settings',
          label: 'Settings',
          icon: <SettingsIcon />,
          active: isSettings,
          dividerBefore: true,
          onClick: () => navigate('/settings'),
        },
      ];

  const heading = isSettings
    ? 'Settings'
    : spaceMatch
      ? `Space ${spaceMatch.spaceId}`
      : 'Spaces Library';

  const description = isSettings
    ? 'BYOK provider keys, TMDB integration, and MCP access tokens will mount here in Slice 1.5.'
    : spaceMatch
      ? 'Spoiler-gated graph, cast, timeline, and subtext views will mount here in Slices 2.x–3.x.'
      : 'Your signed-in Subtext session is active. Spaces Library cards and creation flow mount here in Slice 1.5.';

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
        spaceMatch ? (
          <ViewTabs
            items={SPACE_VIEW_TABS}
            activeId={activeSpaceTab}
            onSelect={(tabId) => {
              const suffix = tabId === 'graph' ? '' : `/${tabId}`;
              navigate(`/spaces/${encodeURIComponent(spaceMatch.spaceId)}${suffix}`);
            }}
          />
        ) : undefined
      }
      leftRail={<IconRail items={railItems} />}
      bottomDock={
        spaceMatch ? <AskDock disabled statusNote="Wired in 3.6" /> : undefined
      }
      canvasLabel={heading}
    >
      <div className="workspace-stage">
        <section className="workspace-card" aria-label={heading}>
          <h1 className="workspace-title">{heading}</h1>
          <p className="workspace-copy">{description}</p>
          <div className="workspace-meta">
            <span className="workspace-dot" aria-hidden="true" />
            <span>
              PREPARE · S{String(season).padStart(2, '0')} E{String(episode).padStart(2, '0')}
            </span>
          </div>
        </section>
      </div>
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

  return <AuthenticatedWorkspace />;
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
