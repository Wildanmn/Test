import { GoogleGenAI } from '@google/genai';
import type { RealNewsArticle } from '../types.ts';
import { AppError } from '../utils/errors.ts';
import { fetchWithCircuitAndRetry } from '../utils/http.ts';
import {
  buildMarketProvenance,
  evaluateForexMarketStatus,
  fetchCurrencyStrengthSeries,
  type CurrencySeriesItem,
  type HolidayCalendarEntry,
} from './marketDataService.ts';

let cachedCalendar: { data: any[]; holidays: HolidayCalendarEntry[]; ts: number } | null = null;
let lastRateLimitTime = 0;

const newsQueryCache = new Map<string, { data: any; ts: number }>();
const NEWS_CACHE_TTL = 3 * 60 * 1000;

const pairSentiment7dCache = new Map<string, { data: any; ts: number }>();
const PAIR_SENTIMENT_TTL = 2 * 60 * 1000;

const analysisCache = new Map<string, { data: any; ts: number }>();
const ANALYSIS_CACHE_TTL = 10 * 60 * 1000;
let geminiQuotaExhaustedUntil = 0;

const liveActualStore = new Map<string, string>();
let lastActualSyncTime = 0;

export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function stripEmojis(str: string): string {
  if (!str) return '';
  return str
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeHeadlineText(rawHtmlText: string): string {
  return stripEmojis(
    decodeHtmlEntities(
      String(rawHtmlText || '')
        .replace(/<a[^>]*>[\s\S]*?<\/a>/gi, '')
        .replace(/<mark[^>]*>([\s\S]*?)<\/mark>/gi, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/@\w+/g, '')
        .replace(/_{3,}/g, '')
        .trim()
    )
  );
}

async function syncActualsFromSMNews(): Promise<void> {
  const now = Date.now();
  if (now - lastActualSyncTime < 30 * 1000) return;
  lastActualSyncTime = now;

  try {
    const res = await fetchWithCircuitAndRetry(
      'https://t.me/s/SM_News_24h',
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      },
      { breakerName: 'sm-news', timeoutMs: 6000, retries: 1, allowRedirects: true, maxRedirects: 2 }
    );
    if (!res.ok) return;
    const html = await res.text();
    const blocks = html.split('<div class="tgme_widget_message_wrap');
    for (let i = 1; i < blocks.length; i++) {
      const b = blocks[i];
      const matchText = b.match(/<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/);
      if (matchText) {
        let clean = matchText[1].replace(/<[^>]+>/g, '\n');
        clean = decodeHtmlEntities(clean);
        const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);

        for (let idx = 0; idx < lines.length; idx++) {
          const line = lines[idx];
          if (line.includes('•Current:') || line.includes('Current:')) {
            const val = line.split('Current:')[1]?.trim();
            for (let j = idx - 1; j >= 0; j--) {
              const prev = lines[j];
              if (prev.includes('|')) {
                const evTitle = prev.split('|')[1]?.trim()?.toLowerCase();
                if (evTitle && val) liveActualStore.set(evTitle, val);
                break;
              }
            }
          }
        }
      }
    }
  } catch {
    // non-fatal background enrichment
  }
}

function getKnownOrExtractedActual(title: string): string | null {
  const t = (title || '').toLowerCase();
  for (const [key, val] of liveActualStore.entries()) {
    if (t.includes(key)) return val;
  }
  return null;
}

export async function ensureCalendarLoaded() {
  await syncActualsFromSMNews();
  const now = Date.now();
  const CALENDAR_TTL = 60 * 1000;

  if (cachedCalendar && now - cachedCalendar.ts < CALENDAR_TTL) {
    return {
      events: cachedCalendar.data,
      holidays: cachedCalendar.holidays,
      cached: true,
      source: 'cache',
      provenance: buildMarketProvenance({
        source: 'ForexFactory Calendar (cached)',
        upstreamSources: ['nfs.faireconomy.media', 't.me/s/SM_News_24h'],
        fetchedAtMs: cachedCalendar.ts,
        maxFreshAgeSec: 300,
        schemaValid: true,
        crossCheckedCount: cachedCalendar.data.length,
      }),
    };
  }

  if (now - lastRateLimitTime < 3 * 60 * 1000) {
    return {
      events: cachedCalendar?.data || [],
      holidays: cachedCalendar?.holidays || [],
      cached: true,
      source: cachedCalendar ? 'cached_live' : 'rate_limited_empty',
      provenance: buildMarketProvenance({
        source: 'ForexFactory Calendar (429 cooldown)',
        upstreamSources: ['nfs.faireconomy.media'],
        fetchedAtMs: cachedCalendar?.ts ?? now,
        maxFreshAgeSec: 300,
        schemaValid: Boolean(cachedCalendar),
        crossCheckedCount: cachedCalendar?.data.length ?? 0,
        anomalyFlags: ['UPSTREAM_429_COOLDOWN'],
        isFallback: true,
      }),
    };
  }

  const formatterWibDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const formatterNyDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const formatterWibDayDate = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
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

  try {
    const response = await fetchWithCircuitAndRetry(
      'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      },
      { breakerName: 'forex-factory', timeoutMs: 8000, retries: 1, allowRedirects: true, maxRedirects: 2 }
    );

    if (response.status === 429) {
      lastRateLimitTime = now;
      return {
        events: cachedCalendar?.data || [],
        holidays: cachedCalendar?.holidays || [],
        source: cachedCalendar ? 'cached_live' : 'rate_limited_empty',
        provenance: buildMarketProvenance({
          source: 'ForexFactory Calendar (429 fallback)',
          upstreamSources: ['nfs.faireconomy.media'],
          fetchedAtMs: cachedCalendar?.ts ?? now,
          maxFreshAgeSec: 300,
          schemaValid: Boolean(cachedCalendar),
          crossCheckedCount: cachedCalendar?.data.length ?? 0,
          anomalyFlags: ['UPSTREAM_429_COOLDOWN'],
          isFallback: true,
        }),
      };
    }

    if (!response.ok) {
      throw new Error(`ForexFactory calendar status ${response.status}`);
    }

    const rawEvents: any[] = await response.json();
    if (!Array.isArray(rawEvents)) {
      throw new Error('Invalid calendar format received');
    }

    const parsedHolidays: HolidayCalendarEntry[] = rawEvents
      .filter((ev: any) => String(ev.impact || '').toLowerCase() === 'holiday')
      .map((ev: any) => {
        const evDate = new Date(ev.date);
        const valid = !isNaN(evDate.getTime());
        return {
          title: ev.title || 'Bank Holiday',
          country: String(ev.country || 'ALL').toUpperCase(),
          date: ev.date,
          dateWib: valid ? formatterWibDate.format(evDate) : '',
          dateNy: valid ? formatterNyDate.format(evDate) : '',
        };
      });

    const parsedEvents = rawEvents
      .filter((ev: any) => ev.impact && ev.impact !== 'Holiday')
      .map((ev: any) => {
        const evDate = new Date(ev.date);
        const evTimeMs = evDate.getTime();
        const evWibDate = formatterWibDate.format(evDate);
        const evWibDayDate = formatterWibDayDate.format(evDate);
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

        const isPassed = !isNaN(evTimeMs) && evTimeMs <= now;
        let liveActual =
          ev.actual && ev.actual !== '—' ? ev.actual : getKnownOrExtractedActual(ev.title);
        if (!liveActual || liveActual === '—') liveActual = '—';
        const isActualPresent = Boolean(liveActual && liveActual !== '—');

        return {
          id: `${ev.country}-${ev.date}-${ev.title}`,
          title: ev.title || 'Event Ekonomi',
          country: ev.country || 'ALL',
          date: ev.date,
          dateWib: evWibDate,
          dayDateWib: evWibDayDate,
          timeWib: evWibTime,
          dayType,
          impact,
          impactLabel,
          actual: liveActual,
          forecast: ev.forecast || '—',
          previous: ev.previous || '—',
          isPassed,
          isReleased: isActualPresent || isPassed,
          status: isActualPresent || isPassed ? 'released' : 'upcoming',
        };
      });

    cachedCalendar = { data: parsedEvents, holidays: parsedHolidays, ts: now };
    return {
      events: parsedEvents,
      holidays: parsedHolidays,
      cached: false,
      source: 'live',
      provenance: buildMarketProvenance({
        source: 'ForexFactory Calendar',
        upstreamSources: ['nfs.faireconomy.media', 't.me/s/SM_News_24h'],
        fetchedAtMs: now,
        maxFreshAgeSec: 300,
        schemaValid: true,
        crossCheckedCount: parsedEvents.length,
      }),
    };
  } catch (err: any) {
    console.warn('Economic calendar fetch warning:', err.message);
    return {
      events: cachedCalendar?.data || [],
      holidays: cachedCalendar?.holidays || [],
      source: cachedCalendar ? 'cached_live' : 'unavailable',
      provenance: buildMarketProvenance({
        source: cachedCalendar ? 'ForexFactory Calendar (fallback)' : 'Unavailable',
        upstreamSources: ['nfs.faireconomy.media'],
        fetchedAtMs: cachedCalendar?.ts ?? now,
        maxFreshAgeSec: 300,
        schemaValid: Boolean(cachedCalendar),
        crossCheckedCount: cachedCalendar?.data.length ?? 0,
        anomalyFlags: ['UPSTREAM_FETCH_ERROR'],
        isFallback: true,
      }),
    };
  }
}

