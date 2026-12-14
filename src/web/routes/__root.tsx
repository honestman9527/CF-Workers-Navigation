import type { AuthContext } from '@/features/auth/context';

import { createRootRouteWithContext, Outlet, useLocation } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

import { Toaster } from '@/components/ui/toast';
import { AppearanceDomSync } from '@/hooks/useAppearance';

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
  const showWallpaper = !pathname.startsWith('/admin') && pathname !== '/login';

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
