import type { SearchEngine } from '@shared/search';

import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import {
  clampBgBlur,
  clampBgOverlayOpacity,
  CUSTOM_PALETTE_SWATCHES,
  DEFAULT_BG_BLUR,
  DEFAULT_BG_OVERLAY_OPACITY,
  DEFAULT_CUSTOM_PALETTE_COLOR,
  deriveCustomPaletteTokens,
  isPalette,
  isTheme,
  isValidHexColor,
  MAX_BG_BLUR,
  MAX_BG_OVERLAY_OPACITY,
  MIN_BG_BLUR,
  MIN_BG_OVERLAY_OPACITY,
  normalizeHexColor,
  PALETTE_OPTIONS,
  resolveTheme,
  type Palette,
  type Settings,
  type Theme,
  type ViewDensity,
} from '@shared';
import { useSetAtom } from 'jotai';
import {
  Check,
  Grid3x3,
  LayoutGrid,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';

import { api } from '@/api/client';
import { DialogPanel } from '@/components/DialogPanel';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSet,
  FieldLegend,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { pushToast } from '@/components/ui/toast';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useAuthContext } from '@/features/auth/useAuthContext';
import { updateSettingsCacheAtom } from '@/features/settings/store';
import {
  setVisibilityDefaultsCacheAtom,
  VisibilityField,
} from '@/features/visibility/VisibilityField';
import { useApiData } from '@/hooks/useApiData';
import { appearancePreviewAtom, previewAppearance, useAppearance } from '@/hooks/useAppearance';
import { previewTheme, themePreviewAtom, useTheme } from '@/hooks/useTheme';
import { firstGlyph } from '@/lib/iconCache';
import { cn } from '@/lib/utils';

import { isValidHttpUrl, validateSettingsDraft } from './settingsValidation';
import { handleAdminUnauthorized } from './shared';

const PRESETS: { id: string; label: string; url: string }[] = [
  {
    id: 'google',
    label: 'Google',
    url: 'https://www.google.com/s2/favicons?domain={domain}&sz=64',
  },
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    url: 'https://icons.duckduckgo.com/ip3/{domain}.ico',
  },
  { id: 'icon-horse', label: 'Icon Horse', url: 'https://icon.horse/icon/{domain}' },
];

/** 由名称生成引擎 id；冲突时追加序号。 */
function engineIdFromName(name: string, existing: string[]): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'engine';
  let id = base;
  let index = 2;
  while (existing.includes(id)) {
    id = `${base}-${index}`;
    index += 1;
  }
  return id;
}

function EngineIcon({ engine }: { engine: SearchEngine }) {
  const src = engine.iconProxyUrl !== undefined ? engine.iconProxyUrl : (engine.iconUrl ?? null);
  return (
    <ImageWithFallback
      src={src}
      width={20}
      height={20}
      className="size-5 rounded object-contain"
      loading="lazy"
      fallback={
        <span className="text-xs font-semibold text-primary">{firstGlyph(engine.name)}</span>
      }
    />
  );
}

/** 新建 / 编辑引擎的表单弹窗。engine 为 undefined 时表示新建。 */
function EngineFormDialog({
  open,
  engine,
  existingIds,
  onClose,
  onSubmit,
}: {
  open: boolean;
  engine?: SearchEngine;
  existingIds: string[];
  onClose: () => void;
  onSubmit: (engine: SearchEngine) => void;
}) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(engine?.name ?? '');
      setUrl(engine?.url ?? '');
      setIconUrl(engine?.iconUrl ?? '');
      setError(null);
    }
  }, [open, engine]);

  function submit() {
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    const trimmedIcon = iconUrl.trim();
    if (!trimmedName || trimmedName.length > 40) {
      setError('请输入 1–40 字的名称');
      return;
    }
    if (!trimmedUrl.includes('{query}')) {
      setError('搜索网址需包含 {query} 占位符');
      return;
    }
    if (!isValidHttpUrl(trimmedUrl.replaceAll('{query}', 'test'))) {
      setError('搜索网址需为有效的 HTTP 或 HTTPS 网址（最多 2048 字符）');
      return;
    }
    if (trimmedIcon && !isValidHttpUrl(trimmedIcon)) {
      setError('图标网址需为有效的 HTTP 或 HTTPS 网址（最多 2048 字符）');
      return;
    }
    const id = engine?.id ?? engineIdFromName(trimmedName, existingIds);
    onSubmit({
      id,
      name: trimmedName,
      url: trimmedUrl,
      iconUrl: trimmedIcon || undefined,
      builtin: engine?.builtin ?? false,
    });
    onClose();
  }

  return (
    <DialogPanel open={open} onClose={onClose} title={engine ? '编辑搜索引擎' : '添加搜索引擎'}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="engine-name">名称</FieldLabel>
            <Input
              id="engine-name"
              name="name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：知乎"
              autoFocus
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="engine-url">搜索网址模板</FieldLabel>
            <Input
              id="engine-url"
              name="url"
              type="url"
              inputMode="url"
              required
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.zhihu.com/search?type=content&q={query}"
            />
            <p className="text-[0.6875rem] text-muted-foreground">
              使用 <code className="rounded bg-card px-1">{'{query}'}</code> 作为查询词占位符。
            </p>
          </Field>
          <Field>
            <FieldLabel htmlFor="engine-icon">图标网址（可选）</FieldLabel>
            <Input
              id="engine-icon"
              name="iconUrl"
              type="url"
              inputMode="url"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={iconUrl}
              onChange={(event) => setIconUrl(event.target.value)}
              placeholder="留空则自动取域名 favicon"
            />
          </Field>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit">{engine ? '保存修改' : '添加'}</Button>
          </div>
        </FieldGroup>
      </form>
    </DialogPanel>
  );
}