export async function getMarketStatusSummary() {
  let csSeries: CurrencySeriesItem[] | undefined;
  try {
    const csRes = await fetchCurrencyStrengthSeries(false);
    if (Array.isArray(csRes?.data)) csSeries = csRes.data;
  } catch {
    // check schedule & calendar even if CS fetch fails
  }
  const calData = await ensureCalendarLoaded().catch(() => ({ holidays: [] as HolidayCalendarEntry[] }));
  return evaluateForexMarketStatus({ holidays: calData.holidays, csSeries });
}

export function parseTelegramNewsHtml(html: string, query: string): { feature: any; items: any[]; total: number } {
  const messageBlocks = html.split('<div class="tgme_widget_message_wrap');
  const newsList: any[] = [];

  const formatterWibDate = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const formatterWibTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const seenTitles = new Set<string>();

  for (let i = 1; i < messageBlocks.length; i++) {
    const block = messageBlocks[i];
    const timeMatch = block.match(/<time datetime="([^"]+)"/);
    const textMatch = block.match(/<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/);
    if (!textMatch) continue;

    const rawContent = sanitizeHeadlineText(textMatch[1]);
    if (
      /KEY ECONOMIC NEWS/i.test(rawContent) ||
      /KEY EVENTS TO WATCH/i.test(rawContent) ||
      /TO WATCH THIS WEEK/i.test(rawContent) ||
      /TO WATCH TODAY/i.test(rawContent) ||
      /JUST \d+ MINUTES TO GO/i.test(rawContent) ||
      /BREAKING NEWS.*Time:\s*\d+:\d+/i.test(rawContent) ||
      /Time\s*:\s*\d+:\d+.*Effects:/i.test(rawContent) ||
      /Stay Informed/i.test(rawContent) ||
      /Explore Results/i.test(rawContent) ||
      /SUBSCRIBE TO/i.test(rawContent) ||
      /Most Important Earnings/i.test(rawContent) ||
      /-{10,}/.test(rawContent)
    ) {
      continue;
    }

    let cleanTitle = '';
    let cleanFacts = '';
    let detectedCategory = query ? query.toUpperCase() : 'PASAR MAKRO';
    let assets: string[] = [];

    const resMatch = rawContent.match(
      /(?:NEWS RESULTS|RESULTS)\s*•?\s*([A-Z]{3})\s*([^•\n\r]+)•?\s*Previously:\s*([^\s•]+)\s*•?\s*Forecast:\s*([^\s•]+)\s*•?\s*Current:\s*([^\s•]+)(?:\s*•?\s*Result:\s*([^\n]+))?/i
    );

    if (resMatch) {
      const ccy = resMatch[1].toUpperCase();
      const evName = resMatch[2].replace(/•/g, '').trim();
      const prv = resMatch[3].trim();
      const fct = resMatch[4].trim();
      const cur = resMatch[5].trim();
      const resLabel = (resMatch[6] || '').replace(/Updates From.*$/i, '').trim();

      cleanTitle = `${ccy} ${evName}: ${cur}`;
      cleanFacts = `Hasil aktual ${cur} (Prakiraan: ${fct}, Sebelumnya: ${prv})${resLabel ? ` — Evaluasi: ${resLabel}` : ''}.`;
      detectedCategory = `RILIS DATA · ${ccy}`;
      assets = [ccy];
    } else {
      const t = stripEmojis(rawContent)
        .replace(/^[\s\-•|:*]+/, '')
        .replace(/^(?:LATEST\s*(?:-\s*)?|BREAKING\s*(?:-\s*)?|IMPORTANT ALERT\s*|ALERT\s*|NEWS RESULTS\s*)/i, '')
        .replace(/\|FJ\b/gi, '')
        .replace(/\b(CNBC|REUTERS|BLOOMBERG)\b/gi, '')
        .replace(/Updates From.*$/i, '')
        .replace(/GMT[+-]\d+.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (t.length < 15) continue;

      const sentences = t.split(/(?<=[.!?])\s+/);
      cleanTitle = stripEmojis(sentences[0].trim());
      cleanFacts = stripEmojis(sentences.slice(0, 2).join(' ').trim());

      const lower = t.toLowerCase();
      if (lower.includes('oil') || lower.includes('crude') || lower.includes('opec') || lower.includes('brent')) {
        detectedCategory = 'ENERGI · MINYAK';
        assets = ['USOIL', 'CAD'];
      } else if (lower.includes('gold') || lower.includes('xau') || lower.includes('silver')) {
        detectedCategory = 'KOMODITAS · EMAS';
        assets = ['XAU/USD'];
      } else if (lower.includes('boc') || lower.includes('bank of canada') || lower.includes('canadian')) {
        detectedCategory = 'KEBIJAKAN · BOC';
        assets = ['CAD', 'USD/CAD'];
      } else if (lower.includes('fed') || lower.includes('powell') || lower.includes('fomc') || lower.includes('treasury')) {
        detectedCategory = 'KEBIJAKAN · THE FED';
        assets = ['USD'];
      } else if (lower.includes('ecb') || lower.includes('lagarde') || lower.includes('bund')) {
        detectedCategory = 'KEBIJAKAN · ECB';
        assets = ['EUR'];
      } else if (lower.includes('boj') || lower.includes('ueda') || lower.includes('yen')) {
        detectedCategory = 'KEBIJAKAN · BOJ';
        assets = ['JPY'];
      } else if (lower.includes('snb') || lower.includes('swiss')) {
        detectedCategory = 'KEBIJAKAN · SNB';
        assets = ['CHF'];
      }
    }

    const titleKey = cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!titleKey || seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);

    let dateWib = '';
    let timeWib = 'Baru saja';
    let fullTimeWib = 'Baru saja';
    let isoDate = '';
    if (timeMatch && timeMatch[1]) {
      try {
        const d = new Date(timeMatch[1]);
        isoDate = d.toISOString();
        dateWib = formatterWibDate.format(d);
        timeWib = `${formatterWibTime.format(d)} WIB`;
        fullTimeWib = `${dateWib} · ${timeWib}`;
      } catch {
        // fallback
      }
    }

    const queryScope = query ? query.toLowerCase().replace(/[^a-z0-9]/g, '') : 'macro';
    newsList.push({
      id: `news-${queryScope}-${newsList.length + 1}-${titleKey.slice(0, 20)}`,
      timeWib,
      dateWib,
      fullTimeWib,
      datetime: isoDate,
      category: detectedCategory,
      title: cleanTitle,
      titleEn: cleanTitle,
      titleId: cleanTitle,
      facts: cleanFacts,
      assets,
    });

    if (newsList.length >= 20) break;
  }

  const candidateItems = query ? newsList.slice(0, 8) : newsList.slice(0, 15);
  return query
    ? { feature: null, items: candidateItems, total: newsList.length }
    : { feature: candidateItems[0] || null, items: candidateItems.slice(1), total: newsList.length };
}

