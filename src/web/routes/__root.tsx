import type { AuthContext } from '@/features/auth/context';

import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

import { Toaster } from '@/components/ui/toast';
import { useAppearanceEffect } from '@/hooks/useAppearance';
import { useThemeEffect } from '@/hooks/useTheme';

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

/** 各页面自持完整布局，根路由同步全局主题/外观变量并挂载唯一全局 Toaster；开发环境挂 Devtools。 */
function RootLayout() {
  useThemeEffect();
  useAppearanceEffect();

  return (
    <>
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
