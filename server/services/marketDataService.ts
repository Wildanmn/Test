import type {
  ForexQuoteEntry,
  ForexVwapBar,
  ForexVwapMetrics,
  MarketProvenance,
  VerificationStatus,
} from '../types.ts';
import { AppError } from '../utils/errors.ts';
import { fetchWithCircuitAndRetry } from '../utils/http.ts';

export const ALL_28_FOREX_PAIRS = [
  'EUR/USD', 'GBP/USD', 'AUD/USD', 'NZD/USD', 'USD/CAD', 'USD/CHF', 'USD/JPY',
  'EUR/GBP', 'EUR/AUD', 'EUR/NZD', 'EUR/CAD', 'EUR/CHF', 'EUR/JPY',
  'GBP/AUD', 'GBP/NZD', 'GBP/CAD', 'GBP/CHF', 'GBP/JPY',
  'AUD/NZD', 'AUD/CAD', 'AUD/CHF', 'AUD/JPY',
  'NZD/CAD', 'NZD/CHF', 'NZD/JPY',
  'CAD/CHF', 'CAD/JPY',
  'CHF/JPY',
];

const EXPECTED_CURRENCIES = ['USD', 'EUR', 'JPY', 'GBP', 'AUD', 'CHF', 'CAD', 'NZD'];

export type CurrencySeriesItem = { key: string; values: [number, number][] };

let cached1d: { data: CurrencySeriesItem[]; ts: number } | null = null;
let cached2d: { data: CurrencySeriesItem[]; ts: number } | null = null;

let cachedForexQuotes: { quotes: Record<string, ForexQuoteEntry>; resolvedMajors: number; ts: number } | null = null;
const FOREX_QUOTES_TTL = 25 * 1000;

let cachedForexVwap: {
  pairs: Record<string, ForexVwapMetrics>;
  currencyRvol: Record<string, number>;
  resolvedSpots: number;
  resolvedFutures: number;
  updatedAt: number;
  ts: number;
} | null = null;
const FOREX_VWAP_TTL = 30 * 1000;

export function buildMarketProvenance(params: {
  source: string;
  upstreamSources: string[];
  fetchedAtMs: number;
  maxFreshAgeSec: number;
  schemaValid: boolean;
  crossCheckedCount: number;
  anomalyFlags?: string[];
  isFallback?: boolean;
}): MarketProvenance {
  const now = Date.now();
  const ageSeconds = Math.max(0, Math.round((now - params.fetchedAtMs) / 1000));
  const flags = [...(params.anomalyFlags || [])];
  const isStale = ageSeconds > params.maxFreshAgeSec || Boolean(params.isFallback);

  if (isStale && !flags.includes('STALE_DATA')) {
    flags.push('STALE_DATA');
  }
  if (!params.schemaValid && !flags.includes('SCHEMA_MISMATCH')) {
    flags.push('SCHEMA_MISMATCH');
  }

  let verificationStatus: VerificationStatus = 'verified';
  if (!params.schemaValid) {
    verificationStatus = 'unverified';
  } else if (isStale) {
    verificationStatus = 'stale';
  } else if (flags.length > 0) {
    verificationStatus = 'partial';
  }

  return {
    source: params.source,
    upstreamSources: params.upstreamSources,
    fetchedAt: new Date(params.fetchedAtMs).toISOString(),
    ageSeconds,
    isStale,
    verificationStatus,
    anomalyFlags: flags,
    schemaValid: params.schemaValid,
    crossCheckedCount: params.crossCheckedCount,
  };
}

