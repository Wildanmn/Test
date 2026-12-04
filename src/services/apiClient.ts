import { getCurrentIdToken } from './firebase';

export class ApiClientError extends Error {
  status: number;
  code: string;
  requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export function extractApiErrorMessage(payload: any, fallback = 'Permintaan ke server gagal.'): string {
  if (!payload || typeof payload !== 'object') return fallback;
  if (typeof payload.error === 'string' && payload.error.trim()) return payload.error.trim();
  if (payload.error && typeof payload.error === 'object' && typeof payload.error.message === 'string') {
    return payload.error.message;
  }
  if (typeof payload.message === 'string' && payload.message.trim()) return payload.message.trim();
  return fallback;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  attachAuth?: boolean;
  timeoutMs?: number;
}

export async function apiRequest<T = any>(url: string, options: ApiRequestOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, attachAuth = true, timeoutMs = 15000 } = options;

  const buildHeaders = async (forceRefresh = false): Promise<Record<string, string>> => {
    const out: Record<string, string> = {
      Accept: 'application/json',
      ...headers,
    };
    if (body !== undefined && !out['Content-Type']) {
      out['Content-Type'] = 'application/json';
    }
    if (attachAuth) {
      const token = await getCurrentIdToken(forceRefresh);
      if (token) out['Authorization'] = `Bearer ${token}`;
    }
    return out;
  };

  const performFetch = async (forceRefresh = false) => {
    const reqHeaders = await buildHeaders(forceRefresh);
    return fetch(url, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  let res = await performFetch(false);
  if (res.status === 401 && attachAuth) {
    const refreshed = await getCurrentIdToken(true);
    if (refreshed) {
      res = await performFetch(true);
    }
  }

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const code =
      data?.error && typeof data.error === 'object' && typeof data.error.code === 'string'
        ? data.error.code
        : `HTTP_${res.status}`;
    const requestId =
      data?.error && typeof data.error === 'object' && typeof data.error.requestId === 'string'
        ? data.error.requestId
        : undefined;
    const msg = extractApiErrorMessage(data, `Server merespons dengan status ${res.status}.`);
    throw new ApiClientError(res.status, code, msg, requestId);
  }

  return data as T;
}
