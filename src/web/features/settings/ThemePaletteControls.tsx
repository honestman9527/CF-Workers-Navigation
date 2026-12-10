import type { RefObject } from 'react';

import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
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

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { TooltipHint } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { runViewTransition } from '@/lib/viewTransition';

const THEME_ITEMS = [
  { value: 'light', label: '亮色', icon: Sun },
  { value: 'dark', label: '暗色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
] as const;

const themeSegmentItem =
  'group flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium text-muted-foreground transition-[background-color,color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/45 data-checked:bg-card data-checked:text-foreground data-checked:shadow-xs data-checked:ring-1 data-checked:ring-primary/25 hover:text-foreground';

const paletteCardItem =
  'flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border border-border/65 bg-background/45 px-2.5 text-xs font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 data-checked:border-primary/45 data-checked:bg-accent data-checked:text-foreground hover:border-border-strong hover:bg-secondary/70 hover:text-foreground pointer-coarse:min-h-11';

export type ThemePaletteProps = {
  theme: Theme;
  resolvedTheme?: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  palette: Palette;
  setPalette: (palette: Palette) => void;
  customPaletteColor?: string;
  setCustomPaletteColor?: (color: string) => void;
  originRef?: RefObject<HTMLElement | null>;
  showMetaBadges?: boolean;
};

/**
 * 前后台共用的合规外观控制面板（分段主题单选组 + 预设/自定义色卡单选组 + 推荐色点与取色器）。
 * 配合 Popover 使用，避免在 role="menu" 中非法嵌套按钮与颜色选择器。
 */
export function ThemePalettePanel({
  theme,
  resolvedTheme,
  setTheme,
  palette,
  setPalette,
  customPaletteColor = DEFAULT_CUSTOM_PALETTE_COLOR,
  setCustomPaletteColor,
  originRef,
  showMetaBadges = true,
}: ThemePaletteProps) {
  const isDark = resolvedTheme === 'dark';
  const normalizedCustom = normalizeHexColor(customPaletteColor);
  const customTokens = useMemo(
    () => deriveCustomPaletteTokens(normalizedCustom),
    [normalizedCustom],
  );
  const customSwatch = isDark ? customTokens.darkPrimary : customTokens.lightPrimary;
  const activeColorHex = useMemo(() => {
    if (palette === 'custom') return customSwatch;
    const opt = PALETTE_OPTIONS.find((item) => item.id === palette) ?? PALETTE_OPTIONS[0];
    return isDark ? opt.dark : opt.light;
  }, [palette, customSwatch, isDark]);

  function handleThemeChange(value: unknown) {
    if (typeof value !== 'string' || !isTheme(value)) return;
    if (originRef?.current) {
      runViewTransition(() => setTheme(value), {
        kind: 'ripple',
        origin: originRef.current,
      });
    } else {
      setTheme(value);
    }
  }

  return (
    <div>
      <div>
        <div className="flex items-center justify-between px-1 pb-1.5">
          <span className="text-xs font-semibold text-muted-foreground">主题</span>
          {showMetaBadges ? (
            <span className="text-[11px] text-muted-foreground">
              {isDark ? '深色生效' : '浅色生效'}
            </span>
          ) : null}
        </div>
        <RadioGroup
          aria-label="主题"
          value={theme}
          onValueChange={handleThemeChange}
          className="grid grid-cols-3 gap-1 rounded-xl border border-border/60 bg-secondary/75 p-1"
        >
          {THEME_ITEMS.map(({ value, label, icon: Icon }) => (
            <Radio.Root key={value} value={value} className={themeSegmentItem}>
              <Icon
                aria-hidden="true"
                className="size-4 transition-colors group-data-checked:text-primary"
              />
              <span>{label}</span>
            </Radio.Root>
          ))}
        </RadioGroup>
      </div>

      <Separator className="my-2.5" />

      <div>
        <div className="flex items-center justify-between px-1 pb-1.5">
          <span className="text-xs font-semibold text-muted-foreground">主题色</span>
          {showMetaBadges ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground uppercase">
              <span
                aria-hidden="true"
                className="size-2 rounded-full ring-1 ring-black/10 forced-color-adjust-none dark:ring-white/15"
                style={{ backgroundColor: activeColorHex }}
              />
              {activeColorHex}
            </span>
          ) : null}
        </div>
        <RadioGroup
          aria-label="主题色"
          value={palette}
          onValueChange={(value) => {
            if (typeof value === 'string' && isPalette(value)) setPalette(value);
          }}
          className="grid grid-cols-2 gap-1.5"
        >
          {PALETTE_OPTIONS.map((option) => (
            <Radio.Root key={option.id} value={option.id} className={paletteCardItem}>
              <span
                aria-hidden="true"
                className="size-3 shrink-0 rounded-full ring-1 ring-black/15 forced-color-adjust-none dark:ring-white/20"
                style={{ backgroundColor: isDark ? option.dark : option.light }}
              />
              <span className="min-w-0 flex-1 truncate text-left">{option.label}</span>
              <Radio.Indicator className="shrink-0">
                <Check aria-hidden="true" className="size-3.5 text-primary" />
              </Radio.Indicator>
            </Radio.Root>
          ))}
          <Radio.Root value="custom" className={cn(paletteCardItem, 'col-span-2')}>
            <span
              aria-hidden="true"
              className="size-3 shrink-0 rounded-full ring-2 ring-primary/35 ring-offset-1 ring-offset-popover forced-color-adjust-none"
              style={{ backgroundColor: customSwatch }}
            />
            <span className="min-w-0 flex-1 truncate text-left">自定义</span>
            <Radio.Indicator className="shrink-0">
              <Check aria-hidden="true" className="size-3.5 text-primary" />
            </Radio.Indicator>
          </Radio.Root>
        </RadioGroup>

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
      </div>
    </div>
  );
}

