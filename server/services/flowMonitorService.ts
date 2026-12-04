import type { FlowCategoryKey, FlowCategoryState, NormalizedFlowItem } from '../types.ts';
import { AppError } from '../utils/errors.ts';
import { assertSafeOutboundUrl, safePinnedOutboundFetch } from '../utils/http.ts';

export const DEFAULT_WORKER_URL = (process.env.CF_WORKER_URL || 'https://biarmarket.danwil028.workers.dev').trim();

const fmStates: Record<FlowCategoryKey, FlowCategoryState> = {
  inst: { latest: null, history: [] },
  metals: { latest: null, history: [] },
  crypto: { latest: null, history: [] },
};

const GROUPS: Record<FlowCategoryKey, string[]> = {
  inst: ['US500', 'NAS100', 'US30', 'US2000', 'GER40'],
  metals: ['GOLD', 'SILVER', 'COPPER', 'USOIL', 'UKOIL'],
  crypto: ['BTC', 'ETH', 'SOL', 'BNB', 'XRP'],
};

const ALIASES: Record<string, string> = {
  XAUUSD: 'GOLD',
  GOLD: 'GOLD',
  XAGUSD: 'SILVER',
  SILVER: 'SILVER',
  SPX500USD: 'US500',
  SPX: 'US500',
  US500: 'US500',
  NAS100USD: 'NAS100',
  NDX: 'NAS100',
  US100: 'NAS100',
  NAS100: 'NAS100',
  US30USD: 'US30',
  DJI: 'US30',
  US30: 'US30',
  US2000USD: 'US2000',
  RUT: 'US2000',
  US2000: 'US2000',
  DE30EUR: 'GER40',
  DE40EUR: 'GER40',
  DAX: 'GER40',
  GER40: 'GER40',
  XCUUSD: 'COPPER',
  COPPER: 'COPPER',
  WTI: 'USOIL',
  WTICOUSD: 'USOIL',
  USOIL: 'USOIL',
  BRENT: 'UKOIL',
  BCOUSD: 'UKOIL',
  UKOIL: 'UKOIL',
};

const CAT_MAP: Record<string, FlowCategoryKey> = {
  macro: 'inst',
  indices: 'inst',
  inst: 'inst',
  benchmarks: 'inst',
  metals: 'metals',
  commodities: 'metals',
  crypto: 'crypto',
  coins: 'crypto',
};

const workerCache = new Map<string, { data: any; ts: number }>();
const CACHE_TTL_LATEST = 8000;
const CACHE_TTL_STREAKS = 20000;
const CACHE_TTL_HISTORY = 30000;

export function canonicalPairName(raw: unknown, cat: FlowCategoryKey): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase().split(':').pop()!.replace(/[/_]/g, '');
  if (ALIASES[s]) return ALIASES[s];
  const coin = s.replace(/USDT$|USD$/, '');
  if (GROUPS.crypto.includes(coin)) return coin;
  if (GROUPS[cat].includes(s)) return s;
  return s;
}

export function normalizeFlowItem(item: any, cat: FlowCategoryKey): NormalizedFlowItem | null {
  if (!item || typeof item !== 'object') return null;
  const raw = item.pair ?? item.p ?? item.symbol ?? item.name;
  const pair = canonicalPairName(raw, cat);
  if (!pair || !GROUPS[cat].includes(pair)) return null;

  const price =
    typeof item.price === 'number' && Number.isFinite(item.price)
      ? item.price
      : typeof item.c === 'number' && Number.isFinite(item.c)
      ? item.c
      : null;

  const pctRaw =
    typeof item.pct === 'number' && Number.isFinite(item.pct)
      ? item.pct
      : typeof item.chg === 'number' && Number.isFinite(item.chg)
      ? item.chg
      : typeof item.r === 'number' && Number.isFinite(item.r)
      ? item.r
      : 0;

  const pct = Number(pctRaw.toFixed(2));
  const dir = item.dir || (pct > 0.01 ? 'LONG' : pct < -0.01 ? 'SHORT' : 'NEUTRAL');
  const p = pair === 'GOLD' ? 'XAUUSD' : pair === 'SILVER' ? 'XAGUSD' : pair === 'NAS100' ? 'US100' : pair;

  return {
    pair,
    p,
    pct,
    price,
    dir,
    tf: item.tf && typeof item.tf === 'object' ? item.tf : null,
    c: price,
    o: typeof item.o === 'number' ? item.o : typeof item.open === 'number' ? item.open : null,
    h: typeof item.h === 'number' ? item.h : typeof item.high === 'number' ? item.high : null,
    l: typeof item.l === 'number' ? item.l : typeof item.low === 'number' ? item.low : null,
    v: typeof item.v === 'number' ? item.v : typeof item.volume === 'number' ? item.volume : null,
    ema20: typeof item.ema20 === 'number' ? item.ema20 : null,
    src: typeof item.src === 'string' ? item.src : null,
  };
}

