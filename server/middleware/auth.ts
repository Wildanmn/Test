import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { AuthenticatedUser } from '../types.ts';
import { AppError } from '../utils/errors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;
  try {
    const cfgPath = path.resolve(__dirname, '../../firebase-applet-config.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (typeof raw?.projectId === 'string' && raw.projectId) return raw.projectId;
  } catch {
    // ignore missing config
  }
  return 'steel-surf-053bd';
}

export const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();
export const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'danwil028@gmail.com').toLowerCase().trim();

const GOOGLE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkCache {
  keysByKid: Map<string, crypto.JsonWebKey>;
  expiresAtMs: number;
}

let jwkCache: JwkCache | null = null;

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const m = cacheControl.match(/max-age=(\d+)/i);
  return m ? Math.max(60, Number.parseInt(m[1], 10)) : 3600;
}

async function fetchGooglePublicJwk(kid: string): Promise<crypto.JsonWebKey | null> {
  const now = Date.now();
  if (jwkCache && now < jwkCache.expiresAtMs && jwkCache.keysByKid.has(kid)) {
    return jwkCache.keysByKid.get(kid) || null;
  }

  const res = await fetch(GOOGLE_JWK_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) {
    if (jwkCache && jwkCache.keysByKid.has(kid)) {
      return jwkCache.keysByKid.get(kid) || null;
    }
    throw new AppError(503, 'UPSTREAM_UNAVAILABLE', 'Gagal memuat kunci publik verifikasi Firebase Auth.');
  }

  const body = (await res.json()) as { keys?: Array<crypto.JsonWebKey & { kid?: string }> };
  const map = new Map<string, crypto.JsonWebKey>();
  for (const k of body?.keys || []) {
    if (k.kid) map.set(k.kid, k);
  }
  const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
  jwkCache = {
    keysByKid: map,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return map.get(kid) || null;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(raw) as T;
}

export interface VerifyTokenOptions {
  projectId?: string;
  nowSec?: number;
  getKeyByKid?: (kid: string) => Promise<crypto.JsonWebKey | string | null>;
}

/**
 * Cryptographically verifies a Firebase ID Token (RS256) using Google's JWKs
 * without needing privileged IAM service-account admin keys.
 */
export async function verifyFirebaseIdToken(
  token: string,
  options: VerifyTokenOptions = {}
): Promise<AuthenticatedUser> {
  const segments = String(token || '').split('.');
  if (segments.length !== 3 || segments.some(s => !s)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Format token autentikasi tidak valid.');
  }

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson(segments[0]);
    payload = decodeBase64UrlJson(segments[1]);
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Token autentikasi rusak atau tidak dapat dibaca.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new AppError(401, 'UNAUTHORIZED', 'Algoritma atau key ID token tidak didukung.');
  }

  const projectId = options.projectId || FIREBASE_PROJECT_ID;
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  const aud = typeof payload.aud === 'string' ? payload.aud : '';

  if (!sub || sub.length > 128) {
    throw new AppError(401, 'UNAUTHORIZED', 'Subject UID token tidak valid.');
  }
  if (aud !== projectId) {
    throw new AppError(401, 'UNAUTHORIZED', 'Audience token tidak cocok dengan aplikasi ini.');
  }
  if (iss !== `https://securetoken.google.com/${projectId}`) {
    throw new AppError(401, 'UNAUTHORIZED', 'Issuer token tidak valid.');
  }
  if (exp <= nowSec - 30) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesi login telah kedaluwarsa. Silakan masuk ulang.');
  }
  if (iat > nowSec + 120) {
    throw new AppError(401, 'UNAUTHORIZED', 'Timestamp penerbitan token tidak valid.');
  }

  const keyLoader = options.getKeyByKid || fetchGooglePublicJwk;
  const keyMaterial = await keyLoader(header.kid);
  if (!keyMaterial) {
    throw new AppError(401, 'UNAUTHORIZED', 'Kunci publik penanda tangan token tidak ditemukan.');
  }

  const publicKey =
    typeof keyMaterial === 'string'
      ? crypto.createPublicKey(keyMaterial)
      : crypto.createPublicKey({ key: keyMaterial as crypto.JsonWebKey, format: 'jwk' });

  const signingInput = `${segments[0]}.${segments[1]}`;
  const sigNorm = segments[2].replace(/-/g, '+').replace(/_/g, '/');
  const sigBuf = Buffer.from(sigNorm + '='.repeat((4 - (sigNorm.length % 4)) % 4), 'base64');

  const validSig = crypto.verify('RSA-SHA256', Buffer.from(signingInput, 'utf8'), publicKey, sigBuf);
  if (!validSig) {
    throw new AppError(401, 'UNAUTHORIZED', 'Tanda tangan digital token tidak valid.');
  }

  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = payload.email_verified === true;
  const name = typeof payload.name === 'string' ? payload.name : undefined;

  return {
    uid: sub,
    email,
    emailVerified,
    name,
  };
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.header('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

export function createRequireAuth(verifyFn = verifyFirebaseIdToken): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        throw new AppError(401, 'UNAUTHORIZED', 'Login diperlukan untuk mengakses fitur ini.');
      }
      const user = await verifyFn(token);
      if (!user.emailVerified || !user.email) {
        throw new AppError(403, 'FORBIDDEN', 'Akun Google Anda harus terverifikasi terlebih dahulu.');
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuth = createRequireAuth();

export function createRequireAdmin(adminEmail = ADMIN_EMAIL): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Autentikasi admin diperlukan.'));
      return;
    }
    if (!req.user.emailVerified || req.user.email.toLowerCase() !== adminEmail.toLowerCase()) {
      next(new AppError(403, 'FORBIDDEN', 'Akses ditolak: hanya pemilik aplikasi yang diizinkan.'));
      return;
    }
    next();
  };
}

