import { z } from 'zod';

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export function hasControlCharacters(value: string): boolean {
  return CONTROL_CHAR_PATTERN.test(value);
}

export function stripControlCharacters(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ');
}

export function isHttpUrl(value: string): boolean {
  if (!value || hasControlCharacters(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function httpUrlSchema(maxLength = 2048) {
  return z
    .string()
    .trim()
    .max(maxLength)
    .refine((value) => !hasControlCharacters(value), 'URL must not contain control characters')
    .url()
    .refine(isHttpUrl, 'URL must use http or https');
}

function parseIpv4(hostname: string): [number, number, number, number] | null {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const octets = match.slice(1).map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets as [number, number, number, number];
}

function isDisallowedIpv4(octets: [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

/** 将 IPv6 字面量规范化展开为 8 组 16-bit 整数；非法格式返回 null。 */
function parseIpv6Groups(rawHost: string): number[] | null {
  let host = rawHost.toLowerCase();
  const zoneIndex = host.indexOf('%');
  if (zoneIndex !== -1) host = host.slice(0, zoneIndex);

  // 若尾部为点分 IPv4（如 ::ffff:127.0.0.1），转换为两组 16-bit 十六进制
  const lastColon = host.lastIndexOf(':');
  if (lastColon !== -1 && host.slice(lastColon + 1).includes('.')) {
    const ipv4 = parseIpv4(host.slice(lastColon + 1));
    if (!ipv4) return null;
    const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    host = `${host.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = host.split('::');
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const values: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      values.push(Number.parseInt(token, 16));
    }
    return values;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function groupsToIpv4(hi: number, lo: number): [number, number, number, number] {
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
}

function isDisallowedIpv6(rawHost: string): boolean {
  const groups = parseIpv6Groups(rawHost);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // ::/128 (unspecified) 与 ::1/128 (loopback)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 <= 1) {
    return true;
  }
  // ::/96 (IPv4-compatible IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isDisallowedIpv4(groupsToIpv4(g6, g7));
  }
  // ::ffff:0:0:0/96 (IPv4-translated IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isDisallowedIpv4(groupsToIpv4(g6, g7));
  }
  // 64:ff9b::/96 与 64:ff9b:1::/48 (NAT64)
  if (g0 === 0x0064 && g1 === 0xff9b) {
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return isDisallowedIpv4(groupsToIpv4(g6, g7));
    }
    if (g2 === 0x0001) return true;
  }
  // 100::/64 (Discard-Only)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // 2001::/32 (Teredo) 与 2001:db8::/32 (Documentation)
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8)) return true;
  // 2002::/16 (6to4，含内嵌 IPv4)
  if (g0 === 0x2002) {
    return isDisallowedIpv4(groupsToIpv4(g1, g2));
  }
  // fc00::/7 (Unique Local)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-Local)
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated Site-Local)
  if ((g0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

/** 拦截环回、内网、链路本地、云元数据及本地保留域名，降低元数据与图标抓取 SSRF 风险。 */
export function isDisallowedMetadataHost(rawHostname: string): boolean {
  const normalized = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized || hasControlCharacters(normalized)) return true;

  // URL.hostname 对 IPv6 带方括号，例如 "[::1]"
  if (normalized.startsWith('[') && normalized.endsWith(']')) {
    return isDisallowedIpv6(normalized.slice(1, -1));
  }
  if (normalized.includes(':')) {
    return isDisallowedIpv6(normalized);
  }

  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.home.arpa')
  ) {
    return true;
  }

  const ipv4 = parseIpv4(normalized);
  if (ipv4) return isDisallowedIpv4(ipv4);

  return false;
}

export function isSafePublicHttpUrl(value: string): boolean {
  if (!isHttpUrl(value)) return false;
  try {
    const parsed = new URL(value);
    return !isDisallowedMetadataHost(parsed.hostname);
  } catch {
    return false;
  }
}