export function validateCurrencyStrengthPayload(raw: unknown): {
  valid: boolean;
  series: CurrencySeriesItem[];
  flags: string[];
  latestPointAgeSec: number;
} {
  const flags: string[] = [];
  if (!Array.isArray(raw) || raw.length === 0) {
    return { valid: false, series: [], flags: ['EMPTY_SERIES'], latestPointAgeSec: 0 };
  }

  const series: CurrencySeriesItem[] = [];
  const presentKeys = new Set<string>();
  let latestTs = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const key = String((item as Record<string, unknown>).key || '').toUpperCase().trim();
    const values = (item as Record<string, unknown>).values;
    if (!key || !Array.isArray(values) || values.length === 0) continue;

    const cleanValues: [number, number][] = [];
    for (const pt of values) {
      if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))) {
        const ts = Number(pt[0]);
        cleanValues.push([ts, Number(pt[1])]);
        if (ts > latestTs) latestTs = ts;
      }
    }
    if (cleanValues.length > 0) {
      presentKeys.add(key);
      series.push({ key, values: cleanValues });
    }
  }

  const missingCcys = EXPECTED_CURRENCIES.filter(c => !presentKeys.has(c));
  if (missingCcys.length > 0) {
    flags.push(`MISSING_CURRENCIES:${missingCcys.join(',')}`);
  }

  const latestPointAgeSec = latestTs > 0 ? Math.max(0, Math.round((Date.now() - latestTs) / 1000)) : 0;
  if (latestTs > 0 && latestPointAgeSec > 7200) {
    flags.push('UPSTREAM_TICK_FROZEN');
  }

  return {
    valid: series.length >= 6 && missingCcys.length <= 2,
    series,
    flags,
    latestPointAgeSec,
  };
}

export async function fetchCurrencyStrengthSeries(is2d: boolean): Promise<{
  source: 'live' | 'cache' | 'fallback_cache';
  data: CurrencySeriesItem[];
  provenance: MarketProvenance;
}> {
  const now = Date.now();
  const activeCache = is2d ? cached2d : cached1d;

  if (activeCache && now - activeCache.ts < 15000) {
    const check = validateCurrencyStrengthPayload(activeCache.data);
    return {
      source: 'cache',
      data: activeCache.data,
      provenance: buildMarketProvenance({
        source: 'currency-strength.com (cached)',
        upstreamSources: ['currency-strength.com'],
        fetchedAtMs: activeCache.ts,
        maxFreshAgeSec: 120,
        schemaValid: check.valid,
        crossCheckedCount: check.series.length,
        anomalyFlags: check.flags,
      }),
    };
  }

  const endpoint = is2d ? 'chart2d.json' : 'chart1d.json';
  const targetUrl = `https://currency-strength.com/php/${endpoint}?id=${now}`;

  try {
    const response = await fetchWithCircuitAndRetry(
      targetUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Referer: 'https://currency-strength.com/en/',
          Accept: 'application/json',
        },
      },
      { breakerName: 'currency-strength', timeoutMs: 6500, retries: 1, allowRedirects: true, maxRedirects: 2 }
    );

    if (!response.ok) {
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', `Currency Strength upstream HTTP ${response.status}`);
    }

    const rawData = await response.json();
    const check = validateCurrencyStrengthPayload(rawData);
    if (!check.valid) {
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'Skema data Currency Strength tidak valid.');
    }

    if (is2d) cached2d = { data: check.series, ts: now };
    else cached1d = { data: check.series, ts: now };

    return {
      source: 'live',
      data: check.series,
      provenance: buildMarketProvenance({
        source: 'currency-strength.com',
        upstreamSources: ['currency-strength.com'],
        fetchedAtMs: now,
        maxFreshAgeSec: 120,
        schemaValid: check.valid,
        crossCheckedCount: check.series.length,
        anomalyFlags: check.flags,
      }),
    };
  } catch (err) {
    if (activeCache) {
      const check = validateCurrencyStrengthPayload(activeCache.data);
      return {
        source: 'fallback_cache',
        data: activeCache.data,
        provenance: buildMarketProvenance({
          source: 'currency-strength.com (fallback cache)',
          upstreamSources: ['currency-strength.com'],
          fetchedAtMs: activeCache.ts,
          maxFreshAgeSec: 120,
          schemaValid: check.valid,
          crossCheckedCount: check.series.length,
          anomalyFlags: [...check.flags, 'SERVING_FALLBACK_CACHE'],
          isFallback: true,
        }),
      };
    }
    throw err;
  }
}