export async function getMarketNews(rawQuery: string) {
  const q = String(rawQuery || '').trim().slice(0, 64);
  const cacheKey = q ? `query:${q.toLowerCase()}` : 'general';
  const now = Date.now();

  const cached = newsQueryCache.get(cacheKey);
  if (cached && now - cached.ts < NEWS_CACHE_TTL) {
    return {
      ok: true,
      ...cached.data,
      cached: true,
      provenance: buildMarketProvenance({
        source: cached.data.source || 'SM_News_24h (cached)',
        upstreamSources: ['t.me/s/SM_News_24h', 't.me/s/FinancialJuice'],
        fetchedAtMs: cached.ts,
        maxFreshAgeSec: 300,
        schemaValid: true,
        crossCheckedCount: cached.data.total ?? 0,
      }),
    };
  }

  const sources: Array<{ name: string; breaker: string; url: string }> = [
    {
      name: 'SM_News_24h',
      breaker: 'sm-news',
      url: q ? `https://t.me/s/SM_News_24h?q=${encodeURIComponent(q)}` : 'https://t.me/s/SM_News_24h',
    },
    {
      name: 'FinancialJuice',
      breaker: 'financial-juice',
      url: q ? `https://t.me/s/FinancialJuice?q=${encodeURIComponent(q)}` : 'https://t.me/s/FinancialJuice',
    },
  ];

  let html = '';
  let activeSource = '';
  for (const src of sources) {
    try {
      const response = await fetchWithCircuitAndRetry(
        src.url,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml',
          },
        },
        { breakerName: src.breaker, timeoutMs: 8000, retries: 1, allowRedirects: true, maxRedirects: 2 }
      );
      if (response.ok) {
        html = await response.text();
        activeSource = src.name;
        break;
      }
    } catch {
      // try next fallback source
    }
  }

  if (html) {
    const parsed = parseTelegramNewsHtml(html, q);
    const payload = q
      ? { items: parsed.items, total: parsed.total, query: q, source: activeSource }
      : { feature: parsed.feature, items: parsed.items, total: parsed.total, source: activeSource };

    newsQueryCache.set(cacheKey, { data: payload, ts: now });
    return {
      ok: true,
      ...payload,
      cached: false,
      provenance: buildMarketProvenance({
        source: activeSource,
        upstreamSources: ['t.me/s/SM_News_24h', 't.me/s/FinancialJuice'],
        fetchedAtMs: now,
        maxFreshAgeSec: 300,
        schemaValid: true,
        crossCheckedCount: parsed.total,
      }),
    };
  }

  if (cached) {
    return {
      ok: true,
      ...cached.data,
      stale: true,
      provenance: buildMarketProvenance({
        source: `${cached.data.source || 'News'} (fallback cache)`,
        upstreamSources: ['t.me/s/SM_News_24h', 't.me/s/FinancialJuice'],
        fetchedAtMs: cached.ts,
        maxFreshAgeSec: 300,
        schemaValid: true,
        crossCheckedCount: cached.data.total ?? 0,
        anomalyFlags: ['SERVING_FALLBACK_CACHE'],
        isFallback: true,
      }),
    };
  }

  return {
    ok: true,
    items: [],
    total: 0,
    feature: null,
    degraded: true,
    provenance: buildMarketProvenance({
      source: 'News pipeline degraded',
      upstreamSources: ['t.me/s/SM_News_24h', 't.me/s/FinancialJuice'],
      fetchedAtMs: now,
      maxFreshAgeSec: 300,
      schemaValid: true,
      crossCheckedCount: 0,
      anomalyFlags: ['ALL_NEWS_UPSTREAMS_UNAVAILABLE'],
      isFallback: true,
    }),
  };
}

