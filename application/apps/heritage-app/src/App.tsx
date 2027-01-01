/* Heritage standalone. AGPL-3.0-only. */
import { StyleProvider } from '@ant-design/cssinjs';
import { ApolloProvider } from '@apollo/client/react';
import { App as AntdApp, ConfigProvider, theme as antdTheme } from 'antd';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { Account } from './pages/Account';
import { Header } from './components/Header';
import { apolloClient } from './lib/apollo';
import { AuthProvider, useAuth } from './lib/auth';
import { useI18n } from './lib/i18n';
import { ThemeProvider, useTheme } from './lib/theme';
import { InviteAccept } from './pages/InviteAccept';
import { Login } from './pages/Login';
import { Signup } from './pages/Signup';
import { Trees } from './pages/Trees';
import { TreeView } from './pages/TreeView';

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace state={{ returnTo: pathname.replace(/\/$/, '') }} />;
  return children;
}

function FooterLinks() {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const external = {
    target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer',
    'aria-description': fr ? 'Ouvre un nouvel onglet' : 'Opens in a new tab',
  } as const;
  return (
    <nav className="edition-credit" aria-label={fr ? 'Ressources Heritage' : 'Heritage resources'}>
      <a className="edition-title" href="https://tools.battersby.ca/heritage/" {...external}>Heritage</a>
      <div className="edition-links">
        <a href={`https://tools.battersby.ca/heritage/docs/${fr ? 'fr/' : ''}`} {...external}>Documentation</a>
        <a href="/heritage-source.tar.gz" download>{fr ? 'Code source' : 'Source code'}</a>
      </div>
    </nav>
  );
}

function Start() {
  const { user, loading, status } = useAuth();
  if (loading) return null;
  return <Navigate to={user ? '/trees' : status?.setupRequired ? '/signup' : '/login'} replace />;
}

const Administration = lazy(() => import('./components/Administration'));

function AccessManagement() {
  const { user } = useAuth();
  const { lang } = useI18n();
  if (user?.role !== 'ADMIN') return <Navigate to="/trees" replace />;
  return <Suspense fallback={<p className="family-loading" role="status">{lang === 'fr' ? 'Chargement…' : 'Loading…'}</p>}>
    <Administration />
  </Suspense>;
}

function Shell() {
  const { user } = useAuth();
  const path = useLocation().pathname;
  const library = path === '/trees' || path === '/trees/';
  const inTree = !library && path.startsWith('/trees/');
  // The same browser can switch accounts in another tab. Revalidate the
  // current view on return without refetching a whole tree or renewing sign-in.
  useEffect(() => {
    if (!user) return;
    let task: AbortController | null = null;
    const check = async () => {
      if (document.hidden || task) return;
      const request = new AbortController();
      task = request;
      try {
        const response = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store',
          redirect: 'error', signal: request.signal });
        const active = response.ok ? await response.json() : null;
        const denied = [401, 403, 404].includes(response.status);
        if (request.signal.aborted) return;
        if (denied) window.location.replace('/login');
        else if (active && (active.id !== user.id || active.role !== user.role ||
          JSON.stringify(active.treeRoles || {}) !== JSON.stringify(user.treeRoles || {})))
          window.location.replace('/trees');
      } catch {
        // A network interruption alone should not discard an unsaved draft.
      } finally { task = null; }
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) void check(); };
    // Re-check active sessions as well as tabs returning from the background.
    const timer = window.setInterval(() => void check(), 60_000);
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      task?.abort();
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', restored);
    };
  }, [user]);
  return (
    <div className="heritage flex min-h-dvh flex-col antialiased" data-tree={inTree || undefined}
      data-library={library && user ? true : undefined}>
      {!inTree && <Header inTree={false} />}
      <div className="flex-1">
        <Routes>
          <Route path="/" element={<Start />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/invite/:token" element={<InviteAccept />} />
          <Route path="/administration" element={<RequireAuth><AccessManagement /></RequireAuth>} />
          <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
          <Route
            path="/trees"
            element={
              <RequireAuth>
                <Trees />
              </RequireAuth>
            }
          />
          <Route
            path="/trees/:id"
            element={
              <RequireAuth>
                <TreeView />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
      {!inTree && (
        <footer className="family-footer">
          <FooterLinks />
        </footer>
      )}
    </div>
  );
}

// antd theme follows our dark mode and accent
function Themed({ children }: { children: ReactNode }) {
  const { dark } = useTheme();
  return (
    <StyleProvider layer>
      <ConfigProvider
        theme={{
          algorithm: dark
            ? antdTheme.darkAlgorithm
            : antdTheme.defaultAlgorithm,
          token: {
            colorPrimary: dark ? '#3d5d89' : '#243b5a',
            colorLink: dark ? '#b6d3fc' : '#243b5a',
            colorText: dark ? '#f7f3ed' : '#211f1c',
            colorTextSecondary: dark ? '#c1c7ce' : '#59534b',
            colorTextPlaceholder: dark ? '#c1c7ce' : '#59534b',
            colorBgContainer: dark ? '#192433' : '#fffdf9',
            colorBgElevated: dark ? '#192433' : '#fffdf9',
            colorBorder: dark ? '#778595' : '#8a847d',
            borderRadius: 6, borderRadiusLG: 12, controlHeight: 44,
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
          },
        }}
      >
        <AntdApp>{children}</AntdApp>
      </ConfigProvider>
    </StyleProvider>
  );
}

export function App() {
  return (
    <ApolloProvider client={apolloClient}>
      <ThemeProvider>
        <Themed>
          <AuthProvider>
            {/* A chart move or profile click should commit on the next paint.
                Lazy screens already provide their own loading states. */}
            <BrowserRouter useTransitions={false}>
              <Shell />
            </BrowserRouter>
          </AuthProvider>
        </Themed>
      </ThemeProvider>
    </ApolloProvider>
  );
}