export async function getForexQuotes(): Promise<{
  ok: true;
  quotes: Record<string, ForexQuoteEntry>;
  cached?: boolean;
  stale?: boolean;
  provenance: MarketProvenance;
}> {
  const now = Date.now();
  if (cachedForexQuotes && now - cachedForexQuotes.ts < FOREX_QUOTES_TTL) {
    return {
      ok: true,
      quotes: cachedForexQuotes.quotes,
      cached: true,
      provenance: buildMarketProvenance({
        source: 'Yahoo Finance FX Spot (cached)',
        upstreamSources: ['query1.finance.yahoo.com'],
        fetchedAtMs: cachedForexQuotes.ts,
        maxFreshAgeSec: 120,
        schemaValid: Object.keys(cachedForexQuotes.quotes).length >= 20,
        crossCheckedCount: cachedForexQuotes.resolvedMajors,
      }),
    };
  }

  try {
    const usdMajors = ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'USDJPY'];
    const results = await Promise.allSettled(
      usdMajors.map(async sym => {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}=X?range=2d&interval=1h`;
        const r = await fetchWithCircuitAndRetry(
          url,
          { headers: { 'User-Agent': 'Mozilla/5.0' } },
          { breakerName: 'yahoo-fx-quotes', timeoutMs: 6000, retries: 1, allowRedirects: true, maxRedirects: 2 }
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        const meta = j?.chart?.result?.[0]?.meta;
        const price = Number(meta?.regularMarketPrice);
        const prev = Number(meta?.chartPreviousClose || meta?.previousClose || price);
        return { sym, price, prev };
      })
    );

    const usdRateOf: Record<string, { usdVal: number; prevUsdVal: number }> = {
      USD: { usdVal: 1, prevUsdVal: 1 },
    };
    let resolvedMajors = 0;

    for (const r of results) {
      if (r.status === 'fulfilled' && Number.isFinite(r.value.price) && r.value.price > 0) {
        resolvedMajors += 1;
        const { sym, price, prev } = r.value;
        const pPrev = Number.isFinite(prev) && prev > 0 ? prev : price;
        if (sym.endsWith('USD')) {
          const ccy = sym.slice(0, 3);
          usdRateOf[ccy] = { usdVal: price, prevUsdVal: pPrev };
        } else if (sym.startsWith('USD')) {
          const ccy = sym.slice(3, 6);
          usdRateOf[ccy] = { usdVal: 1 / price, prevUsdVal: 1 / pPrev };
        }
      }
    }

    const quotes: Record<string, ForexQuoteEntry> = {};
    for (const pairKey of ALL_28_FOREX_PAIRS) {
      const [a, b] = pairKey.split('/');
      const rateA = usdRateOf[a];
      const rateB = usdRateOf[b];
      if (rateA && rateB && rateB.usdVal > 0 && rateB.prevUsdVal > 0) {
        const rawPrice = rateA.usdVal / rateB.usdVal;
        const rawPrev = rateA.prevUsdVal / rateB.prevUsdVal;
        const decimals = pairKey.includes('JPY') ? 3 : 5;
        const price = Number(rawPrice.toFixed(decimals));
        const changePct = rawPrev > 0 ? Number((((rawPrice - rawPrev) / rawPrev) * 100).toFixed(2)) : 0;
        quotes[pairKey] = { price, changePct, updatedAt: now };
      }
    }

    if (Object.keys(quotes).length === 0) {
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'Gagal menyusun kurs spot Forex dari Yahoo Finance.');
    }

    cachedForexQuotes = { quotes, resolvedMajors, ts: now };
    const flags = resolvedMajors < 7 ? [`PARTIAL_MAJORS:${resolvedMajors}/7`] : [];

    return {
      ok: true,
      quotes,
      cached: false,
      provenance: buildMarketProvenance({
        source: 'Yahoo Finance FX Spot',
        upstreamSources: ['query1.finance.yahoo.com'],
        fetchedAtMs: now,
        maxFreshAgeSec: 120,
        schemaValid: Object.keys(quotes).length >= 15,
        crossCheckedCount: resolvedMajors,
        anomalyFlags: flags,
      }),
    };
  } catch (err) {
    if (cachedForexQuotes) {
      return {
        ok: true,
        quotes: cachedForexQuotes.quotes,
        stale: true,
        provenance: buildMarketProvenance({
          source: 'Yahoo Finance FX Spot (fallback cache)',
          upstreamSources: ['query1.finance.yahoo.com'],
          fetchedAtMs: cachedForexQuotes.ts,
          maxFreshAgeSec: 120,
          schemaValid: Object.keys(cachedForexQuotes.quotes).length >= 15,
          crossCheckedCount: cachedForexQuotes.resolvedMajors,
          anomalyFlags: ['SERVING_FALLBACK_CACHE'],
          isFallback: true,
        }),
      };
    }
    throw err;
  }
}

export async function computeForexVwapData(): Promise<{
  ok: true;
  pairs: Record<string, ForexVwapMetrics>;
  currencyRvol: Record<string, number>;
  updatedAt: number;
  cached?: boolean;
  stale?: boolean;
  provenance: MarketProvenance;
}> {
  const now = Date.now();
  if (cachedForexVwap && now - cachedForexVwap.ts < FOREX_VWAP_TTL) {
    return {
      ok: true,
      pairs: cachedForexVwap.pairs,
      currencyRvol: cachedForexVwap.currencyRvol,
      updatedAt: cachedForexVwap.updatedAt,
      cached: true,
      provenance: buildMarketProvenance({
        source: 'Yahoo Spot 15m + CME FX Futures RVOL (cached)',
        upstreamSources: ['query1.finance.yahoo.com', 'CME FX Futures'],
        fetchedAtMs: cachedForexVwap.ts,
        maxFreshAgeSec: 180,
        schemaValid: Object.keys(cachedForexVwap.pairs).length >= 15,
        crossCheckedCount: cachedForexVwap.resolvedSpots + cachedForexVwap.resolvedFutures,
      }),
    };
  }

  try {
    const usdMajors = ['EURUSD', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'USDJPY'];
    const cmeFutures: Array<{ ccy: string; sym: string }> = [
      { ccy: 'EUR', sym: '6E=F' },
      { ccy: 'GBP', sym: '6B=F' },
      { ccy: 'AUD', sym: '6A=F' },
      { ccy: 'NZD', sym: '6N=F' },
      { ccy: 'CAD', sym: '6C=F' },
      { ccy: 'CHF', sym: '6S=F' },
      { ccy: 'JPY', sym: '6J=F' },
    ];

    const fetchYahoo15m = async (symbol: string) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=2d&interval=15m`;
      const r = await fetchWithCircuitAndRetry(
        url,
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        { breakerName: 'yahoo-fx-vwap', timeoutMs: 7000, retries: 1, allowRedirects: true, maxRedirects: 2 }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const result = j?.chart?.result?.[0];
      return {
        symbol,
        metaPrice: Number(result?.meta?.regularMarketPrice || 0),
        timestamps: (result?.timestamp || []) as number[],
        quote: result?.indicators?.quote?.[0] || {},
      };
    };

    const [spotResults, futResults] = await Promise.all([
      Promise.allSettled(usdMajors.map(s => fetchYahoo15m(`${s}=X`))),
      Promise.allSettled(cmeFutures.map(f => fetchYahoo15m(f.sym).then(d => ({ ...d, ccy: f.ccy })))),
    ]);

    const ccyTpBuckets: Record<string, Map<number, { tp: number; close: number }>> = {
      USD: new Map(),
    };
    const latestCcySpot: Record<string, number> = { USD: 1 };
    const allBucketSet = new Set<number>();
    let resolvedSpots = 0;

    for (let i = 0; i < spotResults.length; i++) {
      const r = spotResults[i];
      if (r.status !== 'fulfilled') continue;
      resolvedSpots += 1;
      const sym = usdMajors[i];
      const isBaseUsd = sym.startsWith('USD');
      const ccy = isBaseUsd ? sym.slice(3, 6) : sym.slice(0, 3);
      const { timestamps, quote, metaPrice } = r.value;
      const highs: Array<number | null> = quote.high || [];
      const lows: Array<number | null> = quote.low || [];
      const closes: Array<number | null> = quote.close || [];

      if (Number.isFinite(metaPrice) && metaPrice > 0) {
        latestCcySpot[ccy] = isBaseUsd ? 1 / metaPrice : metaPrice;
      }

      const map = new Map<number, { tp: number; close: number }>();
      for (let k = 0; k < timestamps.length; k++) {
        const c = closes[k];
        if (c == null || !Number.isFinite(c) || c <= 0) continue;
        const h = highs[k] != null && Number.isFinite(highs[k]!) && highs[k]! > 0 ? highs[k]! : c;
        const l = lows[k] != null && Number.isFinite(lows[k]!) && lows[k]! > 0 ? lows[k]! : c;
        const rawTp = (h + l + c) / 3;
        const tpUsd = isBaseUsd ? 1 / rawTp : rawTp;
        const closeUsd = isBaseUsd ? 1 / c : c;
        const bucket = Math.floor(timestamps[k] / 900) * 900;
        map.set(bucket, { tp: tpUsd, close: closeUsd });
        allBucketSet.add(bucket);
      }
      ccyTpBuckets[ccy] = map;
    }

    const ccyRvolBuckets: Record<string, Map<number, number>> = {};
    const ccyLatestRvol: Record<string, number> = {};
    const ccyPeakRvol: Record<string, number> = {};

    for (const r of futResults) {
      if (r.status !== 'fulfilled') continue;
      const { ccy, timestamps, quote } = r.value;
      const vols: Array<number | null> = quote.volume || [];
      const activeBars: Array<{ bucket: number; vol: number }> = [];

      for (let k = 0; k < timestamps.length; k++) {
        const v = vols[k];
        if (v != null && Number.isFinite(v) && v > 0) {
          const bucket = Math.floor(timestamps[k] / 900) * 900;
          activeBars.push({ bucket, vol: v });
        }
      }

      if (activeBars.length === 0) continue;
      const meanVol = activeBars.reduce((acc, b) => acc + b.vol, 0) / activeBars.length;
      if (meanVol <= 0) continue;

      const rvolMap = new Map<number, number>();
      const rvols: number[] = [];
      for (const b of activeBars) {
        const rvol = Math.min(4.5, Math.max(0.15, b.vol / meanVol));
        rvolMap.set(b.bucket, rvol);
        rvols.push(rvol);
      }
      ccyRvolBuckets[ccy] = rvolMap;
      const tail3 = rvols.slice(-3);
      const tail8 = rvols.slice(-8);
      ccyLatestRvol[ccy] = Number((tail3.reduce((s, x) => s + x, 0) / tail3.length).toFixed(2));
      ccyPeakRvol[ccy] = Number(Math.max(...tail8).toFixed(2));
    }

    const activeFutCcys = Object.keys(ccyRvolBuckets);
    if (activeFutCcys.length > 0) {
      const usdMap = new Map<number, number>();
      const futBuckets = new Set<number>();
      for (const c of activeFutCcys) {
        for (const b of ccyRvolBuckets[c].keys()) futBuckets.add(b);
      }
      for (const b of futBuckets) {
        let sum = 0;
        let cnt = 0;
        for (const c of activeFutCcys) {
          const v = ccyRvolBuckets[c].get(b);
          if (v != null) {
            sum += v;
            cnt++;
          }
        }
        if (cnt > 0) usdMap.set(b, sum / cnt);
      }
      ccyRvolBuckets['USD'] = usdMap;
      const avgUsdLatest = activeFutCcys.reduce((s, c) => s + (ccyLatestRvol[c] || 1), 0) / activeFutCcys.length;
      const avgUsdPeak = activeFutCcys.reduce((s, c) => s + (ccyPeakRvol[c] || 1), 0) / activeFutCcys.length;
      ccyLatestRvol['USD'] = Number(avgUsdLatest.toFixed(2));
      ccyPeakRvol['USD'] = Number(avgUsdPeak.toFixed(2));
    }

    const sortedBuckets = Array.from(allBucketSet).sort((a, b) => a - b).slice(-96);
    const hasRealFuturesVolume = activeFutCcys.length >= 4;

    const getRvolAtBucket = (ccy: string, bucket: number, fallback: number): { val: number; isFallback: boolean } => {
      const map = ccyRvolBuckets[ccy];
      if (!map) return { val: fallback, isFallback: true };
      const exact = map.get(bucket);
      if (exact != null) return { val: exact, isFallback: false };
      const prev1 = map.get(bucket - 900);
      if (prev1 != null) return { val: prev1, isFallback: false };
      const next1 = map.get(bucket + 900);
      if (next1 != null) return { val: next1, isFallback: false };
      return { val: fallback * 0.65, isFallback: true };
    };

    const pairs: Record<string, ForexVwapMetrics> = {};
    for (const pairKey of ALL_28_FOREX_PAIRS) {
      const [a, b] = pairKey.split('/');
      const decimals = pairKey.includes('JPY') ? 3 : 5;
      const mapA = ccyTpBuckets[a];
      const mapB = ccyTpBuckets[b];
      if (!mapA && a !== 'USD') continue;
      if (!mapB && b !== 'USD') continue;

      let cumPV = 0;
      let cumV = 0;
      let lastRvolA = ccyLatestRvol[a] || 1;
      let lastRvolB = ccyLatestRvol[b] || 1;
      const bars: ForexVwapBar[] = [];
      const barReturns: Array<{ retPct: number; weight: number }> = [];
      let prevClose: number | null = null;

      for (const bucket of sortedBuckets) {
        const ptA = a === 'USD' ? { tp: 1, close: 1 } : mapA?.get(bucket);
        const ptB = b === 'USD' ? { tp: 1, close: 1 } : mapB?.get(bucket);
        if (!ptA || !ptB || ptB.tp <= 0 || ptB.close <= 0) continue;

        const tp = ptA.tp / ptB.tp;
        const closePrice = ptA.close / ptB.close;
        const rvA = getRvolAtBucket(a, bucket, lastRvolA);
        const rvB = getRvolAtBucket(b, bucket, lastRvolB);
        if (!rvA.isFallback) lastRvolA = rvA.val;
        if (!rvB.isFallback) lastRvolB = rvB.val;

        const barRvol = Number(((rvA.val + rvB.val) / 2).toFixed(2));
        cumPV += tp * barRvol;
        cumV += barRvol;
        const runningVwap = cumV > 0 ? cumPV / cumV : tp;

        if (prevClose != null && prevClose > 0) {
          const retPct = ((closePrice - prevClose) / prevClose) * 100;
          barReturns.push({ retPct, weight: barRvol });
        }
        prevClose = closePrice;

        bars.push({
          t: bucket * 1000,
          price: Number(closePrice.toFixed(decimals)),
          vwap: Number(runningVwap.toFixed(decimals)),
          rvol: barRvol,
        });
      }

      if (bars.length === 0) continue;
      const latestBar = bars[bars.length - 1];
      const spotFromMeta =
        latestCcySpot[a] && latestCcySpot[b] && latestCcySpot[b] > 0
          ? Number((latestCcySpot[a] / latestCcySpot[b]).toFixed(decimals))
          : latestBar.price;
      const finalVwap = latestBar.vwap;
      const vwapDiffPct = finalVwap > 0 ? Number((((spotFromMeta - finalVwap) / finalVwap) * 100).toFixed(3)) : 0;
      const vwapBias: 'BUY' | 'SELL' | 'NEUTRAL' =
        vwapDiffPct > 0.015 ? 'BUY' : vwapDiffPct < -0.015 ? 'SELL' : 'NEUTRAL';

      const recentRet = barReturns.slice(-12);
      const sumW = recentRet.reduce((s, x) => s + x.weight, 0);
      const vwaSlopePct =
        sumW > 0
          ? Number((recentRet.reduce((s, x) => s + x.retPct * x.weight, 0) / sumW).toFixed(4))
          : 0;

      const rvolNow = Number((((ccyLatestRvol[a] || 1) + (ccyLatestRvol[b] || 1)) / 2).toFixed(2));
      const rvolPeak = Number(Math.max(ccyPeakRvol[a] || 1, ccyPeakRvol[b] || 1).toFixed(2));

      pairs[pairKey] = {
        pair: pairKey,
        spotPrice: spotFromMeta,
        vwap: finalVwap,
        vwapDiffPct,
        vwapBias,
        rvolNow,
        rvolPeak,
        vwaSlopePct,
        hasRealVolume: hasRealFuturesVolume,
        series: bars.slice(-48),
      };
    }

    if (Object.keys(pairs).length === 0) {
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'Gagal menghitung metrik VWAP & RVOL Forex.');
    }

    cachedForexVwap = {
      pairs,
      currencyRvol: ccyLatestRvol,
      resolvedSpots,
      resolvedFutures: activeFutCcys.length,
      updatedAt: now,
      ts: now,
    };

    const flags: string[] = [];
    if (!hasRealFuturesVolume) flags.push('LOW_FUTURES_VOLUME_COVERAGE');
    if (resolvedSpots < 7) flags.push(`PARTIAL_SPOT:${resolvedSpots}/7`);

    return {
      ok: true,
      pairs,
      currencyRvol: ccyLatestRvol,
      updatedAt: now,
      cached: false,
      provenance: buildMarketProvenance({
        source: 'Yahoo Spot 15m + CME FX Futures RVOL',
        upstreamSources: ['query1.finance.yahoo.com', 'CME FX Futures'],
        fetchedAtMs: now,
        maxFreshAgeSec: 180,
        schemaValid: Object.keys(pairs).length >= 15,
        crossCheckedCount: resolvedSpots + activeFutCcys.length,
        anomalyFlags: flags,
      }),
    };
  } catch (err) {
    if (cachedForexVwap) {
      return {
        ok: true,
        pairs: cachedForexVwap.pairs,
        currencyRvol: cachedForexVwap.currencyRvol,
        updatedAt: cachedForexVwap.updatedAt,
        stale: true,
        provenance: buildMarketProvenance({
          source: 'Yahoo Spot 15m + CME FX Futures RVOL (fallback cache)',
          upstreamSources: ['query1.finance.yahoo.com', 'CME FX Futures'],
          fetchedAtMs: cachedForexVwap.ts,
          maxFreshAgeSec: 180,
          schemaValid: Object.keys(cachedForexVwap.pairs).length >= 15,
          crossCheckedCount: cachedForexVwap.resolvedSpots + cachedForexVwap.resolvedFutures,
          anomalyFlags: ['SERVING_FALLBACK_CACHE'],
          isFallback: true,
        }),
      };
    }
    throw err;
  }
}

