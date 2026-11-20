import React, { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SettingsProvider } from './context/SettingsContext';
import { writeSecurityEvent } from './lib/firestoreApi';
import { AdminDashboard } from './components/AdminDashboard';
import { CustomerDashboard } from './components/CustomerDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { LegalPolicyPage } from './components/LegalPolicyPage';
import { PublicProfileView } from './components/PublicProfileView';
import { SuperAdminPanel } from './components/SuperAdminPanel';

interface RouteLocationState {
  pathname: string;
  search: string;
  hash: string;
}

function getLocationState(): RouteLocationState {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
    hash: window.location.hash || '',
  };
}

function usePathname() {
  const [loc, setLoc] = useState<RouteLocationState>(getLocationState);

  useEffect(() => {
    const onPop = () => setLoc(getLocationState());
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
    };
  }, []);

  const navigate = (to: string) => {
    const currentFull = `${loc.pathname}${loc.search}${loc.hash}`;
    if (to === currentFull) return;
    window.history.pushState({}, '', to);
    setLoc(getLocationState());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return { pathname: loc.pathname, search: loc.search, hash: loc.hash, navigate };
}

function parsePublicRoute(
  pathname: string,
  search: string,
  hash: string
): { isPublicRoute: boolean; slug?: string; serial?: string } {
  // 1. Check query parameters (?p=..., ?slug=..., ?serial=..., ?nfc=...)
  const params = new URLSearchParams(search);
  const querySlug = (params.get('p') || params.get('slug') || '').trim();
  if (querySlug) return { isPublicRoute: true, slug: querySlug };
  const querySerial = (params.get('serial') || params.get('nfc') || '').trim();
  if (querySerial) return { isPublicRoute: true, serial: querySerial };

  // 2. Normalize pathname or hash path (#/p/... or #/nfc/...)
  const rawPath = hash.startsWith('#/') ? hash.slice(1) : pathname;
  const cleanPath = rawPath.replace(/\/+$/, '') || '/';
  const lower = cleanPath.toLowerCase();

  const slugPrefixes = ['/p/', '/public/', '/profile/', '/card/'];
  for (const prefix of slugPrefixes) {
    if (lower.startsWith(prefix)) {
      const rest = cleanPath.slice(prefix.length).split('/')[0] || '';
      return { isPublicRoute: true, slug: decodeURIComponent(rest.trim()) || undefined };
    }
  }
  if (lower === '/p' || lower === '/public' || lower === '/profile' || lower === '/card') {
    return { isPublicRoute: true };
  }

  const serialPrefixes = ['/nfc/', '/serial/'];
  for (const prefix of serialPrefixes) {
    if (lower.startsWith(prefix)) {
      const rest = cleanPath.slice(prefix.length).split('/')[0] || '';
      return { isPublicRoute: true, serial: decodeURIComponent(rest.trim()) || undefined };
    }
  }
  if (lower === '/nfc' || lower === '/serial') {
    return { isPublicRoute: true };
  }

  return { isPublicRoute: false };
}

function UnauthorizedView({
  attemptedPath,
  onNavigate,
}: {
  attemptedPath: string;
  onNavigate: (path: string) => void;
}) {
  const { role, firebaseUser } = useAuth();

  useEffect(() => {
    if (firebaseUser) {
      writeSecurityEvent({
        eventType: 'UNAUTHORIZED_ROUTE_ATTEMPT',
        severity: 'warning',
        detail: `User (${role}) attempted to access restricted route ${attemptedPath}`,
      });
    }
  }, [firebaseUser?.uid, attemptedPath, role]);

  const homeTarget =
    role === 'super_admin' ? '/super-admin' : role === 'admin' ? '/admin' : '/dashboard';

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-red-200 rounded-xl p-8 text-center">
        <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
        <h1 className="mt-4 text-xl font-bold text-slate-900">403 — Access Restricted</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your account role (<span className="font-mono font-semibold">{role}</span>) does not have permission to access{' '}
          <span className="font-mono">{attemptedPath}</span>.
        </p>
        <button
          type="button"
          onClick={() => onNavigate(firebaseUser ? homeTarget : '/')}
          className="mt-6 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
        >
          Return to Authorized Workspace
        </button>
      </div>
    </div>
  );
}