export function formatSnapshot(states: Partial<Record<FlowCategoryKey, FlowCategoryState>>) {
  const events = Object.values(states)
    .map(s => s?.latest)
    .filter((v): v is NonNullable<FlowCategoryState['latest']> => Boolean(v));

  const last = events.reduce<NonNullable<FlowCategoryState['latest']> | null>(
    (a, b) => (!a || b.receivedAt > a.receivedAt ? b : a),
    null
  );

  const byCategory: Record<string, any> = {};
  for (const cat of ['inst', 'metals', 'crypto'] as const) {
    const e = states[cat]?.latest;
    byCategory[cat] = e
      ? {
          barTimestamp: e.t,
          receivedAt: e.receivedAt,
          tf: e.tf,
          count: e.data.length,
          expected: GROUPS[cat].length,
          missing: GROUPS[cat].filter(p => !e.data.some(i => i.pair === p)),
        }
      : null;
  }

  const timeStr = last
    ? new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(last.t)) + ' WIB'
    : null;

  return {
    status: last ? 'ok' : 'waiting_data',
    time: timeStr,
    mode: last ? (last.tf && /^\d+$/.test(last.tf) ? `${last.tf}m` : last.tf) : null,
    timestamp: last?.receivedAt ?? Date.now(),
    barTimestamp: last?.t ?? null,
    source: 'tradingview_pine_webhook',
    crypto: states.crypto?.latest?.data ?? [],
    metals: states.metals?.latest?.data ?? [],
    inst: states.inst?.latest?.data ?? [],
    forex: [],
    context: {},
    byCategory,
    complete: (['inst', 'metals', 'crypto'] as const).every(
      c => states[c]?.latest?.data?.length === GROUPS[c].length
    ),
    synchronized: events.length === 3 && events.every(e => e.t === events[0].t && e.tf === events[0].tf),
  };
}

async function resolveSafeWorkerUrl(rawQueryUrl?: string): Promise<string> {
  const reqUrl = String(rawQueryUrl || '').trim().replace(/\/+$/, '');
  const target = reqUrl || DEFAULT_WORKER_URL;
  if (!target) return '';
  return assertSafeOutboundUrl(target);
}

export async function getFlowLatest(rawWorkerUrl?: string) {
  const workerUrl = await resolveSafeWorkerUrl(rawWorkerUrl);
  const cacheKey = `latest:${workerUrl}`;
  const cached = workerCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_LATEST) {
    return cached.data;
  }

  if (workerUrl) {
    try {
      const target = workerUrl.endsWith('/latest') ? workerUrl : `${workerUrl}/latest`;
      const response = await safePinnedOutboundFetch(
        target,
        { headers: { Accept: 'application/json' } },
        { breakerName: 'cf-worker-flow', timeoutMs: 6000, retries: 1 }
      );
      if (response.ok) {
        const data = await response.json();
        if (data && data.status !== 'error') {
          const payload = { source: 'external_worker', data };
          workerCache.set(cacheKey, { data: payload, ts: now });
          return payload;
        }
      }
    } catch {
      // fall through to local state
    }
  }

  const localSnap = formatSnapshot(fmStates);
  if (localSnap.status === 'ok') {
    return { source: 'direct_webhook', data: localSnap };
  }

  return {
    source: 'waiting_webhook',
    data: localSnap,
    message: 'Menunggu webhook TradingView dari Cloudflare Worker.',
  };
}

export async function getFlowHistory(rawWorkerUrl?: string) {
  const workerUrl = await resolveSafeWorkerUrl(rawWorkerUrl);
  const cacheKey = `history:${workerUrl}`;
  const cached = workerCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_HISTORY) {
    return cached.data;
  }

  if (workerUrl) {
    try {
      const target = workerUrl.endsWith('/history') ? workerUrl : `${workerUrl}/history`;
      const response = await safePinnedOutboundFetch(
        target,
        { headers: { Accept: 'application/json' } },
        { breakerName: 'cf-worker-flow', timeoutMs: 6000, retries: 1 }
      );
      if (response.ok) {
        const data = await response.json();
        const payload = { source: 'external_worker', data };
        workerCache.set(cacheKey, { data: payload, ts: now });
        return payload;
      }
    } catch {
      // fallback to local history
    }
  }

  const events = Object.values(fmStates)
    .flatMap(s => s.history)
    .sort((a, b) => a.t - b.t || a.receivedAt - b.receivedAt);

  const current: Partial<Record<FlowCategoryKey, FlowCategoryState>> = {};
  const out: any[] = [];
  for (let i = 0; i < events.length; ) {
    const t = events[i].t;
    const tf = events[i].tf;
    do {
      const e = events[i++];
      current[e.cat] = { latest: e, history: [] };
    } while (i < events.length && events[i].t === t && events[i].tf === tf);
    out.push(formatSnapshot(current));
  }

  return { source: 'local_history', data: out.slice(-60) };
}

