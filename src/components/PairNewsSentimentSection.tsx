import React, { useState, useEffect, useMemo } from 'react';
import { apiRequest } from '../services/apiClient';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';

export interface RealSentimentDayPoint {
  dayIndex: number;
  dateKey: string;
  dayShort: string;
  fullDate: string;
  bullishPct: number;
  bearishPct: number;
  netSentiment: number;
  open: number;
  high: number;
  low: number;
  close: number;
  changePct: number;
  bullBars: number;
  bearBars: number;
  totalBars: number;
  biasLabel: 'Bullish' | 'Bearish' | 'Netral';
  realHeadline: string | null;
  realHeadlineSource: string | null;
  realHeadlineTime: string | null;
}

interface PairNewsSentimentSectionProps {
  allPairs: Array<any>;
  selectedPairObj: any;
  activeHorizonsLabel: string;
  isDark: boolean;
  csLiveData: Array<{ key: string; values: [number, number][] }> | null;
  pairNewsList: any[];
  pairNewsLoading: boolean;
  marketNews: { feature: any; items: any[] } | null;
  newsLoading: boolean;
  calendarEvents: any[];
  calendarLoading: boolean;
  onSelectPair: (pair: string) => void;
  onInspectImpact: (eventOrNewsItem: any) => void;
}

function classifyLiveTelegramHeadline(
  text: string,
  baseCcy: string,
  quoteCcy: string
): {
  direction: 'bullish' | 'bearish' | 'neutral';
  targetCcy: string;
  rationale: string;
  isRelevant: boolean;
} {
  const lower = (text || '').toLowerCase();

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

  const mentionsBase = baseKeys.some(k => lower.includes(k));
  const mentionsQuote = quoteKeys.some(k => lower.includes(k));
  const isRelevant = mentionsBase || mentionsQuote;

  const posWords = [
    'surge', 'soar', 'jump', 'beat', 'strong', 'hawkish', 'hike', 'gain', 'rise',
    'higher', 'optimism', 'growth', 'accelerates', 'exceeds', 'upbeat', 'rally', 'advances'
  ];
  const negWords = [
    'fall', 'drop', 'slump', 'miss', 'weak', 'dovish', 'cut', 'decline', 'lower',
    'slowdown', 'recession', 'contraction', 'deficit', 'pressure', 'tumbles', 'slip', 'ease', 'retreat'
  ];

  let posHits = 0;
  let negHits = 0;
  for (const w of posWords) {
    if (lower.includes(w)) posHits++;
  }
  for (const w of negWords) {
    if (lower.includes(w)) negHits++;
  }

  const rawTone = posHits - negHits;
  const targetCcy = mentionsBase && !mentionsQuote ? baseCcy : mentionsQuote && !mentionsBase ? quoteCcy : baseCcy;

  if (rawTone !== 0 && isRelevant) {
    const isCcyBullish = rawTone > 0;
    const isPairBullish = targetCcy === baseCcy ? isCcyBullish : !isCcyBullish;
    return {
      direction: isPairBullish ? 'bullish' : 'bearish',
      targetCcy,
      rationale: isPairBullish
        ? `Rilis berita ini mendukung sentimen positif pada ${baseCcy} terhadap ${quoteCcy}.`
        : `Rilis berita ini memberikan tekanan pada ${baseCcy} atau menopang ${quoteCcy}.`,
      isRelevant,
    };
  }

  return {
    direction: 'neutral',
    targetCcy: isRelevant ? targetCcy : `${baseCcy}/${quoteCcy}`,
    rationale: 'Headline berita pasar real-time terverifikasi.',
    isRelevant,
  };
}