export const requireAdmin = createRequireAdmin();

export function constantTimeCompare(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isExplicitInsecureDevAllowed(): boolean {
  return (
    process.env.NODE_ENV === 'development' &&
    String(process.env.ALLOW_INSECURE_DEV_SECRETS || '').toLowerCase() === 'true'
  );
}

/**
 * Non-failing optional authentication middleware: populates req.user only if
 * a valid verified Firebase Bearer token is presented. Used for checking admin
 * privileges on otherwise public read endpoints.
 */
export function createAttachOptionalUser(verifyFn = verifyFirebaseIdToken): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }
    try {
      const user = await verifyFn(token);
      if (user.emailVerified && user.email) {
        req.user = user;
      }
    } catch {
      // Invalid or expired optional token leaves req.user undefined
    }
    next();
  };
}

export const attachOptionalUser = createAttachOptionalUser();

export function requireWebhookSecret(req: Request, _res: Response, next: NextFunction): void {
  const expected = (process.env.FLOW_API_KEY || '').trim();
  if (!expected) {
    if (isExplicitInsecureDevAllowed()) {
      next();
      return;
    }
    next(new AppError(403, 'FORBIDDEN', 'Webhook secret server (FLOW_API_KEY) belum dikonfigurasi.'));
    return;
  }

  const provided = (req.header('x-api-key') || extractBearerToken(req) || '').trim();
  if (!constantTimeCompare(provided, expected)) {
    next(new AppError(401, 'UNAUTHORIZED', 'API key webhook tidak valid.'));
    return;
  }
  next();
}

export function requireCronSecret(req: Request, _res: Response, next: NextFunction): void {
  const expected = (process.env.CRON_SECRET || '').trim();
  if (!expected) {
    if (isExplicitInsecureDevAllowed()) {
      next();
      return;
    }
    next(new AppError(403, 'FORBIDDEN', 'CRON_SECRET belum dikonfigurasi.'));
    return;
  }

  const provided = (req.header('x-cron-key') || extractBearerToken(req) || '').trim();
  if (!constantTimeCompare(provided, expected)) {
    next(new AppError(401, 'UNAUTHORIZED', 'Cron key tidak valid.'));
    return;
  }
  next();
}

const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com https://*.firebaseapp.com https://s3.tradingview.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseapp.com https://*.firebaseio.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://firestore.googleapis.com",
  "frame-src 'self' https://www.tradingview.com https://s.tradingview.com https://*.firebaseapp.com https://accounts.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self' https://*.google.com https://*.googleusercontent.com",
].join('; ');

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Content-Security-Policy', CSP_DIRECTIVES);

  const isHttps =
    req.secure ||
    String(req.header('x-forwarded-proto') || '').toLowerCase() === 'https' ||
    process.env.NODE_ENV === 'production';
  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${clientIp}`;
    const existing = hits.get(key);

    res.setHeader('RateLimit-Limit', String(options.max));

    if (!existing || existing.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      if (hits.size > 2000) {
        for (const [k, v] of hits.entries()) {
          if (v.resetAt <= now) hits.delete(k);
        }
        while (hits.size > 5000) {
          const oldestKey = hits.keys().next().value;
          if (!oldestKey) break;
          hits.delete(oldestKey);
        }
      }
      res.setHeader('RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      res.setHeader('RateLimit-Reset', String(Math.ceil(options.windowMs / 1000)));
      next();
      return;
    }

    const retrySec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    res.setHeader('RateLimit-Reset', String(retrySec));

    if (existing.count >= options.max) {
      res.setHeader('RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(retrySec));
      next(
        new AppError(
          429,
          'RATE_LIMITED',
          `Terlalu banyak permintaan. Coba lagi dalam ${retrySec} detik.`
        )
      );
      return;
    }

    existing.count += 1;
    res.setHeader('RateLimit-Remaining', String(Math.max(0, options.max - existing.count)));
    next();
  };
}
