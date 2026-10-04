import React, { useState, useEffect, useMemo, useRef } from 'react';
import { FlowSnapshot, StreakRecord } from './types/forex';
import {
  fetchFlowMonitorLatest,
  fetchFlowMonitorHistory,
  fetchFlowMonitorStreaks,
  testWorkerConnection,
  ASSET_METAS,
} from './services/flowMonitorEngine';
import { TradingViewChart } from './components/TradingViewChart';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  auth,
  loginWithGoogle,
  logoutUser,
  getUserSettings,
} from './services/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';

interface CurrencyDef {
  code: string;
  name: string;
  score: number;
  color: string;
}

const DEFAULT_CURRENCIES: CurrencyDef[] = [
  { code: 'USD', name: 'US Dollar', score: 0, color: '#ff9900' },
  { code: 'EUR', name: 'Euro', score: 0, color: '#ff0000' },
  { code: 'JPY', name: 'Japanese Yen', score: 0, color: '#00ccff' },
  { code: 'GBP', name: 'British Pound', score: 0, color: '#00cc00' },
  { code: 'AUD', name: 'Australian Dollar', score: 0, color: '#0033ff' },
  { code: 'CHF', name: 'Swiss Franc', score: 0, color: '#996600' },
  { code: 'CAD', name: 'Canadian Dollar', score: 0, color: '#9900ff' },
  { code: 'NZD', name: 'New Zealand Dollar', score: 0, color: '#ff33cc' },
];

const HORIZONS: Record<string, string[]> = {
  scalp: ['5M', '10M', '15M'],
  intra: ['1H', '2H', '3H'],
  swing: ['4H', '6H', '8H'],
};

const HORIZON_TITLES: Record<string, string> = {
  scalp: 'Scalping',
  intra: 'Intraday',
  swing: 'Swing',
};

const DEFAULT_EXTRAS: Record<string, Array<{ pair: string; name: string; value: number }>> = {
  Komoditas: [
    { pair: 'XAU/USD', name: 'Gold Spot (XAU/USD)', value: 0 },
    { pair: 'XAG/USD', name: 'Silver Spot (XAG/USD)', value: 0 },
    { pair: 'COPPER', name: 'High Grade Copper', value: 0 },
    { pair: 'USOIL', name: 'WTI Crude Oil', value: 0 },
    { pair: 'UKOIL', name: 'Brent Crude Oil', value: 0 },
  ],
  Crypto: [
    { pair: 'BTC/USD', name: 'Bitcoin Flow', value: 0 },
    { pair: 'ETH/USD', name: 'Ethereum Flow', value: 0 },
    { pair: 'SOL/USD', name: 'Solana Flow', value: 0 },
    { pair: 'BNB/USD', name: 'Binance Coin', value: 0 },
    { pair: 'XRP/USD', name: 'Ripple Flow', value: 0 },
  ],
  Indeks: [
    { pair: 'US500', name: 'S&P 500 Index', value: 0 },
    { pair: 'NAS100', name: 'Nasdaq 100 Index', value: 0 },
    { pair: 'US30', name: 'Dow Jones Industrial', value: 0 },
    { pair: 'US2000', name: 'Russell 2000 Small-Cap', value: 0 },
    { pair: 'GER40', name: 'DAX 40 Germany', value: 0 },
  ],
};

const FOREX_BASE_PRICES: Record<string, number> = {
  'EUR/USD': 1.0845,
  'GBP/USD': 1.2985,
  'AUD/USD': 0.6625,
  'NZD/USD': 0.6015,
  'USD/CAD': 1.3860,
  'USD/CHF': 0.8915,
  'USD/JPY': 152.65,
  'EUR/GBP': 0.8352,
  'EUR/AUD': 1.6370,
  'EUR/NZD': 1.8030,
  'EUR/CAD': 1.5030,
  'EUR/CHF': 0.9670,
  'EUR/JPY': 165.55,
  'GBP/AUD': 1.9600,
  'GBP/NZD': 2.1585,
  'GBP/CAD': 1.8000,
  'GBP/CHF': 1.1575,
  'GBP/JPY': 198.20,
  'AUD/NZD': 1.1014,
  'AUD/CAD': 0.9182,
  'AUD/CHF': 0.5906,
  'AUD/JPY': 101.12,
  'NZD/CAD': 0.8336,
  'NZD/CHF': 0.5362,
  'NZD/JPY': 91.81,
  'CAD/CHF': 0.6432,
  'CAD/JPY': 110.14,
  'CHF/JPY': 171.22,
};

const CATALYSTS = [
  { tags: ['USD', 'XAU', 'XAG'], title: 'Laporan Tenaga Kerja AS (Non-Farm Payrolls)', context: 'Katalis penggerak dolar dan logam mulia', impact: 'Tinggi' },
  { tags: ['EUR'], title: 'Kebijakan Suku Bunga Bank Sentral Eropa', context: 'Konteks pergerakan euro & indeks DAX', impact: 'Tinggi' },
  { tags: ['GBP'], title: 'Data Inflasi CPI Inggris', context: 'Konteks arah pound sterling', impact: 'Tinggi' },
  { tags: ['CHF'], title: 'Kebijakan Swiss National Bank', context: 'Konteks stabilitas franc Swiss', impact: 'Tinggi' },
  { tags: ['CAD', 'WTI', 'BRENT'], title: 'Persediaan Minyak Mentah Mingguan', context: 'Konteks komoditas energi dan CAD', impact: 'Tinggi' },
  { tags: ['JPY'], title: 'Kebijakan Moneter Bank of Japan', context: 'Konteks yield dan yen Jepang', impact: 'Tinggi' },
  { tags: ['AUD', 'NZD'], title: 'Data Neraca Perdagangan Asia-Pasifik', context: 'Konteks ekspor AUD & NZD', impact: 'Sedang' },
  { tags: ['Crypto'], title: 'Arus Dana ETF & Likuiditas Aset Digital', context: 'Konteks sentimen Bitcoin & Altcoin', impact: 'Tinggi' },
  { tags: ['Indeks'], title: 'Laporan Laba Emiten & Imbal Hasil Obligasi', context: 'Konteks US500, NAS100, US30', impact: 'Tinggi' },
];

