import { useCallback, useEffect, useState } from 'react';
import { CustomerPortalHome } from './components/CustomerPortalHome';
import { MobileSessionApp } from './components/mobile/MobileSessionApp';

function extractSessionTokenFromUrl(pathname: string, search: string): string | null {
  const pathMatch = pathname.match(/^(?:\/(?:m|my))?\/s\/([^/?#]+)/);
  if (pathMatch?.[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim() || null;
    } catch {
      return pathMatch[1].trim() || null;
    }
  }
  const params = new URLSearchParams(search);
  const queryToken = params.get('token')?.trim();
  return queryToken || null;
}

export default function App() {
  const [sessionToken, setSessionToken] = useState<string | null>(() =>
    extractSessionTokenFromUrl(window.location.pathname, window.location.search)
  );

  useEffect(() => {
    const onPopState = () => {
      setSessionToken(extractSessionTokenFromUrl(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleOpenSessionToken = useCallback((token: string) => {
    const nextUrl = `/m/s/${encodeURIComponent(token)}`;
    if (window.location.pathname !== nextUrl) {
      window.history.pushState({}, '', nextUrl);
    }
    setSessionToken(token);
  }, []);

  const handleGoPortalHome = useCallback((openBooking?: boolean) => {
    const nextUrl = openBooking ? '/my?new=1' : '/my';
    window.history.pushState({}, '', nextUrl);
    setSessionToken(null);
  }, []);

  if (sessionToken) {
    return (
      <MobileSessionApp
        key={sessionToken}
        sessionToken={sessionToken}
        onSwitchOrderToken={handleOpenSessionToken}
        onGoHome={handleGoPortalHome}
      />
    );
  }

  return <CustomerPortalHome onOpenSessionToken={handleOpenSessionToken} />;
}
