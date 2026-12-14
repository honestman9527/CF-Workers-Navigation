import type { Bookmark, Visibility } from '../shared/api/types';
import type { SearchEngine } from '../shared/search';

import type { SessionSecretSource } from './auth';
import type { FaviconOpts } from './metadata/types';

import { ENDPOINTS } from '../shared/api/endpoints';
import { hmacSignWithPurpose } from './auth';
import { isSafePublicHttpUrl } from './validation';

const MAX_ICON_URL_LENGTH = 2048;
const ICON_PROXY_PURPOSE = 'icon-proxy';
const ICON_SIG_BYTES = 16;

export type IconProxySignParams = {
  scope: Visibility;
  domain: string;
  url: string;
  pv: string;
};

export type IconProxySignInput = {
  pageUrl: string;
  iconUrl?: string | null;
  scope: Visibility;
  faviconOpts: FaviconOpts;
};

/**
 * 窄图标代理签名适配器接口：
 * 不耦合完整 Worker 环境绑定，允许生产环境接入 WebCrypto HMAC 实现、测试环境接入纯内存确定性实现。
 */
export type IconProxySigner = {
  sign(input: IconProxySignInput): Promise<string | null>;
};

async function shortTemplateHash(templateUrl: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(templateUrl));
  const bytes = new Uint8Array(digest, 0, 4);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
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

export function iconSignaturePayload(params: IconProxySignParams): string {
  return `v1|${params.scope}|${params.domain}|${params.url}|${params.pv}`;
}

export async function signIconProxyParams(
  secretSource: SessionSecretSource,
  params: IconProxySignParams,
): Promise<string | null> {
  return hmacSignWithPurpose(
    secretSource,
    ICON_PROXY_PURPOSE,
    iconSignaturePayload(params),
    ICON_SIG_BYTES,
  );
}

function resolveIconProxyTarget(
  input: IconProxySignInput,
): { directUrl: string; domain: string } | null {
  const { pageUrl, iconUrl, faviconOpts } = input;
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
  return { directUrl, domain };
}

function formatSignedIconProxyUrl(params: {
  scope: Visibility;
  domain: string;
  directUrl: string;
  pv: string;
  sig: string;
}): string {
  const usp = new URLSearchParams();
  usp.set('scope', params.scope);
  if (params.domain) usp.set('d', params.domain);
  if (params.directUrl) usp.set('u', params.directUrl);
  usp.set('pv', params.pv);
  usp.set('sig', params.sig);
  return `${ENDPOINTS.iconProxy}?${usp.toString()}`;
}

/** 生产图标签名适配器：基于 WebCrypto HMAC，模板哈希仅在单次适配器实例内复用，不保留模块级可变缓存。 */
export function createIconProxySigner(secretSource: SessionSecretSource): IconProxySigner {
  const templateHashCache = new Map<string, Promise<string>>();

  const resolveProxyVersion = (opts: FaviconOpts): Promise<string> => {
    if (!opts.faviconProxyEnabled) return Promise.resolve('off');
    let cached = templateHashCache.get(opts.faviconProxyUrl);
    if (!cached) {
      cached = shortTemplateHash(opts.faviconProxyUrl).catch((error) => {
        templateHashCache.delete(opts.faviconProxyUrl);
        throw error;
      });
      templateHashCache.set(opts.faviconProxyUrl, cached);
    }
    return cached;
  };

  return {
    async sign(input) {
      const target = resolveIconProxyTarget(input);
      if (!target) return null;

      const pv = await resolveProxyVersion(input.faviconOpts);
      const sig = await signIconProxyParams(secretSource, {
        scope: input.scope,
        domain: target.domain,
        url: target.directUrl,
        pv,
      });
      if (!sig) return null;

      return formatSignedIconProxyUrl({
        scope: input.scope,
        domain: target.domain,
        directUrl: target.directUrl,
        pv,
        sig,
      });
    },
  };
}

function fnv1aHex(input: string, seed = 0x811c9dc5): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 测试用纯内存确定性图标签名适配器：零平台 env / WebCrypto 依赖，严格遵循与生产一致的 URL 过滤与签名路径拼装规则。 */
export function createMemoryIconProxySigner(secret = 'test-icon-secret'): IconProxySigner {
  return {
    async sign(input) {
      if (!secret) return null;
      const target = resolveIconProxyTarget(input);
      if (!target) return null;

      const pv = input.faviconOpts.faviconProxyEnabled
        ? fnv1aHex(input.faviconOpts.faviconProxyUrl)
        : 'off';
      const payload = iconSignaturePayload({
        scope: input.scope,
        domain: target.domain,
        url: target.directUrl,
        pv,
      });
      const sig = `${fnv1aHex(`${secret}:${payload}`, 0x811c9dc5)}${fnv1aHex(`${payload}:${secret}`, 0x9e3779b1)}`;

      return formatSignedIconProxyUrl({
        scope: input.scope,
        domain: target.domain,
        directUrl: target.directUrl,
        pv,
        sig,
      });
    },
  };
}

export async function attachBookmarkIconProxy(
  signer: IconProxySigner,
  bookmark: Bookmark,
  faviconOpts: FaviconOpts,
): Promise<Bookmark> {
  const iconProxyUrl = await signer.sign({
    pageUrl: bookmark.url,
    iconUrl: bookmark.iconUrl,
    scope: bookmark.effectiveVisibility,
    faviconOpts,
  });
  return { ...bookmark, iconProxyUrl };
}

export async function attachBookmarkIconProxies(
  signer: IconProxySigner,
  bookmarks: readonly Bookmark[],
  faviconOpts: FaviconOpts,
): Promise<Bookmark[]> {
  if (bookmarks.length === 0) return [];
  return Promise.all(
    bookmarks.map((bookmark) => attachBookmarkIconProxy(signer, bookmark, faviconOpts)),
  );
}

export async function attachEngineIconProxies(
  signer: IconProxySigner,
  engines: readonly SearchEngine[],
  faviconOpts: FaviconOpts,
): Promise<SearchEngine[]> {
  if (engines.length === 0) return [];
  return Promise.all(
    engines.map(async (engine) => {
      const iconProxyUrl = await signer.sign({
        pageUrl: engine.url.replaceAll('{query}', 'test'),
        iconUrl: engine.iconUrl ?? null,
        scope: 'public',
        faviconOpts,
      });
      return { ...engine, iconProxyUrl };
    }),
  );
}
