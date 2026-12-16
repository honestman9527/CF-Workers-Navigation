import { RouterProvider } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { resolveAuthRedirect } from '@/features/auth/redirect';
import { useAuth } from '@/features/auth/useAuth';
import { router } from '@/router';

export default function App() {
  const auth = useAuth();
  const { authed, loading } = auth;
  const previousAuth = useRef(false);
  const [offline, setOffline] = useState(!navigator.onLine);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // 认证结果确定后才同步路由：刷新受保护页面时，首次匹配会使用已确认的 auth context。
  useEffect(() => {
    if (loading) return;

    const wasAuthed = previousAuth.current;
    previousAuth.current = authed;
    const location = router.state.location;
    if (wasAuthed && !authed && location.pathname.startsWith('/admin')) {
      void router.navigate({
        to: '/',
        replace: true,
      });
      return;
    }

    if (authed && location.pathname === '/login') {
      const redirect = resolveAuthRedirect(location.search.redirect);
      void router.navigate({ href: redirect ?? '/', replace: true });
    }
  }, [authed, loading]);

  if (loading) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-muted-foreground">
        正在打开书签柜…
      </main>
    );
  }

  return (
    <>
      {offline ? (
        <div
          role="status"
          className="sticky top-0 z-50 bg-secondary px-4 py-2 text-center text-sm text-muted-foreground"
        >
          当前处于离线状态，仅能查看已缓存的公开内容，恢复网络后可刷新。
        </div>
      ) : null}
      <RouterProvider key={authed ? 'admin' : 'public'} router={router} context={{ auth }} />
    </>
  );
}
