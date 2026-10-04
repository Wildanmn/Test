import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

const app = express();
app.use(express.json({ limit: '2mb' }));

// In-Memory Caches
let cached1d: any = null;
let lastFetch1d = 0;
let cached2d: any = null;
let lastFetch2d = 0;

// Flow Monitor internal state buffer
interface CategoryState {
  latest: any;
  history: any[];
}

const fmStates: Record<'inst' | 'metals' | 'crypto', CategoryState> = {
  inst: { latest: null, history: [] },
  metals: { latest: null, history: [] },
  crypto: { latest: null, history: [] },
};

const GROUPS = {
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

const CAT_MAP: Record<string, 'inst' | 'metals' | 'crypto'> = {
  macro: 'inst',
  indices: 'inst',
  inst: 'inst',
  benchmarks: 'inst',
  metals: 'metals',
  commodities: 'metals',
  crypto: 'crypto',
  coins: 'crypto',
};

function canonicalPairName(raw: string, cat: 'inst' | 'metals' | 'crypto'): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase().split(':').pop()!.replace(/[/_]/g, '');
  if (ALIASES[s]) return ALIASES[s];
  const coin = s.replace(/USDT$|USD$/, '');
  if (GROUPS.crypto.includes(coin)) return coin;
  if (GROUPS[cat].includes(s)) return s;
  return s;
}

function normalizeItem(item: any, cat: 'inst' | 'metals' | 'crypto') {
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
  const dir = item.dir || (pct > 0 ? 'LONG' : pct < 0 ? 'SHORT' : 'NEUTRAL');
  const p = pair === 'GOLD' ? 'XAUUSD' : pair === 'SILVER' ? 'XAGUSD' : pair === 'NAS100' ? 'US100' : pair;

  return {
    pair,
    p,
    pct,
    price,
    dir,
    c: price,
    o: typeof item.o === 'number' ? item.o : typeof item.open === 'number' ? item.open : null,
    h: typeof item.h === 'number' ? item.h : typeof item.high === 'number' ? item.high : null,
    l: typeof item.l === 'number' ? item.l : typeof item.low === 'number' ? item.low : null,
    v: typeof item.v === 'number' ? item.v : typeof item.volume === 'number' ? item.volume : null,
    ema20: typeof item.ema20 === 'number' ? item.ema20 : null,
    src: typeof item.src === 'string' ? item.src : null,
  };
}

function formatSnapshot(states: Record<'inst' | 'metals' | 'crypto', CategoryState>) {
  const events = Object.values(states).map((s) => s.latest).filter(Boolean);
  const last = events.reduce((a, b) => (!a || b.receivedAt > a.receivedAt ? b : a), null);

  const byCategory: any = {};
  for (const cat of ['inst', 'metals', 'crypto'] as const) {
    const e = states[cat]?.latest;
    byCategory[cat] = e
      ? {
          barTimestamp: e.t,
          receivedAt: e.receivedAt,
          tf: e.tf,
          count: e.data.length,
          expected: GROUPS[cat].length,
          missing: GROUPS[cat].filter((p) => !e.data.some((i: any) => i.pair === p)),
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
      (c) => states[c]?.latest?.data?.length === GROUPS[c].length
    ),
    synchronized: events.length === 3 && events.every((e) => e.t === events[0].t && e.tf === events[0].tf),
  };
}

// GET /api/currency-strength-live
app.get('/api/currency-strength-live', async (req, res) => {
  const is2d = req.query.range === '2d';
  const now = Date.now();

  if (is2d && cached2d && now - lastFetch2d < 15000) {
    return res.json({ source: 'cache', data: cached2d });
  }
  if (!is2d && cached1d && now - lastFetch1d < 15000) {
    return res.json({ source: 'cache', data: cached1d });
  }

  const endpoint = is2d ? 'chart2d.json' : 'chart1d.json';
  try {
    const targetUrl = `https://currency-strength.com/php/${endpoint}?id=${now}`;
    const response = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://currency-strength.com/en/',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    if (is2d) {
      cached2d = data;
      lastFetch2d = now;
    } else {
      cached1d = data;
      lastFetch1d = now;
    }

    return res.json({ source: 'live', data });
  } catch (err: any) {
    const fallback = is2d ? cached2d : cached1d;
    if (fallback) {
      return res.json({ source: 'fallback_cache', data: fallback });
    }
    return res.status(502).json({ error: 'Failed to fetch currency strength data', message: err.message });
  }
});