type LocalAppearanceDraft = {
  theme: Theme;
  palette: Palette;
  customPaletteColor: string;
  density: ViewDensity;
  bgOverlayOpacity: number;
  bgBlur: number;
};

const THEME_MODES: Array<{ value: Theme; label: string; icon: typeof Sun }> = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
];

export function SettingsTab() {
  const auth = useAuthContext();
  const { theme, systemTheme, setTheme } = useTheme();
  const {
    palette,
    setPalette,
    customPaletteColor,
    setCustomPaletteColor,
    density,
    setDensity,
    bgOverlayOpacity,
    setBgOverlayOpacity,
    bgBlur,
    setBgBlur,
  } = useAppearance();
  const cacheSettings = useSetAtom(updateSettingsCacheAtom);
  const cacheVisibilityDefaults = useSetAtom(setVisibilityDefaultsCacheAtom);
  const setThemePreview = useSetAtom(themePreviewAtom);
  const setAppearancePreview = useSetAtom(appearancePreviewAtom);
  const loadSettings = useCallback((signal: AbortSignal) => api.getSettings(signal), []);
  const {
    data: settings,
    loading,
    error: loadError,
    refresh,
    setData,
  } = useApiData(loadSettings, { onUnauthorized: () => void auth.logout() });
  const [draft, setDraft] = useState<Settings | null>(null);
  const normalizedCustomColor = normalizeHexColor(customPaletteColor);
  const normalizedOverlay = clampBgOverlayOpacity(bgOverlayOpacity);
  const normalizedBlur = clampBgBlur(bgBlur);
  const [localDraft, setLocalDraft] = useState<LocalAppearanceDraft>(() => ({
    theme,
    palette,
    customPaletteColor: normalizedCustomColor,
    density,
    bgOverlayOpacity: normalizedOverlay,
    bgBlur: normalizedBlur,
  }));
  const [hexInput, setHexInput] = useState(normalizedCustomColor);
  const [hexInvalid, setHexInvalid] = useState(false);
  const [tab, setTab] = useState('appearance');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [engineDialog, setEngineDialog] = useState<{ engine?: SearchEngine } | null>(null);

  const committedLocalRef = useRef<LocalAppearanceDraft>({
    theme,
    palette,
    customPaletteColor: normalizedCustomColor,
    density,
    bgOverlayOpacity: normalizedOverlay,
    bgBlur: normalizedBlur,
  });
  const localDraftRef = useRef(localDraft);
  const systemThemeRef = useRef(systemTheme);

  useLayoutEffect(() => {
    localDraftRef.current = localDraft;
    systemThemeRef.current = systemTheme;
  }, [localDraft, systemTheme]);

  useEffect(() => {
    const nextCommitted: LocalAppearanceDraft = {
      theme,
      palette,
      customPaletteColor: normalizedCustomColor,
      density,
      bgOverlayOpacity: normalizedOverlay,
      bgBlur: normalizedBlur,
    };
    const prev = committedLocalRef.current;
    const current = localDraftRef.current;
    const wasClean =
      current.theme === prev.theme &&
      current.palette === prev.palette &&
      current.customPaletteColor === prev.customPaletteColor &&
      current.density === prev.density &&
      current.bgOverlayOpacity === prev.bgOverlayOpacity &&
      current.bgBlur === prev.bgBlur;
    committedLocalRef.current = nextCommitted;
    if (wasClean) {
      setLocalDraft(nextCommitted);
      setHexInput(nextCommitted.customPaletteColor);
      setHexInvalid(false);
    }
  }, [theme, palette, normalizedCustomColor, density, normalizedOverlay, normalizedBlur]);

  useLayoutEffect(() => {
    setThemePreview(localDraft.theme);
    setAppearancePreview({
      palette: localDraft.palette,
      customPaletteColor: localDraft.customPaletteColor,
      bgOverlayOpacity: localDraft.bgOverlayOpacity,
      bgBlur: localDraft.bgBlur,
    });
    previewTheme(localDraft.theme, systemTheme === 'dark');
    previewAppearance({
      palette: localDraft.palette,
      customPaletteColor: localDraft.customPaletteColor,
      bgOverlayOpacity: localDraft.bgOverlayOpacity,
      bgBlur: localDraft.bgBlur,
    });
  }, [
    localDraft.theme,
    systemTheme,
    localDraft.palette,
    localDraft.customPaletteColor,
    localDraft.bgOverlayOpacity,
    localDraft.bgBlur,
    setThemePreview,
    setAppearancePreview,
  ]);

  useEffect(() => {
    return () => {
      setThemePreview(null);
      setAppearancePreview(null);
      const committed = committedLocalRef.current;
      const latest = localDraftRef.current;
      if (
        latest.theme !== committed.theme ||
        latest.palette !== committed.palette ||
        latest.customPaletteColor !== committed.customPaletteColor ||
        latest.bgOverlayOpacity !== committed.bgOverlayOpacity ||
        latest.bgBlur !== committed.bgBlur
      ) {
        previewTheme(committed.theme, systemThemeRef.current === 'dark');
        previewAppearance({
          palette: committed.palette,
          customPaletteColor: committed.customPaletteColor,
          bgOverlayOpacity: committed.bgOverlayOpacity,
          bgBlur: committed.bgBlur,
        });
      }
    };
  }, [setThemePreview, setAppearancePreview]);

  useEffect(() => {
    if (settings) {
      setDraft(settings);
      cacheVisibilityDefaults(settings);
    }
  }, [settings, cacheVisibilityDefaults]);

  const [debouncedBgUrl, setDebouncedBgUrl] = useState('');
  const rawBgUrl = draft?.backgroundImageUrl?.trim() ?? '';
  useEffect(() => {
    if (!rawBgUrl) {
      setDebouncedBgUrl('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedBgUrl(isValidHttpUrl(rawBgUrl) ? rawBgUrl : '');
    }, 300);
    return () => window.clearTimeout(timer);
  }, [rawBgUrl]);

  const serverDirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const localDirty =
    localDraft.theme !== theme ||
    localDraft.palette !== palette ||
    localDraft.customPaletteColor !== normalizedCustomColor ||
    localDraft.density !== density ||
    localDraft.bgOverlayOpacity !== normalizedOverlay ||
    localDraft.bgBlur !== normalizedBlur;
  const dirty = serverDirty || localDirty;
  const previewResolvedTheme = resolveTheme(localDraft.theme, systemTheme === 'dark');

  function update(values: Partial<Settings>) {
    setDraft((current) => (current ? { ...current, ...values } : current));
    setInvalid(null);
    setError(null);
  }
  function updateLocal(values: Partial<LocalAppearanceDraft>) {
    setLocalDraft((current) => ({ ...current, ...values }));
    if (values.customPaletteColor !== undefined) {
      setHexInput(values.customPaletteColor);
      setHexInvalid(false);
    }
    setError(null);
  }
  async function save() {
    if (!draft || !dirty) return;
    if (serverDirty) {
      const fail = (section: string, field: string, message: string) => {
        setTab(section);
        setInvalid(field);
        setError(message);
        requestAnimationFrame(() => document.getElementById(field)?.focus());
      };
      const issue = validateSettingsDraft(draft);
      if (issue) {
        fail(issue.tab, issue.field, issue.message);
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      if (serverDirty) {
        const saved = await api.updateSettings(draft);
        setData(saved);
        setDraft(saved);
        cacheSettings(saved);
        cacheVisibilityDefaults(saved);
      }
      if (localDirty) {
        committedLocalRef.current = localDraft;
        setTheme(localDraft.theme);
        setPalette(localDraft.palette);
        setCustomPaletteColor(localDraft.customPaletteColor);
        setDensity(localDraft.density);
        setBgOverlayOpacity(localDraft.bgOverlayOpacity);
        setBgBlur(localDraft.bgBlur);
      }
      pushToast('设置已保存', 'success');
    } catch (caught) {
      if (!handleAdminUnauthorized(auth, caught))
        setError(caught instanceof Error ? caught.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }
  const provider = PRESETS.find((item) => item.url === draft?.faviconProxyUrl)?.id ?? 'custom';
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-7">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight">设置</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          管理访问权限、背景图片、网站图标与网页搜索引擎。
        </p>
      </div>
      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : loadError ? (
        <Alert variant="destructive">
          <AlertDescription>
            {loadError}
            <Button variant="outline" onClick={refresh}>
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : draft ? (
        <>
          <fieldset disabled={saving} className="min-w-0">
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="mb-5 h-auto max-w-full flex-wrap gap-1 rounded-xl bg-secondary/60 p-1">
                <TabsTrigger className="min-h-9 rounded-lg px-4" value="privacy">
                  访问与隐私
                </TabsTrigger>
                <TabsTrigger className="min-h-9 rounded-lg px-4" value="appearance">
                  外观
                </TabsTrigger>
                <TabsTrigger className="min-h-9 rounded-lg px-4" value="icons">
                  网站图标
                </TabsTrigger>
                <TabsTrigger className="min-h-9 rounded-lg px-4" value="engines">
                  搜索引擎
                </TabsTrigger>
              </TabsList>
              <TabsContent value="privacy">
                <Card className="rounded-2xl border border-border/60 ring-0 [--card-spacing:--spacing(6)] sm:[--card-spacing:--spacing(8)]">
                  <CardHeader>
                    <CardTitle>
                      <h2>访问与隐私</h2>
                    </CardTitle>
                    <CardDescription>
                      游客只能浏览公开内容。私有分类保护全部子分类及网站；旧内容保持私有。
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-6">
                    <VisibilityField
                      label="新分类默认权限"
                      value={draft.defaultCategoryVisibility}
                      onChange={(defaultCategoryVisibility) =>
                        update({ defaultCategoryVisibility })
                      }
                    />
                    <VisibilityField
                      label="新网站默认权限"
                      value={draft.defaultBookmarkVisibility}
                      onChange={(defaultBookmarkVisibility) =>
                        update({ defaultBookmarkVisibility })
                      }
                    />
                    <p className="text-sm text-muted-foreground">
                      默认值只影响以后新建的内容。旧 JSON 和 HTML 导入缺少权限时默认私有。
                    </p>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="appearance">
                <div className="flex flex-col gap-6">
                  <Card className="[--card-spacing:--spacing(6)] sm:[--card-spacing:--spacing(8)]">
                    <CardHeader>
                      <CardTitle>
                        <h2>背景图片</h2>
                      </CardTitle>
                      <CardDescription>
                        导航首页使用此背景图片，关闭后使用纯色背景。
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <FieldGroup>
                        <Field orientation="horizontal">
                          <FieldLabel htmlFor="background-enabled">启用背景图片</FieldLabel>
                          <Switch
                            id="background-enabled"
                            checked={draft.backgroundImageEnabled}
                            onCheckedChange={(checked) =>
                              update({ backgroundImageEnabled: checked })
                            }
                          />
                        </Field>
                        <Field data-invalid={invalid === 'background-url'}>
                          <FieldLabel htmlFor="background-url">图片网址</FieldLabel>
                          <Input
                            id="background-url"
                            type="url"
                            inputMode="url"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-invalid={invalid === 'background-url'}
                            value={draft.backgroundImageUrl}
                            onChange={(event) => update({ backgroundImageUrl: event.target.value })}
                            placeholder="https://example.com/wallpaper.jpg"
                          />
                          <FieldDescription>
                            使用 HTTPS 图片网址，建议选择宽幅图片。
                          </FieldDescription>
                          <Button
                            variant="outline"
                            size="sm"
                            className="self-start"
                            disabled={!draft.backgroundImageUrl}
                            onClick={() => update({ backgroundImageUrl: '' })}
                          >
                            清除网址
                          </Button>
                        </Field>
                        {debouncedBgUrl ? (
                          <ImageWithFallback
                            src={debouncedBgUrl}
                            alt="背景预览"
                            loading="lazy"
                            className="h-48 w-full rounded-xl object-cover"
                            fallback={
                              <div className="flex h-48 w-full items-center justify-center rounded-xl border border-dashed border-border bg-secondary/40 text-xs text-muted-foreground">
                                背景图片预览加载失败，请检查网址是否可访问
                              </div>
                            }
                          />
                        ) : null}
                      </FieldGroup>
                    </CardContent>
                  </Card>

                  <Card className="[--card-spacing:--spacing(6)] sm:[--card-spacing:--spacing(8)]">
                    <CardHeader>
                      <CardTitle>
                        <h2>本机外观偏好</h2>
                      </CardTitle>
                      <CardDescription>
                        外观模式、主题色、自定义配色、卡片密度、壁纸遮罩与模糊程度保存在当前浏览器；修改时可实时预览，点击底部「保存设置」后生效。
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <FieldGroup>
                        <Field>
                          <FieldLabel>外观模式</FieldLabel>
                          <BaseRadioGroup
                            aria-label="外观模式"
                            value={localDraft.theme}
                            onValueChange={(value) => {
                              if (isTheme(value)) updateLocal({ theme: value });
                            }}
                            className="inline-flex w-fit flex-wrap rounded-xl border border-border bg-secondary p-1"
                          >
                            {THEME_MODES.map(({ value, label, icon: Icon }) => (
                              <Radio.Root
                                key={value}
                                value={value}
                                className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/45 data-checked:bg-card data-checked:text-foreground data-checked:shadow-2xs"
                              >
                                <Icon aria-hidden="true" className="size-3.5" />
                                {label}
                              </Radio.Root>
                            ))}
                          </BaseRadioGroup>
                        </Field>
                        <Field>
                          <FieldLabel>主题色</FieldLabel>
                          <BaseRadioGroup
                            aria-label="本机主题色"
                            value={localDraft.palette}
                            onValueChange={(value) => {
                              if (isPalette(value)) updateLocal({ palette: value });
                            }}
                            className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
                          >
                            {PALETTE_OPTIONS.map((option) => {
                              const swatch =
                                previewResolvedTheme === 'dark' ? option.dark : option.light;
                              return (
                                <Radio.Root
                                  key={option.id}
                                  value={option.id}
                                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-background/60 px-3 py-2 text-left text-sm font-medium text-muted-foreground transition-colors outline-none hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/45 data-checked:border-primary/50 data-checked:bg-accent data-checked:text-foreground"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="size-3.5 shrink-0 rounded-full ring-1 ring-black/10 forced-color-adjust-none dark:ring-white/15"
                                    style={{ backgroundColor: swatch }}
                                  />
                                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                                  <Radio.Indicator className="shrink-0">
                                    <Check aria-hidden="true" className="size-4 text-primary" />
                                  </Radio.Indicator>
                                </Radio.Root>
                              );
                            })}
                            {(() => {
                              const customTokens = deriveCustomPaletteTokens(
                                localDraft.customPaletteColor,
                              );
                              const customSwatch =
                                previewResolvedTheme === 'dark'
                                  ? customTokens.darkPrimary
                                  : customTokens.lightPrimary;
                              return (
                                <Radio.Root
                                  value="custom"
                                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-background/60 px-3 py-2 text-left text-sm font-medium text-muted-foreground transition-colors outline-none hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/45 data-checked:border-primary/50 data-checked:bg-accent data-checked:text-foreground"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="size-3.5 shrink-0 rounded-full ring-2 ring-primary/35 ring-offset-1 ring-offset-background forced-color-adjust-none"
                                    style={{ backgroundColor: customSwatch }}
                                  />
                                  <span className="min-w-0 flex-1 truncate">自定义</span>
                                  <Radio.Indicator className="shrink-0">
                                    <Check aria-hidden="true" className="size-4 text-primary" />
                                  </Radio.Indicator>
                                </Radio.Root>
                              );
                            })()}
                          </BaseRadioGroup>
                          {localDraft.palette === 'custom' ? (
                            <div className="mt-3 rounded-xl border border-border bg-secondary/45 p-3.5">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <label
                                    htmlFor="local-custom-palette-color"
                                    className="relative grid size-11 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-border-strong bg-background shadow-2xs forced-color-adjust-none focus-within:ring-2 focus-within:ring-ring"
                                    title="选择主色"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="size-7 rounded-lg ring-1 ring-black/10 dark:ring-white/15"
                                      style={{ backgroundColor: localDraft.customPaletteColor }}
                                    />
                                    <input
                                      id="local-custom-palette-color"
                                      type="color"
                                      aria-label="选择自定义主色"
                                      value={localDraft.customPaletteColor}
                                      onChange={(event) =>
                                        updateLocal({
                                          customPaletteColor: normalizeHexColor(event.target.value),
                                        })
                                      }
                                      className="absolute inset-0 size-full cursor-pointer opacity-0"
                                    />
                                  </label>
                                  <div className="w-32">
                                    <Input
                                      id="local-custom-palette-hex"
                                      aria-label="自定义主色十六进制值"
                                      aria-invalid={hexInvalid}
                                      spellCheck={false}
                                      autoCapitalize="none"
                                      value={hexInput}
                                      onChange={(event) => {
                                        const next = event.target.value;
                                        setHexInput(next);
                                        if (isValidHexColor(next)) {
                                          setHexInvalid(false);
                                          updateLocal({
                                            customPaletteColor: normalizeHexColor(next),
                                          });
                                        } else {
                                          setHexInvalid(true);
                                        }
                                      }}
                                      onBlur={() => {
                                        if (!isValidHexColor(hexInput)) {
                                          setHexInput(localDraft.customPaletteColor);
                                          setHexInvalid(false);
                                        }
                                      }}
                                      placeholder="#0284c7"
                                      className="h-10 font-mono text-xs uppercase"
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {CUSTOM_PALETTE_SWATCHES.map((hex) => {
                                      const active = localDraft.customPaletteColor === hex;
                                      return (
                                        <button
                                          key={hex}
                                          type="button"
                                          aria-label={`使用推荐配色 ${hex}`}
                                          aria-pressed={active}
                                          onClick={() => updateLocal({ customPaletteColor: hex })}
                                          className={cn(
                                            'size-6 shrink-0 cursor-pointer rounded-full ring-1 ring-black/15 transition-transform forced-color-adjust-none outline-none hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring dark:ring-white/20',
                                            active &&
                                              'ring-2 ring-primary ring-offset-2 ring-offset-background',
                                          )}
                                          style={{ backgroundColor: hex }}
                                        />
                                      );
                                    })}
                                  </div>
                                </div>
                                {localDraft.customPaletteColor !== DEFAULT_CUSTOM_PALETTE_COLOR ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      updateLocal({
                                        customPaletteColor: DEFAULT_CUSTOM_PALETTE_COLOR,
                                      })
                                    }
                                  >
                                    <RotateCcw className="size-3.5" />
                                    恢复默认
                                  </Button>
                                ) : null}
                              </div>
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                                <span className="text-xs text-muted-foreground">
                                  {hexInvalid
                                    ? '请输入 3 位或 6 位 Hex 颜色值（如 #0284c7）'
                                    : '系统会自动依据明暗模式校准主色对比度与焦点光环。'}
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground shadow-2xs">
                                    主色按钮
                                  </span>
                                  <span className="inline-flex h-7 items-center rounded-lg border border-primary/30 bg-accent px-2.5 text-xs font-medium text-primary">
                                    标签徽章
                                  </span>
                                </div>
                              </div>
                            </div>
                          ) : null}
                        </Field>
                        <Field>
                          <FieldLabel>前台书签视图模式</FieldLabel>
                          <div className="inline-flex w-fit rounded-xl border border-border bg-secondary p-1">
                            {(
                              [
                                { value: 'comfortable', label: '卡片视图', icon: LayoutGrid },
                                { value: 'compact', label: '图标视图', icon: Grid3x3 },
                              ] as const
                            ).map(({ value, label, icon: Icon }) => (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={localDraft.density === value}
                                onClick={() => updateLocal({ density: value })}
                                className={cn(
                                  'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors',
                                  localDraft.density === value
                                    ? 'bg-card text-foreground shadow-2xs'
                                    : 'text-muted-foreground hover:text-foreground',
                                )}
                              >
                                <Icon className="size-3.5" />
                                {label}
                              </button>
                            ))}
                          </div>
                        </Field>
                        <Field>
                          <div className="flex items-center justify-between gap-2">
                            <FieldLabel htmlFor="local-bg-overlay-opacity">壁纸遮罩浓度</FieldLabel>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-medium text-foreground tabular-nums">
                                {Math.round(localDraft.bgOverlayOpacity * 100)}%
                              </span>
                              {localDraft.bgOverlayOpacity !== DEFAULT_BG_OVERLAY_OPACITY ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label="重置壁纸遮罩浓度"
                                  onClick={() =>
                                    updateLocal({ bgOverlayOpacity: DEFAULT_BG_OVERLAY_OPACITY })
                                  }
                                >
                                  <RotateCcw />
                                </Button>
                              ) : null}
                            </div>
                          </div>
                          <input
                            id="local-bg-overlay-opacity"
                            type="range"
                            min={Math.round(MIN_BG_OVERLAY_OPACITY * 100)}
                            max={Math.round(MAX_BG_OVERLAY_OPACITY * 100)}
                            step={5}
                            value={Math.round(localDraft.bgOverlayOpacity * 100)}
                            aria-valuetext={`${Math.round(localDraft.bgOverlayOpacity * 100)}%`}
                            onChange={(event) =>
                              updateLocal({
                                bgOverlayOpacity: clampBgOverlayOpacity(
                                  Number(event.target.value) / 100,
                                ),
                              })
                            }
                            style={
                              {
                                '--slider-progress': `${((Math.round(localDraft.bgOverlayOpacity * 100) - Math.round(MIN_BG_OVERLAY_OPACITY * 100)) / (Math.round(MAX_BG_OVERLAY_OPACITY * 100) - Math.round(MIN_BG_OVERLAY_OPACITY * 100))) * 100}%`,
                              } as CSSProperties
                            }
                            className="appearance-slider"
                          />
                          <FieldDescription>
                            调节背景图上方的半透明磨砂遮罩（25%–95%，默认 72%），保障文字清晰易读。
                          </FieldDescription>
                        </Field>
                        <Field>
                          <div className="flex items-center justify-between gap-2">
                            <FieldLabel htmlFor="local-bg-blur">背景模糊程度</FieldLabel>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-medium text-foreground tabular-nums">
                                {localDraft.bgBlur}px
                              </span>
                              {localDraft.bgBlur !== DEFAULT_BG_BLUR ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label="重置背景模糊程度"
                                  onClick={() => updateLocal({ bgBlur: DEFAULT_BG_BLUR })}
                                >
                                  <RotateCcw />
                                </Button>
                              ) : null}
                            </div>
                          </div>
                          <input
                            id="local-bg-blur"
                            type="range"
                            min={MIN_BG_BLUR}
                            max={MAX_BG_BLUR}
                            step={1}
                            value={localDraft.bgBlur}
                            aria-valuetext={`${localDraft.bgBlur}px`}
                            onChange={(event) =>
                              updateLocal({
                                bgBlur: clampBgBlur(Number(event.target.value)),
                              })
                            }
                            style={
                              {
                                '--slider-progress': `${((localDraft.bgBlur - MIN_BG_BLUR) / (MAX_BG_BLUR - MIN_BG_BLUR)) * 100}%`,
                              } as CSSProperties
                            }
                            className="appearance-slider"
                          />
                          <FieldDescription>
                            调节背景图片的高斯模糊程度（0–32px，默认 12px），0px 为原始清晰背景。
                          </FieldDescription>
                        </Field>
                      </FieldGroup>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>
              <TabsContent value="icons">
                <Card className="rounded-2xl border border-border/60 ring-0 [--card-spacing:--spacing(6)] sm:[--card-spacing:--spacing(8)]">
                  <CardHeader>
                    <CardTitle>
                      <h2>网站图标</h2>
                    </CardTitle>
                    <CardDescription>保存书签时自动补全图标，可选择图标来源。</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <FieldGroup>
                      <Field orientation="horizontal">
                        <FieldLabel htmlFor="favicon-enabled">自动获取图标</FieldLabel>
                        <Switch
                          id="favicon-enabled"
                          checked={draft.faviconProxyEnabled}
                          onCheckedChange={(checked) => update({ faviconProxyEnabled: checked })}
                        />
                      </Field>
                      <Field>
                        <FieldLabel>图标来源</FieldLabel>
                        <ToggleGroup
                          value={[provider]}
                          variant="outline"
                          className="flex-wrap"
                          onValueChange={(values) => {
                            if (values[0])
                              update({
                                faviconProxyUrl:
                                  PRESETS.find((item) => item.id === values[0])?.url ??
                                  'https://{domain}/favicon.ico',
                              });
                          }}
                          aria-label="图标来源"
                        >
                          {PRESETS.map((item) => (
                            <ToggleGroupItem key={item.id} value={item.id}>
                              {item.label}
                            </ToggleGroupItem>
                          ))}
                          <ToggleGroupItem value="custom">自定义</ToggleGroupItem>
                        </ToggleGroup>
                      </Field>
                      <Field data-invalid={invalid === 'favicon-url'}>
                        <FieldLabel htmlFor="favicon-url">图标网址模板</FieldLabel>
                        <Input
                          id="favicon-url"
                          type="url"
                          inputMode="url"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          aria-invalid={invalid === 'favicon-url'}
                          readOnly={provider !== 'custom'}
                          value={draft.faviconProxyUrl}
                          onChange={(event) => update({ faviconProxyUrl: event.target.value })}
                        />
                        <FieldDescription>
                          使用 {'{domain}'} 作为域名占位符。预设模板只读，选择自定义后可编辑。
                        </FieldDescription>
                      </Field>
                    </FieldGroup>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="engines">
                <Card className="rounded-2xl border border-border/60 ring-0 [--card-spacing:--spacing(6)] sm:[--card-spacing:--spacing(8)]">
                  <CardHeader>
                    <CardTitle>
                      <h2>搜索引擎</h2>
                    </CardTitle>
                    <CardDescription>
                      选择默认引擎或管理自定义引擎，内置项不可删除。
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <FieldSet>
                      <FieldLegend>默认搜索引擎</FieldLegend>
                      <RadioGroup
                        id="engine-list"
                        tabIndex={-1}
                        aria-invalid={invalid === 'engine-list'}
                        value={draft.defaultEngineId}
                        onValueChange={(value) => update({ defaultEngineId: String(value) })}
                        aria-label="默认搜索引擎"
                      >
                        {draft.searchEngines.map((engine) => (
                          <Field
                            orientation="horizontal"
                            key={engine.id}
                            className="rounded-xl border border-border/60 p-4"
                          >
                            <RadioGroupItem value={engine.id} id={`engine-${engine.id}`} />
                            <EngineIcon engine={engine} />
                            <div className="min-w-0 flex-1">
                              <FieldLabel htmlFor={`engine-${engine.id}`}>
                                {engine.name}
                                {engine.builtin ? <Badge variant="secondary">内置</Badge> : null}
                              </FieldLabel>
                              <p className="truncate text-xs text-muted-foreground">{engine.url}</p>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`编辑 ${engine.name}`}
                              onClick={() => setEngineDialog({ engine })}
                            >
                              <Pencil />
                            </Button>
                            {!engine.builtin ? (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`删除 ${engine.name}`}
                                onClick={() => {
                                  const engines = draft.searchEngines.filter(
                                    (item) => item.id !== engine.id,
                                  );
                                  update({
                                    searchEngines: engines,
                                    defaultEngineId:
                                      draft.defaultEngineId === engine.id
                                        ? (engines[0]?.id ?? '')
                                        : draft.defaultEngineId,
                                  });
                                }}
                              >
                                <Trash2 />
                              </Button>
                            ) : null}
                          </Field>
                        ))}
                      </RadioGroup>
                      <Button
                        variant="outline"
                        className="self-start"
                        onClick={() => setEngineDialog({})}
                      >
                        <Plus data-icon="inline-start" />
                        添加引擎
                      </Button>
                    </FieldSet>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </fieldset>
          <div className="glass-surface sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft">
            <span role="status" className="text-sm text-muted-foreground">
              {dirty ? '有未保存修改' : '所有修改已保存'}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={saving || !dirty}
                onClick={() => {
                  setDraft(settings);
                  setLocalDraft({
                    theme,
                    palette,
                    customPaletteColor: normalizedCustomColor,
                    density,
                    bgOverlayOpacity: normalizedOverlay,
                    bgBlur: normalizedBlur,
                  });
                  setHexInput(normalizedCustomColor);
                  setHexInvalid(false);
                  setError(null);
                  setInvalid(null);
                }}
              >
                撤销修改
              </Button>
              <Button disabled={saving || !dirty} onClick={() => void save()}>
                {saving ? '保存中…' : '保存设置'}
              </Button>
            </div>
            {error ? (
              <Alert variant="destructive" className="w-full">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
          {engineDialog ? (
            <EngineFormDialog
              open
              engine={engineDialog.engine}
              existingIds={draft.searchEngines.map((engine) => engine.id)}
              onClose={() => setEngineDialog(null)}
              onSubmit={(engine) =>
                update({
                  searchEngines: draft.searchEngines.some((item) => item.id === engine.id)
                    ? draft.searchEngines.map((item) => (item.id === engine.id ? engine : item))
                    : [...draft.searchEngines, engine],
                })
              }
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
