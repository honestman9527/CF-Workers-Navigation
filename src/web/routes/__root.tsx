import type { AuthContext } from '@/features/auth/context';

import { createRootRouteWithContext, Outlet, useLocation, useRouter } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef } from 'react';

import { Toaster } from '@/components/ui/toast';
import { AppearanceDomSync } from '@/hooks/useAppearance';
import { ensureValidFocus } from '@/lib/viewTransition';

const TanStackRouterDevtools = import.meta.env.DEV
  ? lazy(() =>
      import('@tanstack/react-router-devtools').then((module) => ({
        default: module.TanStackRouterDevtools,
      })),
    )
  : null;

export const rootRoute = createRootRouteWithContext<{ auth: AuthContext }>()({
  component: RootLayout,
});

/** 各页面自持完整布局，根路由挂载唯一全局外观 DOM 同步适配器与 Toaster；开发环境挂 Devtools。 */
function RootLayout() {
  const { pathname } = useLocation();
  const router = useRouter();
  const showWallpaper = !pathname.startsWith('/admin') && pathname !== '/login';
  const previousPathnameRef = useRef<string | null>(null);

  useEffect(() => {
    if (previousPathnameRef.current === null) {
      previousPathnameRef.current = pathname;
      return;
    }
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;

    // 跨页导航（含 View Transitions 与懒加载路由）完成后，若原触发节点被卸载导致焦点落空，将焦点稳定移至新页主内容标题锚点。
    let cancelled = false;
    let rafId = 0;
    const scheduleFocusCheck = () => {
      if (cancelled) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (!cancelled) ensureValidFocus();
      });
    };
    scheduleFocusCheck();
    const unsubscribe = router.subscribe('onResolved', scheduleFocusCheck);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      unsubscribe();
    };
  }, [pathname, router]);

  return (
    <>
      <AppearanceDomSync showWallpaper={showWallpaper} />
      <Outlet />
      <Toaster />
      {TanStackRouterDevtools ? (
        <Suspense fallback={null}>
          <TanStackRouterDevtools />
        </Suspense>
      ) : null}
    </>
  );
}
