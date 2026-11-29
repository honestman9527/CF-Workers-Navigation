import { Menu as MenuPrimitive } from '@base-ui/react/menu';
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
import { Check, Monitor, Moon, Sun } from 'lucide-react';

import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

const themeSegmentItem =
  'group flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium text-muted-foreground transition-[background-color,color,box-shadow] data-checked:bg-card data-checked:text-foreground data-checked:shadow-xs data-checked:ring-1 data-checked:ring-primary/25 focus:bg-transparent focus:text-foreground';

const paletteCardItem =
  'flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border border-border/65 bg-background/45 px-2.5 text-xs font-medium text-muted-foreground transition-colors data-checked:border-primary/45 data-checked:bg-accent data-checked:text-foreground focus:border-border-strong focus:bg-secondary/70 focus:text-foreground pointer-coarse:min-h-11';

export function ThemeMenuOptions({
  theme,
  onThemeChange,
}: {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  return (
    <DropdownMenuRadioGroup
      aria-label="主题"
      value={theme}
      onValueChange={(value) => {
        if (isTheme(value)) onThemeChange(value);
      }}
      className="grid grid-cols-3 gap-1 rounded-xl border border-border/60 bg-secondary/75 p-1"
    >
      <DropdownMenuRadioItem value="light" showIndicator={false} className={themeSegmentItem}>
        <Sun aria-hidden="true" className="size-4 group-data-checked:text-primary" />
        <span>亮色</span>
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="dark" showIndicator={false} className={themeSegmentItem}>
        <Moon aria-hidden="true" className="size-4 group-data-checked:text-primary" />
        <span>暗色</span>
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="system" showIndicator={false} className={themeSegmentItem}>
        <Monitor aria-hidden="true" className="size-4 group-data-checked:text-primary" />
        <span>跟随系统</span>
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}

export function PaletteMenuOptions({
  palette,
  resolvedTheme,
  customPaletteColor = DEFAULT_CUSTOM_PALETTE_COLOR,
  onPaletteChange,
  onCustomColorChange,
}: {
  palette: Palette;
  resolvedTheme?: ResolvedTheme;
  customPaletteColor?: string;
  onPaletteChange: (palette: Palette) => void;
  onCustomColorChange?: (color: string) => void;
}) {
  const isDark = resolvedTheme === 'dark';
  const normalizedCustom = normalizeHexColor(customPaletteColor);
  const customTokens = deriveCustomPaletteTokens(normalizedCustom);
  const customSwatch = isDark ? customTokens.darkPrimary : customTokens.lightPrimary;

  return (
    <div>
      <DropdownMenuRadioGroup
        aria-label="主题色"
        value={palette}
        onValueChange={(value) => {
          if (isPalette(value)) onPaletteChange(value);
        }}
        className="grid grid-cols-2 gap-1.5"
      >
        {PALETTE_OPTIONS.map((option) => (
          <DropdownMenuRadioItem
            key={option.id}
            value={option.id}
            showIndicator={false}
            className={paletteCardItem}
          >
            <span
              aria-hidden="true"
              className="size-3 shrink-0 rounded-full ring-1 ring-black/15 forced-color-adjust-none dark:ring-white/20"
              style={{ backgroundColor: isDark ? option.dark : option.light }}
            />
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            <MenuPrimitive.RadioItemIndicator className="shrink-0">
              <Check aria-hidden="true" className="size-3.5 text-primary" />
            </MenuPrimitive.RadioItemIndicator>
          </DropdownMenuRadioItem>
        ))}
        <DropdownMenuRadioItem
          value="custom"
          showIndicator={false}
          className={cn(paletteCardItem, 'col-span-2')}
        >
          <span
            aria-hidden="true"
            className="size-3 shrink-0 rounded-full ring-2 ring-primary/35 ring-offset-1 ring-offset-popover forced-color-adjust-none"
            style={{ backgroundColor: customSwatch }}
          />
          <span className="min-w-0 flex-1 truncate">自定义</span>
          <MenuPrimitive.RadioItemIndicator className="shrink-0">
            <Check aria-hidden="true" className="size-3.5 text-primary" />
          </MenuPrimitive.RadioItemIndicator>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {onCustomColorChange ? (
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
                    onCustomColorChange(hex);
                    onPaletteChange('custom');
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
                onCustomColorChange(event.target.value);
                onPaletteChange('custom');
              }}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