export function getGoodFridayDateStr(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easterUtc = new Date(Date.UTC(year, month - 1, day));
  easterUtc.setUTCDate(easterUtc.getUTCDate() - 2);
  return easterUtc.toISOString().slice(0, 10);
}

export function getNyParts(ms: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = wdMap[map.weekday] ?? 0;
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute) || 0;
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  return { weekday, hour, minute, year: Number(map.year), dateStr, mmdd: `${map.month}-${map.day}` };
}

export function getWibSessionInfo(nowMs = Date.now()): { label: string; isLiquid: boolean } {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    hour12: false,
  }).format(new Date(nowMs));
  const hour = Number.parseInt(hourStr, 10) % 24;
  if (hour >= 19 && hour <= 23) {
    return { label: 'Overlap London – New York · Likuiditas Puncak', isLiquid: true };
  }
  if (hour >= 13 && hour < 19) {
    return { label: 'Sesi Eropa · London', isLiquid: true };
  }
  if (hour >= 0 && hour < 5) {
    return { label: 'Sesi New York Akhir', isLiquid: false };
  }
  return { label: 'Sesi Asia · Likuiditas Tipis', isLiquid: false };
}

export interface HolidayCalendarEntry {
  title: string;
  country: string;
  date: string;
  dateWib: string;
  dateNy: string;
}

