import type { Bookmark, Visibility } from '../shared/api/types';
import type { SearchEngine } from '../shared/search';

import type { FaviconOpts } from './metadata/types';
import type { AppEnv } from './types';

import { ENDPOINTS } from '../shared/api/endpoints';
import { hmacSignWithPurpose } from './auth';
import { isSafePublicHttpUrl } from './validation';

const MAX_ICON_URL_LENGTH = 2048;
const ICON_PROXY_PURPOSE = 'icon-proxy';
const ICON_SIG_BYTES = 16;

let cachedTemplateUrl: string | undefined;
let cachedTemplateHash: string | undefined;

async function shortTemplateHash(templateUrl: string): Promise<string> {
  if (cachedTemplateUrl === templateUrl && cachedTemplateHash) {
    return cachedTemplateHash;
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(templateUrl));
  const bytes = new Uint8Array(digest, 0, 4);
  const hash = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  cachedTemplateUrl = templateUrl;
  cachedTemplateHash = hash;
  return hash;
}

/** 根据当前图标代理配置生成短指纹：切换代理服务或开关状态后自动刷新签名 URL 缓存。 */
export async function faviconProxyVersion(opts: FaviconOpts): Promise<string> {
  if (!opts.faviconProxyEnabled) return 'off';
  return shortTemplateHash(opts.faviconProxyUrl);
}

/** 识别存量数据库中由已知第三方或当前配置模板生成的代理 URL，使其随配置动态生效而非锁死旧代理。 */
export function isKnownThirdPartyFaviconProxy(iconUrl: string, opts: FaviconOpts): boolean {
  let parsed: URL;
  try {
    parsed = new URL(iconUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  if (
    (host === 'www.google.com' || host === 'google.com' || host.endsWith('.gstatic.com')) &&
    path.includes('/s2/favicons')
  ) {
    return true;
  }
  if (host === 'icons.duckduckgo.com' && path.startsWith('/ip3/')) {
    return true;
  }
  if (host === 'icon.horse' && path.startsWith('/icon/')) {
    return true;
  }
  if (opts.faviconProxyUrl.includes('{domain}')) {
    try {
      const sample = new URL(opts.faviconProxyUrl.replaceAll('{domain}', 'example.invalid'));
      const prefix = sample.pathname.split('example.invalid')[0]?.toLowerCase() ?? '/';
      if (parsed.origin === sample.origin && path.startsWith(prefix)) {
        return true;
      }
    } catch {
      /* ignore invalid template */
    }
  }
  return false;
}

export function iconSignaturePayload(params: {
  scope: Visibility;
  domain: string;
  url: string;
  pv: string;
}): string {
  return `v1|${params.scope}|${params.domain}|${params.url}|${params.pv}`;
}

export async function signIconProxyParams(
  env: AppEnv['Bindings'],
  params: { scope: Visibility; domain: string; url: string; pv: string },
): Promise<string | null> {
  return hmacSignWithPurpose(env, ICON_PROXY_PURPOSE, iconSignaturePayload(params), ICON_SIG_BYTES);
}

export async function buildSignedIconProxyUrl(
  env: AppEnv['Bindings'],
  options: {
    pageUrl: string;
    iconUrl?: string | null;
    scope: Visibility;
    faviconOpts: FaviconOpts;
    pv?: string;
  },
): Promise<string | null> {
  const { pageUrl, iconUrl, scope, faviconOpts } = options;
  const trimmedIcon = iconUrl?.trim() ?? '';

  // 仅允许公网安全直链，且跳过旧第三方代理 URL（改由当前代理模板动态解析）。
  const directUrl =
    trimmedIcon &&
    trimmedIcon.length <= MAX_ICON_URL_LENGTH &&
    isSafePublicHttpUrl(trimmedIcon) &&
    !isKnownThirdPartyFaviconProxy(trimmedIcon, faviconOpts)
      ? trimmedIcon
      : '';

  // 内网/环回书签绝不提取域名交给第三方服务；关闭代理时也不走域名兜底。
  let domain = '';
  if (faviconOpts.faviconProxyEnabled && isSafePublicHttpUrl(pageUrl)) {
    try {
      domain = new URL(pageUrl).hostname.toLowerCase();
    } catch {
      domain = '';
    }
  }

  if (!directUrl && !domain) return null;

  const pv = options.pv ?? (await faviconProxyVersion(faviconOpts));
  const sig = await signIconProxyParams(env, { scope, domain, url: directUrl, pv });
  if (!sig) return null;

  const usp = new URLSearchParams();
  usp.set('scope', scope);
  if (domain) usp.set('d', domain);
  if (directUrl) usp.set('u', directUrl);
  usp.set('pv', pv);
  usp.set('sig', sig);
  return `${ENDPOINTS.iconProxy}?${usp.toString()}`;
}

export async function attachBookmarkIconProxy(
  env: AppEnv['Bindings'],
  bookmark: Bookmark,
  faviconOpts: FaviconOpts,
  pv?: string,
): Promise<Bookmark> {
  const resolvedPv = pv ?? (await faviconProxyVersion(faviconOpts));
  const iconProxyUrl = await buildSignedIconProxyUrl(env, {
    pageUrl: bookmark.url,
    iconUrl: bookmark.iconUrl,
    scope: bookmark.effectiveVisibility,
    faviconOpts,
    pv: resolvedPv,
  });
  return { ...bookmark, iconProxyUrl };
}

export async function attachBookmarkIconProxies(
  env: AppEnv['Bindings'],
  bookmarks: readonly Bookmark[],
  faviconOpts: FaviconOpts,
): Promise<Bookmark[]> {
  if (bookmarks.length === 0) return [];
  const pv = await faviconProxyVersion(faviconOpts);
  return Promise.all(
    bookmarks.map((bookmark) => attachBookmarkIconProxy(env, bookmark, faviconOpts, pv)),
  );
}

export async function attachEngineIconProxies(
  env: AppEnv['Bindings'],
  engines: readonly SearchEngine[],
  faviconOpts: FaviconOpts,
): Promise<SearchEngine[]> {
  if (engines.length === 0) return [];
  const pv = await faviconProxyVersion(faviconOpts);
  return Promise.all(
    engines.map(async (engine) => {
      const iconProxyUrl = await buildSignedIconProxyUrl(env, {
        pageUrl: engine.url.replaceAll('{query}', 'test'),
        iconUrl: engine.iconUrl ?? null,
        scope: 'public',
        faviconOpts,
        pv,
      });
      return { ...engine, iconProxyUrl };
    }),
  );
}