export function evaluateRealHeadlineForPair(
  title: string,
  summary: string,
  baseCcy: string,
  quoteCcy: string
): { direction: 'bullish' | 'bearish' | 'neutral'; targetCcy: string; rationale: string } {
  const combined = `${title} ${summary}`.toLowerCase();
  const ccyKeywords: Record<string, string[]> = {
    USD: ['usd', 'dollar', 'greenback', 'fed', 'fomc', 'powell', 'treasury', 'treasuries', 'u.s.', 'us '],
    EUR: ['eur', 'euro', 'ecb', 'lagarde', 'eurozone', 'german', 'bund'],
    GBP: ['gbp', 'pound', 'sterling', 'boe', 'bailey', 'uk ', 'britain', 'british', 'gilt'],
    JPY: ['jpy', 'yen', 'boj', 'ueda', 'japan', 'japanese', 'tokyo'],
    AUD: ['aud', 'aussie', 'australian', 'rba', 'australia'],
    NZD: ['nzd', 'kiwi', 'zealand', 'rbnz'],
    CAD: ['cad', 'loonie', 'canadian', 'canada', 'boc', 'crude', 'oil'],
    CHF: ['chf', 'franc', 'swiss', 'snb'],
  };

  const baseKeys = ccyKeywords[baseCcy] || [baseCcy.toLowerCase()];
  const quoteKeys = ccyKeywords[quoteCcy] || [quoteCcy.toLowerCase()];
  const hasBase = baseKeys.some(k => combined.includes(k));
  const hasQuote = quoteKeys.some(k => combined.includes(k));

  const bullWords = [
    'gain', 'gains', 'rise', 'rises', 'rose', 'surge', 'surges', 'jump', 'jumps', 'climb', 'climbs',
    'rally', 'rallies', 'strong', 'strengthens', 'beat', 'beats', 'hawkish', 'hike', 'high', 'higher',
    'rebound', 'rebounds', 'upbeat', 'outperform', 'boost', 'boosts', 'advances',
  ];
  const bearWords = [
    'slip', 'slips', 'slipped', 'fall', 'falls', 'fell', 'drop', 'drops', 'dropped', 'slump', 'slumps',
    'weak', 'weaker', 'weakens', 'ease', 'eases', 'eased', 'retreat', 'retreats', 'miss', 'misses',
    'dovish', 'cut', 'cuts', 'low', 'lower', 'decline', 'declines', 'pressure', 'tumble', 'tumbles', 'slide', 'slides',
  ];

  const clauses = combined.split(/[;,]|\bwhile\b|\bas\b/);
  let baseSentiment = 0;
  let quoteSentiment = 0;

  for (const clause of clauses) {
    const cHasBase = baseKeys.some(k => clause.includes(k));
    const cHasQuote = quoteKeys.some(k => clause.includes(k));
    let score = 0;
    for (const w of bullWords) if (clause.includes(w)) score += 1;
    for (const w of bearWords) if (clause.includes(w)) score -= 1;
    if (cHasBase) baseSentiment += score;
    if (cHasQuote) quoteSentiment += score;
  }

  const netPairEffect = baseSentiment - quoteSentiment;
  const targetCcy = hasBase && !hasQuote ? baseCcy : hasQuote && !hasBase ? quoteCcy : baseCcy;

  if (netPairEffect > 0) {
    return {
      direction: 'bullish',
      targetCcy,
      rationale:
        baseSentiment > 0
          ? `Sentimen berita menunjukkan penguatan pada ${baseCcy} terhadap ${quoteCcy}.`
          : `Sentimen berita menunjukkan pelemahan pada ${quoteCcy} yang menopang ${baseCcy}/${quoteCcy}.`,
    };
  }
  if (netPairEffect < 0) {
    return {
      direction: 'bearish',
      targetCcy,
      rationale:
        baseSentiment < 0
          ? `Sentimen berita menunjukkan tekanan pada ${baseCcy} terhadap ${quoteCcy}.`
          : `Sentimen berita menunjukkan penguatan pada ${quoteCcy} yang menekan ${baseCcy}/${quoteCcy}.`,
    };
  }

  return {
    direction: 'neutral',
    targetCcy,
    rationale: `Berita memberikan konteks makro bagi pelaku pasar ${baseCcy}/${quoteCcy}.`,
  };
}

export function parseRssItems(xml: string, defaultSource: string, baseCcy: string, quoteCcy: string): RealNewsArticle[] {
  const articles: RealNewsArticle[] = [];
  if (!xml) return articles;

  const fmtKeyWib = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const fmtDateWib = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const fmtTimeWib = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const rawItems = xml.split(/<item>/i).slice(1);
  for (let i = 0; i < rawItems.length; i++) {
    const block = rawItems[i].split(/<\/item>/i)[0] || '';
    const titleMatch = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i);
    const descMatch = block.match(
      /<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/i
    );
    const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);

    const title = stripEmojis(decodeHtmlEntities((titleMatch?.[1] || titleMatch?.[2] || '').replace(/<[^>]+>/g, '').trim()));
    let summary = stripEmojis(decodeHtmlEntities((descMatch?.[1] || descMatch?.[2] || '').replace(/<[^>]+>/g, '').trim()));
    const pubRaw = (pubMatch?.[1] || '').trim();
    const rawLink = (linkMatch?.[1] || '').trim();
    const link = /^https?:\/\//i.test(rawLink) ? rawLink : '';

    if (!title || title.length < 12) continue;
    if (/\b(TSE|NYSE|NASDAQ|ASX|LSE):\s*\w+/i.test(title) || /\bStock Looks\b/i.test(title) || /\bShares\b/i.test(title)) {
      continue;
    }

    let source = defaultSource;
    if (/^Investing\.com\s*[-–—]\s*/i.test(summary)) {
      source = 'Investing.com';
      summary = summary.replace(/^Investing\.com\s*[-–—]\s*/i, '').trim();
    } else if (/^Reuters\s*[-–—]\s*/i.test(summary)) {
      source = 'Reuters';
      summary = summary.replace(/^Reuters\s*[-–—]\s*/i, '').trim();
    }

    let pubDateObj = pubRaw ? new Date(pubRaw.includes('T') || pubRaw.includes(',') ? pubRaw : `${pubRaw} UTC`) : new Date();
    if (isNaN(pubDateObj.getTime())) pubDateObj = new Date();

    const evalRes = evaluateRealHeadlineForPair(title, summary, baseCcy, quoteCcy);

    articles.push({
      id: `rss-${defaultSource.toLowerCase().replace(/\W+/g, '')}-${i}-${pubDateObj.getTime()}`,
      title,
      summary: summary || evalRes.rationale,
      source,
      link,
      publishedAt: pubDateObj.toISOString(),
      dateKeyWib: fmtKeyWib.format(pubDateObj),
      dateWib: fmtDateWib.format(pubDateObj),
      timeWib: `${fmtTimeWib.format(pubDateObj)} WIB`,
      category: `${source.toUpperCase()} · ${evalRes.targetCcy}`,
      direction: evalRes.direction,
      targetCcy: evalRes.targetCcy,
      rationale: evalRes.rationale,
    });
  }

  return articles;
}

