import dns from 'dns/promises';
import https from 'https';
import net from 'net';
import { AppError } from './errors.ts';

const PRIVATE_HOSTNAME_RE =
  /^(localhost|.*\.localhost|.*\.local|.*\.localdomain|.*\.internal|.*\.intranet|.*\.corp|.*\.home|.*\.lan|metadata\.google\.internal|host\.docker\.internal)$/i;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(n => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // Current network 0.0.0.0/8
  if (a === 10) return true; // Private 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // Private 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // IETF Protocol Assignments 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1 192.0.2.0/24
  if (a === 192 && b === 168) return true; // Private 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3 203.0.113.0/24
  if (a >= 224) return true; // Multicast & Reserved (224.0.0.0/4+)
  return false;
}

function expandIpv6Words(ip: string): number[] | null {
  const zoneIdx = ip.indexOf('%');
  const raw = (zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip).toLowerCase().trim();
  if (!net.isIPv6(raw)) return null;

  const halves = raw.split('::');
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const octets = tok.split('.').map(x => Number.parseInt(x, 10));
        if (octets.length !== 4 || octets.some(n => !Number.isFinite(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        const val = Number.parseInt(tok, 16);
        if (!Number.isFinite(val) || val < 0 || val > 0xffff) return null;
        out.push(val);
      }
    }
    return out;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.toLowerCase().trim();
  if (net.isIPv4(clean)) return isPrivateOrReservedIpv4(clean);
  if (net.isIPv6(clean)) {
    const words = expandIpv6Words(clean);
    if (!words) return true;

    const isAllZero = words.every(w => w === 0);
    if (isAllZero) return true; // ::/128
    if (words.slice(0, 7).every(w => w === 0) && words[7] === 1) return true; // ::1/128 loopback

    // IPv4-mapped ::ffff:0:0/96 (both dotted ::ffff:127.0.0.1 and compact hex ::ffff:7f00:1)
    if (words.slice(0, 5).every(w => w === 0) && (words[5] === 0xffff || words[5] === 0)) {
      const hi = words[6];
      const lo = words[7];
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      if (isPrivateOrReservedIpv4(ipv4)) return true;
    }

    const w0 = words[0];
    const w1 = words[1];
    if ((w0 & 0xfe00) === 0xfc00) return true; // Unique local fc00::/7
    if ((w0 & 0xffc0) === 0xfe80) return true; // Link-local fe80::/10
    if ((w0 & 0xff00) === 0xff00) return true; // Multicast ff00::/8
    if (w0 === 0x0100 && w1 === 0 && words[2] === 0 && words[3] === 0) return true; // Discard 100::/64
    if (w0 === 0x0064 && w1 === 0xff9b) return true; // NAT64 64:ff9b::/96
    if (w0 === 0x2001 && w1 === 0x0db8) return true; // Documentation 2001:db8::/32
    if (w0 === 0x2002) {
      // 6to4 2002::/16 embeds IPv4 in words[1], words[2]
      const ipv4 = `${(w1 >> 8) & 0xff}.${w1 & 0xff}.${(words[2] >> 8) & 0xff}.${words[2] & 0xff}`;
      if (isPrivateOrReservedIpv4(ipv4)) return true;
    }
    return false;
  }
  return true;
}

/**
 * Validates user-supplied external Worker URL against SSRF vectors.
 * Enforces HTTPS, no credentials, standard port, and non-private hostnames/IPs.
 */
export function validateExternalWorkerUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Worker URL tidak boleh kosong.');
  }
  if (trimmed.length > 300) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Worker URL melebihi batas maksimum 300 karakter.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Format Worker URL tidak valid.');
  }

  if (parsed.protocol !== 'https:') {
    throw new AppError(400, 'SSRF_BLOCKED', 'Worker URL wajib menggunakan protokol HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new AppError(400, 'SSRF_BLOCKED', 'Worker URL tidak boleh menyertakan kredensial userinfo.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new AppError(400, 'SSRF_BLOCKED', 'Hanya port standar HTTPS (443) yang diizinkan.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || PRIVATE_HOSTNAME_RE.test(hostname)) {
    throw new AppError(400, 'SSRF_BLOCKED', 'Hostname lokal atau internal tidak diizinkan.');
  }

  const strippedIp = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(strippedIp) && isPrivateOrReservedIp(strippedIp)) {
    throw new AppError(400, 'SSRF_BLOCKED', 'Alamat IP privat atau loopback diblokir.');
  }

  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export interface ResolvedOutboundTarget {
  url: string;
  parsed: URL;
  pinnedAddresses: Array<{ address: string; family: 4 | 6 }>;
}

/**
 * Performs DNS resolution check prior to outbound fetch and returns pinned public IPs
 * so callers can bind the socket directly and defeat DNS rebinding (TOCTOU) attacks.
 */
export async function resolveAndValidateOutboundUrl(rawUrl: string): Promise<ResolvedOutboundTarget> {
  const normalized = validateExternalWorkerUrl(rawUrl);
  const parsed = new URL(normalized);
  const hostname = parsed.hostname;
  const stripped = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

  if (net.isIP(stripped)) {
    const family: 4 | 6 = net.isIPv6(stripped) ? 6 : 4;
    return {
      url: normalized,
      parsed,
      pinnedAddresses: [{ address: stripped, family }],
    };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) {
      throw new AppError(400, 'SSRF_BLOCKED', 'Hostname eksternal gagal di-resolve.');
    }
    const pinnedAddresses: Array<{ address: string; family: 4 | 6 }> = [];
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new AppError(400, 'SSRF_BLOCKED', 'Hostname eksternal mengarah ke IP privat/internal.');
      }
      pinnedAddresses.push({
        address: rec.address,
        family: rec.family === 6 ? 6 : 4,
      });
    }
    return { url: normalized, parsed, pinnedAddresses };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'SSRF_BLOCKED', 'Gagal memverifikasi DNS hostname eksternal.');
  }
}