const DEFAULT_WORKER_URL = process.env.CF_WORKER_URL || 'https://biarmarket.danwil028.workers.dev';

// Cache to protect Cloudflare Worker & KV limits (100k requests/day & 100k KV reads/day)
interface WorkerCacheItem {
  data: any;
  ts: number;
}
const workerCache = new Map<string, WorkerCacheItem>();
const CACHE_TTL_LATEST = 8000;   // 8 seconds for latest
const CACHE_TTL_STREAKS = 20000; // 20 seconds for streaks
const CACHE_TTL_HISTORY = 30000; // 30 seconds for history

// GET /api/flow-monitor/latest
app.get('/api/flow-monitor/latest', async (req, res) => {
  const reqUrl = (req.query.workerUrl as string)?.trim().replace(/\/+$/, '') || '';
  const workerUrl = reqUrl || DEFAULT_WORKER_URL;

  // Check cache first
  const cacheKey = `latest:${workerUrl}`;
  const cached = workerCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_LATEST) {
    return res.json(cached.data);
  }

  // 1. If user provided or default Worker URL exists, proxy directly to it
  if (workerUrl) {
    try {
      const target = workerUrl.endsWith('/latest') ? workerUrl : `${workerUrl}/latest`;
      const response = await fetch(target, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (response.ok) {
        const data = await response.json();
        if (data && data.status !== 'error') {
          const payload = { source: 'external_worker', data };
          workerCache.set(cacheKey, { data: payload, ts: now });
          return res.json(payload);
        }
      }
    } catch (err: any) {
      console.warn('Worker proxy error:', err.message);
    }
  }

  // 2. Direct webhook data if any received on server
  const localSnap = formatSnapshot(fmStates);
  if (localSnap.status === 'ok') {
    return res.json({ source: 'direct_webhook', data: localSnap });
  }

  return res.json({
    source: 'waiting_webhook',
    data: localSnap,
    message: 'Menunggu webhook TradingView dari Cloudflare Worker.',
  });
});

// GET /api/flow-monitor/history
app.get('/api/flow-monitor/history', async (req, res) => {
  const reqUrl = (req.query.workerUrl as string)?.trim().replace(/\/+$/, '') || '';
  const workerUrl = reqUrl || DEFAULT_WORKER_URL;

  const cacheKey = `history:${workerUrl}`;
  const cached = workerCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_HISTORY) {
    return res.json(cached.data);
  }

  if (workerUrl) {
    try {
      const target = workerUrl.endsWith('/history') ? workerUrl : `${workerUrl}/history`;
      const response = await fetch(target, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (response.ok) {
        const data = await response.json();
        const payload = { source: 'external_worker', data };
        workerCache.set(cacheKey, { data: payload, ts: now });
        return res.json(payload);
      }
    } catch (err: any) {
      console.warn('Worker history error:', err.message);
    }
  }

  // Generate history from local states
  const events = Object.values(fmStates)
    .flatMap((s) => s.history)
    .sort((a, b) => a.t - b.t || a.receivedAt - b.receivedAt);

  const current: any = {};
  const out: any[] = [];
  for (let i = 0; i < events.length; ) {
    const t = events[i].t;
    const tf = events[i].tf;
    do {
      const e = events[i++];
      current[e.cat] = { latest: e };
    } while (i < events.length && events[i].t === t && events[i].tf === tf);
    out.push(formatSnapshot(current));
  }

  return res.json({ source: 'local_history', data: out.slice(-60) });
});