export default function App() {
  // Navigation / Page route: 'workspace' | 'landing' | 'login'
  const [route, setRoute] = useState<'workspace' | 'landing' | 'login'>(() => {
    const h = window.location.hash.slice(1);
    if (h === 'landing' || h === 'login' || h === 'workspace') return h;
    return 'landing';
  });

  const navigate = (nextRoute: 'workspace' | 'landing' | 'login') => {
    setRoute(nextRoute);
    window.location.hash = nextRoute;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const handleHash = () => {
      const h = window.location.hash.slice(1);
      if (h === 'landing' || h === 'login' || h === 'workspace') {
        setRoute(h);
      }
    };
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  // Dark mode
  const [isDark, setIsDark] = useState<boolean>(() => {
    return localStorage.getItem('strength-board-theme') === 'dark';
  });

  // User name & Real Firebase User Authentication
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [userName, setUserName] = useState<string>('');
  const [calDay, setCalDay] = useState<'today' | 'tomorrow' | 'week'>('today');
  const [tick, setTick] = useState<number>(0);
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [calendarLoading, setCalendarLoading] = useState<boolean>(true);
  const [marketNews, setMarketNews] = useState<{ feature: any; items: any[] } | null>(null);
  const [newsLoading, setNewsLoading] = useState<boolean>(true);

  // Fetch live economic calendar and market news
  useEffect(() => {
    let isMounted = true;
    async function loadLiveFeeds() {
      try {
        const calRes = await fetch('/api/economic-calendar');
        if (calRes.ok) {
          const calData = await calRes.json();
          if (isMounted && Array.isArray(calData.events)) {
            setCalendarEvents(calData.events);
          }
        }
      } catch (err) {
        console.warn('Calendar fetch error:', err);
      } finally {
        if (isMounted) setCalendarLoading(false);
      }

      try {
        const newsRes = await fetch('/api/market-news');
        if (newsRes.ok) {
          const newsData = await newsRes.json();
          if (isMounted && newsData.feature) {
            setMarketNews({ feature: newsData.feature, items: newsData.items || [] });
          }
        }
      } catch (err) {
        console.warn('News fetch error:', err);
      } finally {
        if (isMounted) setNewsLoading(false);
      }
    }

    loadLiveFeeds();
    const interval = setInterval(loadLiveFeeds, 60000); // sync every 60s
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [tick]);

  const filteredCalendarEvents = useMemo(() => {
    if (calDay === 'today') return calendarEvents.filter(e => e.dayType === 'today');
    if (calDay === 'tomorrow') return calendarEvents.filter(e => e.dayType === 'tomorrow');
    return calendarEvents;
  }, [calendarEvents, calDay]);

  // Initialize Firebase Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setAuthLoading(false);
      if (user) {
        setUserName(user.displayName || user.email?.split('@')[0] || 'Trader');
        try {
          const settings = await getUserSettings(user.uid);
          if (settings?.workerUrl && !localStorage.getItem('fm_worker_url')) {
            setWorkerUrl(settings.workerUrl);
            setWorkerInput(settings.workerUrl);
          }
        } catch {
          // ignore
        }
      } else {
        setUserName('');
      }
    });
    return () => unsubscribe();
  }, []);

  const handleGoogleLogin = async () => {
    setIsSigningIn(true);
    setLoginError(null);
    try {
      const user = await loginWithGoogle();
      setCurrentUser(user);
      setUserName(user.displayName || user.email?.split('@')[0] || 'Trader');
      showToast(`Selamat datang, ${user.displayName || user.email}!`);
      navigate('workspace');
    } catch (err: any) {
      console.error('Google Sign In error:', err);
      const isPopupClosed = err?.code === 'auth/popup-closed-by-user' || err?.message?.includes('popup-closed');
      setLoginError(
        isPopupClosed
          ? 'Proses masuk Google dibatalkan atau jendela popup ditutup.'
          : 'Gagal masuk dengan akun Google: ' + (err?.message || 'Periksa koneksi Anda.')
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
      setCurrentUser(null);
      setUserName('');
      showToast('Sesi akun telah ditutup.');
      navigate('login');
    } catch (err: any) {
      showToast('Gagal logout: ' + (err?.message || 'Error'));
    }
  };

  // Cloudflare Worker state
  const [workerUrl, setWorkerUrl] = useState<string>(() => {
    return localStorage.getItem('fm_worker_url') || '';
  });
  const [workerInput, setWorkerInput] = useState<string>(workerUrl);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isTestingWorker, setIsTestingWorker] = useState<boolean>(false);
  const [workerTestResult, setWorkerTestResult] = useState<string | null>(null);

  // Worker Data
  const [snapshot, setSnapshot] = useState<FlowSnapshot | null>(null);
  const [historyList, setHistoryList] = useState<FlowSnapshot[]>([]);
  const [streaks, setStreaks] = useState<Record<string, StreakRecord>>({});
  const [liveAuto, setLiveAuto] = useState<boolean>(true);
  const [clockTime, setClockTime] = useState<string>('');

  // Combined trading style multi-select
  const [activeHorizons, setActiveHorizons] = useState<Set<'scalp' | 'intra' | 'swing'>>(
    () => new Set(['scalp', 'intra', 'swing'])
  );

  // Board filters
  const [boardSearch, setBoardSearch] = useState<string>('');
  const [boardDirection, setBoardDirection] = useState<'all' | 'buy' | 'sell'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('Forex');
  const [selectedPair, setSelectedPair] = useState<string>('CAD/CHF');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  // Forex detail settings
  const [forexTimeframe, setForexTimeframe] = useState<string>('5M');
  const [visibleCurrencies, setVisibleCurrencies] = useState<Set<string>>(
    () => new Set(DEFAULT_CURRENCIES.map(c => c.code))
  );
  const [csRange, setCsRange] = useState<'1d' | '2d'>('1d');
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [csLiveData, setCsLiveData] = useState<Array<{ key: string; values: [number, number][] }> | null>(null);

  // Timestamp tracking when analysis data was last updated or changed
  const [lastDataUpdated, setLastDataUpdated] = useState<Date>(() => new Date());

  // Fetch real-time live currency-strength data from our server proxy
  useEffect(() => {
    let isCancelled = false;
    const fetchCs = async () => {
      try {
        const res = await fetch(`/api/currency-strength-live?range=${csRange}`);
        if (res.ok) {
          const json = await res.json();
          if (!isCancelled && json.data && Array.isArray(json.data) && json.data.length > 0) {
            setCsLiveData(json.data);
            setLastDataUpdated(new Date());
          }
        }
      } catch (e) {
        // silent fallback
      }
    };
    fetchCs();
    const interval = setInterval(fetchCs, 12000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [csRange]);

  const [heatScope, setHeatScope] = useState<'all' | 'active'>('all');
  const [showAllNews, setShowAllNews] = useState<boolean>(false);

  // Modals & Toast
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [modalData, setModalData] = useState<any>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const toastTimerRef = useRef<any>(null);
  const showToast = (text: string) => {
    setToastMessage(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3300);
  };

  // Sync theme
  useEffect(() => {
    if (isDark) {
      document.body.classList.add('dark');
      localStorage.setItem('strength-board-theme', 'dark');
    } else {
      document.body.classList.remove('dark');
      localStorage.setItem('strength-board-theme', 'light');
    }
  }, [isDark]);

  // 1-Second live heartbeat clock & state tick
  useEffect(() => {
    const update = () => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setClockTime(timeStr + ' WIB');
      setTick(t => t + 1);
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, []);

  // Smart Polling: Only poll Worker Data when on workspace and tab is visible
  useEffect(() => {
    if (route !== 'workspace') return;

    let isMounted = true;
    let streakCounter = 0;

    const loadData = async () => {
      // Pause if tab is hidden to save Cloudflare Worker limits
      if (typeof document !== 'undefined' && document.hidden) return;

      try {
        const res = await fetchFlowMonitorLatest(workerUrl);
        if (isMounted && res.data) {
          setSnapshot(res.data);
          const hasAnyItems =
            (res.data.crypto && res.data.crypto.length > 0) ||
            (res.data.metals && res.data.metals.length > 0) ||
            (res.data.inst && res.data.inst.length > 0) ||
            (res.data.forex && res.data.forex.length > 0);
          setIsConnected(Boolean(hasAnyItems));
          setLastDataUpdated(new Date());
        }
      } catch (err) {
        if (isMounted) setIsConnected(false);
      }

      // Streaks and history only need periodic refresh (every ~30s instead of every tick)
      streakCounter++;
      if (streakCounter % 3 === 0) {
        try {
          const streakRes = await fetchFlowMonitorStreaks(workerUrl);
          if (isMounted && streakRes.streaks) {
            setStreaks(streakRes.streaks);
          }
        } catch (err) {
          // ignore
        }
        try {
          const histRes = await fetchFlowMonitorHistory(workerUrl);
          if (isMounted && Array.isArray(histRes.data)) {
            setHistoryList(histRes.data);
          }
        } catch (err) {
          // ignore
        }
      }
    };

    loadData();
    const interval = setInterval(() => {
      if (liveAuto) {
        loadData();
      }
    }, 10000); // 10 seconds interval

    const handleVisibility = () => {
      if (!document.hidden && liveAuto) {
        loadData();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      isMounted = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [workerUrl, liveAuto, route]);

  // Formatted timestamp string for when data was changed / updated
  const formattedDataUpdateTime = useMemo(() => {
    return (
      lastDataUpdated.toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }) + ' WIB'
    );
  }, [lastDataUpdated]);

  const relativeDataUpdateTime = useMemo(() => {
    const diffSec = Math.floor((Date.now() - lastDataUpdated.getTime()) / 1000);
    if (diffSec < 5) return 'Baru saja';
    if (diffSec < 60) return `${diffSec} detik lalu`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} menit lalu`;
    return formattedDataUpdateTime;
  }, [lastDataUpdated, tick, formattedDataUpdateTime]);

  const toggleHorizon = (h: 'scalp' | 'intra' | 'swing') => {
    const next = new Set(activeHorizons);
    if (next.has(h)) {
      if (next.size === 1) {
        showToast('Minimal satu trading style harus aktif.');
        return;
      }
      next.delete(h);
    } else {
      next.add(h);
    }
    setActiveHorizons(next);
  };

  const fmt = (n: number, d = 2) =>
    n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (n: number) => (n > 0 ? '+' : '') + fmt(n);

  const getCurrencyRawLevel = (code: string) => {
    if (csLiveData && csLiveData.length > 0) {
      const series = csLiveData.find(s => s.key === code);
      if (series && series.values && series.values.length > 0) {
        const len = series.values.length;
        return Number(series.values[len - 1][1].toFixed(2));
      }
    }
    return 0;
  };

  const getCurrencyLiveStrength = (code: string, tf = forexTimeframe) => {
    if (csLiveData && csLiveData.length > 0) {
      const series = csLiveData.find(s => s.key === code);
      if (series && series.values && series.values.length > 0) {
        const len = series.values.length;
        const lastVal = series.values[len - 1][1];
        const tfOffsets: Record<string, number> = {
          '5M': 1,
          '10M': 2,
          '15M': 3,
          '1H': 12,
          '2H': 24,
          '3H': 36,
          '4H': 48,
          '6H': 72,
          '8H': 96,
        };
        const offset = Math.min(len - 1, tfOffsets[tf] || 1);
        const prevVal = series.values[len - 1 - offset][1];
        const delta = lastVal - prevVal;
        return Number(delta.toFixed(2));
      }
    }
    return 0;
  };

  const getCurrencyScore = (c: CurrencyDef | { code: string }, tf = forexTimeframe) => {
    return getCurrencyLiveStrength(c.code, tf);
  };

  const getTone = (v: number) => (v > 5.4 ? 'var(--green)' : v < 4.6 ? 'var(--red)' : 'var(--muted)');

  const getDirectionInfo = (v: number) => {
    if (v > 0.01) return { label: 'Bullish', arrow: '▲', cls: 'buy', color: 'green' };
    if (v < -0.01) return { label: 'Bearish', arrow: '▼', cls: 'sell', color: 'red' };
    return { label: 'Neutral', arrow: '—', cls: 'neutral', color: 'muted' };
  };

  const getStrengthLabel = (v: number) => {
    if (Math.abs(v) <= 0.01) return 'Neutral';
    return (Math.abs(v) >= 1.0 ? 'Strong ' : '') + (v > 0 ? 'Bullish' : 'Bearish');
  };

  const getHorizonValues = (
    pairObj: { pair: string; a?: string; b?: string; pct?: number; value?: number },
    category: string,
    h: string
  ) => {
    const frames = HORIZONS[h];
    return frames.map((tf) => {
      let value = 0;
      if (category === 'Forex' && pairObj.a && pairObj.b) {
        const aVal = getCurrencyLiveStrength(pairObj.a, tf);
        const bVal = getCurrencyLiveStrength(pairObj.b, tf);
        value = Number((aVal - bVal).toFixed(2));
      } else {
        const pct = pairObj.pct ?? 0;
        const tfBarMap: Record<string, number> = {
          '5M': 1,
          '10M': 2,
          '15M': 3,
          '1H': 12,
          '2H': 24,
          '3H': 36,
          '4H': 48,
          '6H': 72,
          '8H': 96,
        };
        const targetBars = tfBarMap[tf] || 1;
        let calculatedVal: number | null = null;

        const objTf = (pairObj as any).tf;
        if (objTf && objTf[tf] !== undefined && objTf[tf] !== null) {
          calculatedVal = Number(objTf[tf]);
        } else if (targetBars === 1) {
          calculatedVal = pct;
        } else if (historyList && historyList.length > 1) {
          const lookbackIdx = Math.max(0, historyList.length - 1 - targetBars);
          const pastSnap = historyList[lookbackIdx];
          if (pastSnap) {
            const allPastItems = [
              ...(pastSnap.inst || []),
              ...(pastSnap.metals || []),
              ...(pastSnap.crypto || []),
            ];
            const pNorm = (pairObj.pair || '').toUpperCase().replace(/[/_]/g, '').replace(/USDT$|USD$/, '');
            const pastItem = allPastItems.find(it => {
              const itNorm = (it.pair || it.p || '').toUpperCase().replace(/[/_]/g, '').replace(/USDT$|USD$/, '');
              return itNorm === pNorm || itNorm.includes(pNorm) || pNorm.includes(itNorm);
            });
            const allCurrentItems = [
              ...(snapshot?.inst || []),
              ...(snapshot?.metals || []),
              ...(snapshot?.crypto || []),
            ];
            const currentItem = allCurrentItems.find(it => {
              const itNorm = (it.pair || it.p || '').toUpperCase().replace(/[/_]/g, '').replace(/USDT$|USD$/, '');
              return itNorm === pNorm || itNorm.includes(pNorm) || pNorm.includes(itNorm);
            });
            const latestPrice = currentItem?.price ?? pairObj.value;
            if (latestPrice && pastItem && pastItem.price && pastItem.price > 0) {
              const barsBack = (historyList.length - 1) - lookbackIdx;
              const rawDiff = ((latestPrice - pastItem.price) / pastItem.price) * 100;
              if (barsBack >= targetBars) {
                calculatedVal = Number(rawDiff.toFixed(2));
              } else if (barsBack > 0) {
                calculatedVal = Number((rawDiff * (targetBars / barsBack)).toFixed(2));
              }
            }
          }
        }
        if (calculatedVal !== null) {
          value = calculatedVal;
        } else {
          value = pct;
        }
      }
      return { tf, value };
    });
  };

  const getHorizonSummary = (pairObj: { pair: string; a?: string; b?: string; pct?: number; value?: number }, category: string, h: string) => {
    const values = getHorizonValues(pairObj, category, h);
    const avg = values.reduce((sum, v) => sum + v.value, 0) / values.length;
    const d = getDirectionInfo(avg);
    const aligned = values.filter(v => getDirectionInfo(v.value).cls === d.cls).length;
    return { h, values, avg, d, aligned };
  };

  const getMarketStatus = (category: string, refTime: number = Date.now()) => {
    if (category === 'Crypto') {
      return {
        isOpen: true,
        statusLabel: '24/7 Live',
        isWeekend: false,
        lastCloseTime: refTime,
      };
    }

    const d = new Date(refTime);
    const day = d.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
    const hour = d.getUTCHours();
    const minute = d.getUTCMinutes();

    // Weekend Market Close:
    // Traditional markets (Forex, Metals, Commodities, Stock Indices)
    // close Friday 21:00 UTC (Saturday 04:00 WIB)
    // and reopen Sunday 21:00 UTC (Monday 04:00 WIB).
    const isWeekend =
      (day === 5 && (hour > 21 || (hour === 21 && minute >= 0))) || // Friday after 21:00 UTC
      day === 6 || // Saturday all day
      (day === 0 && hour < 21); // Sunday before 21:00 UTC

    if (isWeekend) {
      // Find the Friday 21:00 UTC timestamp
      const fridayClose = new Date(refTime);
      let daysToSubtract = 0;
      if (day === 5) daysToSubtract = 0;
      else if (day === 6) daysToSubtract = 1;
      else if (day === 0) daysToSubtract = 2;

      fridayClose.setUTCDate(fridayClose.getUTCDate() - daysToSubtract);
      fridayClose.setUTCHours(21, 0, 0, 0);

      return {
        isOpen: false,
        statusLabel: 'Pasar Tutup (Akhir Pekan)',
        isWeekend: true,
        lastCloseTime: fridayClose.getTime(),
      };
    }

    return {
      isOpen: true,
      statusLabel: 'Pasar Buka',
      isWeekend: false,
      lastCloseTime: refTime,
    };
  };

  const getHorizonUpdateInfo = (h: 'scalp' | 'intra' | 'swing', category: string = 'Forex') => {
    const now = Date.now();
    const market = getMarketStatus(category, now);

    // If market is closed on the weekend (Forex, Komoditas, Indeks),
    // the base time is locked to the Friday market close!
    const baseTime = !market.isOpen
      ? market.lastCloseTime
      : (snapshot?.barTimestamp || snapshot?.timestamp || now);

    // Timeframe bar close periods:
    // Scalping is calculated from 15M (or 5M) candle cycles
    // Intraday is calculated from 1H (or 2H/3H) candle cycles
    // Swing is calculated from 8H (or 4H) candle cycles
    const intervalMs =
      h === 'scalp'
        ? 15 * 60 * 1000
        : h === 'intra'
        ? 60 * 60 * 1000
        : 8 * 60 * 60 * 1000;

    const candleCloseTime = Math.floor(baseTime / intervalMs) * intervalMs;
    const diffMs = Math.max(0, now - candleCloseTime);
    const diffMin = Math.floor(diffMs / 60000);

    let relativeStr = '';
    if (!market.isOpen) {
      const diffHours = Math.floor(diffMin / 60);
      const diffDays = Math.floor(diffHours / 24);
      relativeStr =
        diffDays >= 1
          ? `Tutup • ${diffDays}h lalu`
          : `Tutup • ${diffHours}j lalu`;
    } else if (diffMin < 1) {
      relativeStr = '1m ago';
    } else if (diffMin < 60) {
      relativeStr = `${diffMin}m ago`;
    } else {
      const diffHours = Math.floor(diffMin / 60);
      relativeStr = `${diffHours}h ago`;
    }

    const d = new Date(candleCloseTime);
    const dayStr = d.toLocaleDateString('en-GB', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: '2-digit',
    });
    const timeStr = d.toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const fullStr = `${dayStr}, ${timeStr} WIB`;

    return { fullStr, relativeStr, candleCloseTime, isClosed: !market.isOpen };
  };

  const getCompositePairScore = (pairObj: { pair: string; a?: string; b?: string; pct?: number; value?: number }, category: string) => {
    let sum = 0;
    let count = 0;
    for (const h of activeHorizons) {
      const summary = getHorizonSummary(pairObj, category, h);
      sum += summary.avg;
      count++;
    }
    return count > 0 ? sum / count : 0;
  };

  const getOverallActiveSummary = (pairObj: { pair: string; a?: string; b?: string; pct?: number; value?: number }, category: string) => {
    const activeSummaries = Array.from(activeHorizons).map(h => getHorizonSummary(pairObj, category, h));
    const directions = new Set(activeSummaries.map(x => x.d.cls));
    const activeNames = Array.from(activeHorizons).map(h => HORIZON_TITLES[h]);

    if (directions.size === 1) {
      const cls = activeSummaries[0].d.cls;
      return {
        label: cls === 'buy' ? 'Bullish' : cls === 'sell' ? 'Bearish' : 'Neutral',
        color: cls === 'buy' ? 'green' : cls === 'sell' ? 'red' : 'muted',
        mixed: false,
        sub: `${activeNames.join(', ')} searah`,
      };
    }
    const sellCount = activeSummaries.filter(x => x.d.cls === 'sell').length;
    const buyCount = activeSummaries.filter(x => x.d.cls === 'buy').length;
    if (sellCount > buyCount) {
      return {
        label: 'Bearish',
        color: 'red',
        mixed: false,
        sub: `Dominan Bearish (${sellCount}/${activeSummaries.length} style)`,
      };
    }
    if (buyCount > sellCount) {
      return {
        label: 'Bullish',
        color: 'green',
        mixed: false,
        sub: `Dominan Bullish (${buyCount}/${activeSummaries.length} style)`,
      };
    }
    return {
      label: 'Neutral',
      color: 'muted',
      mixed: false,
      sub: 'Konsolidasi mendatar',
    };
  };

  const getCategoryPairs = (category: string) => {
    if (category === 'Forex') {
      if (snapshot?.forex && snapshot.forex.length > 0) {
        return snapshot.forex.map(f => {
          const strk = streaks[f.pair];
          return {
            pair: f.pair,
            name: (f as any).name || f.pair,
            value: f.pct,
            price: f.price,
            pct: f.pct,
            streak: strk?.count,
            streakDir: strk?.dir,
            src: f.src,
          };
        });
      }

      const order = ['EUR', 'GBP', 'AUD', 'NZD', 'USD', 'CAD', 'CHF', 'JPY'];
      const list: Array<any> = [];
      for (let i = 0; i < order.length; i++) {
        for (let j = i + 1; j < order.length; j++) {
          const a = DEFAULT_CURRENCIES.find(c => c.code === order[i])!;
          const b = DEFAULT_CURRENCIES.find(c => c.code === order[j])!;
          const pairKey = `${a.code}/${b.code}`;
          const basePrice = FOREX_BASE_PRICES[pairKey];
          const baseObj = {
            pair: pairKey,
            name: `${a.name} / ${b.name}`,
            a: a.code,
            b: b.code,
            price: basePrice,
          };
          const val = getCompositePairScore(baseObj, 'Forex');
          list.push({ ...baseObj, value: val, pct: Number(val.toFixed(2)), hasRealData: true });
        }
      }
      return list;
    }

    let extrasList: any[] = DEFAULT_EXTRAS[category] || [];
    let hasRealData = false;
    if (category === 'Komoditas' && snapshot?.metals && snapshot.metals.length > 0) {
      hasRealData = true;
      extrasList = snapshot.metals.map(m => {
        const meta = ASSET_METAS[m.pair];
        const pairName = (m.pair === 'GOLD' || m.pair === 'XAUUSD') ? 'XAU/USD' : (m.pair === 'SILVER' || m.pair === 'XAGUSD') ? 'XAG/USD' : m.pair;
        const strk = streaks[m.pair] || streaks[pairName];
        return {
          pair: pairName,
          name: meta?.fullName || m.pair,
          value: m.pct,
          price: m.price,
          pct: m.pct,
          tf: (m as any).tf,
          streak: strk?.count,
          streakDir: strk?.dir,
          src: m.src,
          hasRealData: true,
        };
      });
    } else if (category === 'Crypto' && snapshot?.crypto && snapshot.crypto.length > 0) {
      hasRealData = true;
      extrasList = snapshot.crypto.map(c => {
        const meta = ASSET_METAS[c.pair];
        const strk = streaks[c.pair] || streaks[`${c.pair}/USD`];
        return {
          pair: `${c.pair}/USD`,
          name: meta?.fullName || `${c.pair} Flow`,
          value: c.pct,
          price: c.price,
          pct: c.pct,
          tf: (c as any).tf,
          streak: strk?.count,
          streakDir: strk?.dir,
          src: c.src,
          hasRealData: true,
        };
      });
    } else if (category === 'Indeks' && snapshot?.inst && snapshot.inst.length > 0) {
      hasRealData = true;
      extrasList = snapshot.inst.map(i => {
        const meta = ASSET_METAS[i.pair];
        const pairName = (i.pair === 'US100' || i.pair === 'NAS100') ? 'NAS100' : i.pair;
        const strk = streaks[i.pair] || streaks[pairName];
        return {
          pair: pairName,
          name: meta?.fullName || pairName,
          value: i.pct,
          price: i.price,
          pct: i.pct,
          tf: (i as any).tf,
          streak: strk?.count,
          streakDir: strk?.dir,
          src: i.src,
          hasRealData: true,
        };
      });
    }
    return extrasList.map(p => ({
      ...p,
      hasRealData: p.hasRealData ?? hasRealData,
      value: (p.hasRealData ?? hasRealData) ? getCompositePairScore(p, category) : null,
    }));
  };

  const currentSelectedObj = useMemo(() => {
    const list = getCategoryPairs(selectedCategory);
    return list.find(p => p.pair === selectedPair) || list[0] || { pair: selectedPair, name: selectedPair, value: 0 };
  }, [selectedCategory, selectedPair, activeHorizons, tick, snapshot]);

  const overallBias = useMemo(() => {
    return getOverallActiveSummary(currentSelectedObj, selectedCategory);
  }, [currentSelectedObj, selectedCategory, activeHorizons, tick]);

  const pairRelevantNews = useMemo(() => {
    if (!marketNews) return [];
    const allItems: any[] = [
      ...(marketNews.feature ? [marketNews.feature] : []),
      ...(marketNews.items || []),
    ];
    if (allItems.length === 0) return [];

    const pUpper = (currentSelectedObj?.pair || '').toUpperCase();
    const cUpper = (selectedCategory || '').toUpperCase();

    const searchTerms: string[] = [];
    if (pUpper.includes('/')) {
      const parts = pUpper.split('/');
      searchTerms.push(...parts);
    } else {
      searchTerms.push(pUpper);
    }

    if (pUpper.includes('OIL') || pUpper.includes('WTI') || pUpper.includes('BRENT')) {
      searchTerms.push('OIL', 'CRUDE', 'BRENT', 'OPEC', 'HORMUZ', 'ENERGY', 'GASOLINE', 'PETROLEUM', 'TANKER');
    }
    if (pUpper.includes('XAU') || pUpper.includes('GOLD')) {
      searchTerms.push('GOLD', 'XAU', 'BULLION', 'METALS', 'SILVER', 'PRECIOUS');
    }
    if (pUpper.includes('BTC') || pUpper.includes('ETH') || cUpper.includes('CRYPTO')) {
      searchTerms.push('CRYPTO', 'BITCOIN', 'BTC', 'ETHEREUM', 'ETH', 'BINANCE');
    }
    if (cUpper.includes('INDEKS') || pUpper.includes('US500') || pUpper.includes('NAS100') || pUpper.includes('GER40')) {
      searchTerms.push('STOCKS', 'EQUITIES', 'SP500', 'NASDAQ', 'WALL STREET', 'DAX', 'INDEX');
    }
    if (pUpper.includes('USD')) {
      searchTerms.push('FED', 'POWELL', 'DOLLAR', 'FOMC', 'TREASURY', 'YIELDS');
    }
    if (pUpper.includes('EUR')) {
      searchTerms.push('ECB', 'LAGARDE', 'EURO', 'EUROZONE', 'BUND');
    }
    if (pUpper.includes('GBP')) {
      searchTerms.push('BOE', 'POUND', 'STERLING', 'BAILEY', 'UK');
    }
    if (pUpper.includes('JPY')) {
      searchTerms.push('BOJ', 'YEN', 'UEDA', 'JAPAN');
    }

    const directMatches = allItems.filter(item => {
      const textUpper = ((item.title || '') + ' ' + (item.category || '')).toUpperCase();
      const assetsUpper = (item.assets || []).map((a: string) => a.toUpperCase());
      return (
        assetsUpper.some((a: string) => searchTerms.some(st => a === st || a.includes(st) || st.includes(a))) ||
        searchTerms.some(st => textUpper.includes(st))
      );
    });

    if (directMatches.length > 0) {
      return directMatches.slice(0, 3);
    }

    // Contextual fallback: general market macro headlines
    return allItems.slice(0, 2);
  }, [marketNews, currentSelectedObj?.pair, selectedCategory]);

  const sortedCurrencies = useMemo(() => {
    return [...DEFAULT_CURRENCIES].sort(
      (a, b) => getCurrencyRawLevel(b.code) - getCurrencyRawLevel(a.code)
    );
  }, [csLiveData, tick]);

  const strongestCurrency = sortedCurrencies[0];
  const weakestCurrency = sortedCurrencies[sortedCurrencies.length - 1];

  const allForex = useMemo(() => getCategoryPairs('Forex'), [activeHorizons, tick]);
  const forexBuyCount = allForex.filter(p => p.value > 0).length;
  const forexSellCount = allForex.filter(p => p.value < 0).length;

  const chartWidth = 920;
  const chartHeight = 440;
  const padLeft = 45;
  const padRight = 25;
  const padTop = 22;
  const padBottom = 30;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const startTime = useMemo(() => {
    if (csLiveData && csLiveData[0]?.values?.length) {
      return csLiveData[0].values[0][0];
    }
    return Date.now() - (csRange === '2d' ? 48 : 24) * 3600 * 1000;
  }, [csLiveData, csRange]);

  const endTime = useMemo(() => {
    if (csLiveData && csLiveData[0]?.values?.length) {
      const vals = csLiveData[0].values;
      return vals[vals.length - 1][0];
    }
    return Date.now();
  }, [csLiveData, csRange]);

  const { yMin, yMax, yTicks } = useMemo(() => {
    let min = -40;
    let max = 50;
    if (csLiveData && csLiveData.length > 0) {
      for (const s of csLiveData) {
        if (!visibleCurrencies.has(s.key)) continue;
        for (const [_, v] of s.values) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
    const high = Math.max(50, Math.ceil(max / 10) * 10);
    const low = Math.min(-40, Math.floor(min / 10) * 10);
    const ticks: number[] = [];
    for (let v = high; v >= low; v -= 10) {
      ticks.push(v);
    }
    return { yMin: low, yMax: high, yTicks: ticks };
  }, [csLiveData, visibleCurrencies]);

  const getXFromTime = (t: number) => {
    const span = Math.max(1, endTime - startTime);
    return padLeft + ((t - startTime) / span) * plotW;
  };

  const getYFromVal = (val: number) => {
    const span = Math.max(1, yMax - yMin);
    return padTop + plotH - ((val - yMin) / span) * plotH;
  };

  const xTicks = useMemo(() => {
    const list: Array<{ time: number; label: string; isBold: boolean }> = [];
    if (!startTime || !endTime || endTime <= startTime) return list;

    const startDate = new Date(startTime);
    list.push({
      time: startTime,
      label: `${startDate.getHours()}:${String(startDate.getMinutes()).padStart(2, '0')}`,
      isBold: true,
    });

    let cur = new Date(startTime);
    cur.setMinutes(0, 0, 0);
    cur.setTime(cur.getTime() + 3600000);
    const stepHours = csRange === '2d' ? 6 : 3;
    while (cur.getHours() % stepHours !== 0) {
      cur.setTime(cur.getTime() + 3600000);
    }
    while (cur.getTime() < endTime - 30 * 60 * 1000) {
      if (cur.getTime() > startTime + 25 * 60 * 1000) {
        list.push({
          time: cur.getTime(),
          label: `${cur.getHours()}:00`,
          isBold: false,
        });
      }
      cur = new Date(cur.getTime() + stepHours * 3600000);
    }

    const endDate = new Date(endTime);
    list.push({
      time: endTime,
      label: `${endDate.getHours()}:${String(endDate.getMinutes()).padStart(2, '0')}`,
      isBold: true,
    });
    return list;
  }, [startTime, endTime, csRange]);

  const activeSeriesData = csLiveData && csLiveData.length > 0 ? csLiveData : [];

  const currentHoverData = useMemo(() => {
    if (hoverIndex === null || !activeSeriesData || !activeSeriesData[0]?.values?.length) return null;
    const sampleSeries = activeSeriesData[0].values;
    const clampedIdx = Math.max(0, Math.min(sampleSeries.length - 1, hoverIndex));
    const pointTime = sampleSeries[clampedIdx][0];
    const dateObj = new Date(pointTime);
    const timeLabel = `${dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}, ${dateObj.getHours()}:${String(dateObj.getMinutes()).padStart(2, '0')} WIB`;
    const items = DEFAULT_CURRENCIES
      .filter(c => visibleCurrencies.has(c.code))
      .map(c => {
        const s = activeSeriesData.find(x => x.key === c.code);
        const val = s?.values?.[clampedIdx]?.[1] ?? 0;
        return { c, val };
      })
      .sort((a, b) => b.val - a.val);
    return { timeLabel, items, pointTime };
  }, [hoverIndex, activeSeriesData, visibleCurrencies]);

  const handleTestWorker = async () => {
    setIsTestingWorker(true);
    setWorkerTestResult(null);
    try {
      const res = await testWorkerConnection(workerInput);
      if (res.ok) {
        setWorkerUrl(workerInput);
        localStorage.setItem('fm_worker_url', workerInput);
        setWorkerTestResult(`Tersambung! Latency: ${res.latencyMs || 120}ms`);
        showToast('Koneksi Worker Cloudflare tersimpan!');
      } else {
        setWorkerTestResult(`Gagal: ${res.error || 'Worker tidak merespons'}`);
      }
    } catch (e: any) {
      setWorkerTestResult(`Error: ${e.message}`);
    } finally {
      setIsTestingWorker(false);
    }
  };

  const activeHorizonsLabel = useMemo(() => {
    const list = Array.from(activeHorizons).map(h => HORIZON_TITLES[h]);
    return list.join(' + ');
  }, [activeHorizons]);

  return (
    <>
      {/* SVG Icon Definitions */}
      <svg style={{ display: 'none' }} xmlns="http://www.w3.org/2000/svg">
        <symbol id="i-bell" viewBox="0 0 24 24">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
        </symbol>
        <symbol id="i-gear" viewBox="0 0 24 24">
          <path d="m9 3-1 3-3 1-2 4 2 2v4l4 2 2-1 3 1 4-2v-4l2-2-2-4-3-1-1-3z" />
          <circle cx="11.5" cy="11.5" r="3" />
        </symbol>
        <symbol id="i-moon" viewBox="0 0 24 24">
          <path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z" />
        </symbol>
        <symbol id="i-book" viewBox="0 0 24 24">
          <path d="M12 5C8 3 4 3 2 4v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-3-1-7-1-10 1Zm0 0v15" />
        </symbol>
        <symbol id="i-expand" viewBox="0 0 24 24">
          <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
        </symbol>
      </svg>

      {/* --- PAGE 1: LANDING (SPACIOUS EVERGREEN & MINT PRODUCT PREVIEW) --- */}
      {route === 'landing' && (
        <section className="page landing-v3" id="landing">
          <header className="lp-nav">
            <a
              className="brand"
              href="#landing"
              onClick={e => {
                e.preventDefault();
                navigate('landing');
              }}
            >
              <span className="mark"><i></i><i></i><i></i></span>strength.
            </a>
            <nav aria-label="Navigasi beranda">
              <a href="#lp-platform">Platform</a>
              <a href="#lp-workflow">Cara kerja</a>
              <a
                href="#workspace"
                onClick={e => {
                  e.preventDefault();
                  navigate(currentUser ? 'workspace' : 'login');
                }}
              >
                Workspace
              </a>
            </nav>
            <div className="lp-nav-actions">
              {currentUser ? (
                <>
                  <span style={{ fontSize: '13px', color: '#c0d0c4' }} className="hide-mobile">
                    {currentUser.displayName || currentUser.email}
                  </span>
                  <button className="lp-button small-button" onClick={() => navigate('workspace')}>
                    Buka Workspace
                  </button>
                  <button
                    className="quiet"
                    style={{ color: '#9eb7a9', padding: '6px 10px', fontSize: '12px' }}
                    onClick={handleLogout}
                  >
                    Logout
                  </button>
                </>
              ) : (
                <>
                  <a
                    href="#login"
                    onClick={e => {
                      e.preventDefault();
                      navigate('login');
                    }}
                  >
                    Masuk
                  </a>
                  <button className="lp-button small-button" onClick={() => navigate('login')}>
                    Mulai sekarang
                  </button>
                </>
              )}
            </div>
          </header>

          <main>
            <section className="lp-hero lp-container">
              <div className="lp-overline">
                <span className="lp-label-line"></span> MARKET INTELLIGENCE, SIMPLIFIED
              </div>
              <h1>
                Satu workspace.<br />Lebih jelas <em>baca market.</em>
              </h1>
              <p>
                Temukan market bias, bandingkan currency strength,<br className="lp-desktop-break" /> dan cek confluence sebelum menentukan langkah.
              </p>
              <div className="lp-hero-actions">
                <button
                  className="lp-button"
                  onClick={() => navigate(currentUser ? 'workspace' : 'login')}
                >
                  Buka Workspace Pasar <span aria-hidden="true">↗</span>
                </button>
                <a className="lp-secondary" href="#lp-platform">
                  Jelajahi platform <span aria-hidden="true">↓</span>
                </a>
              </div>

              <div className="lp-product">
                <div className="lp-product-top">
                  <span className="brand">
                    <span className="mark"><i></i><i></i><i></i></span>strength.
                  </span>
                  <div className="lp-preview-tabs">
                    <span className="chosen">Overview</span>
                    <span>Currency Strength</span>
                    <span>MTF Matrix</span>
                  </div>
                  <span className="lp-preview-label">WORKSPACE LIVE</span>
                </div>
                <div className="lp-preview-market">
                  <div>
                    <span>INDEKS</span>
                    <strong>NAS100 <small>↗ Bullish</small></strong>
                  </div>
                  <div>
                    <span>KOMODITAS</span>
                    <strong>XAU/USD <small>↗ Bullish</small></strong>
                  </div>
                  <div className="chosen">
                    <span>FOREX</span>
                    <strong>CAD/CHF <small className="negative">↘ Bearish</small></strong>
                  </div>
                  <div>
                    <span>CRYPTO</span>
                    <strong>BTC/USD <small>↗ Bullish</small></strong>
                  </div>
                </div>
                <div className="lp-preview-body">
                  <div className="lp-chart">
                    <div className="lp-chart-heading">
                      <strong>Currency strength</strong>
                      <span>5M <i></i> Live</span>
                    </div>
                    <div className="lp-chart-legend">
                      <span><i></i>CHF</span>
                      <span><i className="coral"></i>CAD</span>
                      <span className="lp-legend-end">Relative strength</span>
                    </div>
                    <svg viewBox="0 0 430 210" role="img" aria-label="Perbandingan kekuatan CHF dan CAD">
                      <g stroke="#2b5141">
                        <path d="M0 45H430M0 90H430M0 135H430M0 180H430M85 20V195M172 20V195M258 20V195M344 20V195" fill="none" />
                      </g>
                      <path
                        d="M0 115L20 125 40 100 60 110 80 85 100 95 120 80 140 92 160 68 180 81 200 65 220 73 240 50 260 66 280 35 300 50 320 30 340 38 360 20 380 35 400 18 430 22"
                        fill="none"
                        stroke="#a7dba7"
                        strokeWidth={3}
                      />
                      <path
                        d="M0 115L20 108 40 120 60 115 80 137 100 123 120 140 140 128 160 143 180 132 200 160 220 140 240 166 260 152 280 170 300 155 320 183 340 175 360 190 380 175 400 188 430 193"
                        fill="none"
                        stroke="#e3a598"
                        strokeWidth={2.5}
                      />
                    </svg>
                    <div className="lp-chart-axis">
                      <span>04:00</span>
                      <span>08:00</span>
                      <span>12:00</span>
                      <span>16:00</span>
                    </div>
                  </div>

                  <div className="lp-signal">
                    <div className="lp-overline">PAIR OVERVIEW</div>
                    <div className="lp-signal-pair">
                      <strong>CAD/CHF</strong>
                      <span>Bearish</span>
                    </div>
                    <div className="lp-style-row">
                      <span>Scalping<small>5M · 10M · 15M</small></span>
                      <b>↘ Bearish<small>3/3 TF aligned</small></b>
                    </div>
                    <div className="lp-style-row">
                      <span>Intraday<small>1H · 2H · 3H</small></span>
                      <b>↘ Bearish<small>3/3 TF aligned</small></b>
                    </div>
                    <div className="lp-style-row">
                      <span>Swing<small>4H · 6H · 8H · 1D</small></span>
                      <b>↘ Bearish<small>4/4 TF aligned</small></b>
                    </div>
                    <div className="lp-confluence">
                      Multi-timeframe confluence <strong>Aligned</strong>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className="lp-facts lp-container" aria-label="Cakupan platform">
              <div>
                <strong>8</strong>
                <span>Major currencies</span>
              </div>
              <div>
                <strong>28</strong>
                <span>Forex pairs</span>
              </div>
              <div>
                <strong>10</strong>
                <span>Timeframes</span>
              </div>
              <div>
                <strong>4</strong>
                <span>Asset classes</span>
              </div>
            </section>

            <section className="lp-platform lp-container" id="lp-platform">
              <div className="lp-section-heading">
                <div>
                  <div className="lp-overline">YOUR MARKET TOOLKIT</div>
                  <h2>Semua konteks.<br />Dalam satu pandangan.</h2>
                </div>
                <p>
                  Dari market overview sampai analisis pair.<br />Fokus pada informasi yang kamu butuhkan.
                </p>
              </div>
              <div className="lp-features">
                <article>
                  <span className="lp-feature-number">01 / STRENGTH</span>
                  <div className="lp-feature-visual strength-bars" aria-hidden="true">
                    <div>
                      <span>CHF</span>
                      <i style={{ width: '80%' }}></i>
                    </div>
                    <div>
                      <span>JPY</span>
                      <i style={{ width: '62%' }}></i>
                    </div>
                    <div>
                      <span>USD</span>
                      <i style={{ width: '32%' }}></i>
                    </div>
                  </div>
                  <h3>Currency strength</h3>
                  <p>Bandingkan kekuatan mata uang dan lihat selisih antara base dan quote.</p>
                </article>

                <article>
                  <span className="lp-feature-number">02 / SCREENER</span>
                  <div className="lp-feature-visual screener-lines" aria-hidden="true">
                    <div>
                      <span>XAU/USD</span>
                      <b>↗ Bullish</b>
                    </div>
                    <div>
                      <span>CAD/CHF</span>
                      <b className="negative">↘ Bearish</b>
                    </div>
                    <div>
                      <span>BTC/USD</span>
                      <b>↗ Bullish</b>
                    </div>
                  </div>
                  <h3>Multi-asset screener</h3>
                  <p>Pantau Forex, indeks, komoditas, dan crypto. Pilih pair untuk mendalami biasnya.</p>
                </article>

                <article>
                  <span className="lp-feature-number">03 / CONFLUENCE</span>
                  <div className="lp-feature-visual confluence-cells" aria-hidden="true">
                    <div>
                      <span>5M</span>
                      <b>↘</b>
                    </div>
                    <div>
                      <span>1H</span>
                      <b>↘</b>
                    </div>
                    <div>
                      <span>4H</span>
                      <b>↘</b>
                    </div>
                  </div>
                  <h3>MTF confluence</h3>
                  <p>Periksa bias Scalping, Intraday, dan Swing beserta keselarasan timeframe-nya.</p>
                </article>
              </div>
            </section>

            <section className="lp-workflow lp-container" id="lp-workflow">
              <div className="lp-workflow-title">
                <div className="lp-overline">A CLEARER WORKFLOW</div>
                <h2>Overview.<br />Bias.<br /><em>Confluence.</em></h2>
                <button
                  className="lp-text-button"
                  onClick={() => navigate(currentUser ? 'workspace' : 'login')}
                >
                  Buka di workspace <span aria-hidden="true">↗</span>
                </button>
              </div>
              <div className="lp-steps">
                <article>
                  <span>01</span>
                  <div>
                    <h3>Pilih market</h3>
                    <p>Mulai dari kategori aset dan pair yang ingin kamu pantau.</p>
                  </div>
                </article>
                <article>
                  <span>02</span>
                  <div>
                    <h3>Baca market bias</h3>
                    <p>Lihat arah dan kekuatan bias pada trading style pilihanmu.</p>
                  </div>
                </article>
                <article>
                  <span>03</span>
                  <div>
                    <h3>Cek multi-timeframe</h3>
                    <p>Bandingkan sinyal antar-timeframe sebelum melanjutkan analisismu.</p>
                  </div>
                </article>
              </div>
            </section>

            <section className="lp-bottom-cta lp-container">
              <div>
                <div className="lp-overline">READY WHEN YOU ARE</div>
                <h2>Market bergerak.<br />Tetap punya perspektif.</h2>
              </div>
              <div>
                <button
                  className="lp-button"
                  onClick={() => navigate(currentUser ? 'workspace' : 'login')}
                >
                  Masuk ke workspace <span aria-hidden="true">↗</span>
                </button>
                <span className="lp-cta-small">Lanjutkan dengan akun Google</span>
              </div>
            </section>
          </main>

          <footer className="lp-footer lp-container">
            <a
              href="#landing"
              className="brand"
              onClick={e => {
                e.preventDefault();
                navigate('landing');
              }}
            >
              <span className="mark"><i></i><i></i><i></i></span>strength.
            </a>
            <span>strength. / ArahMarket • Market intelligence, simplified.</span>
            <a
              href="#login"
              onClick={e => {
                e.preventDefault();
                navigate('login');
              }}
            >
              Masuk
            </a>
          </footer>
        </section>
      )}

      {/* --- PAGE 2: LOGIN (EDITORIAL SPLIT AUTH) --- */}
      {route === 'login' && (
        <section className="page login-v2" id="login">
          <div className="auth-shell">
            <aside className="auth-brand">
              <a
                className="brand"
                href="#landing"
                onClick={e => {
                  e.preventDefault();
                  navigate('landing');
                }}
              >
                <span className="mark"><i></i><i></i><i></i></span>strength<span className="brand-dot">.</span>
              </a>
              <div className="auth-narrative">
                <div className="auth-kicker">THE MARKET, IN PERSPECTIVE</div>
                <h1>Lihat pasar.<br />Baca <em>arahnya.</em></h1>
                <p>Currency strength, market bias, dan multi-timeframe analysis. Semua dalam satu workspace.</p>
                <div className="auth-preview" aria-label="Ilustrasi tampilan analisis pasar">
                  <div className="preview-heading">
                    <span>MARKET SNAPSHOT</span>
                    <span className="preview-label">LIVE FLOW</span>
                  </div>
                  <div className="preview-pair">
                    <div>
                      <span className="auth-muted">Pair overview</span>
                      <strong>CAD / CHF</strong>
                    </div>
                    <span className="auth-bearish">↘ Bearish</span>
                  </div>
                  <div className="preview-styles">
                    <div>
                      <span>Scalping</span>
                      <strong>↘ Bearish</strong>
                      <small>3 / 3 TF aligned</small>
                    </div>
                    <div>
                      <span>Intraday</span>
                      <strong>↘ Bearish</strong>
                      <small>3 / 3 TF aligned</small>
                    </div>
                    <div>
                      <span>Swing</span>
                      <strong>↘ Bearish</strong>
                      <small>4 / 4 TF aligned</small>
                    </div>
                  </div>
                  <div className="preview-footer">
                    <span>Currency strength</span>
                    <span>Multi-timeframe confluence</span>
                  </div>
                </div>
              </div>
              <div className="auth-brand-footer">
                <span>Built for a clearer market view.</span>
                <span>01 / WORKSPACE</span>
              </div>
            </aside>

            <main className="auth-entry">
              <a
                className="auth-back"
                href="#landing"
                onClick={e => {
                  e.preventDefault();
                  navigate('landing');
                }}
              >
                <span aria-hidden="true">‹</span> Kembali ke beranda
              </a>

              <div className="auth-content">
                <div className="auth-emblem" aria-hidden="true">
                  <span className="mark"><i></i><i></i><i></i></span>
                </div>
                <div className="auth-kicker">YOUR TRADING WORKSPACE</div>
                <h2>Selamat datang<br />di strength.</h2>
                <p className="auth-intro">Masuk untuk melanjutkan analisis pasar.</p>

                {loginError && (
                  <div
                    className="error"
                    style={{
                      padding: '12px 16px',
                      background: 'var(--rose)',
                      borderRadius: '8px',
                      color: 'var(--red)',
                      fontSize: '13px',
                      marginBottom: '20px',
                      lineHeight: 1.5,
                    }}
                  >
                    {loginError}
                  </div>
                )}

                {currentUser ? (
                  <div
                    style={{
                      padding: '24px',
                      background: 'var(--card, #f7f9f8)',
                      borderRadius: '14px',
                      border: '1px solid #d1dcd1',
                      textAlign: 'center',
                    }}
                  >
                    {currentUser.photoURL ? (
                      <img
                        src={currentUser.photoURL}
                        alt={currentUser.displayName || 'User'}
                        style={{
                          width: '64px',
                          height: '64px',
                          borderRadius: '50%',
                          margin: '0 auto 14px',
                          border: '2px solid #247556',
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: '64px',
                          height: '64px',
                          borderRadius: '50%',
                          background: '#247556',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '24px',
                          fontWeight: 700,
                          margin: '0 auto 14px',
                        }}
                      >
                        {(currentUser.displayName || currentUser.email || 'U')[0].toUpperCase()}
                      </div>
                    )}
                    <h3 style={{ margin: '0 0 4px', fontSize: '18px', color: '#192c24' }}>
                      {currentUser.displayName || 'Trader'}
                    </h3>
                    <p style={{ margin: '0 0 16px', color: '#7b8b80', fontSize: '13px' }}>
                      {currentUser.email}
                    </p>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '5px 12px',
                        background: '#e9f3ed',
                        color: '#247556',
                        borderRadius: '20px',
                        fontSize: '12px',
                        fontWeight: 600,
                        marginBottom: '20px',
                      }}
                    >
                      <span>✓</span> Akun Terverifikasi
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <button
                        className="primary full"
                        style={{ padding: '12px', fontSize: '14px' }}
                        onClick={() => navigate('workspace')}
                      >
                        Buka Workspace Pasar →
                      </button>
                      <button
                        className="quiet full"
                        style={{ padding: '10px', fontSize: '13px', color: '#7c8b81' }}
                        onClick={handleLogout}
                      >
                        Ganti Akun / Logout
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      id="googleLogin"
                      className="google-login"
                      onClick={handleGoogleLogin}
                      disabled={isSigningIn}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                        <path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.23c1.89-1.74 2.99-4.31 2.99-7.36Z" />
                        <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.61-2.41l-3.23-2.51c-.9.6-2.05.96-3.38.96-2.6 0-4.81-1.76-5.6-4.12H3.06v2.59A10 10 0 0 0 12 22Z" />
                        <path fill="#FBBC05" d="M6.4 13.92A6 6 0 0 1 6.09 12c0-.67.11-1.31.31-1.92V7.49H3.06A10 10 0 0 0 2 12c0 1.61.38 3.14 1.06 4.51l3.34-2.59Z" />
                        <path fill="#EA4335" d="M12 5.96c1.47 0 2.79.51 3.82 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.94 5.49l3.34 2.59c.79-2.36 3-4.12 5.6-4.12Z" />
                      </svg>
                      <span>{isSigningIn ? 'Menghubungkan ke Google...' : 'Lanjutkan dengan Google'}</span>
                    </button>

                    <div className="auth-passwordless">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                        <rect x="5" y="10" width="14" height="11" rx="3" />
                        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                      </svg>
                      <span>Tanpa membuat kata sandi baru.</span>
                    </div>
                  </>
                )}
              </div>

              <footer className="auth-footer">
                <span>strength. / Market intelligence</span>
                <span>Indeks · Komoditas · Forex · Crypto</span>
              </footer>
            </main>
          </div>
        </section>
      )}

      {/* --- PAGE 3: 4-MARKET BOARD WORKSPACE --- */}
      {route === 'workspace' && (
        <section className="page" id="workspace">
          <main className="workspace">
            {/* Refined Topbar Navigation - Aligned with board and cards below */}
            <header className="topbar">
              <a
                className="brand"
                href="#landing"
                onClick={e => {
                  e.preventDefault();
                  navigate('landing');
                }}
                title="Kembali ke beranda"
              >
                <b aria-hidden="true"></b>
                <span>strength.</span>
              </a>

              <div className="actions">
                <button
                  className="theme-btn"
                  onClick={() => setIsDark(!isDark)}
                  aria-label="Ganti tema"
                  title={isDark ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}
                  type="button"
                >
                  ◐
                </button>

                <button
                  className="refresh-btn"
                  id="refreshData"
                  onClick={() => {
                    setTick(t => t + 1);
                    setLastDataUpdated(new Date());
                    showToast('Data diperbarui.');
                  }}
                  type="button"
                >
                  <span className="refresh-icon">↻</span> Refresh
                </button>

                {currentUser ? (
                  <>
                    <div className="user-profile">
                      {currentUser.photoURL ? (
                        <img
                          src={currentUser.photoURL}
                          alt={currentUser.displayName || 'User'}
                          className="avatar"
                          style={{ objectFit: 'cover' }}
                        />
                      ) : (
                        <span className="avatar">
                          {(currentUser.displayName || currentUser.email || 'U')[0].toUpperCase()}
                        </span>
                      )}
                      <div className="user-meta">
                        <span className="user">
                          {currentUser.displayName || currentUser.email?.split('@')[0]}
                        </span>
                        <span className="user-role">Market Workspace</span>
                      </div>
                    </div>
                    <button className="logout" id="logout" onClick={handleLogout} title="Keluar dari akun" type="button">
                      Logout
                    </button>
                  </>
                ) : (
                  <button
                    className="primary"
                    onClick={() => navigate('login')}
                    style={{ borderRadius: '10px', padding: '8px 14px', fontSize: '11px', fontWeight: 600 }}
                    type="button"
                  >
                    Masuk Akun
                  </button>
                )}
              </div>
            </header>

            {/* --- SECTION: 4-MARKET BOARD --- */}
            <section className="market-board" aria-label="Empat kategori pasar">
              {/* Board Header */}
              <div className="board-head between">
                <div>
                  <span className="eyebrow">Market workspace</span>
                  <h1>Semua pasar. Satu pandangan.</h1>
                </div>
                <div className="row wrap">
                  <input
                    id="boardSearch"
                    type="search"
                    className="search"
                    placeholder="Cari pair di semua pasar…"
                    value={boardSearch}
                    onChange={e => setBoardSearch(e.target.value)}
                  />
                  <select
                    id="boardDirection"
                    value={boardDirection}
                    onChange={e => setBoardDirection(e.target.value as any)}
                    aria-label="Filter arah"
                  >
                    <option value="all">Semua arah</option>
                    <option value="buy">Bullish</option>
                    <option value="sell">Bearish</option>
                  </select>
                  <button
                    className="icon-button"
                    onClick={() => setActiveModal('settings')}
                    aria-label="Pengaturan"
                  >
                    <svg><use href="#i-gear" /></svg>
                  </button>
                </div>
              </div>

              {/* --- GLOBAL TOOLBAR WITH COMBINED TRADING STYLES --- */}
              <div className="global-toolbar between">
                <div className="row wrap">
                  <span className="small muted">Trading style</span>
                  <div className="segments main" id="horizons" role="group" aria-label="Pilihan gabungan trading style">
                    <button
                      className={activeHorizons.has('scalp') ? 'active' : ''}
                      onClick={() => toggleHorizon('scalp')}
                      aria-pressed={activeHorizons.has('scalp')}
                      title="Klik untuk aktif/nonaktifkan Scalping"
                    >
                      Scalping
                    </button>
                    <button
                      className={activeHorizons.has('intra') ? 'active' : ''}
                      onClick={() => toggleHorizon('intra')}
                      aria-pressed={activeHorizons.has('intra')}
                      title="Klik untuk aktif/nonaktifkan Intraday"
                    >
                      Intraday
                    </button>
                    <button
                      className={activeHorizons.has('swing') ? 'active' : ''}
                      onClick={() => toggleHorizon('swing')}
                      aria-pressed={activeHorizons.has('swing')}
                      title="Klik untuk aktif/nonaktifkan Swing"
                    >
                      Swing
                    </button>
                  </div>
                </div>
              </div>

              {/* --- SPLIT NEWS: Economic Calendar & Market News Feed --- */}
              <section className="split-news" aria-label="Kalender ekonomi dan berita">
                {/* Economic Calendar Card */}
                <article className="cal-card">
                  <header className="cal-head">
                    <div className="eyebrow" style={{ fontSize: '9px', fontWeight: 800, color: 'var(--green)', letterSpacing: '1px', textTransform: 'uppercase' }}>
                      Economic Calendar
                    </div>
                    <h2 className="cal-title">Agenda Ekonomi</h2>
                    <div className="cal-sub">Jadwal rilis data dan pernyataan yang berpotensi menggerakkan pasar.</div>
                  </header>

                  <div className="cal-controls">
                    <div className="cal-days">
                      <button
                        className={calDay === 'today' ? 'active' : ''}
                        onClick={() => setCalDay('today')}
                        type="button"
                      >
                        Hari ini
                      </button>
                      <button
                        className={calDay === 'tomorrow' ? 'active' : ''}
                        onClick={() => setCalDay('tomorrow')}
                        type="button"
                      >
                        Besok
                      </button>
                      <button
                        className={calDay === 'week' ? 'active' : ''}
                        onClick={() => setCalDay('week')}
                        type="button"
                      >
                        Minggu ini
                      </button>
                    </div>
                    <span className="cal-zone">Zona waktu: WIB (UTC+7)</span>
                  </div>

                  <div className="cal-table-wrap">
                    <table className="cal-table">
                      <thead>
                        <tr>
                          <th>Waktu</th>
                          <th>Dampak</th>
                          <th>Mata uang</th>
                          <th>Event</th>
                          <th>Aktual</th>
                          <th>Perkiraan</th>
                          <th>Sebelumnya</th>
                        </tr>
                      </thead>
                      <tbody>
                        {calendarLoading ? (
                          <tr>
                            <td colSpan={7} style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--muted)' }}>
                              <span className="mono" style={{ fontSize: '11px' }}>Memuat jadwal kalender ekonomi...</span>
                            </td>
                          </tr>
                        ) : filteredCalendarEvents.length === 0 ? (
                          <tr>
                            <td colSpan={7} style={{ padding: '0' }}>
                              <div className="cal-empty-container">
                                <div className="cal-empty-icon" aria-hidden="true">
                                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                                    <line x1="16" y1="2" x2="16" y2="6"></line>
                                    <line x1="8" y1="2" x2="8" y2="6"></line>
                                    <line x1="3" y1="10" x2="21" y2="10"></line>
                                  </svg>
                                </div>
                                <div className="cal-empty-title">Belum ada agenda ekonomi terjadwal</div>
                                <p className="cal-empty-subtitle">
                                  Tidak ada rilis data berdampak untuk periode {calDay === 'today' ? 'hari ini' : calDay === 'tomorrow' ? 'besok' : 'minggu ini'}.
                                </p>
                              </div>
                            </td>
                          </tr>
                        ) : (
                          filteredCalendarEvents.slice(0, 8).map((ev, idx) => (
                            <tr key={ev.id || idx}>
                              <td className="cal-t mono">{ev.timeWib}</td>
                              <td>
                                <span className={`impact-pill ${ev.impact}`}>
                                  {ev.impactLabel}
                                </span>
                              </td>
                              <td className="cal-ccy">{ev.country}</td>
                              <td className="cal-name">
                                {ev.title}
                              </td>
                              <td className="cal-n mono">{ev.actual}</td>
                              <td className="cal-n mono">{ev.forecast}</td>
                              <td className="cal-n mono">{ev.previous}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="fj-foot">
                    <span>Data kalender rilis pasar</span>
                    <span className="mono">{filteredCalendarEvents.length > 0 ? `${filteredCalendarEvents.length} event terjadwal` : '— = belum tersedia'}</span>
                  </div>
                </article>

                {/* Market News Card (Without any external source names or links) */}
                <aside className="fj-card" aria-label="Berita pasar terbaru">
                  <header className="fj-head">
                    <h3>Berita Terbaru</h3>
                    <span className="fj-tag">Pasar</span>
                  </header>

                  {newsLoading ? (
                    <div style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: '11px' }}>
                      <span className="mono">Memuat aliran berita pasar terbaru...</span>
                    </div>
                  ) : !marketNews?.feature ? (
                    <div className="news-empty-container">
                      <div className="news-empty-icon" aria-hidden="true">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M19 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1m4 13a2 2 0 0 1-2-2V7m2 13a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z"></path>
                        </svg>
                      </div>
                      <div className="news-empty-title">Belum ada pembaruan berita aktif</div>
                      <p className="news-empty-subtitle">
                        Aliran berita dan pernyataan pasar real-time belum terhubung. Pembaruan akan tampil otomatis saat data diterima.
                      </p>
                    </div>
                  ) : (
                    <>
                      <article className="fj-feature">
                        <div className="fj-meta">
                          <span className="fj-type">{marketNews.feature.category}</span>
                          <span className="mono">{marketNews.feature.timeWib}</span>
                        </div>
                        <h4>{marketNews.feature.title}</h4>
                        {marketNews.feature.assets && marketNews.feature.assets.length > 0 && (
                          <div className="fj-assets">
                            {marketNews.feature.assets.map((asset: string) => (
                              <span key={asset}>{asset}</span>
                            ))}
                          </div>
                        )}
                      </article>

                      {marketNews.items && marketNews.items.length > 0 && (
                        <div className="fj-more">
                          {marketNews.items.map((item: any, idx: number) => (
                            <article className="fj-item" key={item.id || idx}>
                              <small className="mono">{item.timeWib} · {item.category}</small>
                              <p>{item.title}</p>
                            </article>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  <div className="fj-foot">
                    <span>Aliran berita pasar</span>
                    <span>{marketNews?.items?.length ? `Live · ${marketNews.items.length + 1} pembaruan` : 'Menunggu feed'}</span>
                  </div>
                </aside>
              </section>

              {/* Mobile categories nav */}
              <nav id="mobileCategories" className="mobile-categories" aria-label="Kategori pasar">
                {(['Indeks', 'Komoditas', 'Forex', 'Crypto'] as const).map(cat => (
                  <button
                    key={cat}
                    className={selectedCategory === cat ? 'active' : ''}
                    onClick={() => setSelectedCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </nav>

              {/* --- 4 ASSET COLUMNS GRID --- */}
              <div className="asset-grid" id="assetGrid">
                {(['Indeks', 'Komoditas', 'Forex', 'Crypto'] as const).map(cat => {
                  const allPairs = getCategoryPairs(cat);
                  const filtered = allPairs
                    .filter(p => (p.pair + ' ' + (p.name || '')).toLowerCase().includes(boardSearch.toLowerCase()))
                    .filter(p => {
                      if (boardDirection === 'buy') return p.value > 0;
                      if (boardDirection === 'sell') return p.value < 0;
                      return true;
                    })
                    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

                  const isExpanded = expandedCategories.has(cat);
                  let displayList = filtered;
                  if (!isExpanded) {
                    const top5 = filtered.slice(0, 5);
                    const sel = filtered.find(p => selectedCategory === cat && p.pair === selectedPair);
                    if (sel && !top5.includes(sel)) {
                      top5[4] = sel;
                    }
                    displayList = top5;
                  }

                  const isActiveCol = selectedCategory === cat;

                  return (
                    <div
                      key={cat}
                      className={`asset-column ${isActiveCol ? 'active-column' : ''}`}
                    >
                      {/* Column Header Button */}
                      <button
                        className={`asset-title ${isActiveCol ? 'active' : ''}`}
                        onClick={() => {
                          setSelectedCategory(cat);
                          if (filtered.length > 0) {
                            setSelectedPair(filtered[0].pair);
                          }
                        }}
                        aria-pressed={isActiveCol}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <span>{cat}</span>
                          {!getMarketStatus(cat).isOpen && (
                            <span
                              style={{
                                fontSize: '9px',
                                textTransform: 'uppercase',
                                padding: '1px 5px',
                                borderRadius: '4px',
                                background: isActiveCol ? 'rgba(0,0,0,0.25)' : 'var(--rose)',
                                color: isActiveCol ? '#ffffff' : 'var(--red)',
                                fontWeight: 700,
                              }}
                            >
                              Tutup
                            </span>
                          )}
                          {cat === 'Crypto' && (
                            <span
                              style={{
                                fontSize: '9px',
                                textTransform: 'uppercase',
                                padding: '1px 5px',
                                borderRadius: '4px',
                                background: isActiveCol ? 'rgba(0,0,0,0.25)' : 'var(--mint)',
                                color: isActiveCol ? '#ffffff' : 'var(--green)',
                                fontWeight: 700,
                              }}
                            >
                              24/7
                            </span>
                          )}
                        </span>
                        <span className="count">{allPairs.length} pair</span>
                      </button>

                      {/* Pairs Container */}
                      <div className="asset-pairs">
                        <div className="asset-list-label">
                          <span>Pair / Instrumen</span>
                          <span>Skor {activeHorizonsLabel}</span>
                        </div>
                        <div className="asset-pair-scroll">
                          {displayList.length > 0 ? (
                            displayList.map(p => {
                              const isSelected = selectedCategory === cat && selectedPair === p.pair;
                              return (
                                <button
                                  key={p.pair}
                                  className={`asset-pair ${isSelected ? 'selected' : ''}`}
                                  onClick={() => {
                                    setSelectedCategory(cat);
                                    setSelectedPair(p.pair);
                                  }}
                                  aria-pressed={isSelected}
                                >
                                  <span>
                                    <strong>{p.pair}</strong>
                                    <small>{(p.name || '').split(' / ')[0]}</small>
                                  </span>
                                  {p.hasRealData && p.value !== null ? (
                                    <span className={`asset-value ${p.value > 0 ? 'green' : p.value < 0 ? 'red' : ''}`}>
                                      <span className="mono">{signed(p.value)}%</span>
                                      <small>
                                        {p.value > 0.01 ? '▲ Bullish' : p.value < -0.01 ? '▼ Bearish' : '— Netral'}
                                        {p.streak && p.streak > 1 ? ` • Streak ${p.streak}` : ''}
                                      </small>
                                    </span>
                                  ) : (
                                    <span className="asset-value" style={{ opacity: 0.65 }}>
                                      <span className="mono" style={{ color: 'var(--muted)' }}>—</span>
                                      <small style={{ color: 'var(--muted)', fontSize: '10px' }}>
                                        {getMarketStatus(cat).isOpen ? 'Menunggu Feed' : 'Pasar Tutup'}
                                      </small>
                                    </span>
                                  )}
                                </button>
                              );
                            })
                          ) : (
                            <div className="board-empty">Tidak ada pair yang sesuai.</div>
                          )}
                        </div>

                        {/* List Footer */}
                        <div className="asset-list-footer">
                          <span>
                            {displayList.length} / {filtered.length}
                          </span>
                          {filtered.length > 5 ? (
                            <button
                              className="link-button"
                              onClick={() => {
                                const next = new Set(expandedCategories);
                                if (next.has(cat)) next.delete(cat);
                                else next.add(cat);
                                setExpandedCategories(next);
                              }}
                            >
                              {isExpanded ? 'Ringkas ke 5' : 'Lihat semua'}
                            </button>
                          ) : (
                            <span>Semua pair</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="board-note">
                Nilai mengikuti gabungan trading style aktif ({activeHorizonsLabel}). Data Forex aktif dari Currency Strength Index 24 Jam. Kategori Indeks, Komoditas, dan Kripto siap menerima webhook eksternal.
              </p>
            </section>

            {/* --- SECTION: SELECTED INSTRUMENT CARD --- */}
            <section id="instrumentDetail" className="panel">
              <div className="instrument-head">
                <div>
                  <span className="eyebrow">{selectedCategory} / Analisis pair</span>
                  <h2>{currentSelectedObj.pair}</h2>
                  <span className="muted small">{currentSelectedObj.name}</span>
                  <div className="row wrap" style={{ marginTop: '10px', gap: '8px', fontSize: '12px' }}>
                    {currentSelectedObj.hasRealData && currentSelectedObj.value !== null ? (
                      <>
                        <span className={`pill ${(currentSelectedObj.value || 0) >= 0 ? '' : 'red'}`} style={{ fontWeight: 700 }}>
                          ROC: {signed((currentSelectedObj as any).pct !== undefined ? (currentSelectedObj as any).pct : (currentSelectedObj.value || 0))}%
                        </span>
                        <span className={`pill ${(currentSelectedObj.value || 0) > 0.01 ? '' : (currentSelectedObj.value || 0) < -0.01 ? 'red' : ''}`} style={{ fontWeight: 700 }}>
                          Arah: {(currentSelectedObj.value || 0) > 0.01 ? '▲ BULLISH (LONG)' : (currentSelectedObj.value || 0) < -0.01 ? '▼ BEARISH (SHORT)' : '— NETRAL'}
                        </span>
                        {(currentSelectedObj as any).streak !== undefined && (currentSelectedObj as any).streak > 0 && (
                          <span className="pill" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
                            Streak: {(currentSelectedObj as any).streak} Bar {(currentSelectedObj as any).streakDir}
                          </span>
                        )}
                        {(currentSelectedObj as any).price !== undefined && (currentSelectedObj as any).price !== null && (currentSelectedObj as any).price > 0 && (
                          <span className="pill" style={{ background: 'var(--card)', color: 'var(--muted)', fontSize: '11px' }}>
                            Harga: ${(currentSelectedObj as any).price < 2 ? fmt((currentSelectedObj as any).price, 4) : fmt((currentSelectedObj as any).price, 2)}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="pill" style={{ background: 'rgba(255,255,255,0.06)', color: 'var(--muted)', fontSize: '11px' }}>
                        Status: {getMarketStatus(selectedCategory).isOpen ? 'Menunggu data webhook TradingView (Buka Pine Script Feed)' : 'Pasar Tutup (Akhir Pekan)'}
                      </span>
                    )}
                  </div>
                </div>
                <div className="pair-overall">
                  <span className="muted small">Bias Market</span>
                  <strong className={overallBias.color}>{overallBias.label}</strong>
                  <span className="small muted">{overallBias.sub}</span>
                  {!getMarketStatus(selectedCategory).isOpen && (
                    <span
                      className="pill small"
                      style={{
                        background: 'var(--rose)',
                        color: 'var(--red)',
                        fontSize: '10px',
                        padding: '2px 8px',
                        marginTop: '4px',
                        fontWeight: 600,
                      }}
                    >
                      ● Pasar Tutup (Akhir Pekan)
                    </span>
                  )}
                </div>
              </div>

              {/* --- HORIZON CARDS & PAIR CATALYST SIDE-BY-SIDE SPLIT --- */}
              <div className="pair-analysis-layout" role="region" aria-label="Analisis trading style dan konteks pasar">
                {/* Left: Active Trading Styles */}
                <div className="pair-horizons-col">
                  <div className="pair-horizons-grid">
                    {Array.from(activeHorizons).map(h => {
                      const summary = getHorizonSummary(currentSelectedObj, selectedCategory, h);
                      const updateInfo = getHorizonUpdateInfo(h, selectedCategory);
                      return (
                        <div className="horizon-detail" key={h}>
                          <div className="horizon-head">
                            <div>
                              <strong>{HORIZON_TITLES[h]}</strong>
                              <div
                                style={{
                                  fontSize: '11px',
                                  color: 'var(--muted)',
                                  marginTop: '2px',
                                  fontWeight: 400,
                                  letterSpacing: '-0.2px',
                                }}
                              >
                                {updateInfo.fullStr} • {updateInfo.relativeStr}
                              </div>
                            </div>
                            <span className={`horizon-direction ${summary.d.color}`}>
                              {summary.d.arrow}{' '}
                              {(Math.abs(summary.avg) >= 3 ? 'Strong ' : '') + summary.d.label}
                            </span>
                          </div>
                          <div className={`horizon-value mono ${summary.d.color}`}>
                            {signed(summary.avg)}
                          </div>
                          <div className="alignment">
                            <span>{summary.aligned}/{summary.values.length} TF searah</span>
                            <span>{Math.round((summary.aligned / summary.values.length) * 100)}%</span>
                          </div>
                          <div className="alignment-bar">
                            <i
                              style={{
                                width: `${(summary.aligned / summary.values.length) * 100}%`,
                                backgroundColor:
                                  summary.d.cls === 'buy'
                                    ? 'var(--green)'
                                    : summary.d.cls === 'sell'
                                    ? 'var(--red)'
                                    : 'var(--muted)',
                              }}
                            />
                          </div>
                          <div className="timeframe-directions">
                            {summary.values.map(v => {
                              const t = getDirectionInfo(v.value);
                              return (
                                <span
                                  key={v.tf}
                                  className={`tf-direction ${t.cls}`}
                                  title={`Disparitas ${signed(v.value)}`}
                                >
                                  <span>{v.tf}</span>
                                  <span>
                                    {t.arrow} {t.label}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <small className="horizon-demo">
                    Kartu analisis di atas secara otomatis menampilkan seluruh trading style yang Anda aktifkan ({activeHorizonsLabel}). Confluence dihitung dari keselarasan timeframe pada horizon terkait.
                  </small>
                </div>

                {/* Right: Clean, Institutional Pair Catalyst / News Panel */}
                <aside className="pair-catalyst-card" aria-label={`Katalis berita pasar ${currentSelectedObj.pair}`}>
                  <header className="pair-catalyst-head">
                    <div>
                      <span className="pair-cat-eyebrow">Sentimen &amp; Katalis</span>
                      <h3 className="pair-cat-title">Konteks Pasar {currentSelectedObj.pair}</h3>
                    </div>
                    <span className="pair-cat-badge">
                      <span className="pair-cat-dot"></span> Live
                    </span>
                  </header>

                  <div className="pair-catalyst-list">
                    {newsLoading ? (
                      <div className="pair-cat-empty">
                        <span className="mono">Memuat pembaruan berita...</span>
                      </div>
                    ) : pairRelevantNews.length === 0 ? (
                      <div className="pair-cat-empty">
                        <span>Belum ada rilis berita khusus untuk instrumen ini dalam beberapa jam terakhir.</span>
                      </div>
                    ) : (
                      pairRelevantNews.map((item: any, idx: number) => (
                        <article className="pair-cat-item" key={item.id || idx}>
                          <div className="pair-cat-item-meta">
                            <span className="pair-cat-tag">{item.category}</span>
                            <span className="mono pair-cat-time">{item.timeWib}</span>
                          </div>
                          <p className="pair-cat-text">{item.title}</p>
                          {item.assets && item.assets.length > 0 && (
                            <div className="pair-cat-assets">
                              {item.assets.map((asset: string) => (
                                <span key={asset} className="pair-cat-asset-pill">
                                  {asset}
                                </span>
                              ))}
                            </div>
                          )}
                        </article>
                      ))
                    )}
                  </div>

                  <footer className="pair-cat-foot">
                    <span>Filter kontekstual instrumen</span>
                    <span className="mono">Pembaruan otomatis</span>
                  </footer>
                </aside>
              </div>

              {/* --- TRADINGVIEW ADVANCED REAL-TIME CHART --- */}
              <div style={{ marginTop: '24px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <span className="small muted" style={{ fontWeight: 650 }}>
                    Grafik Interaktif TradingView — {currentSelectedObj.pair}
                  </span>
                  <span className="small muted" style={{ fontSize: '11px' }}>
                    Real-time candlestick &amp; drawing tools
                  </span>
                </div>
                <TradingViewChart
                  pair={currentSelectedObj.pair}
                  category={selectedCategory}
                  isDark={isDark}
                  activeHorizons={activeHorizons}
                  height={500}
                />
              </div>
            </section>

            {/* --- FOREX ANALYSIS DISCLOSURES --- */}
            {selectedCategory === 'Forex' && (
              <div id="forexAnalysis">
                <section id="overview">
                  <div className="workspace-head between">
                    <div>
                      <div className="eyebrow" style={{ fontSize: '10px', marginBottom: '6px' }}>
                        Workspace / Market intelligence
                      </div>
                      <h1>Analisis Forex</h1>
                      <p>Grafik currency strength &amp; multi-time matrix</p>
                    </div>
                    <div className="row">
                      <select
                        id="timeframe"
                        value={forexTimeframe}
                        onChange={e => setForexTimeframe(e.target.value)}
                        aria-label="Timeframe grafik"
                      >
                        {['5M', '10M', '15M', '1H', '2H', '3H', '4H', '6H', '8H'].map(tf => (
                          <option key={tf} value={tf}>{tf}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* 4 Stats */}
                  <div className="stats">
                    <div className="stat">
                      <div className="label">Mata uang terkuat (Rank #1)</div>
                      <strong className="green">
                        {strongestCurrency.code}{' '}
                        <span className="mono">{signed(getCurrencyRawLevel(strongestCurrency.code))}</span>
                      </strong>
                      <span className="sub">ROC ({forexTimeframe}): {signed(getCurrencyLiveStrength(strongestCurrency.code, forexTimeframe))}</span>
                    </div>
                    <div className="stat">
                      <div className="label">Mata uang terlemah (Rank #8)</div>
                      <strong className="red">
                        {weakestCurrency.code}{' '}
                        <span className="mono">{signed(getCurrencyRawLevel(weakestCurrency.code))}</span>
                      </strong>
                      <span className="sub">ROC ({forexTimeframe}): {signed(getCurrencyLiveStrength(weakestCurrency.code, forexTimeframe))}</span>
                    </div>
                    <div className="stat">
                      <div className="label">Bullish — Forex</div>
                      <strong className="green">{forexBuyCount}</strong>
                      <span className="sub">/ 28 pair</span>
                    </div>
                    <div className="stat">
                      <div className="label">Bearish — Forex</div>
                      <strong className="red">{forexSellCount}</strong>
                      <span className="sub">/ 28 pair</span>
                    </div>
                  </div>
                </section>

                {/* Details Accordion 1: Currency Strength Chart */}
                <details className="analysis-disclosure" id="chartDisclosure" open>
                  <summary>
                    Grafik Currency Strength <span>Grafik &amp; ranking mata uang</span>
                  </summary>

                  <div className="chart-layout">
                    <section className="panel chart-panel" id="chartPanel">
                      <div className="panel-head between">
                        <div>
                          <h3>Grafik Currency Strength</h3>
                          <span className="small muted">
                            Relative Strength Chart (8 Major Currencies)
                          </span>
                        </div>
                        <div className="cs-top-actions">
                          <button
                            className={`btn-cs-pill ${csRange === '2d' ? 'active' : ''}`}
                            onClick={() => setCsRange('2d')}
                          >
                            yesterday
                          </button>
                          <button
                            className={`btn-cs-pill ${csRange === '1d' ? 'active' : ''}`}
                            onClick={() => setCsRange('1d')}
                          >
                            today
                          </button>
                        </div>
                      </div>

                      {/* Currency Strength Chart Box (Exact layout from currency-strength.com) */}
                      <div className="cs-wrapper" style={{ padding: '0 16px 16px' }}>
                        <div className="cs-chart-box">
                          {/* Top-Right Legend */}
                          <div className="cs-header-row">
                            <div className="cs-legend-inline">
                              {DEFAULT_CURRENCIES.map(c => {
                                const isVis = visibleCurrencies.has(c.code);
                                return (
                                  <button
                                    key={c.code}
                                    className={`cs-legend-item ${isVis ? 'active' : 'dimmed'}`}
                                    onClick={() => {
                                      const next = new Set(visibleCurrencies);
                                      if (next.has(c.code)) {
                                        if (next.size === 1) {
                                          showToast('Garis terakhir tetap ditampilkan.');
                                          return;
                                        }
                                        next.delete(c.code);
                                      } else {
                                        next.add(c.code);
                                      }
                                      setVisibleCurrencies(next);
                                    }}
                                    title={`Klik untuk isolasi/sembunyikan ${c.code}`}
                                  >
                                    <span className="cs-dot" style={{ backgroundColor: c.color }} />
                                    <span>{c.code}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* SVG Chart Canvas */}
                          {activeSeriesData.length === 0 ? (
                            <div style={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)', fontSize: '13px' }}>
                              Menghubungkan ke live data currency strength...
                            </div>
                          ) : (
                          <svg
                            className="cs-svg-main"
                            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                            role="img"
                            aria-label="Currency Strength Line Chart"
                            onPointerMove={e => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              const mouseX = ((e.clientX - rect.left) / rect.width) * chartWidth;
                              if (!activeSeriesData || !activeSeriesData[0]?.values?.length) return;
                              const sampleValues = activeSeriesData[0].values;
                              const j = Math.max(
                                0,
                                Math.min(
                                  sampleValues.length - 1,
                                  Math.round(((mouseX - padLeft) / plotW) * (sampleValues.length - 1))
                                )
                              );
                              setHoverIndex(j);
                            }}
                            onPointerLeave={() => setHoverIndex(null)}
                          >
                            {/* Horizontal Gridlines & Y-Axis Labels */}
                            {yTicks.map(val => {
                              const y = getYFromVal(val);
                              const isZero = val === 0;
                              return (
                                <g key={val}>
                                  <line
                                    x1={padLeft}
                                    y1={y}
                                    x2={padLeft + plotW}
                                    y2={y}
                                    stroke={isZero ? '#718096' : '#edf2f7'}
                                    strokeWidth={isZero ? 1.3 : 1}
                                  />
                                  <text
                                    x={padLeft - 8}
                                    y={y + 4}
                                    textAnchor="end"
                                    fontSize="11px"
                                    fontWeight={isZero ? 700 : 400}
                                    fill={isZero ? '#1a202c' : '#4a5568'}
                                    fontFamily="ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
                                  >
                                    {val}
                                  </text>
                                </g>
                              );
                            })}

                            {/* Left Y-Axis Vertical Line */}
                            <line
                              x1={padLeft}
                              y1={padTop}
                              x2={padLeft}
                              y2={padTop + plotH}
                              stroke="#bfc9d3"
                              strokeWidth="1"
                            />

                            {/* X-Axis Vertical Gridlines and Ticks */}
                            {xTicks.map(tick => {
                              const x = getXFromTime(tick.time);
                              return (
                                <g key={tick.label + tick.time}>
                                  <line
                                    x1={x}
                                    y1={padTop}
                                    x2={x}
                                    y2={padTop + plotH}
                                    stroke="#f1f5f9"
                                    strokeWidth="1"
                                  />
                                  <line
                                    x1={x}
                                    y1={padTop + plotH}
                                    x2={x}
                                    y2={padTop + plotH + 4}
                                    stroke="#a0aec0"
                                    strokeWidth="1"
                                  />
                                  <text
                                    x={x}
                                    y={padTop + plotH + 18}
                                    textAnchor="middle"
                                    fontSize="11px"
                                    fontWeight={tick.isBold ? 700 : 400}
                                    fill="#2d3748"
                                    fontFamily="ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
                                  >
                                    {tick.label}
                                  </text>
                                </g>
                              );
                            })}

                            {/* Bottom X-Axis Horizontal Line */}
                            <line
                              x1={padLeft}
                              y1={padTop + plotH}
                              x2={padLeft + plotW}
                              y2={padTop + plotH}
                              stroke="#bfc9d3"
                              strokeWidth="1"
                            />

                            {/* Currency Series Lines */}
                            {DEFAULT_CURRENCIES.map(c => {
                              if (!visibleCurrencies.has(c.code)) return null;
                              const s = activeSeriesData.find(x => x.key === c.code);
                              if (!s || !s.values || s.values.length === 0) return null;
                              const pts = s.values
                                .map(([t, v]) => `${getXFromTime(t).toFixed(1)},${getYFromVal(v).toFixed(1)}`)
                                .join(' ');
                              return (
                                <polyline
                                  key={c.code}
                                  points={pts}
                                  fill="none"
                                  stroke={c.color}
                                  strokeWidth="1.6"
                                  strokeLinejoin="round"
                                  strokeLinecap="round"
                                />
                              );
                            })}

                            {/* Hover Vertical Guideline & Point Circles */}
                            {currentHoverData && (
                              <g>
                                <line
                                  x1={getXFromTime(currentHoverData.pointTime)}
                                  y1={padTop}
                                  x2={getXFromTime(currentHoverData.pointTime)}
                                  y2={padTop + plotH}
                                  stroke="#4a5568"
                                  strokeWidth="1"
                                  strokeDasharray="3 3"
                                />
                                {DEFAULT_CURRENCIES.map(c => {
                                  if (!visibleCurrencies.has(c.code)) return null;
                                  const s = activeSeriesData.find(x => x.key === c.code);
                                  if (!s || !s.values || hoverIndex === null) return null;
                                  const clampedIdx = Math.max(0, Math.min(s.values.length - 1, hoverIndex));
                                  const val = s.values[clampedIdx][1];
                                  return (
                                    <circle
                                      key={c.code}
                                      cx={getXFromTime(currentHoverData.pointTime)}
                                      cy={getYFromVal(val)}
                                      r="4"
                                      fill={c.color}
                                      stroke="#ffffff"
                                      strokeWidth="1.5"
                                    />
                                  );
                                })}
                              </g>
                            )}
                          </svg>
                          )}

                          {/* Hover Tooltip Popup */}
                          {currentHoverData && (
                            <div className="cs-live-tooltip">
                              <div style={{ fontWeight: 700, marginBottom: '6px', color: '#1a202c', borderBottom: '1px solid #e2e8f0', paddingBottom: '4px' }}>
                                {currentHoverData.timeLabel}
                              </div>
                              {currentHoverData.items.map(({ c, val }) => (
                                <div key={c.code} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '14px', marginBottom: '3px' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: c.color }} />
                                    <b>{c.code}</b>
                                  </span>
                                  <strong style={{ color: val >= 0 ? '#15803d' : '#b91c1c', fontFamily: 'monospace' }}>
                                    {val > 0 ? `+${fmt(val, 2)}` : fmt(val, 2)}
                                  </strong>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </section>

                    {/* Rankings Column */}
                    <aside className="panel ranking-panel">
                      <div className="panel-head between">
                        <div>
                          <h3>Peringkat mata uang</h3>
                          <span className="small muted">Data Real-Time {forexTimeframe}</span>
                        </div>
                        <span className="pill small" style={{ fontWeight: 600 }}>Live • Sync</span>
                      </div>
                      <div className="rankings">
                        {sortedCurrencies.map((c, i) => {
                          const rawVal = getCurrencyRawLevel(c.code);
                          const rocVal = getCurrencyLiveStrength(c.code, forexTimeframe);
                          const isPos = rawVal > 0;
                          const isNeg = rawVal < 0;
                          const pctWidth = Math.min(100, Math.max(8, ((rawVal + 40) / 90) * 100));
                          return (
                            <button
                              key={c.code}
                              className="rank-row"
                              onClick={() => {
                                setVisibleCurrencies(new Set([c.code]));
                                showToast(`Fokus grafik pada ${c.code}`);
                              }}
                              title={`Fokus ke ${c.code} (Indeks: ${signed(rawVal)}, ROC ${forexTimeframe}: ${signed(rocVal)})`}
                            >
                              <span className="muted" style={{ fontWeight: 700, minWidth: '18px' }}>#{i + 1}</span>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minWidth: '55px' }}>
                                <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: c.color }} />
                                <b>{c.code}</b>
                              </span>
                              <span className="track" style={{ height: '6px', borderRadius: '3px', background: 'var(--line)', overflow: 'hidden', flex: 1, margin: '0 8px' }}>
                                <span
                                  style={{
                                    width: `${pctWidth}%`,
                                    backgroundColor: c.color,
                                    display: 'block',
                                    height: '100%',
                                    borderRadius: '3px',
                                  }}
                                />
                              </span>
                              <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', minWidth: '60px' }}>
                                <span
                                  className="mono"
                                  style={{
                                    fontWeight: 700,
                                    fontSize: '11px',
                                    color: isPos ? '#15803d' : isNeg ? '#b91c1c' : 'var(--muted)',
                                  }}
                                >
                                  {signed(rawVal)}
                                </span>
                                <span className="small muted" style={{ fontSize: '9px' }}>
                                  ROC: {signed(rocVal)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </aside>
                  </div>
                </details>

                {/* Details Accordion 2: Multi-Time Matrix */}
                <details className="analysis-disclosure" id="matrixDisclosure">
                  <summary>
                    Multi-Time Matrix <span>8 mata uang • 9 timeframe (5M - 8H)</span>
                  </summary>

                  <section className="panel" id="heatmap" style={{ border: 'none' }}>
                    <div className="panel-head between">
                      <div>
                        <h3>Multi-Time Matrix</h3>
                        <span className="small muted">8 mata uang • 9 perspektif kekuatan (5M hingga 8H)</span>
                      </div>
                      <div className="row">
                        <label className="small muted" htmlFor="heatScope">Tampilan</label>
                        <select
                          id="heatScope"
                          value={heatScope}
                          onChange={e => setHeatScope(e.target.value as any)}
                          style={{ fontSize: '12px' }}
                        >
                          <option value="all">Semua timeframe</option>
                          <option value="active">Ikuti style aktif ({activeHorizonsLabel})</option>
                        </select>
                      </div>
                    </div>

                    <div className="table-scroll">
                      <table className="heatmap">
                        <thead>
                          <tr className="group">
                            <th></th>
                            <th colSpan={3}>Scalping</th>
                            <th colSpan={3}>Intraday</th>
                            <th colSpan={3}>Swing</th>
                            <th></th>
                          </tr>
                          <tr>
                            <th>Mata uang</th>
                            {['5M', '10M', '15M', '1H', '2H', '3H', '4H', '6H', '8H'].map(tf => (
                              <th key={tf}>{tf}</th>
                            ))}
                            <th>Keselarasan</th>
                          </tr>
                        </thead>
                        <tbody>
                          {DEFAULT_CURRENCIES.map(c => {
                            const tfs = ['5M', '10M', '15M', '1H', '2H', '3H', '4H', '6H', '8H'];
                            const activeTfs =
                              heatScope === 'all'
                                ? tfs
                                : Array.from(activeHorizons).flatMap(h => HORIZONS[h]);
                            const activeRocs = activeTfs.map(tf => getCurrencyLiveStrength(c.code, tf));
                            const posCount = activeRocs.filter(v => v > 0.05).length;
                            const negCount = activeRocs.filter(v => v < -0.05).length;
                            const alignment =
                              posCount > negCount ? 'Bullish' : negCount > posCount ? 'Bearish' : 'Netral';
                            const alignColor =
                              alignment === 'Bullish' ? 'var(--green)' : alignment === 'Bearish' ? 'var(--red)' : 'var(--muted)';

                            return (
                              <tr key={c.code}>
                                <td><b>{c.code}</b></td>
                                {tfs.map(tf => {
                                  const roc = getCurrencyLiveStrength(c.code, tf);
                                  const isBull = roc > 0.05;
                                  const isBear = roc < -0.05;
                                  const bg = isBull ? '#d3f0e2' : isBear ? '#f9e1e6' : '#eaf0ed';
                                  const textCol = isBull ? '#087353' : isBear ? '#b4405a' : '#566b61';
                                  return (
                                    <td key={tf}>
                                      <button
                                        className="heat-cell"
                                        style={{ backgroundColor: bg, color: textCol, fontWeight: 600 }}
                                        onClick={() => {
                                          setModalData({ code: c.code, name: c.name, tf, score: roc });
                                          setActiveModal('timeframeDetail');
                                        }}
                                        title={`${c.code} ${tf} ROC: ${signed(roc)}`}
                                      >
                                        {signed(roc)}
                                      </button>
                                    </td>
                                  );
                                })}
                                <td>
                                  <span className="small" style={{ color: alignColor, fontWeight: 650 }}>
                                    {alignment}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="heat-legend">
                      <span><i className="dot" style={{ color: '#efbac5' }} /> &lt; -0.05 Melemah</span>
                      <span><i className="dot" style={{ color: '#bac8c1' }} /> -0.05 s/d +0.05 Netral</span>
                      <span><i className="dot" style={{ color: '#8ed7b5' }} /> &gt; +0.05 Menguat</span>
                      <span style={{ marginLeft: 'auto' }}>Nilai ROC (kecepatan perubahan) per timeframe</span>
                    </div>
                  </section>
                </details>
              </div>
            )}

            {/* Footer */}
            <footer className="app-footer between wrap">
              <span>strength. / Market Intelligence • 4 Kategori Pasar • Multi-Horizon Confluence</span>
              <span className="mono">{clockTime}</span>
            </footer>
          </main>
        </section>
      )}

      {/* --- MODALS --- */}
      {activeModal === 'settings' && (
        <dialog open>
          <button className="icon-button close" onClick={() => setActiveModal(null)}>✕</button>
          <h2>Pengaturan workspace</h2>
          <div className="settings-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0' }}>
            <span>Tema tampilan</span>
            <button onClick={() => setIsDark(!isDark)}>
              {isDark ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'}
            </button>
          </div>
          <div className="settings-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0' }}>
            <span>Cloudflare Worker URL</span>
            <button onClick={() => setActiveModal('cloudflare')}>Konfigurasi Worker</button>
          </div>
          <div className="notice">
            Gaya trading (Scalping, Intraday, Swing) kini dapat digabungkan secara bebas di toolbar utama untuk menghitung rata-rata skor pasar dan bias market secara dinamis.
          </div>
        </dialog>
      )}

      {activeModal === 'cloudflare' && (
        <dialog open>
          <button className="icon-button close" onClick={() => setActiveModal(null)}>✕</button>
          <span className="eyebrow">Integrasi Webhook / Worker</span>
          <h2 style={{ marginTop: '12px' }}>Koneksi Data Eksternal</h2>
          <div className="field" style={{ marginTop: '16px' }}>
            <label>Alamat Webhook / Worker URL (Opsional)</label>
            <input
              type="text"
              value={workerInput}
              onChange={e => setWorkerInput(e.target.value)}
              placeholder="https://YOUR-WORKER.workers.dev (Kosongkan jika belum ada)"
            />
          </div>
          <div className="row wrap" style={{ marginTop: '12px' }}>
            <button className="primary" onClick={handleTestWorker} disabled={isTestingWorker || !workerInput.trim()}>
              {isTestingWorker ? 'Menguji...' : 'Test & Simpan Koneksi'}
            </button>
            <button
              className="quiet"
              onClick={() => {
                setWorkerInput('');
                setWorkerUrl('');
                localStorage.removeItem('fm_worker_url');
                setWorkerTestResult('Koneksi dikosongkan. Menunggu konfigurasi baru.');
                showToast('Koneksi worker dikosongkan.');
              }}
            >
              Hapus / Putuskan Koneksi
            </button>
          </div>
          {workerTestResult && (
            <div
              className="notice"
              style={{
                backgroundColor: workerTestResult.startsWith('Tersambung') ? 'var(--mint)' : 'var(--rose)',
                color: workerTestResult.startsWith('Tersambung') ? 'var(--green)' : 'var(--red)',
                marginTop: '15px',
              }}
            >
              {workerTestResult}
            </div>
          )}
        </dialog>
      )}

      {activeModal === 'timeframeDetail' && modalData && (
        <dialog open>
          <button className="icon-button close" onClick={() => setActiveModal(null)}>✕</button>
          <span className="eyebrow">Momentum Timeframe</span>
          <h2 style={{ marginTop: '12px' }}>{modalData.code} / {modalData.tf}</h2>
          <div
            className="mono"
            style={{
              fontSize: '40px',
              fontWeight: 700,
              color: modalData.score > 0.05 ? 'var(--green)' : modalData.score < -0.05 ? 'var(--red)' : 'var(--muted)',
              margin: '12px 0',
            }}
          >
            {signed(modalData.score)}
          </div>
          <p>
            {modalData.name} ({modalData.code}) memiliki momentum{' '}
            <strong>
              {modalData.score > 0.05 ? 'Bullish (Menguat)' : modalData.score < -0.05 ? 'Bearish (Melemah)' : 'Netral / Konsolidasi'}
            </strong>{' '}
            dalam rentang waktu {modalData.tf} terakhir dari feed data real-time.
          </p>
        </dialog>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="toast" role="status">
          {toastMessage}
        </div>
      )}

      {/* PWA Offline Indicator */}
      <OfflineIndicator />
    </>
  );
}