export function evaluateForexMarketStatus(params: {
  nowMs?: number;
  holidays?: HolidayCalendarEntry[];
  csSeries?: CurrencySeriesItem[];
}) {
  const now = params.nowMs ?? Date.now();
  const ny = getNyParts(now);

  const isWeekend =
    (ny.weekday === 5 && ny.hour >= 17) ||
    ny.weekday === 6 ||
    (ny.weekday === 0 && ny.hour < 17);

  const getNextOpenWibLabel = (fromMs: number) => {
    let probe = Math.ceil((fromMs + 60000) / 3600000) * 3600000;
    for (let step = 0; step < 96; step++) {
      const p = getNyParts(probe);
      const isClosedStep =
        (p.weekday === 5 && p.hour >= 17) ||
        p.weekday === 6 ||
        (p.weekday === 0 && p.hour < 17) ||
        p.mmdd === '01-01' ||
        p.mmdd === '12-25' ||
        p.dateStr === getGoodFridayDateStr(p.year);
      if (!isClosedStep) {
        return (
          new Date(probe).toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta',
            weekday: 'long',
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }) + ' WIB'
        );
      }
      probe += 60 * 60 * 1000;
    }
    return 'Senin pagi WIB';
  };

  const sessionNy = getNyParts(now + (ny.hour >= 17 ? 7 * 3600 * 1000 : 0));
  const goodFridayStr = getGoodFridayDateStr(sessionNy.year);
  let globalHolidayName = '';
  if (sessionNy.mmdd === '01-01') {
    globalHolidayName = 'Hari Libur Tahun Baru';
  } else if (sessionNy.mmdd === '12-25') {
    globalHolidayName = 'Hari Libur Natal';
  } else if (sessionNy.dateStr === goodFridayStr) {
    globalHolidayName = 'Hari Libur Jumat Agung';
  }

  const majorCurrencies = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD']);
  const todayWibStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));

  const activeHolidaysToday = (params.holidays || []).filter(
    h => h.dateNy === sessionNy.dateStr || h.dateNy === ny.dateStr || h.dateWib === todayWibStr
  );

  const holidayCurrencies = Array.from(
    new Set(
      activeHolidaysToday
        .map(h => String(h.country || '').toUpperCase())
        .filter(c => majorCurrencies.has(c) || c === 'ALL')
    )
  );

  const hasAllHoliday = holidayCurrencies.includes('ALL');
  const majorHubsClosed =
    holidayCurrencies.includes('USD') &&
    (holidayCurrencies.includes('EUR') || holidayCurrencies.includes('GBP') || holidayCurrencies.length >= 3);
  const isCalendarGlobalHoliday = hasAllHoliday || majorHubsClosed || holidayCurrencies.length >= 4;

  let isFeedFrozen = false;
  let feedAgeMinutes = 0;
  if (params.csSeries && params.csSeries.length > 0 && params.csSeries[0]?.values?.length > 0) {
    const vals = params.csSeries[0].values;
    const lastTs = vals[vals.length - 1][0];
    feedAgeMinutes = Math.round(Math.max(0, now - lastTs) / 60000);
    if (feedAgeMinutes >= 120) {
      isFeedFrozen = true;
    }
  }

  const reopenWib = getNextOpenWibLabel(now);

  if (isWeekend) {
    return {
      isOpen: false,
      isClosed: true,
      isWeekend: true,
      isHoliday: true,
      holidayType: 'weekend',
      statusLabel: 'Pasar Libur Akhir Pekan',
      reasonDetail: `Pasar Forex sedang tutup akhir pekan. Tidak ada sinyal entry maupun alert yang dikeluarkan sampai pasar buka kembali pada ${reopenWib}.`,
      reopenWib,
      holidayCurrencies,
      activeHolidaysToday,
      feedAgeMinutes,
    };
  }

  if (globalHolidayName) {
    return {
      isOpen: false,
      isClosed: true,
      isWeekend: false,
      isHoliday: true,
      holidayType: 'global_holiday',
      statusLabel: `Pasar Libur ${globalHolidayName}`,
      reasonDetail: `Terdeteksi ${globalHolidayName}. Seluruh pusat likuiditas Forex global tutup, sehingga output sinyal dan alert dinonaktifkan hingga pasar buka kembali pada ${reopenWib}.`,
      reopenWib,
      holidayCurrencies,
      activeHolidaysToday,
      feedAgeMinutes,
    };
  }

  if (isCalendarGlobalHoliday) {
    const names = activeHolidaysToday.map(h => `${h.country}: ${h.title}`).slice(0, 3).join(', ');
    return {
      isOpen: false,
      isClosed: true,
      isWeekend: false,
      isHoliday: true,
      holidayType: 'bank_holiday_major',
      statusLabel: 'Pasar Libur Bank Holiday Pusat Utama',
      reasonDetail: `Mayoritas pusat pasar mata uang utama sedang libur (${names}). Output sinyal dan alert dinonaktifkan sementara.`,
      reopenWib,
      holidayCurrencies,
      activeHolidaysToday,
      feedAgeMinutes,
    };
  }

  if (isFeedFrozen) {
    return {
      isOpen: false,
      isClosed: true,
      isWeekend: false,
      isHoliday: true,
      holidayType: 'feed_frozen',
      statusLabel: 'Pasar Libur Data Tidak Bergerak',
      reasonDetail: `Feed harga & kekuatan mata uang tidak menunjukkan pembaruan selama ${feedAgeMinutes} menit.`,
      reopenWib,
      holidayCurrencies,
      activeHolidaysToday,
      feedAgeMinutes,
    };
  }

  return {
    isOpen: true,
    isClosed: false,
    isWeekend: false,
    isHoliday: false,
    holidayType: holidayCurrencies.length > 0 ? 'partial_bank_holiday' : 'open',
    statusLabel:
      holidayCurrencies.length > 0
        ? `Pasar Buka · Bank Holiday ${holidayCurrencies.join(', ')}`
        : 'Pasar Buka Live',
    reasonDetail:
      holidayCurrencies.length > 0
        ? `Sesi aktif, namun mata uang ${holidayCurrencies.join(', ')} sedang Bank Holiday hari ini sehingga pair terkait dikecualikan dari sinyal.`
        : 'Pasar Forex aktif dan berjalan normal.',
    reopenWib: '',
    holidayCurrencies,
    activeHolidaysToday,
    feedAgeMinutes,
  };
}