function RouterOutlet() {
  const { pathname, search, hash, navigate } = usePathname();
  const { firebaseUser, role, loading, authError, signInWithGoogle } = useAuth();

  // Public QR / NFC routes (always accessible immediately without auth or session loading)
  const publicRoute = parsePublicRoute(pathname, search, hash);
  const homeTarget =
    role === 'super_admin' ? '/super-admin' : role === 'admin' ? '/admin' : '/dashboard';
  const forcePublicSite = new URLSearchParams(search).get('site') === '1';

  useEffect(() => {
    if (
      !loading &&
      firebaseUser &&
      !publicRoute.isPublicRoute &&
      !forcePublicSite &&
      (pathname === '/' || pathname === '/index.html')
    ) {
      window.history.replaceState({}, '', homeTarget);
    }
  }, [loading, firebaseUser, publicRoute.isPublicRoute, forcePublicSite, pathname, homeTarget]);

  const rawRoutePath = hash.startsWith('#/') ? hash.slice(1) : pathname;
  const cleanRoutePath = rawRoutePath.replace(/\/+$/, '').toLowerCase() || '/';

  if (
    cleanRoutePath === '/privacy-policy' ||
    cleanRoutePath === '/policies/privacy-policy' ||
    cleanRoutePath === '/privacy'
  ) {
    return <LegalPolicyPage policyType="privacy" onNavigate={navigate} />;
  }

  if (
    cleanRoutePath === '/terms-of-service' ||
    cleanRoutePath === '/policies/terms-of-service' ||
    cleanRoutePath === '/terms' ||
    cleanRoutePath === '/terms-and-conditions'
  ) {
    return <LegalPolicyPage policyType="terms" onNavigate={navigate} />;
  }

  if (publicRoute.isPublicRoute) {
    return (
      <PublicProfileView
        slug={publicRoute.slug}
        serial={publicRoute.serial}
        onNavigate={navigate}
      />
    );
  }

  if (pathname === '/' || pathname === '/index.html') {
    if (!loading && firebaseUser && !forcePublicSite) {
      if (role === 'super_admin') return <SuperAdminPanel onNavigate={navigate} initialTab="overview" />;
      if (role === 'admin') return <AdminDashboard onNavigate={navigate} workspaceMode="admin" />;
      return <CustomerDashboard onNavigate={navigate} />;
    }
    return <LandingPage onNavigate={navigate} />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Verifying LIFORA session &amp; role...</div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <img
            src="/assets/aistudio/lifora-logo_c905edd0.png"
            alt="LIFORA"
            referrerPolicy="no-referrer"
            className="h-20 w-auto mx-auto object-contain"
          />
          <h1 className="mt-4 text-lg font-bold text-slate-900">Authentication Required</h1>
          <p className="mt-2 text-xs text-slate-600">
            Sign in with your verified Google account to access your LIFORA workspace.
          </p>
          {authError && (
            <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 text-left">
              {authError}
            </div>
          )}
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={async () => {
                const resolved = await signInWithGoogle();
                if (resolved === 'super_admin') navigate('/super-admin');
                else if (resolved === 'admin') navigate('/admin');
                else if (resolved === 'customer') navigate('/dashboard');
              }}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Sign In with Google
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Back to Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Protected Role-Based Routing
  if (pathname === '/dashboard' || pathname.startsWith('/dashboard/')) {
    return <CustomerDashboard onNavigate={navigate} />;
  }

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    if (role !== 'admin' && role !== 'super_admin') {
      return <UnauthorizedView attemptedPath={pathname} onNavigate={navigate} />;
    }
    return <AdminDashboard onNavigate={navigate} workspaceMode="admin" />;
  }

  if (pathname === '/super-admin/role-management') {
    if (role !== 'super_admin') {
      return <UnauthorizedView attemptedPath={pathname} onNavigate={navigate} />;
    }
    return <SuperAdminPanel onNavigate={navigate} initialTab="role-management" />;
  }

  if (pathname === '/super-admin' || pathname.startsWith('/super-admin/')) {
    if (role !== 'super_admin') {
      return <UnauthorizedView attemptedPath={pathname} onNavigate={navigate} />;
    }
    return <SuperAdminPanel onNavigate={navigate} initialTab="overview" />;
  }

  if (pathname === '/unauthorized') {
    return <UnauthorizedView attemptedPath="/restricted" onNavigate={navigate} />;
  }

  // Fallback to logged-in role dashboard or public home
  if (role === 'super_admin') return <SuperAdminPanel onNavigate={navigate} initialTab="overview" />;
  if (role === 'admin') return <AdminDashboard onNavigate={navigate} workspaceMode="admin" />;
  return <CustomerDashboard onNavigate={navigate} />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SettingsProvider>
          <RouterOutlet />
        </SettingsProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
