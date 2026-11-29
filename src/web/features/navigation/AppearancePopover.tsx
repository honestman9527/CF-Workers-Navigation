import { Menu } from '@base-ui/react/menu';
import { Tooltip } from '@base-ui/react/tooltip';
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
import { Check, Monitor, Moon, Palette as PaletteIcon, Sun } from 'lucide-react';
import { useMemo, useRef } from 'react';

import { cn } from '@/lib/utils';
import { runViewTransition } from '@/lib/viewTransition';

import { FrontButton } from './controls';

const themeSegmentItem =
  'group flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium text-muted-foreground transition-[background-color,color,box-shadow] outline-none data-checked:bg-card data-checked:text-foreground data-checked:shadow-xs data-checked:ring-1 data-checked:ring-primary/25 data-highlighted:text-foreground';

const paletteCardItem =
  'flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border border-border/65 bg-background/45 px-2.5 text-xs font-medium text-muted-foreground transition-colors outline-none data-checked:border-primary/45 data-checked:bg-accent data-checked:text-foreground data-highlighted:border-border-strong data-highlighted:bg-secondary/70 data-highlighted:text-foreground pointer-coarse:min-h-11';

/** 统一前后台的主题与主题色浮层（分段主题胶囊 + 双列色卡网格 + 自定义调色）。 */
export function AppearancePopover({
  theme,
  resolvedTheme,
  setTheme,
  palette,
  setPalette,
  customPaletteColor = DEFAULT_CUSTOM_PALETTE_COLOR,
  setCustomPaletteColor,
  side = 'top',
  align = 'end',
  showTooltip = false,
  tooltipSide = 'right',
  tooltipOffset = 10,
  triggerClassName,
}: {
  theme: Theme;
  resolvedTheme?: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  palette: Palette;
  setPalette: (palette: Palette) => void;
  customPaletteColor?: string;
  setCustomPaletteColor?: (color: string) => void;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  showTooltip?: boolean;
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  tooltipOffset?: number;
  triggerClassName?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isDark = resolvedTheme === 'dark';
  const normalizedCustom = normalizeHexColor(customPaletteColor);
  const customTokens = useMemo(
    () => deriveCustomPaletteTokens(normalizedCustom),
    [normalizedCustom],
  );
  const customSwatch = isDark ? customTokens.darkPrimary : customTokens.lightPrimary;
  const currentPaletteLabel =
    palette === 'custom' ? '自定义' : PALETTE_OPTIONS.find((item) => item.id === palette)?.label;
  const activeColorHex = useMemo(() => {
    if (palette === 'custom') return customSwatch;
    const opt = PALETTE_OPTIONS.find((item) => item.id === palette) ?? PALETTE_OPTIONS[0];
    return isDark ? opt.dark : opt.light;
  }, [palette, customSwatch, isDark]);

  const triggerButton = (
    <FrontButton
      ref={triggerRef}
      tone="quiet"
      aria-label="外观与主题设置"
      className={cn('size-10 rounded-xl p-0', triggerClassName)}
    />
  );

  return (
    <Menu.Root>
      {showTooltip ? (
        <Tooltip.Root>
          <Tooltip.Trigger render={<Menu.Trigger render={triggerButton} />}>
            <PaletteIcon aria-hidden="true" className="size-4" />
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Positioner
              side={tooltipSide}
              align="center"
              sideOffset={tooltipOffset}
              className="z-50"
            >
              <Tooltip.Popup className="front-surface glass-surface overlay-popup inline-flex origin-(--transform-origin) items-center gap-1.5 rounded-lg border border-border bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-lg outline-none">
                外观与主题{currentPaletteLabel ? ` · ${currentPaletteLabel}` : ''}
              </Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
      ) : (
        <Menu.Trigger render={triggerButton}>
          <PaletteIcon aria-hidden="true" className="size-4" />
        </Menu.Trigger>
      )}
      <Menu.Portal>
        <Menu.Positioner
          side={side}
          align={align}
          sideOffset={8}
          className="z-50 max-w-[calc(100dvw-1.5rem)]"
        >
          <Menu.Popup
            aria-label="外观与主题设置"
            className="front-surface glass-surface overlay-popup w-64 max-w-[calc(100dvw-1.5rem)] origin-(--transform-origin) rounded-2xl border border-border/80 bg-popover/96 p-2.5 text-popover-foreground shadow-2xl outline-none"
          >
            <Menu.Group>
              <div className="flex items-center justify-between px-1 pb-1.5">
                <Menu.GroupLabel className="text-xs font-semibold text-muted-foreground">
                  主题
                </Menu.GroupLabel>
                <span className="text-[11px] text-muted-foreground">
                  {isDark ? '深色生效' : '浅色生效'}
                </span>
              </div>
              <Menu.RadioGroup
                aria-label="主题"
                value={theme}
                onValueChange={(value) => {
                  if (isTheme(value)) {
                    runViewTransition(() => setTheme(value), {
                      kind: 'ripple',
                      origin: triggerRef.current,
                    });
                  }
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
                    <Icon
                      aria-hidden="true"
                      className="size-4 transition-colors group-data-checked:text-primary"
                    />
                    <span>{label}</span>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator className="my-2.5 h-px bg-border/70" />
            <Menu.Group>
              <div className="flex items-center justify-between px-1 pb-1.5">
                <Menu.GroupLabel className="text-xs font-semibold text-muted-foreground">
                  主题色
                </Menu.GroupLabel>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground uppercase">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full ring-1 ring-black/10 forced-color-adjust-none dark:ring-white/15"
                    style={{ backgroundColor: activeColorHex }}
                  />
                  {activeColorHex}
                </span>
              </div>
              <Menu.RadioGroup
                aria-label="主题色"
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
                      <Check aria-hidden="true" className="size-3.5 text-primary" />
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
                    <Check aria-hidden="true" className="size-3.5 text-primary" />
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
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
