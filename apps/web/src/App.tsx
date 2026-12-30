import { Activity, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LibraryRail } from './components/LibraryRail';
import { SculptedFrame } from './components/SculptedFrame';
import { AuthProvider } from './lib/auth';
import { useAuth } from './lib/auth-context';
import { loadPart } from './lib/load-part';
import { RouterProvider } from './lib/router';
import { buildLoginRedirect, getNextParam, matchSpaceRoute, useRouter } from './lib/router-context';
import { LibraryView } from './views/library/LibraryView';
import { LoginView } from './views/LoginView';
import { SettingsView } from './views/SettingsView';
import './views/WorkspaceShell.css';

// The canvas on sample data. The import sits behind DEV so production builds drop it.
const DevCanvasPage = import.meta.env.DEV ? lazy(() => import('./components/canvas/DevCanvasPage')) : null;

// S3 is its own chunk, so React Flow is loaded on a space page only.
const SpaceView = lazy(() => loadPart('space', () => import('./views/SpaceView')));

function Waiting({ label, message }: { label: string; message: string }) {
  return (
    <SculptedFrame canvasLabel={label}>
      <div className="workspace-stage">
        <div className="auth-loading" role="status" aria-live="polite">
          <span className="auth-spinner auth-spinner--light" aria-hidden="true" />
          <span>{message}</span>
        </div>
      </div>
    </SculptedFrame>
  );
}

/** For a view that fails as a whole: the frame and the rail stay around the error page. */
function ViewBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useRouter();
  return (
    <ErrorBoundary
      resetKey={pathname}
      frame={(page) => (
        <SculptedFrame
          canvasLabel="Error"
          leftRail={
            pathname === '/login' ? undefined : <LibraryRail active={pathname === '/settings' ? 'settings' : 'spaces'} />
          }
        >
          {page}
        </SculptedFrame>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}

function AppRoutes() {
  const { session, loading } = useAuth();
  const { pathname, search, navigate } = useRouter();
  const isLoginRoute = pathname === '/login';
  const isKnownProtectedRoute =
    pathname === '/' || pathname === '/settings' || matchSpaceRoute(pathname) !== null;

  const userId = session?.user.id;
  const [owner, setOwner] = useState(userId);
  if (userId && userId !== owner) {
    setOwner(userId);
  }
  const [dialogOpen, setDialogOpen] = useState(false);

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

  const showLibrary = pathname === '/' && !loading && Boolean(session);
  // A session that ends while a dialog of the Library is open: the Library stays, hidden, until the same user is back.
  const keepLibrary = dialogOpen && (!session || isLoginRoute);

  function screen() {
    if (isLoginRoute) {
      return <LoginView />;
    }
    if (loading || !session) {
      return <Waiting label="Loading Subtext" message="Checking session..." />;
    }
    const spaceMatch = matchSpaceRoute(pathname);
    if (spaceMatch) {
      return (
        <Suspense fallback={<Waiting label="Space" message="Loading space..." />}>
          <SpaceView key={spaceMatch.spaceId} spaceId={spaceMatch.spaceId} />
        </Suspense>
      );
    }
    return pathname === '/settings' ? <SettingsView /> : null;
  }

  return (
    <>
      {showLibrary || keepLibrary ? (
        <Activity key={owner} mode={showLibrary ? 'visible' : 'hidden'}>
          <ViewBoundary>
            <LibraryView onDialog={setDialogOpen} />
          </ViewBoundary>
        </Activity>
      ) : null}
      <ViewBoundary>{screen()}</ViewBoundary>
    </>
  );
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
    <ErrorBoundary frame={(page) => <SculptedFrame canvasLabel="Error">{page}</SculptedFrame>}>
      <RouterProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </RouterProvider>
    </ErrorBoundary>
  );
}