export async function getPairSentiment7d(rawPairInput: string) {
  const rawPair = String(rawPairInput || 'EUR/USD').toUpperCase().trim();
  const match = rawPair.match(/^([A-Z]{3})\/([A-Z]{3})$/);
  if (!match) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Format pair harus XXX/YYY, misalnya EUR/USD.');
  }
  const baseCcy = match[1];
  const quoteCcy = match[2];
  const pairKey = `${baseCcy}/${quoteCcy}`;
  const cleanSymbol = `${baseCcy}${quoteCcy}`;

  const now = Date.now();
  const cached = pairSentiment7dCache.get(pairKey);
  if (cached && now - cached.ts < PAIR_SENTIMENT_TTL) {
    return { ok: true, ...cached.data, cached: true };
  }

  try {
    const yahooChartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${cleanSymbol}=X?range=10d&interval=1h`;
    const yahooRssUrl = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${cleanSymbol}=X,${baseCcy}USD=X,${quoteCcy}USD=X&region=US&lang=en-US`;
    const investingFxRssUrl = 'https://www.investing.com/rss/news_1.rss';

    const [chartRes, yahooRssRes, invRssRes] = await Promise.allSettled([
      fetchWithCircuitAndRetry(
        yahooChartUrl,
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        { breakerName: 'yahoo-pair-chart', timeoutMs: 7000, retries: 1, allowRedirects: true, maxRedirects: 2 }
      ),
      fetchWithCircuitAndRetry(
        yahooRssUrl,
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        { breakerName: 'yahoo-rss', timeoutMs: 6000, retries: 1, allowRedirects: true, maxRedirects: 2 }
      ),
      fetchWithCircuitAndRetry(
        investingFxRssUrl,
        { headers: { 'User-Agent': 'Mozilla/5.0' } },
        { breakerName: 'investing-rss', timeoutMs: 6000, retries: 1, allowRedirects: true, maxRedirects: 2 }
      ),
    ]);

    const allArticles: RealNewsArticle[] = [];
    const seenTitleKeys = new Set<string>();
    const appendUniqueArticles = (list: RealNewsArticle[]) => {
      for (const a of list) {
        const k = a.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 65);
        if (!k || seenTitleKeys.has(k)) continue;
        seenTitleKeys.add(k);
        allArticles.push(a);
      }
    };

    if (yahooRssRes.status === 'fulfilled' && yahooRssRes.value.ok) {
      appendUniqueArticles(parseRssItems(await yahooRssRes.value.text(), 'Yahoo Finance', baseCcy, quoteCcy));
    }
    if (invRssRes.status === 'fulfilled' && invRssRes.value.ok) {
      appendUniqueArticles(parseRssItems(await invRssRes.value.text(), 'Investing.com', baseCcy, quoteCcy));
    }

    allArticles.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

    const ccyKeywords: Record<string, string[]> = {
      USD: ['usd', 'dollar', 'greenback', 'fed', 'fomc', 'powell', 'treasury', 'treasuries', 'u.s.', 'us '],
      EUR: ['eur', 'euro', 'ecb', 'lagarde', 'eurozone', 'german', 'bund'],
      GBP: ['gbp', 'pound', 'sterling', 'boe', 'bailey', 'uk ', 'britain', 'british', 'gilt'],
      JPY: ['jpy', 'yen', 'boj', 'ueda', 'japan', 'japanese', 'tokyo'],
      AUD: ['aud', 'aussie', 'australian', 'rba', 'australia'],
      NZD: ['nzd', 'kiwi', 'zealand', 'rbnz'],
      CAD: ['cad', 'loonie', 'canadian', 'canada', 'boc', 'crude', 'oil'],
      CHF: ['chf', 'franc', 'swiss', 'snb'],
    };
    const relevantKeys = [...(ccyKeywords[baseCcy] || []), ...(ccyKeywords[quoteCcy] || [])];
    const pairSpecificArticles = allArticles.filter(a => {
      const text = `${a.title} ${a.summary}`.toLowerCase();
      return relevantKeys.some(k => text.includes(k));
    });

    if (chartRes.status !== 'fulfilled' || !chartRes.value.ok) {
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', 'Gagal mengambil data candle historis real-time dari Yahoo Finance.');
    }

    const chartJson = await chartRes.value.json();
    const result = chartJson?.chart?.result?.[0];
    const timestamps: number[] = result?.timestamp || [];
    const quoteObj = result?.indicators?.quote?.[0] || {};
    const opens: Array<number | null> = quoteObj.open || [];
    const highs: Array<number | null> = quoteObj.high || [];
    const lows: Array<number | null> = quoteObj.low || [];
    const closes: Array<number | null> = quoteObj.close || [];
    const spotPrice = Number(result?.meta?.regularMarketPrice || 0);

    const fmtDateKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const weekdayFmt = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short' });
    const dayMonthFmt = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short' });
    const fullDateFmt = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const barsByDay = new Map<string, Array<{ t: number; o: number; h: number; l: number; c: number }>>();
    for (let i = 0; i < timestamps.length; i++) {
      const o = opens[i];
      const h = highs[i];
      const l = lows[i];
      const c = closes[i];
      if (o == null || h == null || l == null || c == null) continue;
      if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;

      const tMs = timestamps[i] * 1000;
      const dKey = fmtDateKey.format(new Date(tMs));
      if (!barsByDay.has(dKey)) barsByDay.set(dKey, []);
      barsByDay.get(dKey)!.push({ t: tMs, o, h, l, c });
    }

    const activeDayKeys = Array.from(barsByDay.entries())
      .filter(([, bars]) => bars.length >= 3)
      .map(([k]) => k)
      .sort()
      .slice(-7);

    const todayKeyWib = fmtDateKey.format(new Date());
    const decimals = pairKey.includes('JPY') ? 3 : 5;

    const sevenDaySeries = activeDayKeys.map((dKey, idx) => {
      const bars = barsByDay.get(dKey)!;
      const sampleDate = new Date(bars[bars.length - 1].t);
      const wk = weekdayFmt.format(sampleDate).replace('.', '');
      const dm = dayMonthFmt.format(sampleDate);
      const isToday = dKey === todayKeyWib || idx === activeDayKeys.length - 1;
      const dayShort = isToday ? `Hari Ini (${dm})` : `${wk}, ${dm}`;
      const fullDate = fullDateFmt.format(sampleDate);

      const dayOpen = Number(bars[0].o.toFixed(decimals));
      const dayClose = Number(bars[bars.length - 1].c.toFixed(decimals));
      const dayHigh = Number(Math.max(...bars.map(b => b.h)).toFixed(decimals));
      const dayLow = Number(Math.min(...bars.map(b => b.l)).toFixed(decimals));
      const changePct = dayOpen > 0 ? Number((((dayClose - dayOpen) / dayOpen) * 100).toFixed(2)) : 0;

      let bullPressure = 0;
      let bearPressure = 0;
      let bullBars = 0;
      let bearBars = 0;

      for (const b of bars) {
        const range = Math.max(1e-7, b.h - b.l);
        const closePosInRange = (b.c - b.l) / range;
        const bodyRatio = Math.abs(b.c - b.o) / range;
        if (b.c > b.o) {
          bullBars++;
          bullPressure += closePosInRange + bodyRatio * 0.85;
          bearPressure += (1 - closePosInRange) * 0.6;
        } else if (b.c < b.o) {
          bearBars++;
          bearPressure += 1 - closePosInRange + bodyRatio * 0.85;
          bullPressure += closePosInRange * 0.6;
        } else {
          bullPressure += 0.5;
          bearPressure += 0.5;
        }
      }

      const totalPressure = bullPressure + bearPressure;
      const rawBullPct = totalPressure > 0 ? (bullPressure / totalPressure) * 100 : 50;
      const bullishPct = Number(Math.max(5, Math.min(95, rawBullPct)).toFixed(1));
      const bearishPct = Number((100 - bullishPct).toFixed(1));
      const netSentiment = Number((bullishPct - bearishPct).toFixed(1));
      const biasLabel: 'Bullish' | 'Bearish' | 'Netral' =
        bullishPct >= 52 ? 'Bullish' : bearishPct >= 52 ? 'Bearish' : 'Netral';

      const dayArticles = pairSpecificArticles.filter(a => a.dateKeyWib === dKey);
      const topArticle = dayArticles[0] || null;

      return {
        dayIndex: idx,
        dateKey: dKey,
        dayShort,
        fullDate,
        bullishPct,
        bearishPct,
        netSentiment,
        open: dayOpen,
        high: dayHigh,
        low: dayLow,
        close: dayClose,
        changePct,
        bullBars,
        bearBars,
        totalBars: bars.length,
        biasLabel,
        realHeadline: topArticle ? topArticle.title : null,
        realHeadlineSource: topArticle ? topArticle.source : null,
        realHeadlineTime: topArticle ? topArticle.timeWib : null,
      };
    });

    const payload = {
      pair: pairKey,
      spotPrice: spotPrice > 0 ? Number(spotPrice.toFixed(decimals)) : null,
      dataSource: 'Yahoo Finance Live 1H OHLCV + Investing.com & Yahoo Finance FX RSS',
      sevenDaySeries,
      pairNews: pairSpecificArticles,
      allFxNews: allArticles,
      fetchedAt: new Date(now).toISOString(),
      provenance: buildMarketProvenance({
        source: 'Yahoo Finance 1H + FX RSS',
        upstreamSources: ['query1.finance.yahoo.com', 'feeds.finance.yahoo.com', 'investing.com/rss'],
        fetchedAtMs: now,
        maxFreshAgeSec: 300,
        schemaValid: sevenDaySeries.length > 0,
        crossCheckedCount: sevenDaySeries.length + allArticles.length,
      }),
    };

    pairSentiment7dCache.set(pairKey, { data: payload, ts: now });
    return { ok: true, ...payload, cached: false };
  } catch (err) {
    if (cached) {
      return { ok: true, ...cached.data, stale: true };
    }
    throw err;
  }
}