export async function assertSafeOutboundUrl(rawUrl: string): Promise<string> {
  const resolved = await resolveAndValidateOutboundUrl(rawUrl);
  return resolved.url;
}

/**
 * Executes an HTTPS request pinned directly to pre-validated DNS IP addresses with
 * automatic redirect disabled (eliminating DNS rebinding TOCTOU and 3xx SSRF bypass).
 */
async function executePinnedHttpsRequest(
  targetUrl: string,
  pinned: { address: string; family: 4 | 6 },
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const urlObj = new URL(targetUrl);
  const headers: Record<string, string> = {};
  if (init.headers) {
    const h = new Headers(init.headers);
    h.forEach((value, key) => {
      headers[key] = value;
    });
  }

  const bodyData =
    typeof init.body === 'string'
      ? Buffer.from(init.body, 'utf8')
      : init.body instanceof Uint8Array
      ? Buffer.from(init.body)
      : undefined;

  return new Promise<Response>((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: urlObj.hostname,
        port: 443,
        path: `${urlObj.pathname}${urlObj.search}`,
        method: (init.method || 'GET').toUpperCase(),
        headers,
        servername: urlObj.hostname,
        timeout: timeoutMs,
        lookup: (_hostname, opts: any, cb: any) => {
          if (opts && opts.all) {
            cb(null, [{ address: pinned.address, family: pinned.family }]);
          } else {
            cb(null, pinned.address, pinned.family);
          }
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          const responseHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) responseHeaders.append(k, item);
            } else if (typeof v === 'string') {
              responseHeaders.set(k, v);
            }
          }
          const status = res.statusCode || 502;
          const statusWithoutBody = status === 204 || status === 304;
          const bodyBuf = statusWithoutBody ? null : Buffer.concat(chunks);
          resolve(
            new Response(bodyBuf, {
              status,
              statusText: res.statusMessage || '',
              headers: responseHeaders,
            })
          );
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`HTTPS request timed out after ${timeoutMs}ms`));
    });
    req.on('error', err => {
      reject(err);
    });

    if (bodyData) {
      req.write(bodyData);
    }
    req.end();
  });
}

export interface CircuitHealthSnapshot {
  name: string;
  state: 'closed' | 'open' | 'half-open';
  consecutiveFailures: number;
  lastError: string | null;
  lastSuccessAt: string | null;
  openUntil: string | null;
}

interface BreakerInternalState {
  consecutiveFailures: number;
  openUntilMs: number;
  lastError: string | null;
  lastSuccessMs: number | null;
}

const circuitRegistry = new Map<string, BreakerInternalState>();
const DEFAULT_BREAKER_THRESHOLD = 3;
const DEFAULT_BREAKER_COOLDOWN_MS = 90 * 1000;

export function getCircuitState(name: string): CircuitHealthSnapshot {
  const now = Date.now();
  const st = circuitRegistry.get(name);
  if (!st) {
    return {
      name,
      state: 'closed',
      consecutiveFailures: 0,
      lastError: null,
      lastSuccessAt: null,
      openUntil: null,
    };
  }
  const state: 'closed' | 'open' | 'half-open' =
    st.openUntilMs > now ? 'open' : st.consecutiveFailures >= DEFAULT_BREAKER_THRESHOLD ? 'half-open' : 'closed';
  return {
    name,
    state,
    consecutiveFailures: st.consecutiveFailures,
    lastError: st.lastError,
    lastSuccessAt: st.lastSuccessMs ? new Date(st.lastSuccessMs).toISOString() : null,
    openUntil: st.openUntilMs > now ? new Date(st.openUntilMs).toISOString() : null,
  };
}

export function listCircuitStates(): CircuitHealthSnapshot[] {
  return Array.from(circuitRegistry.keys()).map(getCircuitState);
}

