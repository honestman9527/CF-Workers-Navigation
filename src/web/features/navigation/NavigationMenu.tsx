import { Menu } from '@base-ui/react/menu';
import {
  CUSTOM_PALETTE_SWATCHES,
  DEFAULT_CUSTOM_PALETTE_COLOR,
  deriveCustomPaletteTokens,
  isPalette,
  isTheme,
  normalizeHexColor,
  PALETTE_OPTIONS,
  type Palette,
  type ResolvedTheme,
  type Theme,
} from '@shared';
import { Check, LayoutDashboard, LogIn, LogOut, Monitor, Moon, Settings2, Sun } from 'lucide-react';

import { cn } from '@/lib/utils';

import { FrontButton } from './controls';

const menuItem =
  'flex min-h-10 cursor-default items-center gap-2.5 rounded-xl px-3 text-sm outline-none transition-colors data-highlighted:bg-accent data-highlighted:text-foreground data-disabled:opacity-40';

const themeSegmentItem =
  'group flex min-h-11 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium text-muted-foreground transition-[background-color,color,box-shadow] outline-none data-checked:bg-card data-checked:text-foreground data-checked:shadow-xs data-checked:ring-1 data-checked:ring-primary/25 data-highlighted:text-foreground';

const paletteCardItem =
  'flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border border-border/65 bg-background/45 px-2.5 text-xs font-medium text-muted-foreground transition-colors outline-none data-checked:border-primary/45 data-checked:bg-accent data-checked:text-foreground data-highlighted:border-border-strong data-highlighted:bg-secondary/70 data-highlighted:text-foreground pointer-coarse:min-h-11';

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
  const isDark = resolvedTheme === 'dark';
  const normalizedCustom = normalizeHexColor(customPaletteColor);
  const customTokens = deriveCustomPaletteTokens(normalizedCustom);
  const customSwatch = isDark ? customTokens.darkPrimary : customTokens.lightPrimary;

  return (
    <Menu.Root>
      <Menu.Trigger render={<FrontButton aria-label="打开菜单" className="size-10 p-0" />}>
        <Settings2 aria-hidden="true" className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="end"
          sideOffset={8}
          className="z-50 max-w-[calc(100dvw-1.5rem)]"
        >
          <Menu.Popup className="front-surface glass-surface overlay-popup w-64 max-w-[calc(100dvw-1.5rem)] origin-(--transform-origin) rounded-2xl border border-border/80 bg-popover/96 p-2.5 text-popover-foreground shadow-2xl outline-none">
            <Menu.Group>
              <Menu.GroupLabel className="px-1 pb-1.5 text-xs font-semibold text-muted-foreground">
                主题
              </Menu.GroupLabel>
              <Menu.RadioGroup
                value={theme}
                onValueChange={(value) => {
                  if (isTheme(value)) setTheme(value);
                }}
                className="grid grid-cols-3 gap-1 rounded-xl border border-border/60 bg-secondary/75 p-1"
              >
                {(
                  [
                    { value: 'light', label: '亮色', icon: Sun },
                    { value: 'dark', label: '暗色', icon: Moon },
                    { value: 'system', label: '跟随系统', icon: Monitor },
                  ] as const
                ).map(({ value, label, icon: Icon }) => (
                  <Menu.RadioItem key={value} value={value} className={themeSegmentItem}>
                    <Icon className="size-4 transition-colors group-data-checked:text-primary" />
                    <span>{label}</span>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator className="my-2.5 h-px bg-border/70" />
            <Menu.Group>
              <Menu.GroupLabel className="px-1 pb-1.5 text-xs font-semibold text-muted-foreground">
                主题色
              </Menu.GroupLabel>
              <Menu.RadioGroup
                value={palette}
                onValueChange={(value) => {
                  if (isPalette(value)) setPalette(value);
                }}
                className="grid grid-cols-2 gap-1.5"
              >
                {PALETTE_OPTIONS.map((option) => (
                  <Menu.RadioItem key={option.id} value={option.id} className={paletteCardItem}>
                    <span
                      aria-hidden="true"
                      className="size-3 shrink-0 rounded-full ring-1 ring-black/15 forced-color-adjust-none dark:ring-white/20"
                      style={{ backgroundColor: isDark ? option.dark : option.light }}
                    />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    <Menu.RadioItemIndicator className="shrink-0">
                      <Check className="size-3.5 text-primary" />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
                <Menu.RadioItem value="custom" className={cn(paletteCardItem, 'col-span-2')}>
                  <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-full ring-2 ring-primary/35 ring-offset-1 ring-offset-popover forced-color-adjust-none"
                    style={{ backgroundColor: customSwatch }}
                  />
                  <span className="min-w-0 flex-1 truncate">自定义</span>
                  <Menu.RadioItemIndicator className="shrink-0">
                    <Check className="size-3.5 text-primary" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              </Menu.RadioGroup>
              {setCustomPaletteColor ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-secondary/50 px-2 py-1.5">
                  <div className="flex items-center gap-1.5">
                    {CUSTOM_PALETTE_SWATCHES.map((hex) => {
                      const active = palette === 'custom' && normalizedCustom === hex;
                      return (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`选择自定义色 ${hex}`}
                          aria-pressed={active}
                          onClick={() => {
                            setCustomPaletteColor(hex);
                            setPalette('custom');
                          }}
                          className={cn(
                            'size-4.5 shrink-0 cursor-pointer rounded-full ring-1 ring-black/15 transition-transform forced-color-adjust-none outline-none hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring dark:ring-white/20',
                            active && 'ring-2 ring-primary ring-offset-2 ring-offset-popover',
                          )}
                          style={{ backgroundColor: hex }}
                        />
                      );
                    })}
                  </div>
                  <label
                    title="选择自定义主题色"
                    className="relative grid size-6 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-border-strong bg-background shadow-2xs forced-color-adjust-none focus-within:ring-2 focus-within:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className="size-4 rounded-full"
                      style={{
                        background:
                          'conic-gradient(#ef4444, #f59e0b, #10b981, #06b6d4, #6366f1, #ec4899, #ef4444)',
                      }}
                    />
                    <input
                      type="color"
                      aria-label="选择自定义主题色"
                      value={normalizedCustom}
                      onChange={(event) => {
                        setCustomPaletteColor(event.target.value);
                        setPalette('custom');
                      }}
                      className="absolute inset-0 size-full cursor-pointer opacity-0"
                    />
                  </label>
                </div>
              ) : null}
            </Menu.Group>
            <Menu.Separator className="my-2 h-px bg-border/70" />
            {authed ? (
              <>
                <Menu.Item className={menuItem} onClick={onAdmin}>
                  <LayoutDashboard className="size-4 text-muted-foreground" />
                  管理后台
                </Menu.Item>
                <Menu.Item
                  disabled={loggingOut}
                  className={`${menuItem} text-destructive data-highlighted:bg-destructive/12 data-highlighted:text-destructive`}
                  onClick={onLogout}
                >
                  <LogOut className="size-4" />
                  {loggingOut ? '退出中…' : '退出登录'}
                </Menu.Item>
              </>
            ) : (
              <Menu.Item className={menuItem} onClick={onLogin}>
                <LogIn className="size-4 text-muted-foreground" />
                管理员登录
              </Menu.Item>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