// GET /api/flow-monitor/streaks
app.get('/api/flow-monitor/streaks', async (req, res) => {
  const reqUrl = (req.query.workerUrl as string)?.trim().replace(/\/+$/, '') || '';
  const workerUrl = reqUrl || DEFAULT_WORKER_URL;

  const cacheKey = `streaks:${workerUrl}`;
  const cached = workerCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < CACHE_TTL_STREAKS) {
    return res.json(cached.data);
  }

  if (workerUrl) {
    try {
      const target = workerUrl.endsWith('/streaks') ? workerUrl : `${workerUrl}/streaks`;
      const response = await fetch(target, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (response.ok) {
        const data = await response.json();
        workerCache.set(cacheKey, { data, ts: now });
        return res.json(data);
      }
    } catch (err: any) {
      console.warn('Worker streaks error:', err.message);
    }
  }

  // Calculate streaks locally
  const result: Record<string, any> = {};
  for (const [cat, state] of Object.entries(fmStates) as [('inst' | 'metals' | 'crypto'), CategoryState][]) {
    if (!state.latest) continue;
    for (const item of state.latest.data) {
      let count = 0;
      if (item.dir === 'LONG' || item.dir === 'SHORT') {
        for (const e of [...state.history].reverse()) {
          const v = e.data.find((x: any) => x.pair === item.pair);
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

  return res.json({ streaks: result, window: 60 });
});

// POST /api/flow-monitor/webhook & /fm
app.post(['/api/flow-monitor/webhook', '/fm'], (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ ok: false, error: 'Expected JSON payload' });
    }

    const now = Date.now();
    const tf = String(body.tf ?? '15').trim();
    const t = typeof body.t === 'number' && Number.isFinite(body.t) ? body.t : now;
    const updatedCategories: string[] = [];

    // Format A: { t, tf, cat: 'macro' | 'metals' | 'crypto', data: [...] }
    if (body.cat && Array.isArray(body.data)) {
      const catKey = CAT_MAP[String(body.cat).toLowerCase()];
      if (catKey) {
        const validItems = body.data
          .map((raw: any) => normalizeItem(raw, catKey))
          .filter(Boolean);
        const newEntry = { cat: catKey, t, tf, receivedAt: now, data: validItems };
        const prev = fmStates[catKey];
        const history = (prev?.history ?? []).filter((old) => old.t !== t);
        history.push(newEntry);
        history.sort((a, b) => a.t - b.t);
        fmStates[catKey] = {
          latest: newEntry,
          history: history.slice(-60),
        };
        updatedCategories.push(catKey);
      }
    }

    // Format B: Unified object { inst: [...], metals: [...], crypto: [...] }
    for (const [key, catKey] of Object.entries(CAT_MAP)) {
      if (Array.isArray(body[key]) && !updatedCategories.includes(catKey)) {
        const validItems = body[key]
          .map((raw: any) => normalizeItem(raw, catKey))
          .filter(Boolean);
        const newEntry = { cat: catKey, t, tf, receivedAt: now, data: validItems };
        const prev = fmStates[catKey];
        const history = (prev?.history ?? []).filter((old) => old.t !== t);
        history.push(newEntry);
        history.sort((a, b) => a.t - b.t);
        fmStates[catKey] = {
          latest: newEntry,
          history: history.slice(-60),
        };
        updatedCategories.push(catKey);
      }
    }

    if (updatedCategories.length > 0) {
      const snap = formatSnapshot(fmStates);
      return res.json({
        ok: true,
        saved: true,
        updated: updatedCategories,
        counts: {
          crypto: snap.crypto.length,
          metals: snap.metals.length,
          indeks: snap.inst.length,
        },
        time: snap.time,
      });
    }

    return res.status(400).json({
      ok: false,
      error: 'Unrecognized format. Expected { t, tf, cat, data } or { inst, metals, crypto }',
    });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/flow-monitor/test-connection
app.post('/api/flow-monitor/test-connection', async (req, res) => {
  const { workerUrl } = req.body || {};
  if (!workerUrl || typeof workerUrl !== 'string') {
    return res.status(400).json({ ok: false, error: 'Worker URL required' });
  }

  const cleanUrl = workerUrl.trim().replace(/\/+$/, '');
  const startTime = Date.now();
  try {
    // Test 1: GET /health
    let testRes = await fetch(`${cleanUrl}/health`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (testRes.ok) {
      const healthData = await testRes.json();
      const latencyMs = Date.now() - startTime;
      return res.json({
        ok: true,
        endpointUsed: `${cleanUrl}/health`,
        latencyMs,
        details: healthData,
      });
    }

    // Test 2: GET /latest
    testRes = await fetch(`${cleanUrl}/latest`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (testRes.ok) {
      const snapData = await testRes.json();
      const latencyMs = Date.now() - startTime;
      return res.json({
        ok: true,
        endpointUsed: `${cleanUrl}/latest`,
        latencyMs,
        details: {
          status: snapData.status,
          cryptoCount: snapData.crypto?.length ?? 0,
          metalsCount: snapData.metals?.length ?? 0,
          instCount: snapData.inst?.length ?? 0,
          complete: snapData.complete,
        },
      });
    }

    return res.status(400).json({
      ok: false,
      error: `Worker merespons dengan HTTP status ${testRes.status}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      ok: false,
      error: `Gagal menghubungi worker: ${err.message}`,
    });
  }
});

// ==========================================
// Economic Calendar & Market News Endpoints
// ==========================================

let cachedCalendar: { data: any[]; ts: number } | null = null;
let cachedNews: { data: any; ts: number } | null = null;

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

// GET /api/economic-calendar
app.get('/api/economic-calendar', async (_req, res) => {
  const now = Date.now();
  if (cachedCalendar && now - cachedCalendar.ts < 10 * 60 * 1000) {
    return res.json({ ok: true, events: cachedCalendar.data, cached: true });
  }

  try {
    const response = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`ForexFactory calendar responded with status ${response.status}`);
    }

    const rawEvents: any[] = await response.json();
    if (!Array.isArray(rawEvents)) {
      throw new Error('Invalid calendar format received');
    }

    // Current date in WIB (UTC+7)
    const formatterWibDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const formatterWibTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const todayDateWib = formatterWibDate.format(new Date());
    const tomorrowObj = new Date();
    tomorrowObj.setDate(tomorrowObj.getDate() + 1);
    const tomorrowDateWib = formatterWibDate.format(tomorrowObj);

    const parsedEvents = rawEvents
      .filter((ev: any) => ev.impact && ev.impact !== 'Holiday')
      .map((ev: any) => {
        const evDate = new Date(ev.date);
        const evWibDate = formatterWibDate.format(evDate);
        const evWibTime = formatterWibTime.format(evDate);

        let dayType: 'today' | 'tomorrow' | 'week' = 'week';
        if (evWibDate === todayDateWib) dayType = 'today';
        else if (evWibDate === tomorrowDateWib) dayType = 'tomorrow';

        const rawImpact = String(ev.impact || '').toLowerCase();
        let impact: 'high' | 'med' | 'low' = 'low';
        let impactLabel = 'Rendah';
        if (rawImpact.includes('high')) {
          impact = 'high';
          impactLabel = 'Tinggi';
        } else if (rawImpact.includes('medium') || rawImpact.includes('med')) {
          impact = 'med';
          impactLabel = 'Sedang';
        }

        return {
          id: `${ev.country}-${ev.date}-${ev.title}`,
          title: ev.title || 'Event Ekonomi',
          country: ev.country || 'ALL',
          date: ev.date,
          dateWib: evWibDate,
          timeWib: evWibTime,
          dayType,
          impact,
          impactLabel,
          actual: ev.actual || '—',
          forecast: ev.forecast || '—',
          previous: ev.previous || '—',
        };
      });

    cachedCalendar = { data: parsedEvents, ts: now };
    return res.json({ ok: true, events: parsedEvents, cached: false });
  } catch (err: any) {
    console.error('Economic calendar fetch error:', err.message);
    if (cachedCalendar) {
      return res.json({ ok: true, events: cachedCalendar.data, stale: true });
    }
    return res.status(502).json({ ok: false, error: err.message, events: [] });
  }
});

// GET /api/market-news
app.get('/api/market-news', async (_req, res) => {
  const now = Date.now();
  if (cachedNews && now - cachedNews.ts < 45 * 1000) {
    return res.json({ ok: true, ...cachedNews.data, cached: true });
  }

  try {
    const response = await fetch('https://t.me/s/FinancialJuice', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`Telegram web preview responded with ${response.status}`);
    }

    const html = await response.text();

    // Parse messages
    const messageBlocks = html.split('<div class="tgme_widget_message_wrap');
    const newsList: any[] = [];

    const formatterWibTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    for (let i = 1; i < messageBlocks.length; i++) {
      const block = messageBlocks[i];
      const timeMatch = block.match(/<time datetime="([^"]+)"/);
      const textMatch = block.match(/<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/);

      if (textMatch) {
        let cleanText = textMatch[1]
          .replace(/<a[^>]*>[\s\S]*?<\/a>/gi, '') // remove links including |FJ
          .replace(/<[^>]+>/g, ' ')               // remove other html tags
          .replace(/\|FJ\b/gi, '')
          .replace(/\|/g, '')
          .trim();

        cleanText = decodeHtmlEntities(cleanText);

        if (cleanText.length > 15) {
          let timeWib = 'Baru saja';
          if (timeMatch && timeMatch[1]) {
            try {
              const d = new Date(timeMatch[1]);
              timeWib = `${formatterWibTime.format(d)} WIB`;
            } catch {
              // fallback
            }
          }

          // Category & asset extraction
          const lower = cleanText.toLowerCase();
          let category = 'PASAR GLOBAL';
          let assets = ['USD'];

          if (lower.includes('oil') || lower.includes('opec') || lower.includes('brent') || lower.includes('crude') || lower.includes('hormuz') || lower.includes('energy') || lower.includes('wti')) {
            category = 'KOMODITAS · ENERGI';
            assets = ['USOIL', 'UKOIL'];
          } else if (lower.includes('gold') || lower.includes('silver') || lower.includes('copper') || lower.includes('bullion')) {
            category = 'KOMODITAS · LOGAM';
            assets = ['XAU/USD', 'XAG/USD'];
          } else if (lower.includes('fed') || lower.includes('powell') || lower.includes('fomc') || lower.includes('cpi') || lower.includes('inflation') || lower.includes('payroll') || lower.includes('jobs') || lower.includes('treasury')) {
            category = 'MONETER · THE FED';
            assets = ['USD', 'XAU/USD', 'US500'];
          } else if (lower.includes('ecb') || lower.includes('lagarde') || lower.includes('euro') || lower.includes('bund')) {
            category = 'MONETER · ECB';
            assets = ['EUR/USD', 'GER40'];
          } else if (lower.includes('boj') || lower.includes('ueda') || lower.includes('yen') || lower.includes('jpy')) {
            category = 'MONETER · BOJ';
            assets = ['USD/JPY'];
          } else if (lower.includes('crypto') || lower.includes('btc') || lower.includes('bitcoin') || lower.includes('eth')) {
            category = 'KRIPTO';
            assets = ['BTC/USD', 'ETH/USD'];
          } else if (lower.includes('iran') || lower.includes('israel') || lower.includes('strike') || lower.includes('war') || lower.includes('military') || lower.includes('missile')) {
            category = 'GEOPOLITIK';
            assets = ['USOIL', 'XAU/USD'];
          }

          newsList.push({
            id: `news-${newsList.length + 1}`,
            timeWib,
            category,
            title: cleanText,
            assets,
          });
        }
      }
    }

    // Sort by latest
    const reversed = [...newsList].reverse();
    const feature = reversed[0] || null;
    const items = reversed.slice(1, 5);

    const payload = { feature, items };
    cachedNews = { data: payload, ts: now };
    return res.json({ ok: true, ...payload, cached: false });
  } catch (err: any) {
    console.error('Market news fetch error:', err.message);
    if (cachedNews) {
      return res.json({ ok: true, ...cachedNews.data, stale: true });
    }
    return res.status(502).json({ ok: false, error: err.message, feature: null, items: [] });
  }
});

// Mount Vite in dev / serve static in prod
async function startServer() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GogoCurrency & Flow Monitor running on port ${PORT}`);
  });
}

startServer();