const MACRO_ANALYST_SYSTEM_INSTRUCTION = `PERAN & MISI:
Kamu adalah Analis Makro & Dampak Pasar Langsung untuk ArahMarket.
TUGAS UTAMA: JANGAN bertele-tele. Langsung berikan ringkasan:
1. Berita / Agendanya apa.
2. Dampak terhadap pair/instrumen yang BERSANGKUTAN apa (Arah: BULLISH, BEARISH, atau NEUTRAL, beserta 1 kalimat alasan langsung).

OUTPUT FORMAT:
Keluarkan strictly JSON valid tanpa pembungkus markdown:
{
  "status": "analyzed",
  "is_economic_data": boolean,
  "headline": string,
  "summary": string,
  "actual": string | null,
  "forecast": string | null,
  "previous": string | null,
  "surprise": "LEBIH BAIK DARI PERKIRAAN" | "LEBIH BURUK DARI PERKIRAAN" | "SESUAI PERKIRAAN" | "BELUM RILIS" | "TIDAK TERSEDIA",
  "primary_currency": string,
  "impacted_pairs": [
    {
      "pair": string,
      "bias": "BULLISH" | "BEARISH" | "NEUTRAL",
      "reason": string
    }
  ]
}`;

export function generateServerMacroAnalysis(ev: any) {
  const title = (ev.title || '').trim();
  const tLower = title.toLowerCase();
  const ccy = (ev.country || 'USD').toUpperCase();
  const act = ev.actual && ev.actual !== '—' ? String(ev.actual).trim() : null;
  const fct = ev.forecast && ev.forecast !== '—' ? String(ev.forecast).trim() : null;
  const prv = ev.previous && ev.previous !== '—' ? String(ev.previous).trim() : null;

  const isData = Boolean((fct && fct !== '—') || (prv && prv !== '—'));
  const parseNum = (v: string | null) => {
    if (!v) return null;
    const num = parseFloat(v.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(num) ? num : null;
  };

  const actN = parseNum(act);
  const fctN = parseNum(fct);

  let surprise:
    | 'LEBIH BAIK DARI PERKIRAAN'
    | 'LEBIH BURUK DARI PERKIRAAN'
    | 'SESUAI PERKIRAAN'
    | 'BELUM RILIS'
    | 'TIDAK TERSEDIA' = 'TIDAK TERSEDIA';

  if (isData) {
    if (actN !== null && fctN !== null) {
      const diff = actN - fctN;
      if (Math.abs(diff) < 0.001) surprise = 'SESUAI PERKIRAAN';
      else if (diff > 0) surprise = 'LEBIH BAIK DARI PERKIRAAN';
      else surprise = 'LEBIH BURUK DARI PERKIRAAN';
    } else if (!act || act === '—') {
      surprise = 'BELUM RILIS';
    }
  }

  const impactedPairs: Array<{ pair: string; bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL'; reason: string }> = [];
  let summary = '';

  if (tLower.includes('oil') || tLower.includes('crude') || tLower.includes('opec') || ccy === 'OIL') {
    const isBull = tLower.includes('gain') || tLower.includes('climb') || tLower.includes('cut') || tLower.includes('surge') || !tLower.includes('fall');
    summary = 'Dinamika pasokan dan harga minyak mentah global mempengaruhi langsung komoditas energi dan mata uang eksportir minyak (CAD).';
    impactedPairs.push({
      pair: 'USOIL',
      bias: isBull ? 'BULLISH' : 'BEARISH',
      reason: isBull ? 'Kenaikan permintaan fisik atau pengetatan kuota produksi mengangkat harga minyak.' : 'Kekhawatiran kelebihan pasokan menekan harga minyak.',
    });
    impactedPairs.push({
      pair: 'USD/CAD',
      bias: isBull ? 'BEARISH' : 'BULLISH',
      reason: isBull ? 'Minyak menguat secara langsung menopang Dolar Kanada (CAD).' : 'Pelemahan minyak menekan nilai tukar CAD.',
    });
    impactedPairs.push({
      pair: 'CAD/JPY',
      bias: isBull ? 'BULLISH' : 'BEARISH',
      reason: isBull ? 'Menguntungkan produsen energi (CAD) terhadap importir energi (JPY).' : 'Pelemahan ekspor energi Kanada.',
    });
  } else if (tLower.includes('cpi') || tLower.includes('ppi') || tLower.includes('inflation') || tLower.includes('inflasi')) {
    const isHotter = surprise === 'LEBIH BAIK DARI PERKIRAAN' || tLower.includes('hot') || tLower.includes('high');
    const isSofter = surprise === 'LEBIH BURUK DARI PERKIRAAN' || tLower.includes('cool') || tLower.includes('soft');
    if (isHotter) {
      summary = `Inflasi AS keluar lebih tinggi dari perkiraan (${act || 'Tinggi'} vs ${fct || 'Konsensus'}), menunda pemangkasan suku bunga The Fed.`;
      impactedPairs.push({ pair: 'USD/JPY', bias: 'BULLISH', reason: 'Yield US naik dan Dolar AS menguat tajam terhadap Yen.' });
      impactedPairs.push({ pair: 'EUR/USD', bias: 'BEARISH', reason: 'Penguatan Dolar AS menekan mata uang Euro.' });
      impactedPairs.push({ pair: 'XAU/USD', bias: 'BEARISH', reason: 'Kenaikan yield obligasi dan USD menekan harga emas nir-bunga.' });
      impactedPairs.push({ pair: 'NAS100', bias: 'BEARISH', reason: 'Suku bunga tinggi bertahan lama menekan valuasi saham teknologi.' });
    } else if (isSofter) {
      summary = `Inflasi AS melandai di bawah perkiraan (${act || 'Melandai'} vs ${fct || 'Konsensus'}), membuka ruang pelonggaran moneter The Fed.`;
      impactedPairs.push({ pair: 'EUR/USD', bias: 'BULLISH', reason: 'Pelemahan Dolar AS memberi dorongan penguatan pada Euro.' });
      impactedPairs.push({ pair: 'USD/JPY', bias: 'BEARISH', reason: 'Penurunan yield US menekan pasangan USD/JPY.' });
      impactedPairs.push({ pair: 'XAU/USD', bias: 'BULLISH', reason: 'Pelemahan yield riil dan USD mengangkat daya tarik emas.' });
      impactedPairs.push({ pair: 'NAS100', bias: 'BULLISH', reason: 'Meredanya kekhawatiran suku bunga menopang saham teknologi.' });
    } else {
      summary = `Data inflasi AS ${act ? `tercatat ${act}` : 'akan rilis'}; arah kebijakan suku bunga The Fed bergantung pada deviasi angka konsensus.`;
      impactedPairs.push({ pair: 'EUR/USD', bias: 'NEUTRAL', reason: 'Menunggu hasil rilis deviasi terhadap konsensus.' });
      impactedPairs.push({ pair: 'XAU/USD', bias: 'NEUTRAL', reason: 'Konsolidasi menjelang kepastian arah yield US.' });
    }
  } else if (tLower.includes('claims') || tLower.includes('payroll') || tLower.includes('unemployment') || tLower.includes('tenaga kerja')) {
    const isClaims = tLower.includes('claims') || tLower.includes('klaim');
    const isGoodForUSD = isClaims ? surprise === 'LEBIH BURUK DARI PERKIRAAN' : surprise === 'LEBIH BAIK DARI PERKIRAAN';
    if (act) {
      summary = `Data tenaga kerja AS dirilis ${act} (Prakiraan: ${fct || '—'}, Sebelumnya: ${prv || '—'}).`;
      impactedPairs.push({
        pair: 'EUR/USD',
        bias: isGoodForUSD ? 'BEARISH' : 'BULLISH',
        reason: isGoodForUSD ? 'Ketenagakerjaan AS yang solid menopang Dolar AS.' : 'Pelemahan data tenaga kerja menekan Dolar AS.',
      });
      impactedPairs.push({
        pair: 'USD/JPY',
        bias: isGoodForUSD ? 'BULLISH' : 'BEARISH',
        reason: isGoodForUSD ? 'Menopang ekspektasi suku bunga US bertahan tinggi.' : 'Memicu penurunan yield Treasury AS.',
      });
      impactedPairs.push({
        pair: 'XAU/USD',
        bias: isGoodForUSD ? 'BEARISH' : 'BULLISH',
        reason: isGoodForUSD ? 'Dolar AS yang menguat menekan harga emas.' : 'Pelemahan Dolar AS mengangkat harga emas.',
      });
    } else {
      summary = `Jadwal rilis ketenagakerjaan AS (Prakiraan: ${fct || '—'}, Sebelumnya: ${prv || '—'}).`;
      impactedPairs.push({ pair: 'EUR/USD', bias: 'NEUTRAL', reason: 'Menunggu rilis angka aktual.' });
      impactedPairs.push({ pair: 'USD/JPY', bias: 'NEUTRAL', reason: 'Menunggu rilis angka aktual.' });
    }
  } else if (ccy === 'CAD') {
    const isBeat = surprise === 'LEBIH BAIK DARI PERKIRAAN';
    summary = `Data ekonomi Kanada (${title}) berdampak langsung pada nilai tukar CAD dan kebijakan Bank of Canada.`;
    impactedPairs.push({
      pair: 'USD/CAD',
      bias: isBeat ? 'BEARISH' : surprise === 'LEBIH BURUK DARI PERKIRAAN' ? 'BULLISH' : 'NEUTRAL',
      reason: isBeat ? 'CAD menguat karena data ekonomi domestik melampaui estimasi.' : 'CAD tertekan karena data di bawah estimasi.',
    });
    impactedPairs.push({
      pair: 'CAD/JPY',
      bias: isBeat ? 'BULLISH' : surprise === 'LEBIH BURUK DARI PERKIRAAN' ? 'BEARISH' : 'NEUTRAL',
      reason: isBeat ? 'Kekuatan data Kanada mendukung penguatan nilai tukar CAD terhadap JPY.' : 'Pelemahan data Kanada menekan pasangan ini.',
    });
  } else if (ccy === 'JPY' || tLower.includes('boj') || tLower.includes('ueda')) {
    const isHawkish = tLower.includes('hike') || tLower.includes('tighten') || tLower.includes('normaliz') || surprise === 'LEBIH BAIK DARI PERKIRAAN';
    summary = 'Pernyataan dan kebijakan Bank of Japan (BOJ) mempengaruhi langsung selisih imbal hasil dan nilai tukar Yen.';
    impactedPairs.push({
      pair: 'USD/JPY',
      bias: isHawkish ? 'BEARISH' : 'BULLISH',
      reason: isHawkish ? 'Sinyal normalisasi suku bunga BOJ memperkuat Yen dan menekan USD/JPY.' : 'Kebijakan moneter longgar BOJ menekan nilai tukar Yen.',
    });
    impactedPairs.push({
      pair: 'EUR/JPY',
      bias: isHawkish ? 'BEARISH' : 'BULLISH',
      reason: isHawkish ? 'Penguatan Yen mendominasi pergerakan pasangan cross JPY.' : 'Yen melemah terhadap mata uang Eropa.',
    });
  } else if (ccy === 'EUR' || tLower.includes('ecb') || tLower.includes('lagarde')) {
    const isBeat = surprise === 'LEBIH BAIK DARI PERKIRAAN';
    summary = 'Perkembangan data dan kebijakan Zona Euro mempengaruhi langsung mata uang Euro dan indeks saham DAX (GER40).';
    impactedPairs.push({
      pair: 'EUR/USD',
      bias: isBeat ? 'BULLISH' : surprise === 'LEBIH BURUK DARI PERKIRAAN' ? 'BEARISH' : 'NEUTRAL',
      reason: isBeat ? 'Data zona Eropa yang kuat menopang nilai tukar Euro.' : 'Euro tertekan oleh data ekonomi di bawah estimasi.',
    });
    impactedPairs.push({
      pair: 'GER40',
      bias: isBeat ? 'BULLISH' : surprise === 'LEBIH BURUK DARI PERKIRAAN' ? 'BEARISH' : 'NEUTRAL',
      reason: isBeat ? 'Kesehatan ekonomi kawasan mendukung performa emiten Jerman.' : 'Perlambatan ekonomi kawasan membebani bursa Jerman.',
    });
  } else if (tLower.includes('treasury') || tLower.includes('yield') || tLower.includes('stocks fall') || tLower.includes('stocks slide')) {
    summary = 'Kenaikan imbal hasil obligasi Treasury AS menekan valuasi saham Wall Street dan menopang nilai tukar Dolar AS.';
    impactedPairs.push({ pair: 'NAS100', bias: 'BEARISH', reason: 'Kenaikan yield obligasi menekan kelipatan valuasi saham teknologi berdurasi panjang.' });
    impactedPairs.push({ pair: 'US500', bias: 'BEARISH', reason: 'Kondisi biaya modal yang meningkat membebani indeks pasar saham luas.' });
    impactedPairs.push({ pair: 'USD/JPY', bias: 'BULLISH', reason: 'Kenaikan yield Treasury AS secara langsung mengangkat pasangan USD/JPY.' });
    impactedPairs.push({ pair: 'XAU/USD', bias: 'BEARISH', reason: 'Tingginya yield obligasi menaikkan opportunity cost memegang emas nir-bunga.' });
  } else {
    summary = `${title} (${ccy}) dievaluasi pelaku pasar untuk memantau pergerakan sentimen dan likuiditas terkini.`;
    impactedPairs.push({
      pair: ccy === 'USD' ? 'EUR/USD' : `${ccy}/USD`,
      bias: 'NEUTRAL',
      reason: 'Menunggu konfirmasi arah reaksi pasar terhadap rilis ini.',
    });
  }

  return {
    status: 'analyzed',
    is_economic_data: isData,
    headline: title,
    summary,
    actual: act,
    forecast: fct,
    previous: prv,
    surprise,
    primary_currency: ccy,
    impacted_pairs: impactedPairs,
  };
}

let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return aiClient;
}

export async function analyzeEventNews(event: any, newsQuery?: string) {
  if (!event || typeof event !== 'object' || !event.title || typeof event.title !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Data agenda ekonomi dengan judul valid diperlukan.');
  }

  const cacheKey = `${event.country || ''}-${event.title}-${event.actual || ''}-${event.date || ''}`;
  const now = Date.now();
  const cached = analysisCache.get(cacheKey);
  if (cached && now - cached.ts < ANALYSIS_CACHE_TTL) {
    return { ok: true, data: cached.data, cached: true };
  }

  if (now < geminiQuotaExhaustedUntil) {
    const fallbackData = generateServerMacroAnalysis(event);
    analysisCache.set(cacheKey, { data: fallbackData, ts: now });
    return { ok: true, data: fallbackData, cached: false, engine: 'institutional-engine' };
  }

  try {
    const ai = getGeminiClient();
    if (ai) {
      const promptInput = `
Agenda / Peristiwa Ekonomi:
- Judul: ${String(event.title).slice(0, 200)}
- Negara / Mata Uang: ${String(event.country || 'USD').slice(0, 12)}
- Waktu: ${String(event.dayDateWib || '')} ${String(event.timeWib || '')} WIB
- Tingkat Dampak: ${String(event.impactLabel || event.impact || 'Tinggi')}
- Aktual: ${String(event.actual || '—')}
- Perkiraan: ${String(event.forecast || '—')}
- Sebelumnya: ${String(event.previous || '—')}

Konteks Berita / Risalah:
${String(newsQuery || 'Agenda ekonomi resmi terjadwal di kalender pasar global.').slice(0, 800)}
`;
      const aiResponse = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptInput,
        config: {
          systemInstruction: MACRO_ANALYST_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
        },
      });
      const responseText = aiResponse.text?.trim();
      if (responseText) {
        try {
          const parsed = JSON.parse(responseText);
          analysisCache.set(cacheKey, { data: parsed, ts: now });
          return { ok: true, data: parsed, cached: false, engine: 'gemini-4-hydrogen' };
        } catch {
          // fallback below
        }
      }
    }
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      geminiQuotaExhaustedUntil = now + 60 * 60 * 1000;
    }
  }

  const fallbackData = generateServerMacroAnalysis(event);
  analysisCache.set(cacheKey, { data: fallbackData, ts: now });
  return { ok: true, data: fallbackData, cached: false, engine: 'institutional-engine' };
}