export async function getFlowStreaks(rawWorkerUrl?: string) {
  const workerUrl = await resolveSafeWorkerUrl(rawWorkerUrl);
  const cacheKey = `streaks:${workerUrl}`;
  const cached = workerCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_STREAKS) {
    return cached.data;
  }

  if (workerUrl) {
    try {
      const target = workerUrl.endsWith('/streaks') ? workerUrl : `${workerUrl}/streaks`;
      const response = await safePinnedOutboundFetch(
        target,
        { headers: { Accept: 'application/json' } },
        { breakerName: 'cf-worker-flow', timeoutMs: 6000, retries: 1 }
      );
      if (response.ok) {
        const data = await response.json();
        workerCache.set(cacheKey, { data, ts: now });
        return data;
      }
    } catch {
      // fallback local calculation
    }
  }

  const result: Record<string, any> = {};
  for (const [cat, state] of Object.entries(fmStates) as Array<[FlowCategoryKey, FlowCategoryState]>) {
    if (!state.latest) continue;
    for (const item of state.latest.data) {
      let count = 0;
      if (item.dir === 'LONG' || item.dir === 'SHORT') {
        for (const e of [...state.history].reverse()) {
          const v = e.data.find(x => x.pair === item.pair);
          if (!v || v.dir !== item.dir) break;
          count++;
        }
      }
      result[item.pair] = {
        dir: item.dir,
        count,
        tf: state.latest.tf,
        barTimestamp: state.latest.t,
        category: cat,
      };
    }
  }

  return { streaks: result, window: 60 };
}

export function ingestFlowWebhook(body: any) {
  if (!body || typeof body !== 'object') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Expected JSON payload');
  }

  const now = Date.now();
  const tf = String(body.tf ?? '15').trim().slice(0, 10);
  const t = typeof body.t === 'number' && Number.isFinite(body.t) ? body.t : now;
  const updatedCategories: string[] = [];

  if (body.cat && Array.isArray(body.data)) {
    const catKey = CAT_MAP[String(body.cat).toLowerCase()];
    if (catKey) {
      const validItems = body.data
        .map((raw: any) => normalizeFlowItem(raw, catKey))
        .filter((x: NormalizedFlowItem | null): x is NormalizedFlowItem => Boolean(x));
      const newEntry = { cat: catKey, t, tf, receivedAt: now, data: validItems };
      const prev = fmStates[catKey];
      const history = (prev?.history ?? []).filter(old => old.t !== t);
      history.push(newEntry);
      history.sort((a, b) => a.t - b.t);
      fmStates[catKey] = { latest: newEntry, history: history.slice(-60) };
      updatedCategories.push(catKey);
    }
  }

  for (const [key, catKey] of Object.entries(CAT_MAP)) {
    if (Array.isArray(body[key]) && !updatedCategories.includes(catKey)) {
      const validItems = body[key]
        .map((raw: any) => normalizeFlowItem(raw, catKey))
        .filter((x: NormalizedFlowItem | null): x is NormalizedFlowItem => Boolean(x));
      const newEntry = { cat: catKey, t, tf, receivedAt: now, data: validItems };
      const prev = fmStates[catKey];
      const history = (prev?.history ?? []).filter(old => old.t !== t);
      history.push(newEntry);
      history.sort((a, b) => a.t - b.t);
      fmStates[catKey] = { latest: newEntry, history: history.slice(-60) };
      updatedCategories.push(catKey);
    }
  }

  if (updatedCategories.length === 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Unrecognized format. Expected { t, tf, cat, data } or { inst, metals, crypto }'
    );
  }

  const snap = formatSnapshot(fmStates);
  return {
    ok: true,
    saved: true,
    updated: updatedCategories,
    counts: {
      crypto: snap.crypto.length,
      metals: snap.metals.length,
      indeks: snap.inst.length,
    },
    time: snap.time,
  };
}

export async function testFlowWorkerConnection(workerUrlRaw: unknown) {
  if (!workerUrlRaw || typeof workerUrlRaw !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Worker URL wajib diisi.');
  }

  const cleanUrl = await assertSafeOutboundUrl(workerUrlRaw);
  const startTime = Date.now();

  let testRes = await safePinnedOutboundFetch(
    `${cleanUrl}/health`,
    { headers: { Accept: 'application/json' } },
    { timeoutMs: 6000, retries: 0 }
  );
  if (testRes.ok) {
    const healthData = await testRes.json().catch(() => ({}));
    return {
      ok: true,
      endpointUsed: `${cleanUrl}/health`,
      latencyMs: Date.now() - startTime,
      details: healthData,
    };
  }

  testRes = await safePinnedOutboundFetch(
    `${cleanUrl}/latest`,
    { headers: { Accept: 'application/json' } },
    { timeoutMs: 6000, retries: 0 }
  );
  if (testRes.ok) {
    const snapData = await testRes.json().catch(() => ({}));
    return {
      ok: true,
      endpointUsed: `${cleanUrl}/latest`,
      latencyMs: Date.now() - startTime,
      details: {
        status: snapData.status,
        cryptoCount: snapData.crypto?.length ?? 0,
        metalsCount: snapData.metals?.length ?? 0,
        instCount: snapData.inst?.length ?? 0,
        complete: snapData.complete,
      },
    };
  }

  throw new AppError(502, 'UPSTREAM_UNAVAILABLE', `Worker merespons dengan HTTP status ${testRes.status}.`);
}