export const PairNewsSentimentSection: React.FC<PairNewsSentimentSectionProps> = ({
  allPairs,
  selectedPairObj,
  activeHorizonsLabel,
  isDark,
  pairNewsList,
  pairNewsLoading,
  marketNews,
  newsLoading,
  calendarEvents,
  calendarLoading,
  onSelectPair,
  onInspectImpact,
}) => {
  const [chartMode, setChartMode] = useState<'area' | 'bar'>('area');
  const [newsTab, setNewsTab] = useState<'pair' | 'all' | 'calendar'>('pair');
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(6);

  const [sevenDayData, setSevenDayData] = useState<RealSentimentDayPoint[]>([]);
  const [rssPairNews, setRssPairNews] = useState<any[]>([]);
  const [rssAllNews, setRssAllNews] = useState<any[]>([]);
  const [liveSpotPrice, setLiveSpotPrice] = useState<number | null>(null);
  const [loading7d, setLoading7d] = useState<boolean>(true);
  const [error7d, setError7d] = useState<string | null>(null);

  const pairKey = selectedPairObj?.pair || 'EUR/USD';
  const [baseCcy, quoteCcy] = useMemo(() => {
    const parts = pairKey.split('/');
    return [parts[0] || 'EUR', parts[1] || 'USD'];
  }, [pairKey]);

  const priceDecimals = pairKey.includes('JPY') ? 3 : 5;

  const fmt = (n: number, d = 1) =>
    n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (n: number, d = 1) => (n > 0 ? '+' : '') + fmt(n, d);

  // Fetch 100% REAL 7-day 1H OHLCV sentiment + real RSS news from server
  useEffect(() => {
    let isCancelled = false;
    setLoading7d(true);
    setError7d(null);

    const fetchReal7d = async (showLoading = false) => {
      if (showLoading) setLoading7d(true);
      try {
        const data = await apiRequest<any>(`/api/pair-sentiment-7d?pair=${encodeURIComponent(pairKey)}`, {
          attachAuth: false,
        });
        if (isCancelled) return;

        if (data?.ok && Array.isArray(data.sevenDaySeries)) {
          setSevenDayData(data.sevenDaySeries);
          setRssPairNews(Array.isArray(data.pairNews) ? data.pairNews : []);
          setRssAllNews(Array.isArray(data.allFxNews) ? data.allFxNews : []);
          setLiveSpotPrice(typeof data.spotPrice === 'number' ? data.spotPrice : null);
          setSelectedDayIdx(Math.max(0, data.sevenDaySeries.length - 1));
          setError7d(null);
        } else {
          setError7d('Data historis 7 hari belum tersedia dari server.');
        }
      } catch (err: any) {
        if (!isCancelled) {
          setError7d(err?.message || 'Gagal menghubungi endpoint data pasar.');
        }
      } finally {
        if (!isCancelled) {
          setLoading7d(false);
        }
      }
    };

    fetchReal7d(true);
    const interval = setInterval(() => fetchReal7d(false), 60000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [pairKey]);

  // Combine 100% REAL news from Yahoo Finance RSS, Investing.com Forex RSS, and Telegram (SM News 24h / FinancialJuice)
  // ZERO fake or synthesized news items!
  const combinedRealNews = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      facts: string;
      timeWib: string;
      dateWib: string;
      source: string;
      link?: string;
      category: string;
      direction: 'bullish' | 'bearish' | 'neutral';
      targetCcy: string;
      isPairRelevant: boolean;
      rawItem: any;
    }> = [];
    const seen = new Set<string>();

    const cleanStr = (s: string) =>
      (s || '')
        .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();

    const pushUnique = (item: {
      id: string;
      title: string;
      facts: string;
      timeWib: string;
      dateWib: string;
      source: string;
      link?: string;
      category: string;
      direction: 'bullish' | 'bearish' | 'neutral';
      targetCcy: string;
      isPairRelevant: boolean;
      rawItem: any;
    }) => {
      const cleanedTitle = cleanStr(item.title);
      const cleanedFacts = cleanStr(item.facts);
      const key = cleanedTitle.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 65);
      if (!key || seen.has(key)) return;
      seen.add(key);
      list.push({
        ...item,
        title: cleanedTitle,
        facts: cleanedFacts,
        id: `news-${list.length + 1}-${key.slice(0, 24)}`,
      });
    };

    // 1. Real RSS Pair-Specific News (Yahoo Finance & Investing.com)
    for (const a of rssPairNews) {
      pushUnique({
        id: a.id,
        title: a.title,
        facts: a.summary || a.rationale,
        timeWib: a.timeWib || 'Terbaru',
        dateWib: a.dateWib || '',
        source: a.source || 'FX Wire',
        link: a.link || undefined,
        category: a.category || `${a.source} · ${a.targetCcy}`,
        direction: a.direction || 'neutral',
        targetCcy: a.targetCcy || baseCcy,
        isPairRelevant: true,
        rawItem: {
          id: a.id,
          title: a.title,
          category: a.targetCcy || baseCcy,
          timeWib: `${a.dateWib ? a.dateWib + ' · ' : ''}${a.timeWib}`,
          assets: [baseCcy, quoteCcy, pairKey],
        },
      });
    }

    // 2. Real Telegram News (SM News 24h / FinancialJuice)
    const tgPool = [
      ...(pairNewsList || []),
      ...(marketNews?.feature ? [marketNews.feature] : []),
      ...(marketNews?.items || []),
    ];
    for (let i = 0; i < tgPool.length; i++) {
      const it = tgPool[i];
      if (!it || !it.title) continue;
      const cls = classifyLiveTelegramHeadline(
        `${it.title} ${it.facts || ''} ${it.category || ''}`,
        baseCcy,
        quoteCcy
      );
      pushUnique({
        id: it.id || `tg-news-${i}`,
        title: it.title,
        facts: it.facts || cls.rationale,
        timeWib: it.timeWib || 'Baru saja',
        dateWib: it.dateWib || '',
        source: 'SM News 24h / FinancialJuice',
        category: it.category || `LIVE WIRE · ${cls.targetCcy}`,
        direction: cls.direction,
        targetCcy: cls.targetCcy,
        isPairRelevant: cls.isRelevant,
        rawItem: it,
      });
    }

    // 3. Real General FX RSS News (Yahoo Finance & Investing.com)
    for (const a of rssAllNews) {
      pushUnique({
        id: a.id,
        title: a.title,
        facts: a.summary || a.rationale,
        timeWib: a.timeWib || 'Terbaru',
        dateWib: a.dateWib || '',
        source: a.source || 'Investing.com',
        link: a.link || undefined,
        category: a.category || `${a.source} · FX`,
        direction: a.direction || 'neutral',
        targetCcy: a.targetCcy || baseCcy,
        isPairRelevant: false,
        rawItem: {
          id: a.id,
          title: a.title,
          category: a.targetCcy || baseCcy,
          timeWib: `${a.dateWib ? a.dateWib + ' · ' : ''}${a.timeWib}`,
          assets: [pairKey],
        },
      });
    }

    return list;
  }, [rssPairNews, rssAllNews, pairNewsList, marketNews, baseCcy, quoteCcy, pairKey]);

  const pairRelevantNewsList = useMemo(
    () => combinedRealNews.filter(n => n.isPairRelevant),
    [combinedRealNews]
  );

  // Filter real economic calendar events for Base or Quote currency
  const pairCalendarEvents = useMemo(() => {
    return (calendarEvents || []).filter(ev => {
      const c = String(ev.country || '').toUpperCase();
      return c === baseCcy || c === quoteCcy;
    });
  }, [calendarEvents, baseCcy, quoteCcy]);

  // Compute summary metrics strictly from real 7-day candle series
  const sentimentMetrics = useMemo(() => {
    if (!sevenDayData || sevenDayData.length === 0) {
      return null;
    }
    const todayPt = sevenDayData[sevenDayData.length - 1];
    const firstPt = sevenDayData[0];
    const avgBullish =
      sevenDayData.reduce((acc, p) => acc + p.bullishPct, 0) / sevenDayData.length;
    const avgBearish = 100 - avgBullish;
    const sevenDayDelta = todayPt.bullishPct - firstPt.bullishPct;
    const bullishDaysCount = sevenDayData.filter(p => p.bullishPct >= 52).length;
    const bearishDaysCount = sevenDayData.filter(p => p.bearishPct >= 52).length;
    const totalHourlyBars = sevenDayData.reduce((acc, p) => acc + p.totalBars, 0);

    return {
      todayBullish: todayPt.bullishPct,
      todayBearish: todayPt.bearishPct,
      todayNet: todayPt.netSentiment,
      todayBias: todayPt.biasLabel,
      todayClose: todayPt.close,
      todayChangePct: todayPt.changePct,
      avgBullish: Number(avgBullish.toFixed(1)),
      avgBearish: Number(avgBearish.toFixed(1)),
      sevenDayDelta: Number(sevenDayDelta.toFixed(1)),
      bullishDaysCount,
      bearishDaysCount,
      totalHourlyBars,
    };
  }, [sevenDayData]);

  const activeDayPoint =
    sevenDayData[selectedDayIdx] || sevenDayData[sevenDayData.length - 1] || null;

  const displayedNews = useMemo(() => {
    if (newsTab === 'pair') {
      return pairRelevantNewsList;
    }
    return combinedRealNews;
  }, [pairRelevantNewsList, combinedRealNews, newsTab]);

  // Theme-aware chart palette
  const gridStroke = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';
  const axisColor = isDark ? '#9fb2a7' : '#5e7167';
  const bullColor = isDark ? '#34d399' : '#15803d';
  const bearColor = isDark ? '#f87171' : '#cf4958';
  const netLineColor = isDark ? '#fbbf24' : '#0f766e';

  const renderCustomTooltip = ({ active, payload }: any) => {
    if (!active || !payload || !payload.length) return null;
    const pt: RealSentimentDayPoint = payload[0].payload;
    if (!pt) return null;

    return (
      <div
        style={{
          background: isDark ? '#14211b' : '#ffffff',
          border: `1px solid ${isDark ? '#2a3f34' : '#d5e0da'}`,
          borderRadius: '12px',
          padding: '12px 14px',
          boxShadow: '0 12px 28px rgba(0, 0, 0, 0.18)',
          minWidth: '255px',
          maxWidth: '320px',
          color: isDark ? '#ecf3ef' : '#162820',
          fontSize: '12px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: `1px solid ${isDark ? '#25382e' : '#e6eee9'}`,
            paddingBottom: '6px',
            marginBottom: '8px',
            gap: '8px',
          }}
        >
          <strong style={{ fontSize: '12.5px' }}>{pt.fullDate}</strong>
          <span
            style={{
              fontSize: '11px',
              fontWeight: 700,
              color:
                pt.biasLabel === 'Bullish'
                  ? bullColor
                  : pt.biasLabel === 'Bearish'
                  ? bearColor
                  : axisColor,
            }}
          >
            {pt.biasLabel === 'Bullish'
              ? '▲ Dominan Bullish'
              : pt.biasLabel === 'Bearish'
              ? '▼ Dominan Bearish'
              : '— Seimbang'}
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontVariantNumeric: 'tabular-nums' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '2px', background: bullColor }} />
              <span>Tekanan Beli (Bullish)</span>
            </span>
            <strong style={{ color: bullColor, fontFamily: 'monospace', fontSize: '13px' }}>
              {fmt(pt.bullishPct, 1)}% ({pt.bullBars} bar H1)
            </strong>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '2px', background: bearColor }} />
              <span>Tekanan Jual (Bearish)</span>
            </span>
            <strong style={{ color: bearColor, fontFamily: 'monospace', fontSize: '13px' }}>
              {fmt(pt.bearishPct, 1)}% ({pt.bearBars} bar H1)
            </strong>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: '4px',
              borderTop: `1px dashed ${isDark ? '#25382e' : '#e6eee9'}`,
              marginTop: '2px',
            }}
          >
            <span style={{ color: axisColor }}>OHLC Harian ({pairKey})</span>
            <strong
              style={{
                color: pt.changePct >= 0 ? bullColor : bearColor,
                fontFamily: 'monospace',
              }}
            >
              {fmt(pt.close, priceDecimals)} ({signed(pt.changePct, 2)}%)
            </strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: axisColor }}>
            <span>O: {fmt(pt.open, priceDecimals)}</span>
            <span>H: {fmt(pt.high, priceDecimals)}</span>
            <span>L: {fmt(pt.low, priceDecimals)}</span>
          </div>
        </div>

        {pt.realHeadline && (
          <div
            style={{
              marginTop: '8px',
              paddingTop: '7px',
              borderTop: `1px solid ${isDark ? '#25382e' : '#e6eee9'}`,
              fontSize: '11px',
              color: axisColor,
              lineHeight: 1.4,
            }}
          >
            <strong style={{ color: isDark ? '#d5e4dc' : '#2b4238' }}>
              Berita ({pt.realHeadlineSource}):
            </strong>{' '}
            {pt.realHeadline}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      id="newsSentimentSection"
      className="panel news-sentiment-section"
      aria-label={`Berita Makro dan Visualisasi Sentimen 7 Hari Real-Time untuk ${pairKey}`}
    >
      {/* Section Header */}
      <div className="ns-head">
        <div>
          <span className="eyebrow">Analisis Sentimen &amp; Berita Pasar</span>
          <div className="ns-title-row">
            <h2>Sentimen 7 Hari &amp; Berita — {pairKey}</h2>
            <span className="ns-sub-meta">
              {liveSpotPrice
                ? `Spot: ${fmt(liveSpotPrice, priceDecimals)} · `
                : ''}
              {baseCcy} (#{selectedPairObj?.rankA || '—'}) vs {quoteCcy} (#{selectedPairObj?.rankB || '—'}) · {activeHorizonsLabel}
            </span>
          </div>
        </div>

        {/* Pair Selector & Chart View Controls */}
        <div className="ns-controls">
          <div className="ns-pair-picker">
            <label htmlFor="nsPairSelect" className="small muted">
              Pasangan Forex:
            </label>
            <select
              id="nsPairSelect"
              value={pairKey}
              onChange={e => onSelectPair(e.target.value)}
              aria-label="Pilih pasangan mata uang untuk analisis berita dan sentimen 7 hari"
            >
              {allPairs.map(p => (
                <option key={p.pair} value={p.pair}>
                  {p.pair} ({p.value > 0 ? `+${p.value}%` : `${p.value}%`})
                </option>
              ))}
            </select>
          </div>

          <div className="ns-mode-tabs" role="group" aria-label="Mode grafik sentimen">
            <button
              type="button"
              className={chartMode === 'area' ? 'active' : ''}
              onClick={() => setChartMode('area')}
            >
              Area Trend 7H
            </button>
            <button
              type="button"
              className={chartMode === 'bar' ? 'active' : ''}
              onClick={() => setChartMode('bar')}
            >
              Distribusi Bar
            </button>
          </div>
        </div>
      </div>

      {/* 4 KPI Summary Metrics Strip (100% Real Data) */}
      {sentimentMetrics && (
        <div className="ns-kpi-grid">
          <div className="ns-kpi-card">
            <span className="ns-kpi-label">Sentimen Candle Hari Ini ({pairKey})</span>
            <div className="ns-kpi-main">
              <strong className={sentimentMetrics.todayBullish >= 50 ? 'green' : 'red'}>
                {sentimentMetrics.todayBullish >= 50
                  ? `${fmt(sentimentMetrics.todayBullish, 1)}% Bullish`
                  : `${fmt(sentimentMetrics.todayBearish, 1)}% Bearish`}
              </strong>
              <span className="mono ns-kpi-badge">
                Net {signed(sentimentMetrics.todayNet, 1)}%
              </span>
            </div>
            <div className="ns-dual-meter" aria-hidden="true">
              <span
                className="ns-meter-bull"
                style={{ width: `${sentimentMetrics.todayBullish}%` }}
              />
              <span
                className="ns-meter-bear"
                style={{ width: `${sentimentMetrics.todayBearish}%` }}
              />
            </div>
            <small className="ns-kpi-sub">
              Harga Close: {fmt(sentimentMetrics.todayClose, priceDecimals)} ({signed(sentimentMetrics.todayChangePct, 2)}%)
            </small>
          </div>

          <div className="ns-kpi-card">
            <span className="ns-kpi-label">Rata-Rata Tekanan 7 Hari</span>
            <div className="ns-kpi-main">
              <strong className={sentimentMetrics.avgBullish >= 50 ? 'green' : 'red'}>
                {fmt(sentimentMetrics.avgBullish, 1)}% Bull
              </strong>
              <span className="mono ns-kpi-badge">
                vs {fmt(sentimentMetrics.avgBearish, 1)}% Bear
              </span>
            </div>
            <small className="ns-kpi-sub">
              Dari {sentimentMetrics.totalHourlyBars} candle H1 aktual ({sentimentMetrics.bullishDaysCount} hari Bull · {sentimentMetrics.bearishDaysCount} hari Bear)
            </small>
          </div>

          <div className="ns-kpi-card">
            <span className="ns-kpi-label">Perubahan Sentimen 7 Hari (Delta)</span>
            <div className="ns-kpi-main">
              <strong className={sentimentMetrics.sevenDayDelta >= 0 ? 'green' : 'red'}>
                {signed(sentimentMetrics.sevenDayDelta, 1)}%
              </strong>
              <span className="ns-kpi-badge">
                {sentimentMetrics.sevenDayDelta > 2
                  ? '▲ Menguat'
                  : sentimentMetrics.sevenDayDelta < -2
                  ? '▼ Melemah'
                  : '— Stabil'}
              </span>
            </div>
            <small className="ns-kpi-sub">
              Selisih tekanan beli hari ini dibanding {sevenDayData[0]?.dayShort || '7 hari lalu'}
            </small>
          </div>

          <div className="ns-kpi-card">
            <span className="ns-kpi-label">Berita &amp; Agenda Real-Time ({baseCcy}/{quoteCcy})</span>
            <div className="ns-kpi-main">
              <strong>{pairRelevantNewsList.length} Berita Pair</strong>
              <span className="mono ns-kpi-badge">
                {pairCalendarEvents.length} Agenda
              </span>
            </div>
            <small className="ns-kpi-sub">
              Total {combinedRealNews.length} berita FX terverifikasi dari RSS &amp; Live Wire
            </small>
          </div>
        </div>
      )}

      {/* Main 2-Column Layout */}
      <div className="ns-main-grid">
        {/* LEFT COLUMN: RECHARTS 7-DAY REAL OHLCV SENTIMENT VISUALIZATION */}
        <div className="ns-chart-card">
          <div className="ns-card-head">
            <div>
              <h3>Grafik Tren Sentimen 7 Hari: Bullish vs Bearish ({pairKey})</h3>
              <span className="small muted">
                Dihitung dari distribusi tekanan beli vs jual pada candle 1-Jam (H1) aktual di pasar
              </span>
            </div>
            <div className="ns-chart-legend">
              <span className="ns-legend-item">
                <i style={{ background: bullColor }} /> Bullish % ({baseCcy} ↑)
              </span>
              <span className="ns-legend-item">
                <i style={{ background: bearColor }} /> Bearish % ({quoteCcy} ↑)
              </span>
              {chartMode === 'bar' && (
                <span className="ns-legend-item">
                  <i style={{ background: netLineColor }} /> Garis Tren Bullish
                </span>
              )}
            </div>
          </div>

          {/* Recharts Canvas Container */}
          <div className="ns-recharts-wrap" style={{ width: '100%', height: 300 }}>
            {loading7d && sevenDayData.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--muted)',
                  fontSize: '13px',
                }}
              >
                Mengambil data historis 7 hari real-time untuk {pairKey}…
              </div>
            ) : error7d && sevenDayData.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--red)',
                  fontSize: '13px',
                }}
              >
                {error7d}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'area' ? (
                  <AreaChart
                    data={sevenDayData}
                    margin={{ top: 14, right: 16, left: -12, bottom: 4 }}
                    onClick={(state: any) => {
                      if (state && typeof state.activeTooltipIndex === 'number') {
                        setSelectedDayIdx(state.activeTooltipIndex);
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="nsBullGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={bullColor} stopOpacity={0.38} />
                        <stop offset="95%" stopColor={bullColor} stopOpacity={0.03} />
                      </linearGradient>
                      <linearGradient id="nsBearGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={bearColor} stopOpacity={0.34} />
                        <stop offset="95%" stopColor={bearColor} stopOpacity={0.03} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="dayShort"
                      stroke={axisColor}
                      tick={{ fill: axisColor, fontSize: 11.5, fontWeight: 600 }}
                      tickLine={false}
                      axisLine={{ stroke: gridStroke }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickFormatter={v => `${v}%`}
                      stroke={axisColor}
                      tick={{ fill: axisColor, fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={renderCustomTooltip} />
                    <ReferenceLine
                      y={50}
                      stroke={axisColor}
                      strokeDasharray="4 4"
                      strokeOpacity={0.65}
                      label={{
                        value: '50% Equilibrium',
                        position: 'insideTopRight',
                        fill: axisColor,
                        fontSize: 10.5,
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="bullishPct"
                      name="Bullish %"
                      stroke={bullColor}
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#nsBullGrad)"
                      activeDot={{ r: 5, strokeWidth: 2, stroke: isDark ? '#14211b' : '#ffffff' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="bearishPct"
                      name="Bearish %"
                      stroke={bearColor}
                      strokeWidth={2.2}
                      fillOpacity={1}
                      fill="url(#nsBearGrad)"
                      activeDot={{ r: 5, strokeWidth: 2, stroke: isDark ? '#14211b' : '#ffffff' }}
                    />
                  </AreaChart>
                ) : (
                  <ComposedChart
                    data={sevenDayData}
                    margin={{ top: 14, right: 16, left: -12, bottom: 4 }}
                    onClick={(state: any) => {
                      if (state && typeof state.activeTooltipIndex === 'number') {
                        setSelectedDayIdx(state.activeTooltipIndex);
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="dayShort"
                      stroke={axisColor}
                      tick={{ fill: axisColor, fontSize: 11.5, fontWeight: 600 }}
                      tickLine={false}
                      axisLine={{ stroke: gridStroke }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickFormatter={v => `${v}%`}
                      stroke={axisColor}
                      tick={{ fill: axisColor, fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={renderCustomTooltip} />
                    <ReferenceLine y={50} stroke={axisColor} strokeDasharray="4 4" strokeOpacity={0.65} />
                    <Bar
                      dataKey="bullishPct"
                      name="Bullish %"
                      fill={bullColor}
                      radius={[5, 5, 0, 0]}
                      barSize={18}
                    />
                    <Bar
                      dataKey="bearishPct"
                      name="Bearish %"
                      fill={bearColor}
                      radius={[5, 5, 0, 0]}
                      barSize={18}
                    />
                    <Line
                      type="monotone"
                      dataKey="bullishPct"
                      name="Garis Tren Bullish"
                      stroke={netLineColor}
                      strokeWidth={2}
                      dot={{ r: 3.5, fill: netLineColor }}
                    />
                  </ComposedChart>
                )}
              </ResponsiveContainer>
            )}
          </div>

          {/* 7-Day Interactive Day Strip */}
          {sevenDayData.length > 0 && (
            <div className="ns-day-strip" role="region" aria-label="Rincian sentimen harian 7 hari terakhir">
              {sevenDayData.map((pt, idx) => {
                const isSelected = idx === selectedDayIdx;
                const isBull = pt.bullishPct >= 50;
                return (
                  <button
                    key={pt.dateKey}
                    type="button"
                    className={`ns-day-chip ${isSelected ? 'active' : ''}`}
                    onClick={() => setSelectedDayIdx(idx)}
                    title={`${pt.fullDate}: Bullish ${fmt(pt.bullishPct, 1)}% vs Bearish ${fmt(pt.bearishPct, 1)}% (Close: ${fmt(pt.close, priceDecimals)})`}
                  >
                    <span className="ns-day-name">
                      {idx === sevenDayData.length - 1 ? 'Hari Ini' : pt.dayShort.split(',')[0]}
                    </span>
                    <strong className={`mono ${isBull ? 'green' : 'red'}`}>
                      {isBull ? `${fmt(pt.bullishPct, 0)}%▲` : `${fmt(pt.bearishPct, 0)}%▼`}
                    </strong>
                    <span className="ns-day-mini-bar">
                      <i
                        style={{
                          width: `${pt.bullishPct}%`,
                          background: bullColor,
                        }}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Selected Day Real Market Data Spotlight Box */}
          {activeDayPoint && (
            <div className="ns-day-spotlight">
              <div className="ns-spotlight-top">
                <div>
                  <span className="ns-spotlight-date">
                    {activeDayPoint.fullDate} · {activeDayPoint.totalBars} Candle H1
                  </span>
                  <strong className="mono">
                    Open {fmt(activeDayPoint.open, priceDecimals)} · High {fmt(
                      activeDayPoint.high,
                      priceDecimals
                    )} · Low {fmt(activeDayPoint.low, priceDecimals)} · Close {fmt(
                      activeDayPoint.close,
                      priceDecimals
                    )} ({signed(activeDayPoint.changePct, 2)}%)
                  </strong>
                </div>
                <div className="ns-spotlight-scores mono">
                  <span className="green">
                    Bull {fmt(activeDayPoint.bullishPct, 1)}% ({activeDayPoint.bullBars}H)
                  </span>
                  <span>·</span>
                  <span className="red">
                    Bear {fmt(activeDayPoint.bearishPct, 1)}% ({activeDayPoint.bearBars}H)
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: REAL NEWS FEED & ECONOMIC CALENDAR */}
        <div className="ns-feed-card">
          <div className="ns-feed-head">
            <div>
              <h3>Berita Pasar &amp; Kalender ({pairKey})</h3>
              <span className="small muted">
                Berita pasangan mata uang &amp; rilis data ekonomi terkait
              </span>
            </div>

            <div className="ns-feed-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={newsTab === 'pair'}
                className={newsTab === 'pair' ? 'active' : ''}
                onClick={() => setNewsTab('pair')}
              >
                Fokus {pairKey} ({pairRelevantNewsList.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={newsTab === 'all'}
                className={newsTab === 'all' ? 'active' : ''}
                onClick={() => setNewsTab('all')}
              >
                Semua FX ({combinedRealNews.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={newsTab === 'calendar'}
                className={newsTab === 'calendar' ? 'active' : ''}
                onClick={() => setNewsTab('calendar')}
              >
                Agenda ({pairCalendarEvents.length})
              </button>
            </div>
          </div>

          {/* Tab Content: Real News List or Economic Calendar */}
          {newsTab !== 'calendar' ? (
            <div className="ns-news-list">
              {loading7d && pairNewsLoading && newsLoading && displayedNews.length === 0 ? (
                <div className="ns-empty-state">
                  Mengambil berita real-time untuk {pairKey}…
                </div>
              ) : displayedNews.length === 0 ? (
                <div className="ns-empty-state">
                  Belum ada berita spesifik yang menyebut {baseCcy} atau {quoteCcy} pada feed saat ini.
                  {combinedRealNews.length > 0 && newsTab === 'pair' && (
                    <div style={{ marginTop: '10px' }}>
                      <button
                        type="button"
                        className="ns-inspect-btn"
                        onClick={() => setNewsTab('all')}
                      >
                        Lihat {combinedRealNews.length} Berita Forex Global →
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                displayedNews.map((item, idx) => {
                  const isBull = item.direction === 'bullish';
                  const isBear = item.direction === 'bearish';
                  return (
                    <article key={`${item.id}-${idx}`} className="ns-news-item">
                      <div className="ns-news-meta">
                        <span className="ns-news-cat">{item.source}</span>
                        <span aria-hidden="true">·</span>
                        <span className="mono">
                          {item.dateWib ? `${item.dateWib}, ` : ''}
                          {item.timeWib}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`ns-sentiment-tag ${
                            isBull ? 'bull' : isBear ? 'bear' : 'neutral'
                          }`}
                        >
                          {isBull
                            ? `▲ Bullish ${pairKey}`
                            : isBear
                            ? `▼ Bearish ${pairKey}`
                            : `— Konteks Makro`}
                        </span>
                      </div>

                      <h4 className="ns-news-title">{item.title}</h4>
                      {item.facts &&
                        item.facts !== item.title &&
                        !item.facts.startsWith('Rilis berita ini') &&
                        !item.facts.startsWith('Sentimen berita') &&
                        !item.facts.startsWith('Berita memberikan') &&
                        !item.facts.startsWith('Headline berita') && (
                          <p className="ns-news-rationale">{item.facts}</p>
                        )}

                      <div className="ns-news-foot">
                        <span className="small muted">
                          Fokus: <strong>{item.targetCcy}</strong>
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {item.link && (
                            <a
                              href={item.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ns-inspect-btn"
                              style={{ textDecoration: 'none' }}
                            >
                              Sumber Asli ↗
                            </a>
                          )}
                          <button
                            type="button"
                            className="ns-inspect-btn"
                            onClick={() => onInspectImpact(item.rawItem)}
                          >
                            Analisis Dampak →
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          ) : (
            <div className="ns-news-list">
              {calendarLoading ? (
                <div className="ns-empty-state">
                  Memuat jadwal kalender ekonomi {baseCcy} &amp; {quoteCcy}…
                </div>
              ) : pairCalendarEvents.length === 0 ? (
                <div className="ns-empty-state">
                  Tidak ada rilis agenda ekonomi berdampak tinggi/sedang untuk {baseCcy} atau {quoteCcy} pada filter hari yang dipilih.
                </div>
              ) : (
                pairCalendarEvents.map((ev, i) => {
                  const ccy = String(ev.country || '').toUpperCase();
                  const isHigh = ev.impact === 'high';
                  return (
                    <article key={ev.id || `${ccy}-${i}`} className="ns-news-item">
                      <div className="ns-news-meta">
                        <strong style={{ color: 'var(--ink)' }}>{ccy}</strong>
                        <span aria-hidden="true">·</span>
                        <span className="mono">
                          {ev.dayDateWib ? `${ev.dayDateWib}, ` : ''}
                          {ev.timeWib} WIB
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={`ns-sentiment-tag ${isHigh ? 'bear' : 'neutral'}`}>
                          {isHigh ? 'Dampak Tinggi' : 'Dampak Sedang'}
                        </span>
                      </div>

                      <h4 className="ns-news-title">{ev.title}</h4>

                      <div className="ns-cal-metrics mono">
                        <span>
                          Actual: <strong>{ev.actual || '—'}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Forecast: <strong>{ev.forecast || '—'}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Prev: <strong>{ev.previous || '—'}</strong>
                        </span>
                      </div>

                      <div className="ns-news-foot">
                        <span className="small muted">
                          {ev.isReleased ? 'Hasil rilis resmi tersedia' : 'Terjadwal di ForexFactory'}
                        </span>
                        <button
                          type="button"
                          className="ns-inspect-btn"
                          onClick={() => onInspectImpact(ev)}
                        >
                          Lihat Dampak →
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