/** 统一前后台侧边栏与抽屉的「外观与主题」浮层入口。 */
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
  sideOffset = 8,
  showTooltip = false,
  tooltipSide = 'right',
  tooltipOffset = 10,
  triggerClassName,
}: Omit<ThemePaletteProps, 'originRef' | 'showMetaBadges'> & {
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  showTooltip?: boolean;
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  tooltipOffset?: number;
  triggerClassName?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const currentPaletteLabel =
    palette === 'custom' ? '自定义' : PALETTE_OPTIONS.find((item) => item.id === palette)?.label;
  const tooltipText = currentPaletteLabel ? `外观与主题 · ${currentPaletteLabel}` : '外观与主题';

  const triggerButton = (
    <Button
      ref={triggerRef}
      type="button"
      variant="ghost"
      size="icon"
      aria-label="外观与主题设置"
      className={cn(
        'size-10 rounded-xl p-0 text-muted-foreground hover:bg-secondary hover:text-foreground',
        triggerClassName,
      )}
    />
  );

  return (
    <Popover>
      <TooltipHint
        enabled={showTooltip}
        side={tooltipSide}
        sideOffset={tooltipOffset}
        content={tooltipText}
      >
        <PopoverTrigger render={triggerButton}>
          <PaletteIcon aria-hidden="true" className="size-4" />
        </PopoverTrigger>
      </TooltipHint>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        aria-label="外观与主题设置"
        className="w-64 max-w-[calc(100dvw-1.5rem)] rounded-2xl border-border/80 bg-popover/96 p-2.5 shadow-2xl"
      >
        <ThemePalettePanel
          theme={theme}
          resolvedTheme={resolvedTheme}
          setTheme={setTheme}
          palette={palette}
          setPalette={setPalette}
          customPaletteColor={customPaletteColor}
          setCustomPaletteColor={setCustomPaletteColor}
          originRef={triggerRef}
        />
      </PopoverContent>
    </Popover>
  );
}
