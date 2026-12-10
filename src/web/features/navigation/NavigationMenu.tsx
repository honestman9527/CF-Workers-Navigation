import {
  DEFAULT_CUSTOM_PALETTE_COLOR,
  type Palette,
  type ResolvedTheme,
  type Theme,
} from '@shared';
import { LayoutDashboard, LogIn, LogOut, Settings2 } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { ThemePalettePanel } from '@/features/settings/ThemePaletteControls';

import { FrontButton } from './controls';

export function NavigationMenu({
  theme,
  resolvedTheme,
  setTheme,
  palette,
  setPalette,
  customPaletteColor = DEFAULT_CUSTOM_PALETTE_COLOR,
  setCustomPaletteColor,
  authed,
  loggingOut,
  onAdmin,
  onLogin,
  onLogout,
}: {
  theme: Theme;
  resolvedTheme?: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  palette: Palette;
  setPalette: (palette: Palette) => void;
  customPaletteColor?: string;
  setCustomPaletteColor?: (color: string) => void;
  authed: boolean;
  loggingOut: boolean;
  onAdmin: () => void;
  onLogin: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<FrontButton aria-label="打开菜单" className="size-10 p-0" />}>
        <Settings2 aria-hidden="true" className="size-4" />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={8}
        aria-label="导航菜单与外观设置"
        className="w-64 max-w-[calc(100dvw-1.5rem)] gap-0 rounded-2xl border-border/80 bg-popover/96 p-2.5 shadow-2xl"
      >
        <ThemePalettePanel
          theme={theme}
          resolvedTheme={resolvedTheme}
          setTheme={setTheme}
          palette={palette}
          setPalette={setPalette}
          customPaletteColor={customPaletteColor}
          setCustomPaletteColor={setCustomPaletteColor}
          showMetaBadges={false}
        />
        <Separator className="my-2" />
        <div className="flex flex-col gap-0.5">
          {authed ? (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  onAdmin();
                }}
                className="min-h-10 w-full justify-start gap-2.5 rounded-xl px-3 text-sm font-normal"
              >
                <LayoutDashboard aria-hidden="true" className="size-4 text-muted-foreground" />
                管理后台
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={loggingOut}
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="min-h-10 w-full justify-start gap-2.5 rounded-xl px-3 text-sm font-normal text-destructive hover:bg-destructive/12 hover:text-destructive"
              >
                <LogOut aria-hidden="true" className="size-4" />
                {loggingOut ? '退出中…' : '退出登录'}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                onLogin();
              }}
              className="min-h-10 w-full justify-start gap-2.5 rounded-xl px-3 text-sm font-normal"
            >
              <LogIn aria-hidden="true" className="size-4 text-muted-foreground" />
              管理员登录
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