export function resetAllCircuits(): void {
  circuitRegistry.clear();
}

export interface FetchCircuitOptions {
  breakerName?: string;
  timeoutMs?: number;
  retries?: number;
  cooldownMs?: number;
  failureThreshold?: number;
  allowRedirects?: boolean;
  maxRedirects?: number;
  pinDns?: boolean;
}

async function singleHardenedFetchAttempt(
  initialUrl: string,
  init: RequestInit,
  timeoutMs: number,
  allowRedirects: boolean,
  maxRedirects: number,
  pinDns: boolean
): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let response: Response;
    if (pinDns) {
      const resolved = await resolveAndValidateOutboundUrl(currentUrl);
      const targetUrl = `${resolved.parsed.origin}${resolved.parsed.pathname}${new URL(currentUrl).search}`;
      response = await executePinnedHttpsRequest(targetUrl, resolved.pinnedAddresses[0], init, timeoutMs);
    } else {
      response = await fetch(currentUrl, {
        ...init,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    if (response.status >= 300 && response.status < 400) {
      if (!allowRedirects) {
        throw new AppError(
          400,
          'SSRF_BLOCKED',
          `Pengalihan HTTP (${response.status}) tidak diizinkan pada permintaan eksternal.`
        );
      }
      if (hop >= maxRedirects) {
        throw new AppError(400, 'SSRF_BLOCKED', 'Terlalu banyak pengalihan URL (redirect) eksternal.');
      }
      const location = response.headers.get('location');
      if (!location) {
        throw new AppError(400, 'SSRF_BLOCKED', 'Header Location pada redirect eksternal tidak valid.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      await assertSafeOutboundUrl(nextUrl);
      currentUrl = nextUrl;
      continue;
    }

    return response;
  }

  throw new AppError(400, 'SSRF_BLOCKED', 'Pengalihan URL eksternal melebihi batas aman.');
}

export async function fetchWithCircuitAndRetry(
  url: string,
  init: RequestInit = {},
  options: FetchCircuitOptions = {}
): Promise<Response> {
  const {
    breakerName,
    timeoutMs = 7000,
    retries = 1,
    cooldownMs = DEFAULT_BREAKER_COOLDOWN_MS,
    failureThreshold = DEFAULT_BREAKER_THRESHOLD,
    allowRedirects = false,
    maxRedirects = 2,
    pinDns = false,
  } = options;

  const now = Date.now();
  if (breakerName) {
    const st = circuitRegistry.get(breakerName);
    if (st && st.openUntilMs > now) {
      throw new AppError(
        503,
        'UPSTREAM_UNAVAILABLE',
        `Sumber ${breakerName} sedang dalam masa jeda pemulihan otomatis.`
      );
    }
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await singleHardenedFetchAttempt(
        url,
        init,
        timeoutMs,
        allowRedirects,
        maxRedirects,
        pinDns
      );

      if (response.status >= 500 && attempt < retries) {
        await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }

      if (breakerName) {
        const st = circuitRegistry.get(breakerName) || {
          consecutiveFailures: 0,
          openUntilMs: 0,
          lastError: null,
          lastSuccessMs: null,
        };
        if (response.ok) {
          st.consecutiveFailures = 0;
          st.openUntilMs = 0;
          st.lastError = null;
          st.lastSuccessMs = Date.now();
        } else {
          st.consecutiveFailures += 1;
          st.lastError = `HTTP ${response.status}`;
          if (st.consecutiveFailures >= failureThreshold) {
            st.openUntilMs = Date.now() + cooldownMs;
          }
        }
        circuitRegistry.set(breakerName, st);
      }

      return response;
    } catch (err) {
      if (err instanceof AppError && err.code === 'SSRF_BLOCKED') {
        throw err;
      }
      lastErr = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
      }
    }
  }

  if (breakerName) {
    const st = circuitRegistry.get(breakerName) || {
      consecutiveFailures: 0,
      openUntilMs: 0,
      lastError: null,
      lastSuccessMs: null,
    };
    st.consecutiveFailures += 1;
    st.lastError = lastErr instanceof Error ? lastErr.message : String(lastErr);
    if (st.consecutiveFailures >= failureThreshold) {
      st.openUntilMs = Date.now() + cooldownMs;
    }
    circuitRegistry.set(breakerName, st);
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Convenience wrapper for Worker and external webhook/proxy fetches:
 * pins validated DNS, blocks private IPs/ports/schemes, and rejects all 3xx redirects.
 */
export async function safePinnedOutboundFetch(
  targetUrl: string,
  init: RequestInit = {},
  options: Omit<FetchCircuitOptions, 'allowRedirects' | 'pinDns'> = {}
): Promise<Response> {
  return fetchWithCircuitAndRetry(targetUrl, init, {
    ...options,
    allowRedirects: false,
    pinDns: true,
  });
}
