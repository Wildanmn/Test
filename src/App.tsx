import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { User } from 'firebase/auth';
import { FlowSnapshot, StreakRecord } from './types/forex';
import {
  fetchFlowMonitorLatest,
  fetchFlowMonitorHistory,
  fetchFlowMonitorStreaks,
  testWorkerConnection,
} from './services/flowMonitorEngine';
import { TradingViewChart, getTradingViewSymbol } from './components/TradingViewChart';
import { OfflineIndicator } from './components/OfflineIndicator';
import { apiRequest } from './services/apiClient';
import {
  subscribeAuthState,
  isOwnerAdminUser,
  loginWithGoogle,
  logoutUser,
  getUserSettings,
  saveUserSettings,
  savePairAlertToFirestore,
  deletePairAlertFromFirestore,
  subscribePairAlertsFromFirestore,
  type PairAlertRule,
} from './services/firebase';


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

// --- ELEGANT ARAHMARKET LOGO COMPONENT ---
function ArahMarketLogo({ height = 36, className = "" }: { height?: number; className?: string }) {
  return (
    <div
      className={`arahmarket-brand-logo ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: `${height}px`,
        color: 'var(--ink)',
        textDecoration: 'none',
        userSelect: 'none'
      }}
    >
      <svg
        viewBox="0 0 460 110"
        style={{ height: '100%', width: 'auto', display: 'block', overflow: 'visible' }}
        xmlns="http://www.w3.org/2000/svg"
        aria-label="ArahMarket"
      >
        <defs>
          <linearGradient id="logoFacetLeft" x1="0%" y1="100%" x2="70%" y2="0%">
            <stop offset="0%" stopColor="#047857" />
            <stop offset="45%" stopColor="#059669" />
            <stop offset="85%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
          <linearGradient id="logoFacetFold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6ee7b7" />
            <stop offset="40%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
          <linearGradient id="logoFacetRight" x1="10%" y1="0%" x2="90%" y2="100%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="60%" stopColor="#047857" />
            <stop offset="100%" stopColor="#024d2e" />
          </linearGradient>
          <linearGradient id="logoCandle1" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#047857" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
          <linearGradient id="logoCandle2" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#059669" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
          <linearGradient id="logoCandle3" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#6ee7b7" />
          </linearGradient>
          <linearGradient id="logoArrow" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#059669" />
            <stop offset="50%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#6ee7b7" />
          </linearGradient>
          <filter id="logoElevation" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="3" stdDeviation="5" floodColor="#059669" floodOpacity="0.28" />
          </filter>
        </defs>

        <g transform="translate(6, 4)">
          {/* Emblem: 3D Origami A + Ascending Candlesticks + Piercing Breakout Arrow */}
          <g filter="url(#logoElevation)">
            <path d="M 8 98 L 48 18 C 51 12, 57 9, 64 12 L 72 16 C 78 19, 80 26, 76 32 L 46 98 L 8 98 Z" fill="url(#logoFacetLeft)" />
            <path d="M 48 18 C 51 12, 57 9, 64 12 L 78 20 C 82 23, 83 29, 79 34 L 64 64 L 52 40 Z" fill="url(#logoFacetFold)" opacity="0.95" />
            <path d="M 64 12 C 70 15, 73 22, 69 28 L 54 58 L 73 98 L 108 98 L 76 28 C 74 22, 76 16, 82 13 Z" fill="url(#logoFacetRight)" />

            <line x1="43" y1="58" x2="43" y2="95" stroke="#047857" strokeWidth="2" strokeLinecap="round" />
            <rect x="40" y="66" width="6" height="22" rx="1.5" fill="url(#logoCandle1)" />

            <line x1="55" y1="48" x2="55" y2="93" stroke="#059669" strokeWidth="2" strokeLinecap="round" />
            <rect x="52" y="56" width="6.5" height="30" rx="1.5" fill="url(#logoCandle2)" />

            <line x1="68" y1="40" x2="68" y2="90" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />
            <rect x="65" y="47" width="6.5" height="35" rx="1.5" fill="url(#logoCandle3)" />

            <path d="M 74 65 L 98 22 L 89 22 L 105 16 L 103 32 L 98 25 L 76 68 Z" fill="url(#logoArrow)" />
          </g>

          {/* Wordmark: ARAH (Seamless currentColor across light & dark themes) */}
          <g transform="translate(118, 6)" fill="currentColor">
            <path d="M 12 55 L 30 11 C 32 6, 36 6, 38 11 L 56 55 L 43 55 L 35 34 L 23 34 L 18 55 Z M 29 20 L 25 29 L 33 29 Z" />
            <path d="M 64 10 L 85 10 C 95 10, 101 15, 101 24 C 101 31, 96 36, 88 38 L 103 55 L 89 55 L 76 38 L 76 55 L 64 55 Z M 76 21 L 76 29 L 85 29 C 89 29, 91 27, 91 24 C 91 21, 89 21, 85 21 Z" />
            <path d="M 108 55 L 126 11 C 128 6, 132 6, 134 11 L 152 55 L 139 55 L 131 34 L 119 34 L 114 55 Z M 125 20 L 121 29 L 129 29 Z" />
            <path d="M 160 10 L 172 10 L 172 28 L 190 28 L 190 10 L 202 10 L 202 55 L 190 55 L 190 38 L 172 38 L 172 55 L 160 55 Z" />
          </g>

          {/* Subtitle: M A R K E T */}
          <g transform="translate(130, 80)" fill="var(--green)" fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif" fontWeight="800" fontSize="14.5" letterSpacing="14.5">
            <text x="0" y="0">MARKET</text>
          </g>
        </g>
      </svg>
    </div>
  );
}

export default function App() {
  // Hidden owner shortcut (Alt + T) to open Telegram alert settings without exposing UI to other users
  useEffect(() => {
    const handleAdminKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        setTelegramModalOpen(prev => !prev);
      } else if (e.key === 'Escape') {
        setShowQuickGuide(false);
      }
    };
    window.addEventListener('keydown', handleAdminKey);
    return () => {
      window.removeEventListener('keydown', handleAdminKey);
    };
  }, []);

  // Dark mode (default dark matching Bento Quant Terminal aesthetic, synced with localStorage)
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('strength-board-theme');
    return saved ? saved === 'dark' : true;
  });

  // Firebase Auth & Owner Role State
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isLoggingInOwner, setIsLoggingInOwner] = useState<boolean>(false);
  const isOwnerAdmin = isOwnerAdminUser(authUser);

  // Telegram Alert State & Auto-Scanner Config
  const [telegramModalOpen, setTelegramModalOpen] = useState<boolean>(false);
  const [telegramTab, setTelegramTab] = useState<'connect' | 'worker247' | 'custom' | 'logs'>('connect');
  const [tgWorkerUrl, setTgWorkerUrl] = useState<string>(() => {
    return localStorage.getItem('fm_worker_url') || '';
  });
  const [tgWorkerApiKey, setTgWorkerApiKey] = useState<string>('');
  const [tgWorkerStatus, setTgWorkerStatus] = useState<{
    checked: boolean;
    supports247: boolean;
    version: string;
    enabled?: boolean;
    lastScanAt?: number;
    logs?: Array<{ id: string; timeWib: string; pair: string; triggerType: string; direction: string; detail: string; ok: boolean; error?: string }>;
    message?: string;
  } | null>(null);
  const [isCheckingWorker247, setIsCheckingWorker247] = useState<boolean>(false);
  const [isSyncingWorker247, setIsSyncingWorker247] = useState<boolean>(false);
  const [isCopyingWorkerScript, setIsCopyingWorkerScript] = useState<boolean>(false);
  const [telegramServerConfigured, setTelegramServerConfigured] = useState<boolean>(false);
  const [telegramMaskedToken, setTelegramMaskedToken] = useState<string>('');
  const [telegramMaskedChatId, setTelegramMaskedChatId] = useState<string>('');
  const [telegramCustomToken, setTelegramCustomToken] = useState<string>('');
  const [telegramCustomChatId, setTelegramCustomChatId] = useState<string>('');
  const [telegramEnabled, setTelegramEnabled] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_auto_enabled') === 'true';
  });
  const [tgTriggerCross, setTgTriggerCross] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_trig_cross') !== 'false';
  });
  const [tgTriggerRetest, setTgTriggerRetest] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_trig_retest') !== 'false';
  });
  const [tgTriggerVwap, setTgTriggerVwap] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_trig_vwap') !== 'false';
  });
  const [tgTriggerEarlyShift, setTgTriggerEarlyShift] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_trig_early') === 'true';
  });
  const [tgRequireAPlus, setTgRequireAPlus] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_require_aplus') !== 'false';
  });
  const [tgOnlyLiquidSessions, setTgOnlyLiquidSessions] = useState<boolean>(() => {
    return localStorage.getItem('arah_tg_liquid_sessions') === 'true';
  });
  const [tgMinRvol, setTgMinRvol] = useState<number>(() => {
    const v = parseFloat(localStorage.getItem('arah_tg_min_rvol') || '1.0');
    return Number.isFinite(v) ? v : 1.0;
  });
  const [tgCooldown, setTgCooldown] = useState<number>(() => {
    const v = parseInt(localStorage.getItem('arah_tg_cooldown') || '30', 10);
    return Number.isFinite(v) ? v : 30;
  });
  const [tgTargetMode, setTgTargetMode] = useState<'top3' | 'all28' | 'custom'>(() => {
    const m = localStorage.getItem('arah_tg_target_mode');
    return m === 'all28' || m === 'custom' ? m : 'top3';
  });
  const [tgTargetPairs, setTgTargetPairs] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('arah_tg_target_pairs');
      return saved ? JSON.parse(saved) : ['EUR/USD', 'GBP/USD', 'USD/JPY'];
    } catch {
      return ['EUR/USD', 'GBP/USD', 'USD/JPY'];
    }
  });
  const [tgAlertLogs, setTgAlertLogs] = useState<
    Array<{ id: string; timeWib: string; pair: string; triggerType: string; direction: string; detail: string; ok: boolean; error?: string }>
  >([]);
  const [isSendingTelegram, setIsSendingTelegram] = useState<boolean>(false);
  const [isTestingTelegram, setIsTestingTelegram] = useState<boolean>(false);
  const [isSavingTgConfig, setIsSavingTgConfig] = useState<boolean>(false);
  const [isScanningTgNow, setIsScanningTgNow] = useState<boolean>(false);
  const [newRulePair, setNewRulePair] = useState<string>('EUR/USD');
  const [newRuleCondition, setNewRuleCondition] = useState<'abs_gte' | 'bull_gte' | 'bear_lte' | 'rank_extreme' | 'price_above' | 'price_below'>('abs_gte');
  const [newRuleThreshold, setNewRuleThreshold] = useState<string>('0.8');
  const [lastSentSignalKey, setLastSentSignalKey] = useState<string>('');
  const [chartHover, setChartHover] = useState<{ ts: number; source: 'raw' | 'vwap'; idx: number } | null>(null);
  const [entryHistoryFilter, setEntryHistoryFilter] = useState<'all' | 'indicator' | 'vwap'>('all');
  const [entryBiasScope, setEntryBiasScope] = useState<'current' | 'all_bias'>('current');
  const [onlyConfluenceFilter, setOnlyConfluenceFilter] = useState<boolean>(false);
  const [uiSimpleMode, setUiSimpleMode] = useState<boolean>(() => localStorage.getItem('arah_ui_mode') !== 'pro');
  const [showQuickGuide, setShowQuickGuide] = useState<boolean>(false);
  const [tvInterval, setTvInterval] = useState<'5' | '15' | '60' | '240'>('5');
  const [leftChartTab, setLeftChartTab] = useState<'indicator' | 'vwap'>('indicator');
  const [pairScope, setPairScope] = useState<'all' | 'major'>(() =>
    localStorage.getItem('arah_pair_scope') === 'major' ? 'major' : 'all'
  );
  const updatePairScope = (scope: 'all' | 'major') => {
    setPairScope(scope);
    if (scope === 'major' && selectedPair && !selectedPair.includes('USD')) {
      setSelectedPair('');
    }
    try {
      localStorage.setItem('arah_pair_scope', scope);
    } catch {
      // ignore storage errors
    }
  };
  const [isRefreshingSpin, setIsRefreshingSpin] = useState<boolean>(false);
  const setDashboardUiMode = (simple: boolean) => {
    setUiSimpleMode(simple);
    try {
      localStorage.setItem('arah_ui_mode', simple ? 'simple' : 'pro');
    } catch {
      // ignore storage errors
    }
  };
  const formatTierLabel = (tier?: string, fallback?: string) => {
    if (!uiSimpleMode) return fallback || 'Memuat VWAP...';
    switch (tier) {
      case 'strong':
        return 'Siap Entry · Ramai';
      case 'confirmed':
        return 'Siap Entry · Searah';
      case 'thin':
        return 'Volume Sepi';
      case 'divergent':
        return 'Tunggu Searah';
      default:
        return 'Memuat...';
    }
  };
  const formatRvolCue = (rv: number) => {
    if (!uiSimpleMode) return `${fmt(rv, 2)}x`;
    if (rv >= 1.15) return `${fmt(rv, 2)}x (Ramai)`;
    if (rv >= 0.85) return `${fmt(rv, 2)}x (Normal)`;
    return `${fmt(rv, 2)}x (Sepi)`;
  };
  const getRvolStatusWord = (rv: number) => {
    if (rv >= 1.15) return 'Ramai';
    if (rv >= 0.85) return 'Normal';
    return 'Sepi';
  };
  const [userName, setUserName] = useState<string>('');
  const [calDay, setCalDay] = useState<'today' | 'tomorrow' | 'week'>('today');
  const [calImpactFilter] = useState<'high_med' | 'high' | 'all'>('high_med');
  const [selectedEventForImpact, setSelectedEventForImpact] = useState<any | null>(null);
  const [tick, setTick] = useState<number>(0);
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [calendarHolidays, setCalendarHolidays] = useState<Array<{ title: string; country: string; date: string; dateWib: string; dateNy: string }>>([]);
  const [marketStatusInfo, setMarketStatusInfo] = useState<{
    isOpen: boolean;
    isClosed: boolean;
    isWeekend: boolean;
    isHoliday: boolean;
    holidayType: string;
    statusLabel: string;
    reasonDetail: string;
    reopenWib: string;
    holidayCurrencies: string[];
    activeHolidaysToday: Array<{ title: string; country: string; dateWib?: string }>;
  } | null>(null);
  const [calendarLoading, setCalendarLoading] = useState<boolean>(true);
  const [marketNews, setMarketNews] = useState<{ feature: any; items: any[] } | null>(null);
  const [newsLoading, setNewsLoading] = useState<boolean>(true);

  // Fetch live economic calendar, market holiday status, and market news
  useEffect(() => {
    let isMounted = true;
    async function loadLiveFeeds() {
      try {
        const [calRes, mktRes] = await Promise.allSettled([
          apiRequest<any>('/api/economic-calendar', { attachAuth: false }),
          apiRequest<any>('/api/market-status', { attachAuth: false }),
        ]);
        if (isMounted && calRes.status === 'fulfilled' && calRes.value) {
          if (Array.isArray(calRes.value.events)) setCalendarEvents(calRes.value.events);
          if (Array.isArray(calRes.value.holidays)) setCalendarHolidays(calRes.value.holidays);
        }
        if (isMounted && mktRes.status === 'fulfilled' && mktRes.value?.ok) {
          setMarketStatusInfo(mktRes.value);
        }
      } catch (err) {
        console.warn('Calendar/Market status fetch error:', err);
      } finally {
        if (isMounted) setCalendarLoading(false);
      }

      try {
        const newsData = await apiRequest<any>('/api/market-news', { attachAuth: false });
        if (isMounted && newsData?.feature) {
          setMarketNews({ feature: newsData.feature, items: newsData.items || [] });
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
  }, []);

  const filteredCalendarEvents = useMemo(() => {
    let list = calendarEvents;
    if (calDay === 'today') list = list.filter(e => e.dayType === 'today');
    else if (calDay === 'tomorrow') list = list.filter(e => e.dayType === 'tomorrow');

    if (calImpactFilter === 'high_med') {
      list = list.filter(e => e.impact === 'high' || e.impact === 'med');
    } else if (calImpactFilter === 'high') {
      list = list.filter(e => e.impact === 'high');
    }

    return list;
  }, [calendarEvents, calDay, calImpactFilter]);

  // Watchlist & Price / Strength-Divergence Alerts State
  const [watchlistPairs, setWatchlistPairs] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('arah_watchlist_pairs');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [pairAlerts, setPairAlerts] = useState<PairAlertRule[]>(() => {
    try {
      const saved = localStorage.getItem('arah_pair_alerts');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [alertSoundEnabled, setAlertSoundEnabled] = useState<boolean>(() => {
    return localStorage.getItem('arah_alert_sound') !== 'off';
  });

  const [externalPrefillPair, setExternalPrefillPair] = useState<string | null>(null);

  const playAlertChime = () => {
    if (!alertSoundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(587.33, now); // D5
      osc1.frequency.setValueAtTime(880, now + 0.12); // A5
      osc2.frequency.setValueAtTime(293.66, now); // D4
      osc2.frequency.setValueAtTime(440, now + 0.12); // A4
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.45);
      osc2.stop(now + 0.45);
    } catch {
      // ignore audio context restrictions
    }
  };

  // Subscribe to Firebase Auth & synchronize user settings + pair alerts when logged in
  useEffect(() => {
    let unsubAlerts: (() => void) | null = null;
    const unsubAuth = subscribeAuthState(user => {
      setAuthUser(user);
      if (user?.displayName) setUserName(user.displayName);

      if (unsubAlerts) {
        unsubAlerts();
        unsubAlerts = null;
      }

      if (user) {
        getUserSettings(user.uid)
          .then(settings => {
            if (!settings) return;
            if (Array.isArray(settings.watchlistPairs)) {
              setWatchlistPairs(prev =>
                Array.from(new Set([...settings.watchlistPairs!, ...prev])).slice(0, 30)
              );
            }
            if (typeof settings.alertSoundEnabled === 'boolean') {
              setAlertSoundEnabled(settings.alertSoundEnabled);
            }
            if (settings.workerUrl && !tgWorkerUrl) {
              setTgWorkerUrl(settings.workerUrl);
            }
          })
          .catch(() => {});

        unsubAlerts = subscribePairAlertsFromFirestore(user.uid, cloudRules => {
          if (Array.isArray(cloudRules) && cloudRules.length > 0) {
            setPairAlerts(cloudRules);
          }
        });
      }
    });

    return () => {
      unsubAuth();
      if (unsubAlerts) unsubAlerts();
    };
  }, []);

  // Sync Watchlist to localStorage (+ Firestore if signed in)
  useEffect(() => {
    try {
      localStorage.setItem('arah_watchlist_pairs', JSON.stringify(watchlistPairs));
    } catch {
      // ignore
    }
    if (authUser) {
      saveUserSettings({ userId: authUser.uid, watchlistPairs }).catch(() => {});
    }
  }, [watchlistPairs, authUser?.uid]);

  // Sync Alerts to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('arah_pair_alerts', JSON.stringify(pairAlerts));
    } catch {
      // ignore
    }
  }, [pairAlerts]);

  const handleOwnerGoogleLogin = async () => {
    setIsLoggingInOwner(true);
    try {
      const signed = await loginWithGoogle();
      if (isOwnerAdminUser(signed)) {
        showToast('Verifikasi pemilik berhasil.');
      } else {
        showToast('Akun login berhasil, namun bukan akun pemilik yang diizinkan.');
      }
    } catch (err: any) {
      showToast(err?.message || 'Gagal masuk dengan Google.');
    } finally {
      setIsLoggingInOwner(false);
    }
  };

  // Purge any legacy plaintext credentials stored in browser localStorage
  useEffect(() => {
    try {
      localStorage.removeItem('arah_tg_bot_token');
      localStorage.removeItem('arah_tg_chat_id');
      localStorage.removeItem('arah_tg_worker_key');
    } catch {
      // ignore storage access issues
    }
  }, []);

  // Clear sensitive transient inputs whenever the Telegram modal is closed
  useEffect(() => {
    if (!telegramModalOpen) {
      setTelegramCustomToken('');
      setTelegramCustomChatId('');
      setTgWorkerApiKey('');
    }
  }, [telegramModalOpen]);

  // Sync non-secret Telegram operational config ONLY when verified owner is authenticated
  useEffect(() => {
    if (!isOwnerAdmin) return;
    const savedEnabled = localStorage.getItem('arah_tg_auto_enabled') === 'true';

    apiRequest<any>('/api/telegram/auto-status')
      .then(serverData => {
        if (serverData?.ok) {
          if (serverData.maskedBotToken) {
            setTelegramServerConfigured(true);
            setTelegramMaskedToken(serverData.maskedBotToken);
          }
          if (serverData.maskedChatId) setTelegramMaskedChatId(serverData.maskedChatId);
          if (Array.isArray(serverData.logs)) setTgAlertLogs(serverData.logs);
        }

        const serverHasConfig = Boolean(serverData?.enabled || serverData?.hasCustomCredentials);
        if (savedEnabled) {
          const payload: Record<string, any> = {
            enabled: serverData?.enabled ? true : savedEnabled,
            runImmediate: false,
            triggerOnCross: localStorage.getItem('arah_tg_trig_cross') !== 'false',
            triggerOnRetestExpand: localStorage.getItem('arah_tg_trig_retest') !== 'false',
            triggerOnStrongVwap: localStorage.getItem('arah_tg_trig_vwap') !== 'false',
            triggerOnEarlyShift: localStorage.getItem('arah_tg_trig_early') === 'true',
            requireAPlusQuality: localStorage.getItem('arah_tg_require_aplus') !== 'false',
            onlyLiquidSessions: localStorage.getItem('arah_tg_liquid_sessions') === 'true',
            minRvol: parseFloat(localStorage.getItem('arah_tg_min_rvol') || '1.0') || 1.0,
            cooldownMinutes: parseInt(localStorage.getItem('arah_tg_cooldown') || '30', 10) || 30,
            targetMode: localStorage.getItem('arah_tg_target_mode') || 'top3',
            customPairs: (() => {
              try {
                return JSON.parse(localStorage.getItem('arah_tg_target_pairs') || '[]');
              } catch {
                return [];
              }
            })(),
          };

          if (!serverHasConfig || savedEnabled) {
            apiRequest<any>('/api/telegram/auto-config', {
              method: 'POST',
              body: payload,
            })
              .then(resData => {
                if (resData?.ok) {
                  if (typeof resData.enabled === 'boolean') setTelegramEnabled(resData.enabled);
                  if (typeof resData.requireAPlusQuality === 'boolean') setTgRequireAPlus(resData.requireAPlusQuality);
                  if (typeof resData.onlyLiquidSessions === 'boolean') setTgOnlyLiquidSessions(resData.onlyLiquidSessions);
                  if (typeof resData.triggerOnEarlyShift === 'boolean') setTgTriggerEarlyShift(resData.triggerOnEarlyShift);
                  if (resData.maskedBotToken) setTelegramMaskedToken(resData.maskedBotToken);
                  if (resData.maskedChatId) setTelegramMaskedChatId(resData.maskedChatId);
                }
              })
              .catch(() => {});
          }
        } else if (serverData?.ok && typeof serverData.enabled === 'boolean') {
          setTelegramEnabled(serverData.enabled);
        }
      })
      .catch(() => {});
  }, [isOwnerAdmin]);

  const refreshTelegramLogs = () => {
    if (!isOwnerAdmin) return;
    apiRequest<any>('/api/telegram/auto-status')
      .then(data => {
        if (data?.ok) {
          if (typeof data.enabled === 'boolean') setTelegramEnabled(data.enabled);
          if (typeof data.triggerOnCross === 'boolean') setTgTriggerCross(data.triggerOnCross);
          if (typeof data.triggerOnRetestExpand === 'boolean') setTgTriggerRetest(data.triggerOnRetestExpand);
          if (typeof data.triggerOnStrongVwap === 'boolean') setTgTriggerVwap(data.triggerOnStrongVwap);
          if (typeof data.triggerOnEarlyShift === 'boolean') setTgTriggerEarlyShift(data.triggerOnEarlyShift);
          if (typeof data.requireAPlusQuality === 'boolean') setTgRequireAPlus(data.requireAPlusQuality);
          if (typeof data.onlyLiquidSessions === 'boolean') setTgOnlyLiquidSessions(data.onlyLiquidSessions);
          if (typeof data.minRvol === 'number') setTgMinRvol(data.minRvol);
          if (typeof data.cooldownMinutes === 'number') setTgCooldown(data.cooldownMinutes);
          if (data.targetMode === 'top3' || data.targetMode === 'all28' || data.targetMode === 'custom') {
            setTgTargetMode(data.targetMode);
          }
          if (Array.isArray(data.customPairs)) setTgTargetPairs(data.customPairs);
          if (Array.isArray(data.logs)) setTgAlertLogs(data.logs);
          if (data.maskedBotToken) {
            setTelegramServerConfigured(true);
            setTelegramMaskedToken(data.maskedBotToken);
          }
          if (data.maskedChatId) setTelegramMaskedChatId(data.maskedChatId);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (telegramModalOpen && isOwnerAdmin) {
      refreshTelegramLogs();
    }
  }, [telegramModalOpen, isOwnerAdmin]);

  const handleTestTelegramNotification = async () => {
    if (!isOwnerAdmin) {
      showToast('Masuk sebagai pemilik terlebih dahulu.');
      return;
    }
    setIsTestingTelegram(true);
    try {
      const data = await apiRequest<any>('/api/telegram/test', {
        method: 'POST',
        body: {
          botToken: telegramCustomToken.trim() || undefined,
          chatId: telegramCustomChatId.trim() || undefined,
        },
      });
      if (data?.ok) {
        showToast('Berhasil: Pesan tes terkirim ke Telegram Anda.');
      }
    } catch (err: any) {
      showToast('Gagal: ' + (err?.message || 'Periksa koneksi internet.'));
    } finally {
      setIsTestingTelegram(false);
    }
  };

  const handleSaveTelegramAutoConfig = async (overrideEnabled?: boolean, runImmediate = true) => {
    if (!isOwnerAdmin) {
      showToast('Masuk sebagai pemilik terlebih dahulu.');
      return;
    }
    const nextEnabled = typeof overrideEnabled === 'boolean' ? overrideEnabled : telegramEnabled;
    setIsSavingTgConfig(true);
    try {
      localStorage.setItem('arah_tg_auto_enabled', String(nextEnabled));
      localStorage.setItem('arah_tg_trig_cross', String(tgTriggerCross));
      localStorage.setItem('arah_tg_trig_retest', String(tgTriggerRetest));
      localStorage.setItem('arah_tg_trig_vwap', String(tgTriggerVwap));
      localStorage.setItem('arah_tg_trig_early', String(tgTriggerEarlyShift));
      localStorage.setItem('arah_tg_require_aplus', String(tgRequireAPlus));
      localStorage.setItem('arah_tg_liquid_sessions', String(tgOnlyLiquidSessions));
      localStorage.setItem('arah_tg_min_rvol', String(tgMinRvol));
      localStorage.setItem('arah_tg_cooldown', String(tgCooldown));
      localStorage.setItem('arah_tg_target_mode', tgTargetMode);
      localStorage.setItem('arah_tg_target_pairs', JSON.stringify(tgTargetPairs));

      const data = await apiRequest<any>('/api/telegram/auto-config', {
        method: 'POST',
        body: {
          enabled: nextEnabled,
          runImmediate,
          botToken: telegramCustomToken.trim() || undefined,
          chatId: telegramCustomChatId.trim() || undefined,
          triggerOnCross: tgTriggerCross,
          triggerOnRetestExpand: tgTriggerRetest,
          triggerOnStrongVwap: tgTriggerVwap,
          triggerOnEarlyShift: tgTriggerEarlyShift,
          requireAPlusQuality: tgRequireAPlus,
          onlyLiquidSessions: tgOnlyLiquidSessions,
          minRvol: tgMinRvol,
          cooldownMinutes: tgCooldown,
          targetMode: tgTargetMode,
          customPairs: tgTargetPairs,
        },
      });
      if (data?.ok) {
        setTelegramEnabled(nextEnabled);
        if (data.maskedBotToken) {
          setTelegramServerConfigured(true);
          setTelegramMaskedToken(data.maskedBotToken);
        }
        if (data.maskedChatId) setTelegramMaskedChatId(data.maskedChatId);
        if (Array.isArray(data.logs)) setTgAlertLogs(data.logs);
        setTelegramCustomToken('');
        setTelegramCustomChatId('');
        if (tgWorkerUrl.trim() && tgWorkerApiKey.trim()) {
          apiRequest('/api/telegram/sync-worker', {
            method: 'POST',
            body: {
              workerUrl: tgWorkerUrl.trim(),
              workerApiKey: tgWorkerApiKey.trim(),
              enabled: nextEnabled,
              triggerOnCross: tgTriggerCross,
              triggerOnRetestExpand: tgTriggerRetest,
              triggerOnStrongVwap: tgTriggerVwap,
              triggerOnEarlyShift: tgTriggerEarlyShift,
              requireAPlusQuality: tgRequireAPlus,
              onlyLiquidSessions: tgOnlyLiquidSessions,
              minRvol: tgMinRvol,
              cooldownMinutes: tgCooldown,
              targetMode: tgTargetMode,
              customPairs: tgTargetPairs,
            },
          }).catch(() => {});
        }
        if (runImmediate) {
          if (data.scanResult?.errors?.length > 0 && (!data.scanResult || data.scanResult.sent === 0)) {
            showToast(`Disimpan, namun gagal kirim Telegram: ${data.scanResult.errors[0]}`);
          } else {
            showToast(data.message || 'Pengaturan Auto-Alert Telegram disimpan.');
          }
        }
      }
    } catch (err: any) {
      showToast('Gagal menyimpan pengaturan: ' + (err?.message || 'Error'));
    } finally {
      setIsSavingTgConfig(false);
    }
  };

  const handleCheckWorker247 = async () => {
    if (!isOwnerAdmin) return;
    if (!tgWorkerUrl.trim()) {
      showToast('Masukkan URL Cloudflare Worker terlebih dahulu.');
      return;
    }
    setIsCheckingWorker247(true);
    try {
      const data = await apiRequest<any>(
        `/api/telegram/worker-status?workerUrl=${encodeURIComponent(tgWorkerUrl.trim())}`,
        {
          headers: tgWorkerApiKey.trim() ? { 'X-Worker-Key': tgWorkerApiKey.trim() } : undefined,
        }
      );
      setTgWorkerStatus({
        checked: true,
        supports247: Boolean(data.supports247),
        version: data.version || 'unknown',
        enabled: data.enabled,
        lastScanAt: data.lastScanAt,
        logs: Array.isArray(data.logs) ? data.logs : undefined,
        message: data.message,
      });
    } catch (err: any) {
      showToast('Gagal memeriksa Worker: ' + (err?.message || 'Error'));
    } finally {
      setIsCheckingWorker247(false);
    }
  };

  const handleCopyWorkerScript247 = async () => {
    if (!isOwnerAdmin) return;
    setIsCopyingWorkerScript(true);
    try {
      const data = await apiRequest<any>('/api/telegram/worker-script');
      if (!data?.ok || !data.code) {
        showToast('Gagal mengambil kode Worker.');
        return;
      }
      await navigator.clipboard.writeText(data.code);
      showToast('Kode Cloudflare Worker v3.6.0 berhasil disalin ke clipboard.');
    } catch (err: any) {
      showToast('Gagal menyalin script: ' + (err?.message || 'Error'));
    } finally {
      setIsCopyingWorkerScript(false);
    }
  };

  const handleSyncToWorker247 = async () => {
    if (!isOwnerAdmin) return;
    if (!tgWorkerUrl.trim()) {
      showToast('Masukkan URL Cloudflare Worker Anda.');
      return;
    }
    setIsSyncingWorker247(true);
    try {
      await handleSaveTelegramAutoConfig(telegramEnabled, false);
      const data = await apiRequest<any>('/api/telegram/sync-worker', {
        method: 'POST',
        body: {
          workerUrl: tgWorkerUrl.trim(),
          workerApiKey: tgWorkerApiKey.trim(),
          enabled: telegramEnabled,
          triggerOnCross: tgTriggerCross,
          triggerOnRetestExpand: tgTriggerRetest,
          triggerOnStrongVwap: tgTriggerVwap,
          triggerOnEarlyShift: tgTriggerEarlyShift,
          requireAPlusQuality: tgRequireAPlus,
          onlyLiquidSessions: tgOnlyLiquidSessions,
          minRvol: tgMinRvol,
          cooldownMinutes: tgCooldown,
          targetMode: tgTargetMode,
          customPairs: tgTargetPairs,
        },
      });
      if (data?.ok) {
        showToast('Berhasil: Aturan operasional tersinkron ke Cloudflare Worker 24/7.');
        handleCheckWorker247();
      }
    } catch (err: any) {
      showToast('Gagal sinkron ke Worker: ' + (err?.message || 'Error'));
    } finally {
      setIsSyncingWorker247(false);
    }
  };

  const handleWorkerScanNow = async () => {
    if (!isOwnerAdmin || !tgWorkerUrl.trim()) return;
    setIsScanningTgNow(true);
    try {
      const data = await apiRequest<any>('/api/telegram/worker-scan', {
        method: 'POST',
        body: {
          workerUrl: tgWorkerUrl.trim(),
          workerApiKey: tgWorkerApiKey.trim(),
          force: true,
        },
      });
      if (data?.sent > 0) {
        showToast(`Worker 24/7 berhasil mengirim ${data.sent} sinyal ke Telegram.`);
      } else {
        showToast(data?.errors?.[0] || data?.skipped || 'Tidak ada sinyal yang dikirim.');
      }
      handleCheckWorker247();
    } catch (err: any) {
      showToast('Gagal scan dari Worker: ' + (err?.message || 'Error'));
    } finally {
      setIsScanningTgNow(false);
    }
  };

  const handleScanNowTelegram = async () => {
    if (!isOwnerAdmin) return;
    setIsScanningTgNow(true);
    try {
      await handleSaveTelegramAutoConfig(telegramEnabled, false);
      const data = await apiRequest<any>('/api/telegram/scan-now', {
        method: 'POST',
        body: {
          botToken: telegramCustomToken.trim() || undefined,
          chatId: telegramCustomChatId.trim() || undefined,
        },
      });
      if (Array.isArray(data?.logs)) setTgAlertLogs(data.logs);
      if (data?.ok && data.sent > 0) {
        showToast(`Berhasil: ${data.sent} sinyal alert dikirim ke Telegram.`);
      } else {
        showToast(data?.errors?.[0] || 'Tidak ada sinyal yang dikirim.');
      }
    } catch (err: any) {
      showToast('Gagal memindai: ' + (err?.message || 'Error'));
    } finally {
      setIsScanningTgNow(false);
    }
  };

  const handleSendCurrentSignalToTelegram = async (customPairObj?: any, customReason?: string) => {
    if (!isOwnerAdmin) return;
    const mkt = getMarketStatus('Forex');
    if (!mkt.isOpen) {
      showToast(`${mkt.statusLabel}: Tidak ada sinyal yang dikirim pada hari libur.`);
      return;
    }
    const pairData = customPairObj || currentSelectedObj;
    setIsSendingTelegram(true);
    try {
      const activeSummaries = Array.from(activeHorizons).map(h => {
        const hc = pairData?.horizonCrossMap?.[h];
        if (hc) {
          return {
            title: hc.title,
            dir: hc.direction,
            detail: `Cross ${hc.crossTimeWib}${hc.hasRetestBounce ? ` · Retest ${hc.retestTimeWib}` : ''} · ${signed(hc.currentSpread)}%`,
          };
        }
        const s = getHorizonSummary(pairData, selectedCategory, h);
        return {
          title: HORIZON_TITLES[h],
          dir: s.d.arrow + ' ' + s.d.label,
          detail: `${s.aligned}/${s.values.length} TF searah`,
        };
      });

      const dirLabel =
        pairData?.entryAction && pairData.entryAction !== 'WAIT'
          ? pairData.entryAction
          : overallBias.label;

      const data = await apiRequest<any>('/api/telegram/send-signal', {
        method: 'POST',
        body: {
          botToken: telegramCustomToken.trim() || undefined,
          chatId: telegramCustomChatId.trim() || undefined,
          signal: {
            pair: pairData.pair,
            category: selectedCategory,
            direction: dirLabel,
            value: pairData.value,
            price: pairData.price,
            alignedTfs: pairData.alignedTfs,
            totalTfs: pairData.totalTfs,
            qualityLabel:
              pairData.signalIntegrity === 'valid_running' && pairData.trendDurability === 'strong_run'
                ? 'Grade A+ · Konfluensi Penuh'
                : pairData.signalIntegrity === 'fakeout_risk'
                ? 'Grade C · Waspada Fakeout'
                : 'Grade A · Searah Tren Utama',
            matchupText: pairData.clearReasonText || pairData.matchupText,
            rawLineCrossWib: pairData.rawLineCrossWib,
            rawLineCrossAgo: pairData.rawLineCrossAgo,
            latestRawRetestWib: pairData.latestRawRetestWib,
            latestRawRetestAgo: pairData.latestRawRetestAgo,
            vwapInfo: pairData.vwapInfo,
            breakoutConfirmLabel: pairData.breakoutConfirmLabel,
            triggerReason: customReason || 'Kirim Sinyal Manual dari Workspace',
            triggerType: customReason ? 'custom_rule' : 'manual_card',
            horizons: activeSummaries,
          },
        },
      });

      if (data?.ok) {
        if (Array.isArray(data.logs)) setTgAlertLogs(data.logs);
        showToast(`Sinyal ${pairData.pair} berhasil dikirim ke Telegram.`);
      }
    } catch (err: any) {
      showToast('Gagal: ' + (err?.message || 'Error'));
    } finally {
      setIsSendingTelegram(false);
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
  const [selectedPair, setSelectedPair] = useState<string>('');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());

  // Forex detail settings
  const [forexTimeframe, setForexTimeframe] = useState<string>('5M');
  const [visibleCurrencies, setVisibleCurrencies] = useState<Set<string>>(
    () => new Set(DEFAULT_CURRENCIES.map(c => c.code))
  );
  const [csRange, setCsRange] = useState<'1d' | '2d'>('1d');
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [csLiveData, setCsLiveData] = useState<Array<{ key: string; values: [number, number][] }> | null>(null);
  const [liveForexQuotes, setLiveForexQuotes] = useState<Record<string, { price: number; changePct: number }>>({});
  const [forexVwapMap, setForexVwapMap] = useState<
    Record<
      string,
      {
        pair: string;
        spotPrice: number;
        vwap: number;
        vwapDiffPct: number;
        vwapBias: 'BUY' | 'SELL' | 'NEUTRAL';
        rvolNow: number;
        rvolPeak: number;
        vwaSlopePct: number;
        hasRealVolume: boolean;
        series: Array<{ t: number; price: number; vwap: number; rvol: number }>;
      }
    >
  >({});

  // Timestamp tracking when analysis data was last updated or changed
  const [lastDataUpdated, setLastDataUpdated] = useState<Date>(() => new Date());

  // Fetch real-time live currency-strength data, live forex spot quotes & volume-weighted VWAP/RVOL from server proxy
  useEffect(() => {
    let isCancelled = false;
    const fetchCs = async () => {
      try {
        const json = await apiRequest<any>(`/api/currency-strength-live?range=${csRange}`, {
          attachAuth: false,
        });
        if (!isCancelled && json?.data && Array.isArray(json.data) && json.data.length > 0) {
          setCsLiveData(json.data);
          setLastDataUpdated(new Date());
        }
      } catch {
        // silent fallback
      }
    };
    const fetchQuotes = async () => {
      try {
        const json = await apiRequest<any>('/api/forex-quotes', { attachAuth: false });
        if (!isCancelled && json?.quotes && typeof json.quotes === 'object') {
          setLiveForexQuotes(json.quotes);
        }
      } catch {
        // silent fallback
      }
    };
    const fetchVwap = async () => {
      try {
        const json = await apiRequest<any>('/api/forex-vwap', { attachAuth: false });
        if (!isCancelled && json?.pairs && typeof json.pairs === 'object') {
          setForexVwapMap(json.pairs);
        }
      } catch {
        // silent fallback
      }
    };
    fetchCs();
    fetchQuotes();
    fetchVwap();
    const interval = setInterval(fetchCs, 12000);
    const quotesInterval = setInterval(fetchQuotes, 25000);
    const vwapInterval = setInterval(fetchVwap, 30000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
      clearInterval(quotesInterval);
      clearInterval(vwapInterval);
    };
  }, [csRange]);

  const [heatScope, setHeatScope] = useState<'all' | 'active'>('all');
  const [showAllNews, setShowAllNews] = useState<boolean>(false);
  const [newsLang, setNewsLang] = useState<'bilingual' | 'id' | 'en'>('bilingual');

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

  // Sync theme on both <html> (Tailwind v4 dark:) and <body> (legacy/modal vars)
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      document.body.classList.add('dark');
      localStorage.setItem('strength-board-theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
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

  // Smart Polling: Poll Worker Data when tab is visible
  useEffect(() => {

    let isMounted = true;
    let streakCounter = 0;

    const loadData = async () => {
      // Pause if tab is hidden to save Cloudflare Worker limits
      if (typeof document !== 'undefined' && document.hidden) return;

      const effectiveWorkerUrl = isOwnerAdmin ? workerUrl : '';
      try {
        const res = await fetchFlowMonitorLatest(effectiveWorkerUrl);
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
          const streakRes = await fetchFlowMonitorStreaks(effectiveWorkerUrl);
          if (isMounted && streakRes.streaks) {
            setStreaks(streakRes.streaks);
          }
        } catch (err) {
          // ignore
        }
        try {
          const histRes = await fetchFlowMonitorHistory(effectiveWorkerUrl);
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
  }, [workerUrl, liveAuto, isOwnerAdmin]);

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

  // Unified Currency Strength across all active trading styles (Scalping / Intraday / Swing)
  const getCurrencyCompositeStrength = (code: string) => {
    let sum = 0;
    let count = 0;
    for (const h of activeHorizons) {
      const frames = HORIZONS[h];
      const hAvg = frames.reduce((acc, tf) => acc + getCurrencyLiveStrength(code, tf), 0) / frames.length;
      sum += hAvg;
      count++;
    }
    const rocAvg = count > 0 ? sum / count : 0;
    if (Math.abs(rocAvg) > 0.0001) {
      return Number(rocAvg.toFixed(2));
    }
    return Number((getCurrencyRawLevel(code) * 0.05).toFixed(2));
  };

  const getTone = (v: number) => (v > 5.4 ? 'var(--green)' : v < 4.6 ? 'var(--red)' : 'var(--muted)');

  const DIRECTION_THRESHOLD = 0.01;

  const getDirectionInfo = (v: number) => {
    if (v > DIRECTION_THRESHOLD) return { label: 'Bullish', arrow: '▲', cls: 'buy', color: 'green' };
    if (v < -DIRECTION_THRESHOLD) return { label: 'Bearish', arrow: '▼', cls: 'sell', color: 'red' };
    return { label: 'Neutral', arrow: '—', cls: 'neutral', color: 'muted' };
  };

  const getStrengthDescriptor = (v: number) => {
    const abs = Math.abs(v);
    if (abs <= DIRECTION_THRESHOLD) return '';
    if (abs >= 0.15) return 'Strong ';
    if (abs >= 0.05) return 'Moderate ';
    return '';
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

  const getGoodFridayStr = (year: number): string => {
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
  };

  const getNyTimeParts = (ms: number) => {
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
    return {
      weekday,
      hour,
      minute,
      year: Number(map.year),
      dateStr: `${map.year}-${map.month}-${map.day}`,
      mmdd: `${map.month}-${map.day}`,
    };
  };

  const getMarketStatus = (category: string, refTime: number = Date.now()) => {
    if (category === 'Crypto') {
      return {
        isOpen: true,
        statusLabel: '24/7 Live',
        isWeekend: false,
        isHoliday: false,
        reasonDetail: 'Pasar Crypto aktif 24/7.',
        reopenWib: '',
        holidayCurrencies: [] as string[],
        activeHolidaysToday: [] as Array<{ title: string; country: string; dateWib?: string }>,
        lastCloseTime: refTime,
      };
    }

    const ny = getNyTimeParts(refTime);
    const isWeekend =
      (ny.weekday === 5 && ny.hour >= 17) ||
      ny.weekday === 6 ||
      (ny.weekday === 0 && ny.hour < 17);

    // Estimate last close timestamp (Friday 17:00 NY ET)
    const d = new Date(refTime);
    const utcDay = d.getUTCDay();
    const fridayClose = new Date(refTime);
    let daysToSub = 0;
    if (utcDay === 5) daysToSub = 0;
    else if (utcDay === 6) daysToSub = 1;
    else if (utcDay === 0) daysToSub = 2;
    fridayClose.setUTCDate(fridayClose.getUTCDate() - daysToSub);
    fridayClose.setUTCHours(21, 0, 0, 0);

    // Check NY trading session date for fixed/Easter global holidays
    const sessionNy = getNyTimeParts(refTime + (ny.hour >= 17 ? 7 * 3600 * 1000 : 0));
    let globalHolidayName = '';
    if (sessionNy.mmdd === '01-01') globalHolidayName = 'Hari Libur Tahun Baru (1 Jan)';
    else if (sessionNy.mmdd === '12-25') globalHolidayName = 'Hari Libur Natal (25 Des)';
    else if (sessionNy.dateStr === getGoodFridayStr(sessionNy.year)) globalHolidayName = 'Hari Libur Jumat Agung (Good Friday)';

    const todayWibStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(refTime));

    const activeHolidaysLocal = calendarHolidays.filter(
      h => h.dateNy === sessionNy.dateStr || h.dateNy === ny.dateStr || h.dateWib === todayWibStr
    );
    const holidayCcysLocal = Array.from(new Set(activeHolidaysLocal.map(h => h.country).filter(Boolean)));
    const isCalMajorLocal =
      holidayCcysLocal.includes('ALL') ||
      (holidayCcysLocal.includes('USD') && (holidayCcysLocal.includes('EUR') || holidayCcysLocal.includes('GBP') || holidayCcysLocal.length >= 3)) ||
      holidayCcysLocal.length >= 4;

    // Check live csLiveData feed staleness (>= 120m stale indicates market holiday / feed closed)
    let isFeedFrozen = false;
    if (csLiveData && csLiveData.length > 0 && csLiveData[0]?.values?.length > 0) {
      const vals = csLiveData[0].values;
      const lastTs = vals[vals.length - 1][0];
      if (refTime - lastTs >= 120 * 60 * 1000) {
        isFeedFrozen = true;
      }
    }

    // Prefer authoritative server market status when synced, combined with client checks
    if (marketStatusInfo && !marketStatusInfo.isOpen) {
      return {
        isOpen: false,
        statusLabel: marketStatusInfo.statusLabel,
        isWeekend: marketStatusInfo.isWeekend,
        isHoliday: marketStatusInfo.isHoliday,
        reasonDetail: marketStatusInfo.reasonDetail,
        reopenWib: marketStatusInfo.reopenWib,
        holidayCurrencies: marketStatusInfo.holidayCurrencies || holidayCcysLocal,
        activeHolidaysToday: marketStatusInfo.activeHolidaysToday || activeHolidaysLocal,
        lastCloseTime: fridayClose.getTime(),
      };
    }

    if (isWeekend) {
      return {
        isOpen: false,
        statusLabel: 'Pasar Libur (Akhir Pekan)',
        isWeekend: true,
        isHoliday: true,
        reasonDetail: 'Pasar Forex sedang tutup akhir pekan. Sinyal entry dan auto-alert dihentikan sampai pasar buka kembali.',
        reopenWib: marketStatusInfo?.reopenWib || 'Senin pagi WIB',
        holidayCurrencies: marketStatusInfo?.holidayCurrencies || holidayCcysLocal,
        activeHolidaysToday: marketStatusInfo?.activeHolidaysToday || activeHolidaysLocal,
        lastCloseTime: fridayClose.getTime(),
      };
    }

    if (globalHolidayName || isCalMajorLocal || isFeedFrozen) {
      const lbl = globalHolidayName
        ? `Pasar Libur (${globalHolidayName})`
        : isCalMajorLocal
        ? 'Pasar Libur (Bank Holiday Pusat Utama)'
        : 'Pasar Libur (Data Pasar Tidak Aktif)';
      return {
        isOpen: false,
        statusLabel: lbl,
        isWeekend: false,
        isHoliday: true,
        reasonDetail:
          globalHolidayName
            ? `Terdeteksi ${globalHolidayName}. Sinyal entry dan auto-alert dinonaktifkan selama hari libur.`
            : isCalMajorLocal
            ? 'Mayoritas pusat pasar mata uang utama sedang libur Bank Holiday. Tidak ada sinyal pada hari libur.'
            : 'Data pasar tidak bergerak > 2 jam (hari libur pasar). Sinyal dihentikan sementara.',
        reopenWib: marketStatusInfo?.reopenWib || 'Sesi pasar aktif berikutnya',
        holidayCurrencies: marketStatusInfo?.holidayCurrencies || holidayCcysLocal,
        activeHolidaysToday: marketStatusInfo?.activeHolidaysToday || activeHolidaysLocal,
        lastCloseTime: refTime,
      };
    }

    const activeHolidayCcys = marketStatusInfo?.holidayCurrencies?.length
      ? marketStatusInfo.holidayCurrencies
      : holidayCcysLocal;

    return {
      isOpen: true,
      statusLabel: activeHolidayCcys.length > 0 ? `Pasar Buka (Bank Holiday: ${activeHolidayCcys.join(', ')})` : 'Pasar Buka',
      isWeekend: false,
      isHoliday: false,
      reasonDetail: marketStatusInfo?.reasonDetail || '',
      reopenWib: '',
      holidayCurrencies: activeHolidayCcys,
      activeHolidaysToday: marketStatusInfo?.activeHolidaysToday || activeHolidaysLocal,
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

  const sortedCurrencies = useMemo(() => {
    return [...DEFAULT_CURRENCIES].sort((a, b) => {
      const diff = getCurrencyCompositeStrength(b.code) - getCurrencyCompositeStrength(a.code);
      if (Math.abs(diff) > 0.001) return diff;
      return getCurrencyRawLevel(b.code) - getCurrencyRawLevel(a.code);
    });
  }, [csLiveData, activeHorizons, tick]);

  const strongestCurrency = sortedCurrencies[0];
  const weakestCurrency = sortedCurrencies[sortedCurrencies.length - 1];

  const currencyRankMap = useMemo(() => {
    const map: Record<string, number> = {};
    sortedCurrencies.forEach((c, idx) => {
      map[c.code] = idx + 1;
    });
    return map;
  }, [sortedCurrencies]);

  type CurrencyShiftInfo = {
    code: string;
    name: string;
    currRank: number;
    currScore: number;
    isStrongNow: boolean;
    hasFlipped: boolean;
    turnedWib: string;
    turnedAgo: string;
    turnedTs: number;
    sinceWib: string;
    prevExtremeRank: number;
    prevStartWib: string;
    prevEndWib: string;
    prevStartedAtEdge: boolean;
    rankDelta2h: number;
    isSignificantShift: boolean;
    headlineNote: string;
    earlyWarning: 'weakening' | 'strengthening' | null;
    earlyTurnWib: string;
    earlyTurnAgo: string;
    earlyTurnTs: number;
    earlyExtremeScore: number;
    earlyExtremeRank: number;
    earlyExtremeWib: string;
    earlyRawDelta15m: number;
    earlyPriority: number;
  };

  const currencyShiftTracker = useMemo(() => {
    const byCode: Record<string, CurrencyShiftInfo> = {};
    const empty = {
      byCode,
      recentShifts: [] as CurrencyShiftInfo[],
      earlyAlerts: [] as CurrencyShiftInfo[],
    };
    if (!csLiveData || csLiveData.length === 0) return empty;

    const seriesMap: Record<string, Array<[number, number]>> = {};
    let minLen = Infinity;
    for (const c of DEFAULT_CURRENCIES) {
      const s = csLiveData.find(item => item.key === c.code);
      if (!s || !s.values || s.values.length < 16) return empty;
      seriesMap[c.code] = s.values;
      if (s.values.length < minLen) minLen = s.values.length;
    }
    if (!Number.isFinite(minLen) || minLen < 16) return empty;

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
    const activeHorizonArr = Array.from(activeHorizons);
    const startIdx = Math.min(minLen - 8, 12);
    const refSeries = seriesMap[DEFAULT_CURRENCIES[0].code];
    const latestTs = refSeries[minLen - 1][0];

    const fmtWibClock = (ms: number) =>
      new Date(ms)
        .toLocaleTimeString('id-ID', {
          timeZone: 'Asia/Jakarta',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
        .replace(':', '.');

    const fmtAgoShort = (mins: number) => {
      if (mins < 60) return `${mins} mnt lalu`;
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return m > 0 ? `${h}j ${m}m lalu` : `${h} jam lalu`;
    };

    const evalScoreAt = (code: string, idx: number) => {
      const vals = seriesMap[code];
      const lastVal = vals[idx][1];
      let hSum = 0;
      let hCount = 0;
      for (const h of activeHorizonArr) {
        const frames = HORIZONS[h];
        let fSum = 0;
        for (const tf of frames) {
          const offset = Math.min(idx, tfOffsets[tf] || 1);
          const prevVal = vals[idx - offset][1];
          fSum += lastVal - prevVal;
        }
        hSum += fSum / frames.length;
        hCount++;
      }
      const roc = hCount > 0 ? hSum / hCount : 0;
      if (Math.abs(roc) > 0.0001) return Number(roc.toFixed(2));
      return Number((lastVal * 0.05).toFixed(2));
    };

    const timelineScores: Record<string, number[]> = {};
    const timelineRanks: Record<string, number[]> = {};
    for (const c of DEFAULT_CURRENCIES) {
      timelineScores[c.code] = new Array(minLen).fill(0);
      timelineRanks[c.code] = new Array(minLen).fill(4);
    }

    for (let idx = startIdx; idx < minLen; idx++) {
      const barArr = DEFAULT_CURRENCIES.map(c => ({
        code: c.code,
        score: evalScoreAt(c.code, idx),
        raw: seriesMap[c.code][idx][1],
      })).sort((a, b) => {
        const diff = b.score - a.score;
        if (Math.abs(diff) > 0.001) return diff;
        return b.raw - a.raw;
      });
      barArr.forEach((item, rIdx) => {
        timelineScores[item.code][idx] = item.score;
        timelineRanks[item.code][idx] = rIdx + 1;
      });
    }

    const lastIdx = minLen - 1;
    const ref2hIdx = Math.max(startIdx, lastIdx - 24);
    const sinceStartWib = `${fmtWibClock(refSeries[startIdx][0])} WIB`;

    for (const c of DEFAULT_CURRENCIES) {
      const scores = timelineScores[c.code];
      const ranks = timelineRanks[c.code];
      const currScore = scores[lastIdx];
      const currRank = ranks[lastIdx];
      const isStrongNow = currScore >= 0;
      const currDir = isStrongNow ? 1 : -1;
      const rankDelta2h = ranks[ref2hIdx] - currRank;

      // Locate most recent meaningful zero-crossing into the current direction
      let flipIdx = -1;
      for (let i = lastIdx; i > startIdx; i--) {
        if (scores[i] * currDir > 0 && scores[i - 1] * currDir <= 0) {
          // Verify previous opposite phase had real conviction (>= 0.03) or lasted >= 2 bars
          let hadConviction = false;
          for (let k = i - 1; k >= Math.max(startIdx, i - 24); k--) {
            if (scores[k] * currDir > 0.02) break;
            if (scores[k] * currDir <= -0.03) {
              hadConviction = true;
              break;
            }
          }
          if (hadConviction) {
            flipIdx = i;
            break;
          }
        }
      }

      const hasFlipped = flipIdx > startIdx;
      const turnedTs = hasFlipped ? refSeries[flipIdx][0] : refSeries[startIdx][0];
      const turnedWib = `${fmtWibClock(turnedTs)} WIB`;
      const turnedAgo = fmtAgoShort(Math.max(5, Math.round((latestTs - turnedTs) / 60000)));

      let prevExtremeRank = ranks[Math.max(startIdx, lastIdx - 24)];
      let prevStartIdx = startIdx;
      let prevEndIdx = Math.max(startIdx, flipIdx - 1);

      if (hasFlipped) {
        prevEndIdx = flipIdx - 1;
        prevExtremeRank = ranks[prevEndIdx];
        prevStartIdx = prevEndIdx;
        for (let k = prevEndIdx; k >= startIdx; k--) {
          if (scores[k] * currDir > 0.02) {
            prevStartIdx = Math.min(prevEndIdx, k + 1);
            break;
          }
          if (isStrongNow && ranks[k] > prevExtremeRank) prevExtremeRank = ranks[k];
          if (!isStrongNow && ranks[k] < prevExtremeRank) prevExtremeRank = ranks[k];
          prevStartIdx = k;
        }
      }

      const prevStartedAtEdge = prevStartIdx === startIdx;
      const prevStartWib = fmtWibClock(refSeries[prevStartIdx][0]);
      const prevEndWib = fmtWibClock(refSeries[prevEndIdx][0]);

      const rankSwing = Math.abs(currRank - prevExtremeRank);
      const isRecentFlip = hasFlipped && latestTs - turnedTs <= 12 * 3600 * 1000;
      const isSignificantShift =
        (isRecentFlip && (rankSwing >= 3 || (currRank <= 3 && prevExtremeRank >= 5) || (currRank >= 6 && prevExtremeRank <= 4))) ||
        Math.abs(rankDelta2h) >= 3;

      let headlineNote = '';
      if (hasFlipped) {
        const oppWord = isStrongNow ? 'lemah' : 'kuat';
        const nowWord = isStrongNow ? 'Kuat' : 'Lemah';
        const rangeStr = prevStartedAtEdge ? `s/d ${prevEndWib}` : `${prevStartWib}–${prevEndWib}`;
        headlineNote = `${nowWord} ${turnedWib} · ${oppWord} ${rangeStr} · peringkat ${prevExtremeRank}`;
      } else {
        headlineNote = `${isStrongNow ? 'Kuat' : 'Lemah'} konsisten sejak ${sinceStartWib}`;
      }

      // Early Reversal / Deceleration Detection (4-hour peak/trough + 15M-30M momentum confirmation)
      const lookbackStart = Math.max(startIdx, lastIdx - 48);
      let peakIdx = lookbackStart;
      let troughIdx = lookbackStart;
      for (let i = lookbackStart; i <= lastIdx; i++) {
        if (scores[i] > scores[peakIdx]) peakIdx = i;
        if (scores[i] < scores[troughIdx]) troughIdx = i;
      }

      const rawSeries = seriesMap[c.code];
      const rawNow = rawSeries[lastIdx][1];
      const raw15m = rawSeries[Math.max(startIdx, lastIdx - 3)][1];
      const raw30m = rawSeries[Math.max(startIdx, lastIdx - 6)][1];
      const rawDelta15m = Number((rawNow - raw15m).toFixed(2));
      const rawDelta30m = Number((rawNow - raw30m).toFixed(2));

      const score15mAgo = scores[Math.max(startIdx, lastIdx - 3)];
      const score30mAgo = scores[Math.max(startIdx, lastIdx - 6)];
      const scoreDelta15m = currScore - score15mAgo;
      const scoreDelta30m = currScore - score30mAgo;

      const peakScore = scores[peakIdx];
      const peakRank = ranks[peakIdx];
      const fadeFromPeak = peakScore - currScore;
      const rankSlip = currRank - peakRank;

      const troughScore = scores[troughIdx];
      const troughRank = ranks[troughIdx];
      const bounceFromTrough = currScore - troughScore;
      const rankClimb = troughRank - currRank;

      const alreadyMajorBearishShift = isSignificantShift && hasFlipped && !isStrongNow;
      const alreadyMajorBullishShift = isSignificantShift && hasFlipped && isStrongNow;

      const canEarlyWeaken =
        !alreadyMajorBearishShift &&
        peakIdx <= lastIdx - 2 &&
        currScore > -0.15 &&
        (peakScore >= 0.15 || peakRank <= 3) &&
        (fadeFromPeak >= Math.max(0.08, peakScore * 0.25) || (rankSlip >= 2 && fadeFromPeak >= 0.05)) &&
        (rawDelta15m <= -0.02 || scoreDelta15m <= -0.03) &&
        (rawDelta30m <= -0.02 || scoreDelta30m <= -0.04);

      const canEarlyStrengthen =
        !alreadyMajorBullishShift &&
        troughIdx <= lastIdx - 2 &&
        currScore < 0.15 &&
        (troughScore <= -0.15 || troughRank >= 6) &&
        (bounceFromTrough >= Math.max(0.08, Math.abs(troughScore) * 0.25) || (rankClimb >= 2 && bounceFromTrough >= 0.05)) &&
        (rawDelta15m >= 0.02 || scoreDelta15m >= 0.03) &&
        (rawDelta30m >= 0.02 || scoreDelta30m >= 0.04);

      let earlyWarning: 'weakening' | 'strengthening' | null = null;
      if (canEarlyWeaken && canEarlyStrengthen) {
        earlyWarning = rawDelta30m <= 0 ? 'weakening' : 'strengthening';
      } else if (canEarlyWeaken) {
        earlyWarning = 'weakening';
      } else if (canEarlyStrengthen) {
        earlyWarning = 'strengthening';
      }

      let earlyTurnIdx = lastIdx;
      let earlyExtremeScore = currScore;
      let earlyExtremeRank = currRank;
      let earlyExtremeTs = latestTs;
      let earlyPriority = 0;

      if (earlyWarning === 'weakening') {
        earlyTurnIdx = Math.min(lastIdx, peakIdx + 1);
        for (let t = peakIdx + 1; t <= lastIdx; t++) {
          if (scores[t] <= peakScore - 0.02) {
            earlyTurnIdx = t;
            break;
          }
        }
        earlyExtremeScore = peakScore;
        earlyExtremeRank = peakRank;
        earlyExtremeTs = refSeries[peakIdx][0];
        earlyPriority = fadeFromPeak + Math.max(0, rankSlip) * 0.12 + Math.abs(Math.min(0, rawDelta30m));
      } else if (earlyWarning === 'strengthening') {
        earlyTurnIdx = Math.min(lastIdx, troughIdx + 1);
        for (let t = troughIdx + 1; t <= lastIdx; t++) {
          if (scores[t] >= troughScore + 0.02) {
            earlyTurnIdx = t;
            break;
          }
        }
        earlyExtremeScore = troughScore;
        earlyExtremeRank = troughRank;
        earlyExtremeTs = refSeries[troughIdx][0];
        earlyPriority = bounceFromTrough + Math.max(0, rankClimb) * 0.12 + Math.max(0, rawDelta30m);
      }

      const earlyTurnTs = refSeries[earlyTurnIdx][0];
      const earlyTurnWib = `${fmtWibClock(earlyTurnTs)} WIB`;
      const earlyTurnAgo = fmtAgoShort(Math.max(5, Math.round((latestTs - earlyTurnTs) / 60000)));
      const earlyExtremeWib = `${fmtWibClock(earlyExtremeTs)} WIB`;

      const info: CurrencyShiftInfo = {
        code: c.code,
        name: c.name,
        currRank,
        currScore,
        isStrongNow,
        hasFlipped,
        turnedWib,
        turnedAgo,
        turnedTs,
        sinceWib: sinceStartWib,
        prevExtremeRank,
        prevStartWib,
        prevEndWib,
        prevStartedAtEdge,
        rankDelta2h,
        isSignificantShift,
        headlineNote,
        earlyWarning,
        earlyTurnWib,
        earlyTurnAgo,
        earlyTurnTs,
        earlyExtremeScore,
        earlyExtremeRank,
        earlyExtremeWib,
        earlyRawDelta15m: rawDelta15m,
        earlyPriority,
      };
      byCode[c.code] = info;
    }

    const recentShifts = Object.values(byCode)
      .filter(info => info.isSignificantShift && info.hasFlipped)
      .sort((a, b) => b.turnedTs - a.turnedTs)
      .slice(0, 3);

    const earlyAlerts = Object.values(byCode)
      .filter(info => info.earlyWarning !== null)
      .sort((a, b) => b.earlyPriority - a.earlyPriority)
      .slice(0, 3);

    return { byCode, recentShifts, earlyAlerts };
  }, [csLiveData, activeHorizons]);

  const getCategoryPairs = (category: string) => {
    if (category === 'Forex') {
      const order = ['EUR', 'GBP', 'AUD', 'NZD', 'USD', 'CAD', 'CHF', 'JPY'];
      const list: Array<any> = [];
      for (let i = 0; i < order.length; i++) {
        for (let j = i + 1; j < order.length; j++) {
          const a = DEFAULT_CURRENCIES.find(c => c.code === order[i])!;
          const b = DEFAULT_CURRENCIES.find(c => c.code === order[j])!;
          const pairKey = `${a.code}/${b.code}`;
          const snapItem = snapshot?.forex?.find(f => f.pair === pairKey);
          const strk = streaks[pairKey];
          const basePrice = snapItem?.price ?? liveForexQuotes[pairKey]?.price;

          const rankA = currencyRankMap[a.code] || 4;
          const rankB = currencyRankMap[b.code] || 5;
          const scoreA = getCurrencyCompositeStrength(a.code);
          const scoreB = getCurrencyCompositeStrength(b.code);

          const matchupText = `${a.code} peringkat ${rankA} vs ${b.code} peringkat ${rankB}`;
          const isExtremeMatch = (rankA === 1 && rankB === 8) || (rankB === 1 && rankA === 8);
          const isStrongVsWeak = (rankA <= 3 && rankB >= 6) || (rankB <= 3 && rankA >= 6);
          const rankSpread = Math.abs(rankA - rankB);

          const baseObj = {
            pair: pairKey,
            name: `${a.name} / ${b.name}`,
            a: a.code,
            b: b.code,
            rankA,
            rankB,
            scoreA,
            scoreB,
            matchupText,
            isExtremeMatch,
            isStrongVsWeak,
            rankSpread,
            price: basePrice,
            streak: strk?.count,
            streakDir: strk?.dir,
          };
          const val = getCompositePairScore(baseObj, 'Forex');
          const spreadVal = Math.abs(val) > 0.0001 ? val : Number((scoreA - scoreB).toFixed(2));
          const finalValue = Number(spreadVal.toFixed(2));
          const entryAction: 'BUY' | 'SELL' | 'WAIT' =
            finalValue > 0.01 ? 'BUY' : finalValue < -0.01 ? 'SELL' : 'WAIT';

          // Calculate how many timeframes across activeHorizons align with this pair's direction
          const targetCls = entryAction === 'BUY' ? 'buy' : entryAction === 'SELL' ? 'sell' : 'neutral';
          let alignedTfs = 0;
          let totalTfs = 0;
          let alignedStyles = 0;
          const activeHorizonList = Array.from(activeHorizons);

          for (const h of activeHorizonList) {
            const hSum = getHorizonSummary(baseObj, 'Forex', h);
            if (hSum.d.cls === targetCls && targetCls !== 'neutral') {
              alignedStyles++;
            }
            for (const v of hSum.values) {
              totalTfs++;
              if (getDirectionInfo(v.value).cls === targetCls && targetCls !== 'neutral') {
                alignedTfs++;
              }
            }
          }

          const tfConfluenceRatio = totalTfs > 0 ? alignedTfs / totalTfs : 0;
          const isPotentialEntry =
            isStrongVsWeak &&
            entryAction !== 'WAIT' &&
            (tfConfluenceRatio >= 0.55 || isExtremeMatch);

          const strongSide = rankA < rankB ? { code: a.code, rank: rankA } : { code: b.code, rank: rankB };
          const weakSide = rankA < rankB ? { code: b.code, rank: rankB } : { code: a.code, rank: rankA };
          const clearReasonText = `${strongSide.code} peringkat ${strongSide.rank} vs ${weakSide.code} peringkat ${weakSide.rank}`;

          // Calculate exact Indicator Cross Time AND Retest-then-Expand (Retest terus berjauhan lagi) for Swing, Intraday, Scalping & Raw Line
          interface HorizonCrossDetail {
            key: 'swing' | 'intra' | 'scalp';
            title: string;
            tfRange: string;
            direction: 'BUY' | 'SELL' | 'NETRAL';
            cls: 'buy' | 'sell' | 'neutral';
            currentSpread: number;
            crossTimeWib: string;
            crossTimestampMs: number;
            crossAgoLabel: string;
            crossAgoMins: number;
            hasRetestBounce: boolean;
            retestTimeWib: string;
            retestTimestampMs: number;
            retestAgoLabel: string;
            burstAfterCross: number;
            isWideExpansion: boolean;
            patternBadge: string;
            expansionTag: string;
          }

          interface RawRetestPoint {
            idx: number;
            timeWib: string;
            agoLabel: string;
            timestampMs: number;
          }

          const horizonCrossMap: Record<string, HorizonCrossDetail> = {};
          let rawLineCrossWib = '—';
          let rawLineCrossAgo = '—';
          let rawLineCrossIdx = 0;
          let rawLineCrossMs = 0;
          let rawLineHasBiasCross = false;
          let rawLineSpreadNow = 0;
          let rawRetestPoints: RawRetestPoint[] = [];
          let latestRawRetestWib = '—';
          let latestRawRetestAgo = '—';
          let latestRawRetestMs = 0;
          let allAlignedSinceWib = '—';
          let allAlignedAgoLabel = '—';
          let allAlignedStatusText = 'Menunggu data indikator';
          let isAllThreeAligned = false;
          let wideExpansionCount = 0;

          if (csLiveData && csLiveData.length > 0) {
            const sA = csLiveData.find(s => s.key === a.code);
            const sB = csLiveData.find(s => s.key === b.code);
            if (sA?.values?.length && sB?.values?.length) {
              const len = Math.min(sA.values.length, sB.values.length);
              if (len >= 8) {
                const latestTs = sA.values[len - 1][0];
                const fmtWib = (ms: number) =>
                  new Date(ms).toLocaleTimeString('id-ID', {
                    timeZone: 'Asia/Jakarta',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  }) + ' WIB';

                const fmtAgo = (mins: number) => {
                  if (mins < 60) return `${mins} mnt lalu`;
                  const h = Math.floor(mins / 60);
                  const m = mins % 60;
                  return m > 0 ? `${h}j ${m}m lalu` : `${h} jam lalu`;
                };

                // 1) Raw 2-Line Indicator Cross & Retest-then-Expand — LOCKED to Currency Strength Bias (entryAction)
                rawLineSpreadNow = Number((sA.values[len - 1][1] - sB.values[len - 1][1]).toFixed(2));
                const rawTargetSign =
                  entryAction === 'BUY'
                    ? 1
                    : entryAction === 'SELL'
                    ? -1
                    : rawLineSpreadNow >= 0
                    ? 1
                    : -1;
                let rCrossIdx = 0;
                for (let idx = len - 1; idx >= 1; idx--) {
                  const diffHere = sA.values[idx][1] - sB.values[idx][1];
                  const diffPrev = sA.values[idx - 1][1] - sB.values[idx - 1][1];
                  if ((rawTargetSign > 0 && diffPrev <= 0 && diffHere > 0) || (rawTargetSign < 0 && diffPrev >= 0 && diffHere < 0)) {
                    rCrossIdx = idx;
                    rawLineHasBiasCross = true;
                    break;
                  }
                }
                if (rCrossIdx === 0) {
                  let extremeSpread = sA.values[len - 1][1] - sB.values[len - 1][1];
                  let inflectionIdx = Math.max(0, len - 48);
                  for (let idx = len - 1; idx >= 1; idx--) {
                    const diffHere = sA.values[idx][1] - sB.values[idx][1];
                    if (rawTargetSign > 0) {
                      if (diffHere < extremeSpread) {
                        extremeSpread = diffHere;
                        inflectionIdx = idx;
                      }
                    } else {
                      if (diffHere > extremeSpread) {
                        extremeSpread = diffHere;
                        inflectionIdx = idx;
                      }
                    }
                  }
                  rCrossIdx = inflectionIdx;
                }
                rawLineCrossIdx = rCrossIdx;
                const rawCrossTs = sA.values[rCrossIdx][0];
                rawLineCrossMs = rawCrossTs;
                rawLineCrossWib = fmtWib(rawCrossTs);
                rawLineCrossAgo = fmtAgo(Math.max(5, Math.round((latestTs - rawCrossTs) / 60000)));

                // Detect Retest-then-Expand points ONLY when the pair moves in Currency Strength Bias direction
                const rawGaps = Array.from({ length: len }, (_, i) =>
                  Math.abs(sA.values[i][1] - sB.values[i][1])
                );
                const detectedRetests: RawRetestPoint[] = [];
                for (let idx = rCrossIdx + 3; idx <= len - 3; idx++) {
                  const biasSpreadHere = rawTargetSign * (sA.values[idx][1] - sB.values[idx][1]);
                  if (biasSpreadHere < -0.05) continue;
                  const gHere = rawGaps[idx];
                  if (
                    gHere <= rawGaps[idx - 1] &&
                    gHere <= rawGaps[idx - 2] &&
                    gHere <= rawGaps[idx + 1] &&
                    gHere <= rawGaps[idx + 2]
                  ) {
                    const lookBackStart = Math.max(rCrossIdx + 1, idx - 18);
                    let peakBefore = gHere;
                    for (let k = lookBackStart; k < idx; k++) {
                      if (rawGaps[k] > peakBefore) peakBefore = rawGaps[k];
                    }
                    const lookAheadEnd = Math.min(len - 1, idx + 18);
                    let peakAfter = gHere;
                    for (let k = idx + 1; k <= lookAheadEnd; k++) {
                      if (rawGaps[k] > peakAfter) peakAfter = rawGaps[k];
                    }

                    if (peakBefore - gHere >= 0.12 && peakAfter - gHere >= 0.15) {
                      const prevAdded = detectedRetests[detectedRetests.length - 1];
                      if (!prevAdded || idx - prevAdded.idx >= 5) {
                        const rTs = sA.values[idx][0];
                        const rMins = Math.max(5, Math.round((latestTs - rTs) / 60000));
                        detectedRetests.push({
                          idx,
                          timeWib: fmtWib(rTs),
                          agoLabel: fmtAgo(rMins),
                          timestampMs: rTs,
                        });
                      }
                    }
                  }
                }
                rawRetestPoints = detectedRetests.slice(-2);
                if (rawRetestPoints.length > 0) {
                  const lastR = rawRetestPoints[rawRetestPoints.length - 1];
                  latestRawRetestWib = lastR.timeWib;
                  latestRawRetestAgo = lastR.agoLabel;
                  latestRawRetestMs = lastR.timestampMs;
                }

                // 2) Horizon Cross AND Retest-then-Expand Detection for Swing, Intraday, and Scalping
                const horizonConfigs: Array<{
                  key: 'swing' | 'intra' | 'scalp';
                  title: string;
                  tfRange: string;
                  offsets: number[];
                  wideThreshold: number;
                  retestDip: number;
                }> = [
                  { key: 'swing', title: 'Swing', tfRange: '4H–8H', offsets: [48, 72, 96], wideThreshold: 0.45, retestDip: 0.08 },
                  { key: 'intra', title: 'Intraday', tfRange: '1H–3H', offsets: [12, 24, 36], wideThreshold: 0.28, retestDip: 0.06 },
                  { key: 'scalp', title: 'Scalping', tfRange: '5M–15M', offsets: [1, 2, 3], wideThreshold: 0.14, retestDip: 0.04 },
                ];

                const evalHorizonAtBar = (barIdx: number, offsets: number[]) => {
                  let sum = 0;
                  for (const off of offsets) {
                    const prev = Math.max(0, barIdx - off);
                    const dA = sA.values[barIdx][1] - sA.values[prev][1];
                    const dB = sB.values[barIdx][1] - sB.values[prev][1];
                    sum += dA - dB;
                  }
                  return sum / offsets.length;
                };

                for (const hc of horizonConfigs) {
                  const currSpread = Number(evalHorizonAtBar(len - 1, hc.offsets).toFixed(2));
                  const dir: 'BUY' | 'SELL' | 'NETRAL' =
                    currSpread > 0.01 ? 'BUY' : currSpread < -0.01 ? 'SELL' : 'NETRAL';
                  const cls: 'buy' | 'sell' | 'neutral' =
                    dir === 'BUY' ? 'buy' : dir === 'SELL' ? 'sell' : 'neutral';
                  const sign = currSpread >= 0 ? 1 : -1;

                  // Walk backwards to find exact bar where this horizon crossed 0 on the indicator
                  let cIdx = 0;
                  for (let idx = len - 1; idx >= 1; idx--) {
                    const valHere = evalHorizonAtBar(idx, hc.offsets);
                    const valPrev = evalHorizonAtBar(idx - 1, hc.offsets);
                    if ((sign > 0 && valPrev <= 0.005 && valHere > 0.005) || (sign < 0 && valPrev >= -0.005 && valHere < -0.005)) {
                      cIdx = idx;
                      break;
                    }
                  }

                  if (cIdx === 0) {
                    let minMag = Math.abs(currSpread);
                    let turnIdx = Math.max(1, len - 24);
                    for (let idx = len - 1; idx >= 1; idx--) {
                      const mag = Math.abs(evalHorizonAtBar(idx, hc.offsets));
                      if (mag < minMag) {
                        minMag = mag;
                        turnIdx = idx;
                      }
                    }
                    cIdx = turnIdx;
                  }

                  const crossTs = sA.values[cIdx][0];
                  const crossAgoMins = Math.max(5, Math.round((latestTs - crossTs) / 60000));

                  // Detect if after crossing at cIdx, this horizon did a RETEST (mendekat/menyempit) and then EXPANDED AGAIN (berjauhan lagi)
                  let hasRetestBounce = false;
                  let retestIdx = -1;
                  if (len - 1 - cIdx >= 5) {
                    const mags = Array.from({ length: len }, (_, i) => Math.abs(evalHorizonAtBar(i, hc.offsets)));
                    for (let idx = len - 2; idx >= cIdx + 2; idx--) {
                      const mHere = mags[idx];
                      if (mHere <= mags[idx - 1] && mHere <= mags[idx + 1]) {
                        let peakBefore = mHere;
                        for (let k = cIdx + 1; k < idx; k++) {
                          if (mags[k] > peakBefore) peakBefore = mags[k];
                        }
                        let peakAfter = mHere;
                        for (let k = idx + 1; k < len; k++) {
                          if (mags[k] > peakAfter) peakAfter = mags[k];
                        }
                        if (peakBefore - mHere >= hc.retestDip && peakAfter - mHere >= hc.retestDip * 1.1) {
                          hasRetestBounce = true;
                          retestIdx = idx;
                          break;
                        }
                      }
                    }
                  }

                  const retestTs = hasRetestBounce && retestIdx >= 0 ? sA.values[retestIdx][0] : 0;
                  const retestTimeWib = hasRetestBounce && retestTs > 0 ? fmtWib(retestTs) : '—';
                  const retestAgoLabel =
                    hasRetestBounce && retestTs > 0
                      ? fmtAgo(Math.max(5, Math.round((latestTs - retestTs) / 60000)))
                      : '—';

                  const checkIdx = Math.min(len - 1, cIdx + 4);
                  const burstAfterCross = Number(
                    Math.abs(evalHorizonAtBar(checkIdx, hc.offsets) - evalHorizonAtBar(cIdx, hc.offsets)).toFixed(2)
                  );
                  const absCurr = Math.abs(currSpread);
                  const isWideExpansion =
                    hasRetestBounce || absCurr >= hc.wideThreshold || burstAfterCross >= hc.wideThreshold * 0.65;
                  if (isWideExpansion && cls === targetCls) {
                    wideExpansionCount++;
                  }

                  const patternBadge = hasRetestBounce
                    ? 'Retest & Lanjut'
                    : isWideExpansion
                    ? 'Cross Melebar'
                    : 'Baru Cross';

                  const expansionTag = hasRetestBounce
                    ? `Retest ${retestTimeWib} · Lanjut`
                    : isWideExpansion
                    ? 'Cross Ekspansi Kuat'
                    : 'Cross Melebar Aktif';

                  horizonCrossMap[hc.key] = {
                    key: hc.key,
                    title: hc.title,
                    tfRange: hc.tfRange,
                    direction: dir,
                    cls,
                    currentSpread: currSpread,
                    crossTimeWib: fmtWib(crossTs),
                    crossTimestampMs: crossTs,
                    crossAgoLabel: fmtAgo(crossAgoMins),
                    crossAgoMins,
                    hasRetestBounce,
                    retestTimeWib,
                    retestTimestampMs: retestTs,
                    retestAgoLabel,
                    burstAfterCross,
                    isWideExpansion,
                    patternBadge,
                    expansionTag,
                  };
                }

                // Check when Swing, Intraday, and Scalping ALL aligned in the pair's entryAction direction
                const allThree = [horizonCrossMap.swing, horizonCrossMap.intra, horizonCrossMap.scalp].filter(Boolean);
                const matchingHorizons = allThree.filter(h => h.cls === targetCls && targetCls !== 'neutral');
                isAllThreeAligned = matchingHorizons.length === 3;

                if (matchingHorizons.length > 0) {
                  const latestCrossHorizon = [...matchingHorizons].sort((x, y) => y.crossTimestampMs - x.crossTimestampMs)[0];
                  allAlignedSinceWib = latestCrossHorizon.crossTimeWib;
                  allAlignedAgoLabel = latestCrossHorizon.crossAgoLabel;
                  if (latestRawRetestWib !== '—') {
                    allAlignedStatusText = `Sempat Retest (menyempit) pukul ${latestRawRetestWib} lalu memantul berjauhan lagi`;
                  } else if (isAllThreeAligned) {
                    allAlignedStatusText = `Swing, Intraday & Scalping kompak searah sejak ${allAlignedSinceWib} (${allAlignedAgoLabel})`;
                  } else {
                    const names = matchingHorizons.map(h => h.title).join(' & ');
                    allAlignedStatusText = `${names} searah sejak ${allAlignedSinceWib} (${allAlignedAgoLabel})`;
                  }
                }
              }
            }
          }

          // Volume-Weighted Average (VWAP + RVOL + VWA Strength Spread) Breakout Confirmation
          const vwapInfo = forexVwapMap[pairKey] || null;
          let vwaStrengthSpread = rawLineSpreadNow;
          if (csLiveData && csLiveData.length > 0) {
            const sA = csLiveData.find(s => s.key === a.code);
            const sB = csLiveData.find(s => s.key === b.code);
            if (sA?.values?.length && sB?.values?.length) {
              const len = Math.min(sA.values.length, sB.values.length);
              const startIdx = Math.min(len - 1, Math.max(0, rawLineCrossIdx));
              let wSum = 0;
              let wValSum = 0;
              const vSeries = vwapInfo?.series || [];
              for (let idx = startIdx; idx < len; idx++) {
                const tMs = sA.values[idx][0];
                const diffVal = sA.values[idx][1] - sB.values[idx][1];
                let barW = 1;
                if (vSeries.length > 0) {
                  let closest = vSeries[vSeries.length - 1];
                  let minDist = Infinity;
                  for (const vb of vSeries) {
                    const d = Math.abs(vb.t - tMs);
                    if (d < minDist) {
                      minDist = d;
                      closest = vb;
                    }
                  }
                  if (minDist <= 45 * 60 * 1000) {
                    barW = closest.rvol;
                  }
                }
                wSum += barW;
                wValSum += diffVal * barW;
              }
              if (wSum > 0) {
                vwaStrengthSpread = Number((wValSum / wSum).toFixed(2));
              }
            }
          }

          const vwapConfirmsDir = vwapInfo
            ? (entryAction === 'BUY' && vwapInfo.vwapDiffPct > 0.005) ||
              (entryAction === 'SELL' && vwapInfo.vwapDiffPct < -0.005)
            : false;
          const vwaSlopeConfirms = vwapInfo
            ? (entryAction === 'BUY' && vwapInfo.vwaSlopePct > 0) ||
              (entryAction === 'SELL' && vwapInfo.vwaSlopePct < 0)
            : false;
          const rvolNow = vwapInfo?.rvolNow ?? null;
          const rvolPeak = vwapInfo?.rvolPeak ?? null;
          const hasHighVolume =
            rvolNow !== null && (rvolNow >= 1.15 || (rvolPeak !== null && rvolPeak >= 1.35));
          const hasModerateVolume = rvolNow !== null && rvolNow >= 0.85;

          let breakoutConfirmTier: 'strong' | 'confirmed' | 'thin' | 'divergent' | 'pending' = 'pending';
          let breakoutConfirmLabel = 'Memuat VWAP...';
          let vwaWeightMult = 1.0;

          if (vwapInfo) {
            if (vwapConfirmsDir && hasHighVolume && (vwaSlopeConfirms || wideExpansionCount >= 1)) {
              breakoutConfirmTier = 'strong';
              breakoutConfirmLabel = 'Ekspansi Kuat · VWAP + Volume';
              vwaWeightMult = 1.22;
            } else if (vwapConfirmsDir && hasModerateVolume) {
              breakoutConfirmTier = 'confirmed';
              breakoutConfirmLabel = 'Terkonfirmasi VWAP';
              vwaWeightMult = 1.1;
            } else if (vwapConfirmsDir) {
              breakoutConfirmTier = 'thin';
              breakoutConfirmLabel = 'Volume Tipis';
              vwaWeightMult = 0.96;
            } else {
              breakoutConfirmTier = 'divergent';
              breakoutConfirmLabel = 'Belum Tembus VWAP';
              vwaWeightMult = 0.88;
            }
          }

          // Manipulation / Fakeout vs Valid Running Integrity Check
          let spreadIsExpanding = Math.abs(rawLineSpreadNow) >= 0.45;
          if (csLiveData && csLiveData.length > 0) {
            const sA = csLiveData.find(s => s.key === a.code);
            const sB = csLiveData.find(s => s.key === b.code);
            if (sA?.values?.length && sB?.values?.length) {
              const len = Math.min(sA.values.length, sB.values.length);
              if (len >= 4) {
                const prevAbs = Math.abs(sA.values[len - 4][1] - sB.values[len - 4][1]);
                spreadIsExpanding = Math.abs(rawLineSpreadNow) >= prevAbs - 0.08;
              }
            }
          }

          let hadRecentVwapSnapback = false;
          if (vwapInfo?.series && vwapInfo.series.length >= 4) {
            const tail = vwapInfo.series.slice(-8);
            const dirSign = entryAction === 'SELL' ? -1 : 1;
            for (let k = 1; k < tail.length - 1; k++) {
              const prevDiff = (tail[k - 1].price - tail[k - 1].vwap) * dirSign;
              const pokeDiff = (tail[k].price - tail[k].vwap) * dirSign;
              const afterDiff = (tail[k + 1].price - tail[k + 1].vwap) * dirSign;
              if (prevDiff <= 0 && pokeDiff > 0 && afterDiff <= 0) {
                hadRecentVwapSnapback = true;
                break;
              }
            }
          }

          const isOverextendedThin =
            vwapInfo != null &&
            Math.abs(vwapInfo.vwapDiffPct) >= 0.45 &&
            rvolNow !== null &&
            rvolNow < 1.0;

          let signalIntegrity: 'valid_running' | 'fakeout_risk' | 'watching' = 'watching';
          let integrityBadge = 'Pantau Konfirmasi';
          let integrityReason = 'Menunggu konfirmasi penutupan candle dan dorongan volume.';

          if (hadRecentVwapSnapback) {
            signalIntegrity = 'fakeout_risk';
            integrityBadge = 'Waspada Gerak Palsu';
            integrityReason = 'Harga sempat menyapu VWAP lalu berbalik cepat, indikasi stop-hunt.';
          } else if (rvolNow !== null && rvolNow < 0.55) {
            signalIntegrity = 'fakeout_risk';
            integrityBadge = 'Waspada Gerak Palsu';
            integrityReason = `Volume pasar sangat tipis ${fmt(rvolNow, 2)}x sehingga rawan berbalik.`;
          } else if (!vwapConfirmsDir && alignedTfs >= 5) {
            signalIntegrity = 'fakeout_risk';
            integrityBadge = 'Waspada Gerak Palsu';
            integrityReason = 'Indikator kuat, namun harga masih tertahan di sisi seberang VWAP.';
          } else if (isOverextendedThin) {
            signalIntegrity = 'fakeout_risk';
            integrityBadge = 'Waspada Gerak Palsu';
            integrityReason = 'Harga sudah terlalu jauh dari VWAP saat volume mulai menurun.';
          } else if (!spreadIsExpanding && Math.abs(rawLineSpreadNow) < 1.4 && (!rvolNow || rvolNow < 1.1)) {
            signalIntegrity = 'fakeout_risk';
            integrityBadge = 'Waspada Gerak Palsu';
            integrityReason = 'Jarak kekuatan mata uang kembali menyempit setelah cross.';
          } else if (
            vwapConfirmsDir &&
            hasModerateVolume &&
            (hasHighVolume || isAllThreeAligned || latestRawRetestWib !== '—') &&
            spreadIsExpanding
          ) {
            signalIntegrity = 'valid_running';
            integrityBadge = 'Valid Berjalan';
            integrityReason = hasHighVolume
              ? `Breakout searah VWAP didukung volume ramai ${fmt(rvolNow ?? 1, 2)}x dan selisih melebar.`
              : 'Harga bertahan di sisi VWAP yang searah dengan dukungan multi-timeframe.';
          } else if (vwapInfo) {
            signalIntegrity = 'watching';
            integrityBadge = vwapConfirmsDir ? 'Menunggu Volume' : 'Pantau Konfirmasi';
            integrityReason = vwapConfirmsDir
              ? rvolNow !== null && rvolNow < 0.85
                ? `Arah dan harga wajar sudah selaras, tunggu dorongan volume minimal 0,85x · saat ini ${fmt(rvolNow, 2)}x.`
                : 'Arah VWAP sudah searah, tunggu dorongan volume minimal 1,15x atau pantulan retest.'
              : 'Tunggu harga menembus dan bertahan di sisi VWAP yang searah.';
          }

          // Trend Durability Assessment (Apakah tren ditopang timeframe besar & masih melebar vs jenuh/rawan balik)
          const swingAligned = horizonCrossMap.swing?.direction === entryAction;
          const intraAligned = horizonCrossMap.intra?.direction === entryAction;
          const macroBacked = Boolean(swingAligned && intraAligned);
          let isAccelerating = spreadIsExpanding;
          let isFading = false;
          if (csLiveData && csLiveData.length > 0) {
            const sA = csLiveData.find(s => s.key === a.code);
            const sB = csLiveData.find(s => s.key === b.code);
            if (sA?.values?.length && sB?.values?.length) {
              const len = Math.min(sA.values.length, sB.values.length);
              if (len >= 7) {
                const absNow = Math.abs(rawLineSpreadNow);
                const abs3 = Math.abs(sA.values[len - 4][1] - sB.values[len - 4][1]);
                const abs6 = Math.abs(sA.values[len - 7][1] - sB.values[len - 7][1]);
                isAccelerating = absNow >= abs3 - 0.03 && absNow > abs6 + 0.03;
                isFading = absNow < abs3 - 0.12 && absNow < abs6 - 0.08;
              }
            }
          }
          const absVwapDiffPct = Math.abs(vwapInfo?.vwapDiffPct ?? 0);
          const isOverstretched = absVwapDiffPct >= 0.42;

          let trendDurability: 'strong_run' | 'exhausting' | 'reversal_risk' = 'exhausting';
          let trendDurabilityLabel = 'Menunggu Konfirmasi';
          let trendDurabilityReason = 'Tren mulai terbentuk, pantau kekuatan dan volume lanjutan.';

          if (signalIntegrity === 'fakeout_risk' || (!swingAligned && !intraAligned) || (isFading && !vwapConfirmsDir)) {
            trendDurability = 'reversal_risk';
            trendDurabilityLabel = 'Rawan Berbalik';
            trendDurabilityReason = !swingAligned && !intraAligned
              ? 'Gerak jangka pendek melawan tren 1H–8H sehingga rawan berbalik.'
              : signalIntegrity === 'fakeout_risk'
              ? integrityReason
              : 'Laju kekuatan menyempit dan harga belum searah harga wajar.';
          } else if (
            vwapConfirmsDir &&
            hasModerateVolume &&
            (macroBacked || isAllThreeAligned) &&
            !isFading &&
            !isOverstretched
          ) {
            trendDurability = 'strong_run';
            trendDurabilityLabel = 'Lanjut Kuat';
            trendDurabilityReason = isAccelerating
              ? 'Tren 1H–8H selaras, kekuatan terus melebar, dan ruang gerak masih sehat.'
              : 'Tren 1H–8H searah dan harga bertahan solid di sisi harga wajar.';
          } else if (
            !hasModerateVolume &&
            vwapConfirmsDir &&
            (macroBacked || isAllThreeAligned) &&
            !isFading &&
            !isOverstretched
          ) {
            trendDurability = 'exhausting';
            trendDurabilityLabel = 'Menunggu Volume';
            trendDurabilityReason =
              'Tren 1H–8H dan harga wajar sudah searah, tunggu dorongan volume minimal 0,85x sebelum entry penuh.';
          } else {
            trendDurability = 'exhausting';
            trendDurabilityLabel = isOverstretched || isFading ? 'Mulai Melemah' : 'Tunggu Konfirmasi';
            trendDurabilityReason = isOverstretched
              ? 'Harga sudah terlalu jauh dari harga wajar, tunggu koreksi sebelum entry.'
              : isFading
              ? 'Laju kekuatan mulai melambat, pantau dahulu sebelum tambah posisi.'
              : !macroBacked
              ? 'Belum seluruh timeframe 1H–8H selaras mendukung penuh.'
              : !vwapConfirmsDir
              ? 'Kekuatan sudah searah, tunggu harga menembus dan bertahan di sisi harga wajar.'
              : 'Arah cukup baik, tunggu dorongan volume minimal 0,85x yang lebih tegas.';
          }

          list.push({
            ...baseObj,
            price: basePrice ?? vwapInfo?.spotPrice,
            value: finalValue,
            pct: snapItem?.pct ?? liveForexQuotes[pairKey]?.changePct ?? finalValue,
            entryAction,
            alignedTfs,
            totalTfs,
            alignedStyles,
            totalStyles: activeHorizonList.length,
            tfConfluenceRatio,
            isPotentialEntry,
            clearReasonText,
            horizonCrossMap,
            rawLineCrossWib,
            rawLineCrossAgo,
            rawLineCrossIdx,
            rawLineCrossMs,
            rawLineHasBiasCross,
            rawLineSpreadNow,
            rawRetestPoints,
            latestRawRetestWib,
            latestRawRetestAgo,
            latestRawRetestMs,
            allAlignedSinceWib,
            allAlignedAgoLabel,
            allAlignedStatusText,
            isAllThreeAligned,
            wideExpansionCount,
            vwapInfo,
            vwaStrengthSpread,
            vwapConfirmsDir,
            vwaSlopeConfirms,
            hasModerateVolume,
            macroBacked,
            isFading,
            isOverstretched,
            hadRecentVwapSnapback,
            breakoutConfirmTier,
            breakoutConfirmLabel,
            vwaWeightMult,
            signalIntegrity,
            integrityBadge,
            integrityReason,
            trendDurability,
            trendDurabilityLabel,
            trendDurabilityReason,
            hasRealData: true,
          });
        }
      }
      return list;
    }

    return [];
  };

  // Sorted list of Forex pairs by Entry Potential (#1 vs #8 + Strong vs Weak + Timeframe Confluence + Volume-Weighted Breakout Confirmation)
  const categorySortedPairs = useMemo(() => {
    const list = getCategoryPairs(selectedCategory);
    return [...list].sort((a, b) => {
      if (a.isPotentialEntry !== b.isPotentialEntry) return a.isPotentialEntry ? -1 : 1;
      if (a.isExtremeMatch !== b.isExtremeMatch) return a.isExtremeMatch ? -1 : 1;
      if (a.isStrongVsWeak !== b.isStrongVsWeak) return a.isStrongVsWeak ? -1 : 1;
      const scoreA = Math.abs(a.value ?? 0) * (0.5 + (a.tfConfluenceRatio ?? 0)) * (a.vwaWeightMult ?? 1);
      const scoreB = Math.abs(b.value ?? 0) * (0.5 + (b.tfConfluenceRatio ?? 0)) * (b.vwaWeightMult ?? 1);
      if (Math.abs(scoreB - scoreA) > 0.005) return scoreB - scoreA;
      return (b.rankSpread ?? 0) - (a.rankSpread ?? 0);
    });
  }, [selectedCategory, activeHorizons, tick, snapshot, csLiveData, currencyRankMap, liveForexQuotes, forexVwapMap]);

  // If selectedPair is set by user, use it; otherwise automatically display the #1 Strongest vs Weakest pair
  const currentSelectedObj = useMemo(() => {
    if (selectedPair) {
      const match = categorySortedPairs.find(p => p.pair === selectedPair);
      if (match) return match;
    }
    return categorySortedPairs[0] || { pair: 'EUR/USD', name: 'Euro / US Dollar', value: 0 };
  }, [categorySortedPairs, selectedPair]);

  const overallBias = useMemo(() => {
    return getOverallActiveSummary(currentSelectedObj, selectedCategory);
  }, [currentSelectedObj, selectedCategory, activeHorizons, tick]);

  // Watchlist & Alert Handlers
  const handleToggleWatchlist = (pairKey: string) => {
    setWatchlistPairs(prev => {
      const exists = prev.includes(pairKey);
      const next = exists ? prev.filter(p => p !== pairKey) : [...prev, pairKey].slice(0, 30);
      showToast(exists ? `${pairKey} dihapus dari Watchlist.` : `${pairKey} ditambahkan ke Watchlist.`);
      return next;
    });
  };

  const handleAddBatchWatchlist = (pairsToAdd: string[]) => {
    setWatchlistPairs(prev => {
      const combined = Array.from(new Set([...prev, ...pairsToAdd])).slice(0, 30);
      showToast(`${pairsToAdd.join(', ')} ditambahkan ke Watchlist.`);
      return combined;
    });
  };

  const handleAddPairAlert = (newRuleData: Omit<PairAlertRule, 'id' | 'createdAt' | 'triggered'>) => {
    const newRule: PairAlertRule = {
      ...newRuleData,
      id: `alrt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      triggered: false,
      createdAt: new Date().toISOString(),
    };
    setPairAlerts(prev => [newRule, ...prev]);
    if (authUser) {
      savePairAlertToFirestore(authUser.uid, newRule).catch(() => {});
    }
    if (!watchlistPairs.includes(newRule.pair)) {
      setWatchlistPairs(prev => [...prev, newRule.pair].slice(0, 30));
    }
    showToast(`Alert untuk ${newRule.pair} berhasil dipasang.`);
  };

  const handleToggleAlertActive = (id: string) => {
    setPairAlerts(prev =>
      prev.map(r => {
        if (r.id !== id) return r;
        const nextRule = { ...r, active: !r.active };
        if (authUser) savePairAlertToFirestore(authUser.uid, nextRule).catch(() => {});
        return nextRule;
      })
    );
  };

  const handleResetAlert = (id: string) => {
    setPairAlerts(prev =>
      prev.map(r => {
        if (r.id !== id) return r;
        const nextRule = { ...r, triggered: false, active: true, triggeredAt: undefined };
        if (authUser) savePairAlertToFirestore(authUser.uid, nextRule).catch(() => {});
        return nextRule;
      })
    );
    showToast('Alert diaktifkan ulang.');
  };

  const handleDeleteAlert = (id: string) => {
    setPairAlerts(prev => prev.filter(r => r.id !== id));
    if (authUser) deletePairAlertFromFirestore(authUser.uid, id).catch(() => {});
    showToast('Alert dihapus.');
  };

  const handleToggleAlertSound = () => {
    setAlertSoundEnabled(prev => {
      const next = !prev;
      localStorage.setItem('arah_alert_sound', next ? 'on' : 'off');
      if (authUser) saveUserSettings({ userId: authUser.uid, alertSoundEnabled: next }).catch(() => {});
      showToast(next ? 'Suara notifikasi alert diaktifkan.' : 'Suara notifikasi alert dimatikan.');
      return next;
    });
  };

  // Real-Time Evaluation of Active Price & Strength-Divergence Alerts (paused on holidays/closed market)
  useEffect(() => {
    const mkt = getMarketStatus('Forex');
    if (!mkt.isOpen) return;
    if (!categorySortedPairs || categorySortedPairs.length === 0) return;
    const activeUntriggered = pairAlerts.filter(a => a.active && !a.triggered);
    if (activeUntriggered.length === 0) return;

    let anyTriggered = false;
    let latestMsg = '';
    const nowTimeStr = new Date().toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' WIB';

    const nextAlerts = pairAlerts.map(rule => {
      if (!rule.active || rule.triggered) return rule;
      const pairObj = categorySortedPairs.find(p => p.pair === rule.pair);
      if (!pairObj) return rule;

      const spread = Number(pairObj.value ?? 0);
      const price = Number(pairObj.price ?? 0);
      const rankA = Number(pairObj.rankA ?? 4);
      const rankB = Number(pairObj.rankB ?? 5);

      let isHit = false;
      let hitVal = spread;

      if (rule.condition === 'abs_gte') {
        isHit = Math.abs(spread) >= Math.abs(rule.threshold);
        hitVal = spread;
      } else if (rule.condition === 'bull_gte') {
        isHit = spread >= Math.abs(rule.threshold);
        hitVal = spread;
      } else if (rule.condition === 'bear_lte') {
        isHit = spread <= -Math.abs(rule.threshold);
        hitVal = spread;
      } else if (rule.condition === 'rank_extreme') {
        isHit = (rankA <= 2 && rankB >= 7) || (rankB <= 2 && rankA >= 7);
        hitVal = spread;
      } else if (rule.condition === 'price_above' && price > 0) {
        isHit = price >= rule.threshold;
        hitVal = price;
      } else if (rule.condition === 'price_below' && price > 0) {
        isHit = price <= rule.threshold;
        hitVal = price;
      }

      if (isHit) {
        anyTriggered = true;
        const valText =
          rule.type === 'divergence'
            ? `Disparitas ${signed(spread)}% (${pairObj.matchupText})`
            : `Harga ${fmt(price, rule.pair.includes('JPY') ? 3 : 5)}`;
        latestMsg = `ALERT TERPICU: ${rule.pair} mencapai ${valText}`;
        handleSendCurrentSignalToTelegram(pairObj, `Custom Alert Terpicu: ${valText}`);
        const updated: PairAlertRule = {
          ...rule,
          triggered: true,
          triggeredAt: nowTimeStr,
          lastTriggeredValue: hitVal,
        };
        return updated;
      }
      return rule;
    });

    if (anyTriggered) {
      setPairAlerts(nextAlerts);
      playAlertChime();
      showToast(latestMsg);
    }
  }, [categorySortedPairs]);

  // Per-pair search parameters helper
  const pairSearchParam = useMemo(() => {
    const p = (currentSelectedObj?.pair || '').toUpperCase().trim();

    // Forex Pairs
    if (p.includes('/')) {
      const [base, quote] = p.split('/');
      if (base === 'JPY' || quote === 'JPY') {
        return { query: 'boj', displayTerm: 'Yen & BOJ' };
      }
      if (base === 'EUR' || quote === 'EUR') {
        return { query: 'ecb', displayTerm: 'Euro & ECB' };
      }
      if (base === 'GBP' || quote === 'GBP') {
        return { query: 'boe', displayTerm: 'Pound & BOE' };
      }
      if (base === 'CAD' || quote === 'CAD') {
        return { query: 'boc', displayTerm: 'Dolar Kanada (BOC)' };
      }
      if (base === 'AUD' || quote === 'AUD') {
        return { query: 'rba', displayTerm: 'Dolar Australia (RBA)' };
      }
      if (base === 'NZD' || quote === 'NZD') {
        return { query: 'rbnz', displayTerm: 'Dolar Selandia Baru (RBNZ)' };
      }
      if (base === 'CHF' || quote === 'CHF') {
        return { query: 'snb', displayTerm: 'Franc Swiss (SNB)' };
      }
      if (base === 'USD' || quote === 'USD') {
        return { query: 'fed', displayTerm: 'USD & The Fed' };
      }
    }

    return null;
  }, [currentSelectedObj?.pair, selectedCategory]);

  const [pairNewsList, setPairNewsList] = useState<any[]>([]);
  const [pairNewsLoading, setPairNewsLoading] = useState<boolean>(false);

  // Fetch live FinancialJuice headlines specifically for the selected pair's driver
  // Decoupled from 1-second heartbeat tick to eliminate flickering
  useEffect(() => {
    let isCancelled = false;

    if (!pairSearchParam) {
      setPairNewsList([]);
      setPairNewsLoading(false);
      return;
    }

    const loadPairNews = (showSpinner = false) => {
      if (showSpinner) setPairNewsLoading(true);
      apiRequest<any>(`/api/market-news?q=${encodeURIComponent(pairSearchParam.query)}`, {
        attachAuth: false,
      })
        .then(data => {
          if (isCancelled) return;
          if (data && Array.isArray(data.items)) {
            setPairNewsList(data.items);
          } else {
            setPairNewsList([]);
          }
        })
        .catch(() => {
          if (!isCancelled) setPairNewsList([]);
        })
        .finally(() => {
          if (!isCancelled) setPairNewsLoading(false);
        });
    };

    // Initial fetch with spinner only when pair query changes
    loadPairNews(true);

    // Silent background sync every 60s without resetting loading state
    const interval = setInterval(() => loadPairNews(false), 60000);

    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [pairSearchParam?.query]);

  const allForex = useMemo(() => getCategoryPairs('Forex'), [activeHorizons, tick, csLiveData, currencyRankMap]);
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
    if (!isOwnerAdmin) {
      setWorkerTestResult('Masuk sebagai akun pemilik (Alt + T) untuk mengubah atau menguji URL Worker.');
      showToast('Akses pemilik diperlukan untuk menguji Worker custom.');
      return;
    }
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

  const handleOpenNewsImpact = (item: any) => {
    if (!item) return;
    const cat = String(item.category || '').toUpperCase();
    const ccy = cat.includes('THE FED') ? 'USD'
      : cat.includes('ECB') ? 'EUR'
      : cat.includes('BOJ') ? 'JPY'
      : cat.includes('BOE') ? 'GBP'
      : cat.includes('LOGAM') ? 'XAU'
      : cat.includes('ENERGI') ? 'USOIL'
      : 'USD';

    const eventPayload: any = {
      id: item.id || `news-${Date.now()}`,
      title: item.titleEn || item.title,
      country: ccy,
      actual: item.titleId || item.title,
      forecast: '—',
      previous: '—',
      timeWib: item.timeWib || 'Baru saja',
      impact: 'high',
      impactLabel: 'Pernyataan / Berita',
      type: 'speech',
      kind: 'Pernyataan Pasar & Berita Global',
      focus: ['Arah Kebijakan', 'Sentimen Pasar', 'Volatilitas Aset Terkait'],
      assets: item.assets && item.assets.length > 0 ? item.assets : [ccy, `${ccy}/USD`],
    };
    setSelectedEventForImpact(eventPayload);
  };

  return (
    <>
      {/* SVG Icon Definitions */}
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 transition-colors" id="workspace">
        {/* TOP SLIM COMMAND HEADER */}
        <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800/90 bg-white/95 dark:bg-[#0B0E14]/95 backdrop-blur-md">
          <div className="max-w-[1460px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
            {/* Left: Brand Lockup + Live Market Dot */}
            <div className="flex items-center gap-3 min-w-0">
              <a
                href="#workspace"
                onClick={e => {
                  e.preventDefault();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="flex items-center gap-2.5 shrink-0 no-underline"
              >
                <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-white flex items-center justify-center text-white dark:text-slate-900 shrink-0">
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 17L10 6L15 14L20 8" />
                    <path d="M16 8H20V12" />
                  </svg>
                </div>
                <span className="text-sm sm:text-base font-extrabold tracking-tight leading-none text-slate-900 dark:text-white">
                  ArahMarket
                </span>
              </a>

              {(() => {
                const hdrStatus = getMarketStatus('Forex');
                return (
                  <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 pl-3 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        hdrStatus.isOpen ? 'bg-emerald-500 pulse-dot' : 'bg-rose-500'
                      }`}
                    />
                    {hdrStatus.isOpen ? 'Pasar Aktif' : hdrStatus.statusLabel}
                  </span>
                );
              })()}
            </div>

            {/* Center: Section Quick Navigation */}
            <nav className="hidden md:flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400" aria-label="Navigasi bagian dashboard">
              <a
                href="#spektrumSection"
                className="px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
              >
                Spektrum
              </a>
              <a
                href="#peluangSection"
                className="px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
              >
                3 Peluang
              </a>
              <a
                href="#tradingViewCheckSection"
                className="px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
              >
                Analisis
              </a>
              <a
                href="#tradingViewWidgetCard"
                className="px-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
              >
                Chart TV
              </a>
            </nav>

            {/* Right: View Mode, Theme Toggle, ? Cara Pakai, Refresh */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="inline-flex items-center bg-slate-100 dark:bg-slate-900/90 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800" role="group" aria-label="Mode tampilan bahasa">
                <button
                  type="button"
                  onClick={() => setDashboardUiMode(true)}
                  title="Bahasa awam yang ringkas dan mudah dipahami pemula"
                  className={`px-2.5 py-1 rounded-md text-xs transition-all whitespace-nowrap ${
                    uiSimpleMode
                      ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Simpel
                </button>
                <button
                  type="button"
                  onClick={() => setDashboardUiMode(false)}
                  title="Istilah teknikal lengkap (VWAP, RVOL, Cross/Retest)"
                  className={`px-2.5 py-1 rounded-md text-xs transition-all whitespace-nowrap ${
                    !uiSimpleMode
                      ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Detail
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowQuickGuide(true)}
                title="Panduan singkat 3 langkah cara baca & pakai tools ini"
                aria-label="Panduan Cara Pakai"
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
              >
                <span>?</span>
                <span className="hidden sm:inline">Cara Pakai</span>
              </button>

              <button
                type="button"
                onClick={() => setIsDark(!isDark)}
                aria-label="Ganti tema"
                title={isDark ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}
                className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
              >
                {isDark ? (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                id="refreshData"
                onClick={() => {
                  setIsRefreshingSpin(true);
                  setTick(t => t + 1);
                  setLastDataUpdated(new Date());
                  showToast('Data Currency Strength, Sinyal Entry, & VWAP diperbarui.');
                  setTimeout(() => setIsRefreshingSpin(false), 500);
                }}
                aria-label="Refresh data"
                className="h-8 px-2.5 sm:px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95 whitespace-nowrap shrink-0"
              >
                <svg
                  className={`w-3.5 h-3.5 text-slate-600 dark:text-slate-300 transition-transform duration-500 ${isRefreshingSpin ? 'rotate-360' : ''}`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                  <path d="M16 16h5v5" />
                </svg>
                <span className="hidden lg:inline">Refresh</span>
              </button>
            </div>
          </div>
        </header>

        {/* MAIN BENTO COMMAND CENTER */}
        <main className="max-w-[1460px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-7">
          {(() => {
            const mktStatus = getMarketStatus('Forex');
            const holidayCcySet = new Set(mktStatus.holidayCurrencies || []);
            const scopedPairs =
              pairScope === 'major'
                ? categorySortedPairs.filter(p => p.a === 'USD' || p.b === 'USD')
                : categorySortedPairs;
            const eligiblePairs = scopedPairs.filter(
              p => !holidayCcySet.has(p.a) && !holidayCcySet.has(p.b)
            );
            const signalPool = eligiblePairs.length > 0 ? eligiblePairs : scopedPairs;
            const top3Pairs = signalPool.slice(0, 3);

            const activeChartPair =
              categorySortedPairs.find(x => x.pair === selectedPair) ||
              top3Pairs[0] ||
              categorySortedPairs[0];

            const extremeSpectrumPair =
              strongestCurrency && weakestCurrency
                ? signalPool.find(
                    p =>
                      (p.a === strongestCurrency.code && p.b === weakestCurrency.code) ||
                      (p.b === strongestCurrency.code && p.a === weakestCurrency.code)
                  ) ||
                  categorySortedPairs.find(
                    p =>
                      !holidayCcySet.has(p.a) &&
                      !holidayCcySet.has(p.b) &&
                      ((p.a === strongestCurrency.code && p.b === weakestCurrency.code) ||
                        (p.b === strongestCurrency.code && p.a === weakestCurrency.code))
                  ) ||
                  null
                : null;

            const scopedSpectrumPair = pairScope === 'all' ? extremeSpectrumPair || top3Pairs[0] || null : top3Pairs[0] || null;
            const primaryFocusPair = mktStatus.isOpen
              ? (scopedSpectrumPair &&
                scopedSpectrumPair.trendDurability === 'strong_run' &&
                scopedSpectrumPair.signalIntegrity === 'valid_running'
                  ? scopedSpectrumPair
                  : null) ||
                top3Pairs.find(p => p.trendDurability === 'strong_run' && p.signalIntegrity === 'valid_running') ||
                (scopedSpectrumPair && scopedSpectrumPair.trendDurability === 'strong_run' ? scopedSpectrumPair : null) ||
                top3Pairs.find(p => p.trendDurability === 'strong_run') ||
                null
              : null;
            const watchFocusPair = mktStatus.isOpen ? primaryFocusPair || scopedSpectrumPair || top3Pairs[0] || null : null;

            const findBestPairForCurrency = (code: string, biasDir: 'strong' | 'weak') => {
              const candidates = signalPool.filter(p => p.a === code || p.b === code);
              const pool = candidates.length > 0 ? candidates : categorySortedPairs.filter(p => p.a === code || p.b === code);
              if (pool.length === 0) return null;
              return [...pool].sort((x, y) => {
                const otherX = x.a === code ? x.b : x.a;
                const otherY = y.a === code ? y.b : y.a;
                const scoreX = getCurrencyCompositeStrength(otherX);
                const scoreY = getCurrencyCompositeStrength(otherY);
                const diff = biasDir === 'strong' ? scoreX - scoreY : scoreY - scoreX;
                if (Math.abs(diff) > 0.01) return diff;
                return Math.abs(y.value ?? 0) - Math.abs(x.value ?? 0);
              })[0];
            };

            const jumpToCurrencyPair = (code: string, biasDir: 'strong' | 'weak') => {
              const best = findBestPairForCurrency(code, biasDir);
              if (!best) return;
              setSelectedCategory('Forex');
              setSelectedPair(best.pair);
              setChartHover(null);
              const el = document.getElementById('tradingViewCheckSection');
              if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
              showToast(`Membuka ${best.pair} untuk memantau ${code}.`);
            };

            const strongTop4 = sortedCurrencies.slice(0, 4);
            const weakBottom4 = [sortedCurrencies[7], sortedCurrencies[6], sortedCurrencies[5], sortedCurrencies[4]].filter(Boolean);
            const maxAbsSpectrum = Math.max(
              1,
              ...strongTop4.map(c => Math.abs(getCurrencyCompositeStrength(c.code))),
              ...weakBottom4.map(c => Math.abs(getCurrencyCompositeStrength(c.code)))
            );
            const hasShiftRadar = currencyShiftTracker.earlyAlerts.length > 0 || currencyShiftTracker.recentShifts.length > 0;

            return (
              <>
                {/* =======================================================
                     0. UNIFIED GLOBAL FILTER BAR
                ======================================================== */}
                <div className="bento-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Gaya</span>
                      <div
                        className="inline-flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-800"
                        id="horizons"
                        role="group"
                        aria-label="Pilihan gabungan trading style"
                      >
                        {(['scalp', 'intra', 'swing'] as const).map(hKey => {
                          const isActive = activeHorizons.has(hKey);
                          const tip =
                            hKey === 'scalp'
                              ? 'Klik untuk aktif/nonaktifkan Scalping (5M–15M)'
                              : hKey === 'intra'
                              ? 'Klik untuk aktif/nonaktifkan Intraday (1H–3H)'
                              : 'Klik untuk aktif/nonaktifkan Swing (4H–8H)';
                          return (
                            <button
                              key={hKey}
                              type="button"
                              onClick={() => toggleHorizon(hKey)}
                              aria-pressed={isActive}
                              title={tip}
                              className={`px-2.5 sm:px-3 py-1 rounded-md text-xs transition-all whitespace-nowrap shrink-0 ${
                                isActive
                                  ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                  : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {HORIZON_TITLES[hKey]}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="hidden sm:block h-5 w-px bg-slate-200 dark:bg-slate-800" />

                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Cakupan</span>
                      <div
                        className="inline-flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800 shrink-0"
                        role="group"
                        aria-label="Filter kelompok pair forex"
                      >
                        <button
                          type="button"
                          onClick={() => updatePairScope('all')}
                          title="Tampilkan peluang terbaik dari seluruh 28 pair Major dan Cross"
                          className={`px-2.5 py-1 rounded-md text-xs transition-all whitespace-nowrap shrink-0 ${
                            pairScope === 'all'
                              ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                              : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Semua 28
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePairScope('major')}
                          title="Fokus hanya pada 7 pair Major USD"
                          className={`px-2.5 py-1 rounded-md text-xs transition-all whitespace-nowrap shrink-0 ${
                            pairScope === 'major'
                              ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                              : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Major 7
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {!mktStatus.isOpen ? (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {mktStatus.statusLabel} · Sinyal Dijeda
                      </span>
                    ) : mktStatus.holidayCurrencies.length > 0 ? (
                      <span className="font-semibold text-amber-600 dark:text-amber-400">
                        Libur Bank: {mktStatus.holidayCurrencies.join(', ')}
                      </span>
                    ) : (
                      <span>{activeHorizonsLabel}</span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-400">Diperbarui {relativeDataUpdateTime}</span>
                  </div>
                </div>

                {/* =======================================================
                     1. TOP BENTO ROW (Balanced 8-Currency Spectrum / Fokus Utama)
                ======================================================== */}
                <section id="spektrumSection" aria-label="Ringkasan Kekuatan Mata Uang dan Fokus Eksekusi" className="space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                    {/* LEFT BENTO (7 cols ~ 58%): Complete 1-8 Currency Strength Spectrum */}
                    <div className="lg:col-span-7 bento-card p-5 sm:p-6 flex flex-col justify-between gap-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
                        <div>
                          <h2 className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white">
                            Spektrum Kekuatan Mata Uang · 1–8
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {uiSimpleMode
                              ? 'Pasangkan mata uang terkuat peringkat 1 melawan terlemah peringkat 8. Klik baris untuk buka grafiknya.'
                              : 'Peringkat lengkap 8 mata uang utama secara real-time. Klik baris untuk melompat ke pair terbaik.'}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 sm:gap-0 sm:divide-x divide-slate-200/70 dark:divide-slate-800">
                        {/* Strongest Half (1 - 4) */}
                        <div className="sm:pr-5 space-y-2.5">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            <span className="text-emerald-600 dark:text-emerald-400 font-bold">Terkuat · 1–4</span>
                            <span>Skor</span>
                          </div>
                          <div className="space-y-2">
                            {strongTop4.map((c, i) => {
                              const rank = i + 1;
                              const score = getCurrencyCompositeStrength(c.code);
                              const pct = Math.min(100, Math.max(10, Math.round((Math.abs(score) / maxAbsSpectrum) * 95)));
                              const shiftInfo = currencyShiftTracker.byCode[c.code];
                              const isEarlyWeakening = shiftInfo?.earlyWarning === 'weakening';
                              const bestJump = findBestPairForCurrency(c.code, isEarlyWeakening ? 'weak' : 'strong');
                              const isPositive = score >= 0;
                              return (
                                <button
                                  key={c.code}
                                  type="button"
                                  onClick={() => jumpToCurrencyPair(c.code, isEarlyWeakening ? 'weak' : 'strong')}
                                  title={bestJump ? `Klik untuk buka grafik ${bestJump.pair}` : undefined}
                                  className="w-full text-left space-y-1.5 rounded-lg px-2 py-1.5 -mx-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group cursor-pointer"
                                >
                                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                    <div className="flex items-baseline gap-2 min-w-0">
                                      <span className="font-mono text-[11px] font-bold text-emerald-600 dark:text-emerald-400 w-3.5 shrink-0">
                                        {rank}
                                      </span>
                                      <span className="text-sm font-bold text-slate-900 dark:text-white">{c.code}</span>
                                      <span className="text-[11px] text-slate-400 truncate">{c.name}</span>
                                      {isEarlyWeakening ? (
                                        <span className="font-semibold text-[10.5px] text-amber-600 dark:text-amber-400 shrink-0">
                                          ↘ Mulai melemah
                                        </span>
                                      ) : shiftInfo && shiftInfo.rankDelta2h >= 2 ? (
                                        <span className="font-mono text-[10.5px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                                          ↑{shiftInfo.rankDelta2h}
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="flex items-baseline gap-2 shrink-0">
                                      {bestJump && (
                                        <span className="text-[10.5px] text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity font-semibold">
                                          {bestJump.pair} →
                                        </span>
                                      )}
                                      <span className={`font-mono font-bold ${isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}`}>
                                        {signed(score)}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all duration-300 ${
                                        isEarlyWeakening
                                          ? 'bg-amber-500'
                                          : isPositive
                                          ? 'bg-emerald-500'
                                          : 'bg-slate-400 dark:bg-slate-600'
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Weakest Half (8 - 5) */}
                        <div className="sm:pl-5 space-y-2.5">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            <span className="text-rose-600 dark:text-rose-400 font-bold">Terlemah · 8–5</span>
                            <span>Skor</span>
                          </div>
                          <div className="space-y-2">
                            {weakBottom4.map((c, i) => {
                              const rank = 8 - i;
                              const score = getCurrencyCompositeStrength(c.code);
                              const pct = Math.min(100, Math.max(10, Math.round((Math.abs(score) / maxAbsSpectrum) * 95)));
                              const shiftInfo = currencyShiftTracker.byCode[c.code];
                              const isEarlyStrengthening = shiftInfo?.earlyWarning === 'strengthening';
                              const bestJump = findBestPairForCurrency(c.code, isEarlyStrengthening ? 'strong' : 'weak');
                              const isNegative = score < 0;
                              return (
                                <button
                                  key={c.code}
                                  type="button"
                                  onClick={() => jumpToCurrencyPair(c.code, isEarlyStrengthening ? 'strong' : 'weak')}
                                  title={bestJump ? `Klik untuk buka grafik ${bestJump.pair}` : undefined}
                                  className="w-full text-left space-y-1.5 rounded-lg px-2 py-1.5 -mx-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group cursor-pointer"
                                >
                                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                    <div className="flex items-baseline gap-2 min-w-0">
                                      <span className="font-mono text-[11px] font-bold text-rose-600 dark:text-rose-400 w-3.5 shrink-0">
                                        {rank}
                                      </span>
                                      <span className="text-sm font-bold text-slate-900 dark:text-white">{c.code}</span>
                                      <span className="text-[11px] text-slate-400 truncate">{c.name}</span>
                                      {isEarlyStrengthening ? (
                                        <span className="font-semibold text-[10.5px] text-sky-600 dark:text-sky-400 shrink-0">
                                          ↗ Mulai menguat
                                        </span>
                                      ) : shiftInfo && shiftInfo.rankDelta2h <= -2 ? (
                                        <span className="font-mono text-[10.5px] font-bold text-rose-600 dark:text-rose-400 shrink-0">
                                          ↓{Math.abs(shiftInfo.rankDelta2h)}
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="flex items-baseline gap-2 shrink-0">
                                      {bestJump && (
                                        <span className="text-[10.5px] text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity font-semibold">
                                          {bestJump.pair} →
                                        </span>
                                      )}
                                      <span className={`font-mono font-bold ${isNegative ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-300'}`}>
                                        {signed(score)}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex justify-end">
                                    <div
                                      className={`h-full rounded-full transition-all duration-300 ${
                                        isEarlyStrengthening
                                          ? 'bg-sky-500'
                                          : isNegative
                                          ? 'bg-rose-500'
                                          : 'bg-slate-400 dark:bg-slate-600'
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* RIGHT BENTO (5 cols ~ 42%): Hero Execution Focus */}
                    {!mktStatus.isOpen ? (
                      <div className="lg:col-span-5 bento-card p-5 sm:p-6 flex flex-col justify-between">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-semibold">Status Pasar</span>
                            <span className="font-bold text-rose-600 dark:text-rose-400">Pasar Tutup</span>
                          </div>
                          <div className="pt-1">
                            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                              {mktStatus.statusLabel}
                            </h2>
                            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                              {mktStatus.reasonDetail}
                            </p>
                          </div>
                        </div>
                        <div className="pt-4 mt-4 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs tabular-nums">
                            <span className="block text-[11px] text-slate-400">Estimasi Buka</span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {mktStatus.reopenWib || 'Menunggu sesi buka'}
                            </span>
                          </div>
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            0 Sinyal · Auto-Pause
                          </span>
                        </div>
                      </div>
                    ) : watchFocusPair ? (() => {
                      const isReadyToExecute = Boolean(primaryFocusPair);
                      const fBuy = watchFocusPair.entryAction === 'BUY' || (watchFocusPair.value ?? 0) >= 0;
                      const fDec = watchFocusPair.pair.includes('JPY') ? 3 : 5;
                      const fPct = Math.round(((watchFocusPair.alignedTfs || 0) / (watchFocusPair.totalTfs || 9)) * 100);
                      const isSwappedFromExtreme =
                        extremeSpectrumPair && watchFocusPair.pair !== extremeSpectrumPair.pair;
                      return (
                        <div className="lg:col-span-5 bento-card p-5 sm:p-6 flex flex-col justify-between">
                          <div className="space-y-3.5">
                            <div className="flex items-center justify-between gap-2 text-xs pb-3 border-b border-slate-200/70 dark:border-slate-800">
                              <span className="font-semibold text-slate-500 dark:text-slate-400 truncate">
                                Fokus Utama · {watchFocusPair.clearReasonText || `Peringkat 1 ${strongestCurrency.code} vs 8 ${weakestCurrency.code}`}
                              </span>
                              <span
                                className={`font-bold shrink-0 ${
                                  isReadyToExecute
                                    ? fBuy
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                    : watchFocusPair.trendDurability === 'reversal_risk'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {isReadyToExecute ? watchFocusPair.trendDurabilityLabel : `Pantau · ${watchFocusPair.trendDurabilityLabel}`}
                              </span>
                            </div>

                            {isSwappedFromExtreme && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium leading-snug">
                                {pairScope === 'major'
                                  ? `Mode Major 7 aktif · pasangan USD terkuat terhadap spektrum ${strongestCurrency.code} vs ${weakestCurrency.code}`
                                  : `Peringkat 1 ${strongestCurrency.code} vs 8 ${weakestCurrency.code} masih ${extremeSpectrumPair.trendDurabilityLabel.toLowerCase()} · fokus dialihkan ke setup paling siap`}
                              </p>
                            )}

                            <div>
                              <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                                <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-none">
                                  <span className={fBuy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                    {fBuy ? 'BUY' : 'SELL'}
                                  </span>{' '}
                                  {watchFocusPair.pair}
                                </h2>
                                {watchFocusPair.price ? (
                                  <span className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                                    {fmt(watchFocusPair.price, fDec)}
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                                {watchFocusPair.trendDurabilityReason}
                              </p>
                            </div>

                            {/* Checklist kesiapan agar konsisten dengan Spektrum */}
                            <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                              <div>
                                <span className="block text-slate-400">Tren 1H–8H</span>
                                <strong className={watchFocusPair.macroBacked ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                                  {watchFocusPair.macroBacked ? '✓ Selaras' : '· Parsial'}
                                </strong>
                              </div>
                              <div>
                                <span className="block text-slate-400">Harga Wajar</span>
                                <strong className={watchFocusPair.vwapConfirmsDir && !watchFocusPair.hadRecentVwapSnapback ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                  {watchFocusPair.hadRecentVwapSnapback
                                    ? '✕ Snapback'
                                    : watchFocusPair.vwapConfirmsDir
                                    ? '✓ Searah'
                                    : '· Belum Tembus'}
                                </strong>
                              </div>
                              <div>
                                <span className="block text-slate-400">Volume RVOL</span>
                                <strong className={watchFocusPair.hasModerateVolume ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                                  {watchFocusPair.hasModerateVolume
                                    ? `✓ ${fmt(watchFocusPair.vwapInfo?.rvolNow ?? 0, 2)}x`
                                    : watchFocusPair.vwapInfo
                                    ? `· ${fmt(watchFocusPair.vwapInfo.rvolNow, 2)}x / 0,85x`
                                    : 'Memuat'}
                                </strong>
                              </div>
                            </div>
                          </div>

                          <div className="pt-3.5 mt-3.5 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-4 text-xs tabular-nums">
                              <div>
                                <span className="block text-[11px] text-slate-400">
                                  {uiSimpleMode ? 'Harga Wajar' : 'VWAP Sesi'}
                                </span>
                                <span className="font-mono font-bold text-slate-900 dark:text-white">
                                  {watchFocusPair.vwapInfo ? (
                                    <>
                                      {fmt(watchFocusPair.vwapInfo.vwap, fDec)}{' '}
                                      <span className={watchFocusPair.vwapInfo.vwapDiffPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                        {watchFocusPair.vwapInfo.vwapDiffPct >= 0 ? '+' : ''}
                                        {fmt(watchFocusPair.vwapInfo.vwapDiffPct, 2)}%
                                      </span>
                                    </>
                                  ) : (
                                    'Memuat...'
                                  )}
                                </span>
                              </div>
                              <div className="h-7 w-px bg-slate-200 dark:bg-slate-800" />
                              <div>
                                <span className="block text-[11px] text-slate-400">Keselarasan</span>
                                <span className="font-mono font-bold text-slate-900 dark:text-white">
                                  {watchFocusPair.alignedTfs}/{watchFocusPair.totalTfs} TF · {fPct}%
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCategory('Forex');
                                setSelectedPair(watchFocusPair.pair);
                                const el = document.getElementById('tradingViewCheckSection');
                                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }}
                              className={`h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-2 transition-all active:scale-95 whitespace-nowrap shrink-0 ${
                                isReadyToExecute
                                  ? 'bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900'
                                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white'
                              }`}
                            >
                              <span>{isReadyToExecute ? `Lihat ${watchFocusPair.pair}` : `Pantau ${watchFocusPair.pair}`}</span>
                              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M5 12h14" />
                                <path d="m12 5 7 7-7 7" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      );
                    })() : (
                      <div className="lg:col-span-5 bento-card p-5 sm:p-6 flex flex-col justify-between">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-500 dark:text-slate-400">
                              Fokus Utama
                            </span>
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Memuat Data
                            </span>
                          </div>
                          <div className="pt-1">
                            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                              Menyelaraskan Spektrum Kekuatan
                            </h2>
                            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                              Mengambil pasangan terkuat melawan terlemah serta konfirmasi harga wajar dan volume sesi secara real-time.
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* RADAR PERUBAHAN ARAH (Clean separate band below Top Bento so cards stay symmetric) */}
                  {hasShiftRadar && (
                    <div
                      className={`grid grid-cols-1 ${
                        currencyShiftTracker.earlyAlerts.length > 0 && currencyShiftTracker.recentShifts.length > 0
                          ? 'lg:grid-cols-2'
                          : ''
                      } gap-4`}
                    >
                      {currencyShiftTracker.earlyAlerts.length > 0 && (
                        <div className="bento-card px-5 py-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            <span className="text-amber-600 dark:text-amber-400 font-bold">
                              Deteksi Dini Perubahan Arah · Momentum 15M–30M
                            </span>
                            <span className="hidden sm:inline text-slate-400">Klik baris untuk buka pair</span>
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {currencyShiftTracker.earlyAlerts.map(ea => {
                              const isWeakening = ea.earlyWarning === 'weakening';
                              const bestJump = findBestPairForCurrency(ea.code, isWeakening ? 'weak' : 'strong');
                              return (
                                <button
                                  key={`early-${ea.code}`}
                                  type="button"
                                  onClick={() => jumpToCurrencyPair(ea.code, isWeakening ? 'weak' : 'strong')}
                                  className="w-full text-left py-1.5 px-2 -mx-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs tabular-nums group cursor-pointer"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-slate-900 dark:text-white">{ea.code}</span>
                                    <span
                                      className={`font-semibold ${
                                        isWeakening
                                          ? 'text-amber-600 dark:text-amber-400'
                                          : 'text-sky-600 dark:text-sky-400'
                                      }`}
                                    >
                                      {isWeakening ? '↘ Mulai Melemah' : '↗ Mulai Menguat'} ·{' '}
                                      {ea.earlyExtremeRank !== ea.currRank
                                        ? `Peringkat ${ea.earlyExtremeRank} → ${ea.currRank}`
                                        : `Peringkat ${ea.currRank}`}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>
                                      Sejak <strong className="text-slate-700 dark:text-slate-200">{ea.earlyTurnWib}</strong> · {ea.earlyTurnAgo}
                                    </span>
                                    {bestJump && (
                                      <span className="font-bold text-slate-800 dark:text-slate-200 group-hover:underline whitespace-nowrap shrink-0">
                                        {bestJump.pair} →
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {currencyShiftTracker.recentShifts.length > 0 && (
                        <div className="bento-card px-5 py-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            <span className="font-bold text-slate-700 dark:text-slate-200">
                              Pergeseran Signifikan · 12 Jam Terakhir
                            </span>
                            <span className="hidden sm:inline text-slate-400">Klik baris untuk buka pair</span>
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {currencyShiftTracker.recentShifts.map(sh => {
                              const bestJump = findBestPairForCurrency(sh.code, sh.isStrongNow ? 'strong' : 'weak');
                              return (
                                <button
                                  key={`shift-${sh.code}`}
                                  type="button"
                                  onClick={() => jumpToCurrencyPair(sh.code, sh.isStrongNow ? 'strong' : 'weak')}
                                  className="w-full text-left py-1.5 px-2 -mx-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs tabular-nums group cursor-pointer"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-slate-900 dark:text-white">{sh.code}</span>
                                    <span
                                      className={`font-semibold ${
                                        sh.isStrongNow
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-rose-600 dark:text-rose-400'
                                      }`}
                                    >
                                      {sh.isStrongNow ? '▲ Berbalik Kuat' : '▼ Berbalik Lemah'} · Peringkat {sh.prevExtremeRank} → {sh.currRank}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>
                                      {sh.isStrongNow ? 'Kuat' : 'Lemah'} <strong className="text-slate-700 dark:text-slate-200">{sh.turnedWib}</strong> · {sh.turnedAgo}
                                    </span>
                                    {bestJump && (
                                      <span className="font-bold text-slate-800 dark:text-slate-200 group-hover:underline whitespace-nowrap shrink-0">
                                        {bestJump.pair} →
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* =======================================================
                     2. MIDDLE SECTION: 3 PELUANG TERATAS
                ======================================================== */}
                <section id="peluangSection" aria-labelledby="sec2-title" className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                    <div>
                      <h2 id="sec2-title" className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                        3 Peluang Teratas
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {uiSimpleMode
                          ? 'Utamakan pair berstatus Siap Entry. Tahan posisi jika status masih menunggu konfirmasi.'
                          : 'Waktu cross dan retest indikator, konfirmasi VWAP + RVOL, serta daya tahan tren per pair.'}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {!mktStatus.isOpen
                        ? `${mktStatus.statusLabel} · Sinyal Dijeda`
                        : pairScope === 'major'
                        ? 'Menampilkan Major 7 USD · klik kartu untuk buka grafik'
                        : 'Menampilkan Semua 28 Pair · klik kartu untuk buka grafik'}
                    </span>
                  </div>

                  {!mktStatus.isOpen ? (
                    <div className="bento-card p-6 space-y-4" role="status" aria-live="polite">
                      <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                        {mktStatus.statusLabel}
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                        Tidak Ada Sinyal Entry — Pasar Sedang Libur
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                        {mktStatus.reasonDetail}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl pt-3 border-t border-slate-200/70 dark:border-slate-800">
                        {mktStatus.reopenWib && (
                          <div>
                            <span className="block text-[11px] text-slate-400">Estimasi Pasar Buka</span>
                            <strong className="text-sm font-bold text-slate-900 dark:text-white">{mktStatus.reopenWib}</strong>
                          </div>
                        )}
                        <div>
                          <span className="block text-[11px] text-slate-400">Status Output &amp; Auto-Alert</span>
                          <strong className="text-sm font-bold text-slate-900 dark:text-white">Dijeda Otomatis · 0 Sinyal</strong>
                        </div>
                      </div>
                      {mktStatus.activeHolidaysToday && mktStatus.activeHolidaysToday.length > 0 && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-2 pt-2">
                          <span>Kalender Libur Terdeteksi:</span>
                          {mktStatus.activeHolidaysToday.slice(0, 5).map((h, i) => (
                            <strong key={`${h.country}-${i}`} className="text-slate-800 dark:text-slate-200">
                              {h.country}: {h.title}
                            </strong>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : top3Pairs.length === 0 ? (
                    <div className="bento-card p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      Menunggu sinkronisasi data kekuatan mata uang real-time...
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-stretch">
                      {top3Pairs.map((p, idx) => {
                        const rank = idx + 1;
                        const isBuy = p.entryAction === 'BUY' || (p.value ?? 0) >= 0;
                        const priceDec = p.pair.includes('JPY') ? 3 : 5;
                        const pctAligned = Math.round(((p.alignedTfs || 0) / (p.totalTfs || 9)) * 100);
                        const isSelected = activeChartPair.pair === p.pair;
                        const isValid = p.signalIntegrity === 'valid_running';
                        const isFakeout = p.signalIntegrity === 'fakeout_risk';
                        const hCrosses = [
                          p.horizonCrossMap?.swing,
                          p.horizonCrossMap?.intra,
                          p.horizonCrossMap?.scalp,
                        ].filter(Boolean);

                        const dirColorClass = isBuy
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400';

                        return (
                          <article
                            key={p.pair}
                            onClick={() => {
                              setSelectedCategory('Forex');
                              setSelectedPair(p.pair);
                            }}
                            className={`bento-card cursor-pointer p-5 flex flex-col justify-between gap-4 ${
                              isSelected
                                ? 'border-slate-900 dark:border-slate-200 ring-1 ring-slate-900/15 dark:ring-white/25'
                                : 'hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="space-y-4">
                              {/* Band 1: Header (Rank + Bias, Pair + Price) */}
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                                  <span className="font-semibold text-slate-500 dark:text-slate-400">
                                    Peringkat {rank}
                                    {p.latestRawRetestWib !== '—'
                                      ? uiSimpleMode
                                        ? ' · Pantulan Lanjut'
                                        : ' · Retest Aktif'
                                      : ''}
                                  </span>
                                  <span className={`font-bold ${dirColorClass}`}>
                                    {isBuy ? '▲ Potensi Buy' : '▼ Potensi Sell'}
                                  </span>
                                </div>

                                <div className="flex items-baseline justify-between gap-3">
                                  <div className="min-w-0">
                                    <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                                      {p.pair}
                                    </h3>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                      {p.isStrongVsWeak ? p.clearReasonText : p.matchupText}
                                    </p>
                                  </div>
                                  {p.price && p.price > 0 ? (
                                    <div className="text-right tabular-nums shrink-0">
                                      <span className="block text-[10.5px] text-slate-400">Harga</span>
                                      <span className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                                        {fmt(p.price, priceDec)}
                                      </span>
                                    </div>
                                  ) : null}
                                </div>
                              </div>

                              {/* Band 2: Compact Horizontal Timing Pair (Awal Mulai vs Pantulan) */}
                              <div className="pt-3.5 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-2 gap-3 text-xs tabular-nums">
                                <div>
                                  <span className="block text-[11px] text-slate-400">
                                    {uiSimpleMode ? 'Awal Mulai' : `Cross · ${p.a} × ${p.b}`}
                                  </span>
                                  <span className="font-mono font-bold text-slate-900 dark:text-white block mt-0.5">
                                    {p.rawLineCrossWib}
                                  </span>
                                  <span className="text-[11px] text-slate-400">{p.rawLineCrossAgo}</span>
                                </div>

                                <div className="pl-3 border-l border-slate-200/70 dark:border-slate-800">
                                  <span className={`block text-[11px] font-semibold ${dirColorClass}`}>
                                    {uiSimpleMode ? 'Pantulan Lanjut' : 'Retest & Lanjut'}
                                  </span>
                                  <span className="font-mono font-bold text-slate-900 dark:text-white block mt-0.5">
                                    {p.latestRawRetestWib !== '—'
                                      ? p.latestRawRetestWib
                                      : uiSimpleMode
                                      ? 'Langsung Lanjut'
                                      : 'Ekspansi Langsung'}
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    {p.latestRawRetestWib !== '—'
                                      ? `${p.latestRawRetestAgo} · ${signed(p.rawLineSpreadNow)}`
                                      : `Selisih ${signed(p.rawLineSpreadNow)}`}
                                  </span>
                                </div>
                              </div>

                              {/* Band 3: Execution Status & Timeframe Alignment */}
                              <div className="pt-3.5 border-t border-slate-200/70 dark:border-slate-800 space-y-3 tabular-nums">
                                <div className="grid grid-cols-3 gap-2 text-[11px]">
                                  <div>
                                    <span className="block text-slate-400">Status</span>
                                    <strong
                                      className={
                                        isValid
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : isFakeout
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : 'text-slate-700 dark:text-slate-200'
                                      }
                                    >
                                      {p.integrityBadge || formatTierLabel(p.breakoutConfirmTier, p.breakoutConfirmLabel)}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-slate-400">Keselarasan</span>
                                    <strong className="text-slate-900 dark:text-white">
                                      {p.alignedTfs}/{p.totalTfs} TF · {pctAligned}%
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-slate-400">
                                      {uiSimpleMode ? 'Daya Tahan' : 'RVOL / VWAP'}
                                    </span>
                                    <strong className="text-slate-900 dark:text-white font-mono">
                                      {uiSimpleMode
                                        ? p.trendDurabilityLabel || 'Terpantau'
                                        : p.vwapInfo
                                        ? `${fmt(p.vwapInfo.rvolNow, 2)}x · ${p.vwapInfo.vwapDiffPct >= 0 ? '+' : ''}${fmt(p.vwapInfo.vwapDiffPct, 2)}%`
                                        : 'Memuat'}
                                    </strong>
                                  </div>
                                </div>

                                {!uiSimpleMode && hCrosses.length > 0 && (
                                  <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-3 gap-2 text-[11px]">
                                    {hCrosses.map((hc: any) => {
                                      const isBuyH = hc.cls === 'buy';
                                      const isSellH = hc.cls === 'sell';
                                      return (
                                        <div key={hc.key} className={activeHorizons.has(hc.key) ? 'opacity-100' : 'opacity-65'}>
                                          <div className="flex items-center justify-between gap-1">
                                            <span className="font-semibold text-slate-600 dark:text-slate-300">{hc.title}</span>
                                            <span
                                              className={`font-bold ${
                                                isBuyH
                                                  ? 'text-emerald-600 dark:text-emerald-400'
                                                  : isSellH
                                                  ? 'text-rose-600 dark:text-rose-400'
                                                  : 'text-slate-400'
                                              }`}
                                            >
                                              {isBuyH ? 'BUY' : isSellH ? 'SELL' : '—'}
                                            </span>
                                          </div>
                                          <div className="font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                            {signed(hc.currentSpread)}%
                                          </div>
                                          <div className="text-[10px] text-slate-400 truncate">
                                            {hc.hasRetestBounce ? `RT ${hc.retestTimeWib}` : hc.crossTimeWib}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {p.integrityReason && (
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                                    {p.integrityReason}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Action Button */}
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setSelectedCategory('Forex');
                                setSelectedPair(p.pair);
                                const chartEl = document.getElementById('tradingViewCheckSection');
                                if (chartEl) chartEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }}
                              className={`w-full h-9 rounded-xl text-xs font-bold transition-all active:scale-[0.99] whitespace-nowrap ${
                                isSelected
                                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {isSelected ? 'Aktif di Grafik' : `Lihat Grafik ${p.pair}`}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* =======================================================
                     3. BOTTOM WORKSPACE: ANALISIS DETAIL & TRADINGVIEW
                ======================================================== */}
                <section id="tradingViewCheckSection" aria-labelledby="sec3-title" className="space-y-5">
                  {!mktStatus.isOpen ? (
                    activeChartPair ? (
                      <div id="tradingViewWidgetCard" className="bento-card overflow-hidden">
                        <div className="p-5 border-b border-slate-200/70 dark:border-slate-800">
                          <h2 id="sec3-title" className="text-base font-bold text-slate-900 dark:text-white">
                            Chart Penutupan Terakhir — {activeChartPair.pair} · Mode Hari Libur
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            Sinyal BUY dan SELL dinonaktifkan selama hari libur. Anda tetap dapat meninjau pergerakan historis di TradingView.
                          </p>
                        </div>
                        <TradingViewChart
                          pair={activeChartPair.pair}
                          category="Forex"
                          isDark={isDark}
                          activeHorizons={activeHorizons}
                          intervalOverride={tvInterval}
                          height={500}
                          seamless
                        />
                      </div>
                    ) : null
                  ) : top3Pairs.length > 0 && activeChartPair ? (
                    <>
                      {/* Compute Dual-Pane Data & Unified Section Header */}
                        {(() => {
                          const activeOverallIdx = categorySortedPairs.findIndex(p => p.pair === activeChartPair.pair);
                          const isCustomPairOutsideTop3 = !top3Pairs.some(p => p.pair === activeChartPair.pair);
                          const majorDropdownList = categorySortedPairs.filter(p => p.a === 'USD' || p.b === 'USD');
                          const crossDropdownList = categorySortedPairs.filter(p => p.a !== 'USD' && p.b !== 'USD');
                          const sA = csLiveData?.find(s => s.key === activeChartPair.a);
                          const sB = csLiveData?.find(s => s.key === activeChartPair.b);
                          const vInfo = activeChartPair.vwapInfo;
                          const bars: Array<{ t: number; price: number; vwap: number; rvol: number }> =
                            vInfo && vInfo.series && vInfo.series.length >= 4 ? vInfo.series : [];

                          const dec = activeChartPair.pair.includes('JPY') ? 3 : 5;
                          const priceDec = dec;
                          const pipUnit = activeChartPair.pair.includes('JPY') ? 0.01 : 0.0001;
                          const biasAction: 'BUY' | 'SELL' =
                            activeChartPair.entryAction === 'BUY'
                              ? 'BUY'
                              : activeChartPair.entryAction === 'SELL'
                              ? 'SELL'
                              : (activeChartPair.scoreA ?? 0) >= (activeChartPair.scoreB ?? 0)
                              ? 'BUY'
                              : 'SELL';
                          const isBuy = biasAction === 'BUY';
                          const isPairBuy = isBuy;
                          const dirLabel = biasAction;
                          const hasRetest = activeChartPair.latestRawRetestWib && activeChartPair.latestRawRetestWib !== '—';
                          const triggerLabel = hasRetest
                            ? `Retest ${biasAction} · ${activeChartPair.latestRawRetestWib}`
                            : activeChartPair.rawLineHasBiasCross !== false
                            ? `Cross ${biasAction} · ${activeChartPair.rawLineCrossWib}`
                            : `Titik Balik ${biasAction} · ${activeChartPair.rawLineCrossWib}`;
                          const execReady = formatTierLabel(
                            activeChartPair.breakoutConfirmTier,
                            activeChartPair.breakoutConfirmTier === 'strong'
                              ? 'Siap Entry · VWAP & Volume Kuat'
                              : activeChartPair.breakoutConfirmTier === 'confirmed'
                              ? 'Siap Entry · Terkonfirmasi VWAP'
                              : activeChartPair.breakoutConfirmTier === 'thin'
                              ? 'Hati-Hati · Volume Tipis'
                              : 'Pantau Konfirmasi VWAP'
                          );
                          const hMap = activeChartPair.horizonCrossMap || {};
                          const alignedStyleKeys = (['swing', 'intra', 'scalp'] as const).filter(
                            k => hMap[k] && hMap[k].direction === biasAction
                          );

                          const fmtHourOnlyWib = (ms: number) =>
                            new Date(ms)
                              .toLocaleTimeString('id-ID', {
                                timeZone: 'Asia/Jakarta',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              })
                              .replace(':', '.');

                          const fmtFullWibLabel = (ms: number) => {
                            const dayPart = new Date(ms).toLocaleDateString('id-ID', {
                              timeZone: 'Asia/Jakarta',
                              weekday: 'short',
                            });
                            return `${dayPart}, ${fmtHourOnlyWib(ms)} WIB`;
                          };

                          const fmtAgoShort = (mins: number) => {
                            if (mins < 60) return `${mins} mnt lalu`;
                            const h = Math.floor(mins / 60);
                            const m = mins % 60;
                            return m > 0 ? `${h}j ${m}m lalu` : `${h} jam lalu`;
                          };

                          const latestRefMs = Math.max(
                            sA?.values?.length ? sA.values[sA.values.length - 1][0] : 0,
                            bars.length ? bars[bars.length - 1].t : 0
                          );

                          const rawLen = sA?.values?.length && sB?.values?.length
                            ? Math.min(sA.values.length, sB.values.length)
                            : 0;

                          // Point-in-Time Currency Strength Bias evaluator (evaluates currency strength at any historical bar timestamp)
                          const tfOffsetsPit: Record<string, number> = {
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
                          const evalPointInTimeBias = (ts: number): 'BUY' | 'SELL' | 'NETRAL' => {
                            if (!sA?.values?.length || !sB?.values?.length || rawLen < 4) return 'NETRAL';
                            let bI = -1;
                            let bD = Infinity;
                            for (let i = 0; i < rawLen; i++) {
                              const d = Math.abs(sA.values[i][0] - ts);
                              if (d < bD) {
                                bD = d;
                                bI = i;
                              }
                            }
                            if (bI < 0 || bD > 25 * 60 * 1000) return 'NETRAL';
                            let hSum = 0;
                            let hCount = 0;
                            for (const hKey of activeHorizons) {
                              const frames = HORIZONS[hKey];
                              let fSum = 0;
                              for (const tf of frames) {
                                const off = Math.min(bI, tfOffsetsPit[tf] || 1);
                                if (off <= 0) continue;
                                const dA = sA.values[bI][1] - sA.values[bI - off][1];
                                const dB = sB.values[bI][1] - sB.values[bI - off][1];
                                fSum += dA - dB;
                              }
                              hSum += frames.length > 0 ? fSum / frames.length : 0;
                              hCount++;
                            }
                            const composite = hCount > 0 ? hSum / hCount : 0;
                            if (composite > 0.01) return 'BUY';
                            if (composite < -0.01) return 'SELL';
                            return 'NETRAL';
                          };

                          // 1) Collect historical Indicator Cross & Retest Entry Events
                          //    Mode 'current': strictly locked to current active Currency Strength Bias (biasAction)
                          //    Mode 'all_bias': includes historical bias flips whose Point-in-Time Currency Strength matched
                          type HistRawCross = {
                            idx: number;
                            ts: number;
                            action: 'BUY' | 'SELL';
                            spread: number;
                            timeWib: string;
                            fullWib: string;
                            agoLabel: string;
                            matchesCurrentBias: boolean;
                          };
                          type HistRawRetest = {
                            idx: number;
                            ts: number;
                            action: 'BUY' | 'SELL';
                            spread: number;
                            timeWib: string;
                            fullWib: string;
                            agoLabel: string;
                            matchesCurrentBias: boolean;
                          };
                          const allRawCrosses: HistRawCross[] = [];
                          const allRawRetests: HistRawRetest[] = [];

                          if (sA?.values?.length && sB?.values?.length && rawLen >= 4) {
                            for (let idx = 1; idx < rawLen; idx++) {
                              const prevDiff = sA.values[idx - 1][1] - sB.values[idx - 1][1];
                              const currDiff = sA.values[idx][1] - sB.values[idx][1];
                              const crossBuy = prevDiff <= 0 && currDiff > 0;
                              const crossSell = prevDiff >= 0 && currDiff < 0;
                              if (crossBuy || crossSell) {
                                const crossAction: 'BUY' | 'SELL' = crossBuy ? 'BUY' : 'SELL';
                                if (entryBiasScope === 'current' && crossAction !== biasAction) continue;
                                const ts = sA.values[idx][0];
                                if (entryBiasScope === 'all_bias') {
                                  const pit = evalPointInTimeBias(ts);
                                  if (pit !== 'NETRAL' && pit !== crossAction) continue;
                                }
                                const prev = allRawCrosses[allRawCrosses.length - 1];
                                const item: HistRawCross = {
                                  idx,
                                  ts,
                                  action: crossAction,
                                  spread: Number(currDiff.toFixed(2)),
                                  timeWib: `${fmtHourOnlyWib(ts)} WIB`,
                                  fullWib: fmtFullWibLabel(ts),
                                  agoLabel: fmtAgoShort(Math.max(5, Math.round((latestRefMs - ts) / 60000))),
                                  matchesCurrentBias: crossAction === biasAction,
                                };
                                if (prev && idx - prev.idx < 3) {
                                  allRawCrosses[allRawCrosses.length - 1] = item;
                                } else {
                                  allRawCrosses.push(item);
                                }
                              }
                            }

                            // Historical Retest -> Jauh Lagi events
                            const biasSign = isPairBuy ? 1 : -1;
                            const rawGaps = Array.from({ length: rawLen }, (_, i) =>
                              Math.abs(sA.values[i][1] - sB.values[i][1])
                            );
                            for (let idx = 3; idx <= rawLen - 3; idx++) {
                              const diffHere = sA.values[idx][1] - sB.values[idx][1];
                              const retestAction: 'BUY' | 'SELL' = diffHere >= 0 ? 'BUY' : 'SELL';
                              if (entryBiasScope === 'current') {
                                if (biasSign * diffHere < -0.05) continue;
                              }
                              const gHere = rawGaps[idx];
                              if (
                                gHere <= rawGaps[idx - 1] &&
                                gHere <= rawGaps[idx - 2] &&
                                gHere <= rawGaps[idx + 1] &&
                                gHere <= rawGaps[idx + 2]
                              ) {
                                const lookBackStart = Math.max(0, idx - 18);
                                let peakBefore = gHere;
                                for (let k = lookBackStart; k < idx; k++) {
                                  if (rawGaps[k] > peakBefore) peakBefore = rawGaps[k];
                                }
                                const lookAheadEnd = Math.min(rawLen - 1, idx + 18);
                                let peakAfter = gHere;
                                for (let k = idx + 1; k <= lookAheadEnd; k++) {
                                  if (rawGaps[k] > peakAfter) peakAfter = rawGaps[k];
                                }
                                if (peakBefore - gHere >= 0.12 && peakAfter - gHere >= 0.15) {
                                  const ts = sA.values[idx][0];
                                  const finalAction = entryBiasScope === 'current' ? biasAction : retestAction;
                                  if (entryBiasScope === 'all_bias') {
                                    const pit = evalPointInTimeBias(ts);
                                    if (pit !== 'NETRAL' && pit !== finalAction) continue;
                                  }
                                  const prevRt = allRawRetests[allRawRetests.length - 1];
                                  if (!prevRt || idx - prevRt.idx >= 5) {
                                    allRawRetests.push({
                                      idx,
                                      ts,
                                      action: finalAction,
                                      spread: Number(diffHere.toFixed(2)),
                                      timeWib: `${fmtHourOnlyWib(ts)} WIB`,
                                      fullWib: fmtFullWibLabel(ts),
                                      agoLabel: fmtAgoShort(Math.max(5, Math.round((latestRefMs - ts) / 60000))),
                                      matchesCurrentBias: finalAction === biasAction,
                                    });
                                  }
                                }
                              }
                            }
                          }

                          // 2) Collect historical VWAP Crossover Entry Events
                          type HistVwapCross = {
                            barIdx: number;
                            ts: number;
                            action: 'BUY' | 'SELL';
                            price: number;
                            vwap: number;
                            rvol: number;
                            timeWib: string;
                            fullWib: string;
                            agoLabel: string;
                            matchesCurrentBias: boolean;
                            isConfluenceAPlus: boolean;
                          };
                          const allVwapCrossesRaw: HistVwapCross[] = [];
                          if (bars.length >= 4) {
                            for (let i = 1; i < bars.length; i++) {
                              const prevDiff = bars[i - 1].price - bars[i - 1].vwap;
                              const currDiff = bars[i].price - bars[i].vwap;
                              const vBuy = prevDiff <= 0 && currDiff > 0;
                              const vSell = prevDiff >= 0 && currDiff < 0;
                              if (vBuy || vSell) {
                                const vAction: 'BUY' | 'SELL' = vBuy ? 'BUY' : 'SELL';
                                if (entryBiasScope === 'current' && vAction !== biasAction) continue;
                                const ts = bars[i].t;
                                if (entryBiasScope === 'all_bias') {
                                  const pit = evalPointInTimeBias(ts);
                                  if (pit !== vAction) continue;
                                }
                                const prev = allVwapCrossesRaw[allVwapCrossesRaw.length - 1];
                                const item: HistVwapCross = {
                                  barIdx: i,
                                  ts,
                                  action: vAction,
                                  price: bars[i].price,
                                  vwap: bars[i].vwap,
                                  rvol: bars[i].rvol,
                                  timeWib: `${fmtHourOnlyWib(ts)} WIB`,
                                  fullWib: fmtFullWibLabel(ts),
                                  agoLabel: fmtAgoShort(Math.max(5, Math.round((latestRefMs - ts) / 60000))),
                                  matchesCurrentBias: vAction === biasAction,
                                  isConfluenceAPlus: false,
                                };
                                if (prev && i - prev.barIdx < 2) {
                                  allVwapCrossesRaw[allVwapCrossesRaw.length - 1] = item;
                                } else {
                                  allVwapCrossesRaw.push(item);
                                }
                              }
                            }
                          }

                          // Helper: locate nearest spot bar for any timestamp within ±25 min
                          const findNearestBar = (ts: number) => {
                            if (!bars.length) return { barIdx: -1, bar: null as (typeof bars)[0] | null };
                            let bestI = -1;
                            let bestD = Infinity;
                            for (let i = 0; i < bars.length; i++) {
                              const d = Math.abs(bars[i].t - ts);
                              if (d < bestD) {
                                bestD = d;
                                bestI = i;
                              }
                            }
                            if (bestI >= 0 && bestD <= 25 * 60 * 1000) {
                              return { barIdx: bestI, bar: bars[bestI] };
                            }
                            return { barIdx: -1, bar: null };
                          };

                          // Helper: evaluate High-Probability Confluence (Indikator + VWAP + RVOL >= 1.15x within ±35m)
                          const evalConfluenceTier = (
                            ts: number,
                            action: 'BUY' | 'SELL',
                            sourceGroup: 'indicator' | 'vwap'
                          ): { tier: 'aplus' | 'vwap_ok' | 'standard'; label: string; peakRvolNear: number | null } => {
                            const { barIdx, bar } = findNearestBar(ts);
                            if (barIdx < 0 || !bar) {
                              return { tier: 'standard', label: 'Sinyal Indikator', peakRvolNear: null };
                            }
                            let peakRvolNear = bar.rvol;
                            for (let k = Math.max(0, barIdx - 1); k <= Math.min(bars.length - 1, barIdx + 1); k++) {
                              if (bars[k].rvol > peakRvolNear) peakRvolNear = bars[k].rvol;
                            }
                            const vwapAlignedAtBar =
                              (action === 'BUY' && bar.price >= bar.vwap) ||
                              (action === 'SELL' && bar.price <= bar.vwap);
                            const maxWindowMs = 35 * 60 * 1000;
                            const hasNearbyVwapCross = allVwapCrossesRaw.some(
                              vc => vc.action === action && Math.abs(vc.ts - ts) <= maxWindowMs
                            );
                            const hasNearbyInd =
                              allRawCrosses.some(c => c.action === action && Math.abs(c.ts - ts) <= maxWindowMs) ||
                              allRawRetests.some(r => r.action === action && Math.abs(r.ts - ts) <= maxWindowMs);

                            const highVol = peakRvolNear >= 1.15;
                            const modVol = peakRvolNear >= 0.85;
                            const isAPlus =
                              highVol &&
                              ((sourceGroup === 'indicator' && (hasNearbyVwapCross || vwapAlignedAtBar)) ||
                                (sourceGroup === 'vwap' && hasNearbyInd));

                            if (isAPlus) {
                              return { tier: 'aplus', label: 'A+ Konfluensi', peakRvolNear };
                            }
                            if (vwapAlignedAtBar && modVol) {
                              return { tier: 'vwap_ok', label: 'VWAP Searah', peakRvolNear };
                            }
                            return { tier: 'standard', label: highVol ? 'Volume Tinggi' : 'Standar', peakRvolNear };
                          };

                          const allVwapCrosses: HistVwapCross[] = allVwapCrossesRaw.map(vc => ({
                            ...vc,
                            isConfluenceAPlus: evalConfluenceTier(vc.ts, vc.action, 'vwap').tier === 'aplus',
                          }));

                          // Helper: compute actual price movement (MFE & current delta) after an entry timestamp
                          const computePostEntryMove = (entryTs: number, action: 'BUY' | 'SELL') => {
                            const { barIdx, bar } = findNearestBar(entryTs);
                            if (barIdx < 0 || !bar || !bars.length) return null;
                            const entryPrice = bar.price;
                            const lastPrice = bars[bars.length - 1].price;
                            const currSigned = action === 'BUY' ? lastPrice - entryPrice : entryPrice - lastPrice;
                            let bestSigned = currSigned;
                            for (let k = barIdx + 1; k < bars.length; k++) {
                              const mv = action === 'BUY' ? bars[k].price - entryPrice : entryPrice - bars[k].price;
                              if (mv > bestSigned) bestSigned = mv;
                            }
                            return {
                              entryPrice,
                              rvolAtEntry: bar.rvol,
                              vwapAtEntry: bar.vwap,
                              currPips: Number((currSigned / pipUnit).toFixed(1)),
                              mfePips: Number((bestSigned / pipUnit).toFixed(1)),
                              currPct: Number(((currSigned / Math.max(1e-6, entryPrice)) * 100).toFixed(2)),
                              mfePct: Number(((bestSigned / Math.max(1e-6, entryPrice)) * 100).toFixed(2)),
                            };
                          };

                          // Build unified chronological Entry History log (newest first)
                          type UnifiedEntryHistoryItem = {
                            id: string;
                            ts: number;
                            sourceGroup: 'indicator' | 'vwap';
                            hoverSource: 'raw' | 'vwap';
                            hoverIdx: number;
                            kindLabel: string;
                            action: 'BUY' | 'SELL';
                            timeWib: string;
                            fullWib: string;
                            agoLabel: string;
                            spreadAtEntry: number | null;
                            moveStats: ReturnType<typeof computePostEntryMove>;
                            rvolOverride?: number;
                            isLatestHero: boolean;
                            matchesCurrentBias: boolean;
                            confluenceTier: 'aplus' | 'vwap_ok' | 'standard';
                            confluenceLabel: string;
                          };

                          const latestRawCrossTs = allRawCrosses.length ? allRawCrosses[allRawCrosses.length - 1].ts : -1;
                          const latestRawRetestTs = allRawRetests.length ? allRawRetests[allRawRetests.length - 1].ts : -1;
                          const latestVwapTs = allVwapCrosses.length ? allVwapCrosses[allVwapCrosses.length - 1].ts : -1;

                          const rawHistoryItems: UnifiedEntryHistoryItem[] = [
                            ...allRawCrosses.map((c, idx) => {
                              const conf = evalConfluenceTier(c.ts, c.action, 'indicator');
                              return {
                                id: `rc-${c.idx}-${c.ts}`,
                                ts: c.ts,
                                sourceGroup: 'indicator' as const,
                                hoverSource: 'raw' as const,
                                hoverIdx: c.idx,
                                kindLabel: 'Cross Indikator',
                                action: c.action,
                                timeWib: c.timeWib,
                                fullWib: c.fullWib,
                                agoLabel: c.agoLabel,
                                spreadAtEntry: c.spread,
                                moveStats: computePostEntryMove(c.ts, c.action),
                                isLatestHero: idx === allRawCrosses.length - 1 && latestRawCrossTs >= latestRawRetestTs,
                                matchesCurrentBias: c.matchesCurrentBias,
                                confluenceTier: conf.tier,
                                confluenceLabel: conf.label,
                              };
                            }),
                            ...allRawRetests.map((r, idx) => {
                              const conf = evalConfluenceTier(r.ts, r.action, 'indicator');
                              return {
                                id: `rr-${r.idx}-${r.ts}`,
                                ts: r.ts,
                                sourceGroup: 'indicator' as const,
                                hoverSource: 'raw' as const,
                                hoverIdx: r.idx,
                                kindLabel: 'Retest & Lanjut',
                                action: r.action,
                                timeWib: r.timeWib,
                                fullWib: r.fullWib,
                                agoLabel: r.agoLabel,
                                spreadAtEntry: r.spread,
                                moveStats: computePostEntryMove(r.ts, r.action),
                                isLatestHero: idx === allRawRetests.length - 1 && latestRawRetestTs > latestRawCrossTs,
                                matchesCurrentBias: r.matchesCurrentBias,
                                confluenceTier: conf.tier,
                                confluenceLabel: conf.label,
                              };
                            }),
                            ...allVwapCrosses.map((v, idx) => {
                              let spreadAtEntry: number | null = null;
                              if (sA?.values?.length && sB?.values?.length && rawLen > 0) {
                                let bI = -1;
                                let bD = Infinity;
                                for (let i = 0; i < rawLen; i++) {
                                  const d = Math.abs(sA.values[i][0] - v.ts);
                                  if (d < bD) {
                                    bD = d;
                                    bI = i;
                                  }
                                }
                                if (bI >= 0 && bD <= 25 * 60 * 1000) {
                                  spreadAtEntry = Number((sA.values[bI][1] - sB.values[bI][1]).toFixed(2));
                                }
                              }
                              const conf = evalConfluenceTier(v.ts, v.action, 'vwap');
                              return {
                                id: `vc-${v.barIdx}-${v.ts}`,
                                ts: v.ts,
                                sourceGroup: 'vwap' as const,
                                hoverSource: 'vwap' as const,
                                hoverIdx: v.barIdx,
                                kindLabel: 'Tembus VWAP',
                                action: v.action,
                                timeWib: v.timeWib,
                                fullWib: v.fullWib,
                                agoLabel: v.agoLabel,
                                spreadAtEntry,
                                moveStats: computePostEntryMove(v.ts, v.action),
                                rvolOverride: v.rvol,
                                isLatestHero: idx === allVwapCrosses.length - 1 && v.ts === latestVwapTs,
                                matchesCurrentBias: v.matchesCurrentBias,
                                confluenceTier: conf.tier,
                                confluenceLabel: conf.label,
                              };
                            }),
                          ].sort((a, b) => b.ts - a.ts);

                          const aPlusCount = rawHistoryItems.filter(it => it.confluenceTier === 'aplus').length;
                          const filteredHistoryItems = rawHistoryItems.filter(item => {
                            if (onlyConfluenceFilter && item.confluenceTier !== 'aplus') return false;
                            return entryHistoryFilter === 'all' ? true : item.sourceGroup === entryHistoryFilter;
                          });

                          return (
                            <div className="space-y-5">
                              {/* Cohesive Section 3 Header + Pair Switcher + Batas Batal Footer */}
                              <div className="bento-card overflow-hidden">
                                <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                  <div className="space-y-0.5">
                                    <div className="flex flex-wrap items-baseline gap-2.5">
                                      <h2 id="sec3-title" className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                                        Analisis Detail —{' '}
                                        <span className={isBuy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                          {activeChartPair.pair}
                                        </span>
                                      </h2>
                                      <span className={`text-xs font-extrabold tabular-nums ${isBuy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                        {isBuy ? '▲ BUY' : '▼ SELL'}
                                      </span>
                                      {activeChartPair.price ? (
                                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                                          {fmt(activeChartPair.price, dec)}
                                        </span>
                                      ) : null}
                                      {isCustomPairOutsideTop3 && activeOverallIdx >= 0 && (
                                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                                          · Peringkat {activeOverallIdx + 1} dari {categorySortedPairs.length}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                      {triggerLabel} · {execReady}
                                      {alignedStyleKeys.length > 0 && (
                                        <> · {alignedStyleKeys.map(k => (k === 'swing' ? 'Swing' : k === 'intra' ? 'Intraday' : 'Scalping')).join(', ')} searah</>
                                      )}
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Pilih pair untuk dianalisis">
                                    {top3Pairs.map((item, i) => {
                                      const active = item.pair === activeChartPair.pair;
                                      const itemBuy = item.entryAction === 'BUY' || (item.value ?? 0) >= 0;
                                      return (
                                        <button
                                          key={item.pair}
                                          type="button"
                                          onClick={() => {
                                            setSelectedCategory('Forex');
                                            setSelectedPair(item.pair);
                                            setChartHover(null);
                                          }}
                                          className={`h-8.5 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                                            active
                                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-2xs'
                                              : 'bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                                          }`}
                                        >
                                          <span>{i + 1}. {item.pair}</span>
                                          <span
                                            className={`text-[11px] font-extrabold ${
                                              itemBuy
                                                ? active
                                                  ? 'text-emerald-400 dark:text-emerald-600'
                                                  : 'text-emerald-600 dark:text-emerald-400'
                                                : active
                                                ? 'text-rose-400 dark:text-rose-600'
                                                : 'text-rose-600 dark:text-rose-400'
                                            }`}
                                          >
                                            {itemBuy ? 'BUY' : 'SELL'}
                                          </span>
                                        </button>
                                      );
                                    })}

                                    <label className="sr-only" htmlFor="free28PairSelect">
                                      Pilih bebas dari 28 pair Forex
                                    </label>
                                    <select
                                      id="free28PairSelect"
                                      value={activeChartPair.pair}
                                      onChange={e => {
                                        const nextPair = e.target.value;
                                        if (!nextPair) return;
                                        setSelectedCategory('Forex');
                                        setSelectedPair(nextPair);
                                        setChartHover(null);
                                      }}
                                      title="Pilih bebas salah satu dari 28 pair Forex"
                                      className={`h-8.5 pl-3 pr-7 rounded-lg text-xs bg-slate-50 dark:bg-slate-900 border transition-all cursor-pointer tabular-nums ${
                                        isCustomPairOutsideTop3
                                          ? 'font-bold border-slate-900 dark:border-white text-slate-900 dark:text-white shadow-2xs'
                                          : 'font-semibold border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                                      }`}
                                    >
                                      <optgroup label={`Major USD · ${majorDropdownList.length}`}>
                                        {majorDropdownList.map(p => {
                                          const overallRank = categorySortedPairs.findIndex(x => x.pair === p.pair) + 1;
                                          const pDir =
                                            p.entryAction === 'WAIT'
                                              ? (p.scoreA ?? 0) >= (p.scoreB ?? 0)
                                                ? 'BUY'
                                                : 'SELL'
                                              : p.entryAction;
                                          return (
                                            <option key={`opt-${p.pair}`} value={p.pair}>
                                              {p.pair} · {pDir} · Peringkat {overallRank}
                                            </option>
                                          );
                                        })}
                                      </optgroup>
                                      <optgroup label={`Cross Pair · ${crossDropdownList.length}`}>
                                        {crossDropdownList.map(p => {
                                          const overallRank = categorySortedPairs.findIndex(x => x.pair === p.pair) + 1;
                                          const pDir =
                                            p.entryAction === 'WAIT'
                                              ? (p.scoreA ?? 0) >= (p.scoreB ?? 0)
                                                ? 'BUY'
                                                : 'SELL'
                                              : p.entryAction;
                                          return (
                                            <option key={`opt-${p.pair}`} value={p.pair}>
                                              {p.pair} · {pDir} · Peringkat {overallRank}
                                            </option>
                                          );
                                        })}
                                      </optgroup>
                                    </select>
                                  </div>
                                </div>

                                <div className="px-5 py-2.5 border-t border-slate-200/70 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-xs tabular-nums">
                                  <span className="text-slate-600 dark:text-slate-300">
                                    <strong className="text-slate-900 dark:text-white">Batas Batal:</strong>{' '}
                                    {vInfo
                                      ? `harga berbalik melewati ${uiSimpleMode ? 'Harga Wajar' : 'VWAP'} ${fmt(vInfo.vwap, dec)} atau garis bersilangan balik`
                                      : `garis ${activeChartPair.a} & ${activeChartPair.b} bersilangan balik`}
                                  </span>
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {activeChartPair.rawLineHasBiasCross !== false ? 'Cross' : 'Titik balik'} pukul{' '}
                                    <strong className="text-slate-700 dark:text-slate-200">{activeChartPair.rawLineCrossWib}</strong>
                                    {activeChartPair.latestRawRetestWib !== '—' && (
                                      <>
                                        {' '}· Retest &amp; lanjut <strong className="text-slate-700 dark:text-slate-200">{activeChartPair.latestRawRetestWib}</strong>
                                      </>
                                    )}
                                  </span>
                                </div>
                              </div>

                              {/* BALANCED 50 / 50 DUAL-PANE */}
                              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                                {/* LEFT PANE (6 cols = 50%): Tabbed Indicator / VWAP SVG Chart */}
                                <div className="lg:col-span-6 flex flex-col">
                                  <div className="bento-card flex-1 flex flex-col overflow-hidden">
                                    {/* Left Chart Tab Header */}
                                    <div className="px-5 py-3 border-b border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/40">
                                      <div className="inline-flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800" role="tablist" aria-label="Pilih grafik analisis kiri">
                                        <button
                                          type="button"
                                          onClick={() => setLeftChartTab('indicator')}
                                          className={`px-3 py-1 rounded-md text-xs transition-all whitespace-nowrap shrink-0 ${
                                            leftChartTab === 'indicator'
                                              ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                              : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                          }`}
                                        >
                                          Kekuatan Indikator
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setLeftChartTab('vwap')}
                                          className={`px-3 py-1 rounded-md text-xs transition-all whitespace-nowrap shrink-0 ${
                                            leftChartTab === 'vwap'
                                              ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                              : 'font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                          }`}
                                        >
                                          Harga vs VWAP
                                        </button>
                                      </div>

                                      {leftChartTab === 'indicator' ? (
                                        <div className="inline-flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800">
                                          <button
                                            type="button"
                                            onClick={() => setCsRange('2d')}
                                            className={`px-2.5 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                              csRange === '2d'
                                                ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                : 'font-medium text-slate-500 dark:text-slate-400'
                                            }`}
                                          >
                                            2 Hari
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setCsRange('1d')}
                                            className={`px-2.5 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                              csRange === '1d'
                                                ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                : 'font-medium text-slate-500 dark:text-slate-400'
                                            }`}
                                          >
                                            Hari Ini
                                          </button>
                                        </div>
                                      ) : (
                                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                          {formatTierLabel(activeChartPair.breakoutConfirmTier, activeChartPair.breakoutConfirmLabel)}
                                        </span>
                                      )}
                                    </div>

                                    {leftChartTab === 'indicator' ? (
                                      sA?.values?.length && sB?.values?.length && rawLen >= 4 ? (() => {
                                        const len = rawLen;
                                        const ccyA = DEFAULT_CURRENCIES.find(c => c.code === activeChartPair.a) || { code: activeChartPair.a, color: '#0d9f6e' };
                                        const ccyB = DEFAULT_CURRENCIES.find(c => c.code === activeChartPair.b) || { code: activeChartPair.b, color: '#dc2626' };

                                        const w = 680;
                                        const h = 290;
                                        const padL = 42;
                                        const padR = 16;
                                        const padT = 24;
                                        const padB = 34;
                                        const pw = w - padL - padR;
                                        const ph = h - padT - padB;

                                let minV = -2;
                                let maxV = 2;
                                for (let i = 0; i < len; i++) {
                                  const va = sA.values[i][1];
                                  const vb = sB.values[i][1];
                                  if (va < minV) minV = va;
                                  if (vb < minV) minV = vb;
                                  if (va > maxV) maxV = va;
                                  if (vb > maxV) maxV = vb;
                                }
                                const padV = Math.max(0.5, (maxV - minV) * 0.14);
                                minV -= padV;
                                maxV += padV;

                                const xAt = (idx: number) => padL + (idx / Math.max(1, len - 1)) * pw;
                                const yAt = (val: number) => padT + ((maxV - val) / Math.max(0.01, maxV - minV)) * ph;

                                const hourTicks: Array<{ idx: number; x: number; label: string }> = [];
                                const tickTargetCount = 8;
                                let lastTickX = -999;
                                for (let k = 0; k <= tickTargetCount; k++) {
                                  let idx = Math.round((k / tickTargetCount) * (len - 1));
                                  if (k > 0 && k < tickTargetCount) {
                                    let bestIdx = idx;
                                    let bestDistMin = 999;
                                    for (let s = Math.max(1, idx - 3); s <= Math.min(len - 2, idx + 3); s++) {
                                      const m = new Date(sA.values[s][0]).getUTCMinutes();
                                      const dist = Math.min(m, 60 - m);
                                      if (dist < bestDistMin) {
                                        bestDistMin = dist;
                                        bestIdx = s;
                                      }
                                    }
                                    if (bestDistMin <= 15) idx = bestIdx;
                                  }
                                  const tx = xAt(idx);
                                  if (tx - lastTickX >= 84 || k === tickTargetCount) {
                                    if (k === tickTargetCount && hourTicks.length > 0 && tx - hourTicks[hourTicks.length - 1].x < 72) {
                                      hourTicks.pop();
                                    }
                                    const ts = sA.values[idx][0];
                                    const lbl = csRange === '2d'
                                      ? `${new Date(ts).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short' })} ${fmtHourOnlyWib(ts)}`
                                      : `${fmtHourOnlyWib(ts)} WIB`;
                                    hourTicks.push({ idx, x: tx, label: lbl });
                                    lastTickX = tx;
                                  }
                                }

                                let hoverIdx: number | null = null;
                                if (chartHover) {
                                  if (chartHover.source === 'raw') {
                                    hoverIdx = Math.min(len - 1, Math.max(0, chartHover.idx));
                                  } else {
                                    let bestIdx = 0;
                                    let bestDiff = Infinity;
                                    for (let i = 0; i < len; i++) {
                                      const d = Math.abs(sA.values[i][0] - chartHover.ts);
                                      if (d < bestDiff) {
                                        bestDiff = d;
                                        bestIdx = i;
                                      }
                                    }
                                    if (bestDiff <= 25 * 60 * 1000) {
                                      hoverIdx = bestIdx;
                                    }
                                  }
                                }

                                const clientToSvgX = (clientX: number, clientY: number, svgEl: SVGSVGElement) => {
                                  const ctm = svgEl.getScreenCTM();
                                  if (ctm) {
                                    const pt = svgEl.createSVGPoint();
                                    pt.x = clientX;
                                    pt.y = clientY;
                                    return pt.matrixTransform(ctm.inverse()).x;
                                  }
                                  const rect = svgEl.getBoundingClientRect();
                                  if (!rect.width || !rect.height) return padL;
                                  const scale = Math.min(rect.width / w, rect.height / h);
                                  const offsetX = (rect.width - w * scale) / 2;
                                  return (clientX - rect.left - offsetX) / scale;
                                };

                                const handleRawPointer = (clientX: number, clientY: number, svgEl: SVGSVGElement) => {
                                  const svgX = clientToSvgX(clientX, clientY, svgEl);
                                  const ratio = Math.max(0, Math.min(1, (svgX - padL) / Math.max(1, pw)));
                                  const idx = Math.round(ratio * (len - 1));
                                  setChartHover({ ts: sA.values[idx][0], source: 'raw', idx });
                                };

                                const ptsA = sA.values.slice(0, len).map((pt, i) => `${xAt(i).toFixed(1)},${yAt(pt[1]).toFixed(1)}`).join(' ');
                                const ptsB = sB.values.slice(0, len).map((pt, i) => `${xAt(i).toFixed(1)},${yAt(pt[1]).toFixed(1)}`).join(' ');

                                const crossIdx = Math.min(len - 1, Math.max(0, activeChartPair.rawLineCrossIdx || 0));
                                const crossX = xAt(crossIdx);
                                const crossY = yAt((sA.values[crossIdx][1] + sB.values[crossIdx][1]) / 2);

                                const polyTop = sA.values
                                  .slice(crossIdx, len)
                                  .map((pt, idx) => `${xAt(crossIdx + idx).toFixed(1)},${yAt(pt[1]).toFixed(1)}`)
                                  .join(' ');
                                const polyBot = sB.values
                                  .slice(crossIdx, len)
                                  .reverse()
                                  .map((pt, idx) => {
                                    const origIdx = len - 1 - idx;
                                    return `${xAt(origIdx).toFixed(1)},${yAt(pt[1]).toFixed(1)}`;
                                  })
                                  .join(' ');
                                const expansionPolygon = `${polyTop} ${polyBot}`;
                                const retestList: Array<{ idx: number; timeWib: string; agoLabel: string }> =
                                  activeChartPair.rawRetestPoints || [];

                                const dispIdx = hoverIdx !== null ? hoverIdx : len - 1;
                                const dispAVal = sA.values[dispIdx][1];
                                const dispBVal = sB.values[dispIdx][1];
                                const dispSpread = dispAVal - dispBVal;
                                const dispTs = sA.values[dispIdx][0];

                                return (
                                  <div className="p-5 flex-1 flex flex-col justify-between space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ccyA.color }} />
                                          <span>{activeChartPair.a}</span>
                                          <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                                            {fmt(dispAVal, 2)}
                                          </span>
                                        </span>
                                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ccyB.color }} />
                                          <span>{activeChartPair.b}</span>
                                          <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                                            {fmt(dispBVal, 2)}
                                          </span>
                                        </span>
                                      </div>

                                      {hoverIdx !== null ? (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                          <strong className="text-slate-800 dark:text-slate-200">{fmtFullWibLabel(dispTs)}</strong> ·{' '}
                                          <strong className={dispSpread >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                            {signed(dispSpread)}
                                          </strong>
                                        </span>
                                      ) : (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                          {allRawCrosses.length} Cross · {allRawRetests.length} Retest
                                        </span>
                                      )}
                                    </div>

                                    <div className="relative w-full rounded-xl bg-slate-50/70 dark:bg-[#0B0E14] border border-slate-200/60 dark:border-slate-800/90 overflow-hidden p-2">
                                      <svg
                                        viewBox={`0 0 ${w} ${h}`}
                                        className="bento-svg-chart cursor-crosshair"
                                        role="img"
                                        aria-label={`Grafik Cross dan Retest Indikator ${activeChartPair.pair}`}
                                        onMouseDown={e => handleRawPointer(e.clientX, e.clientY, e.currentTarget)}
                                        onMouseMove={e => handleRawPointer(e.clientX, e.clientY, e.currentTarget)}
                                      onTouchStart={e => {
                                        if (e.touches[0]) handleRawPointer(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
                                      }}
                                      onTouchMove={e => {
                                        if (e.touches[0]) handleRawPointer(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
                                      }}
                                      onMouseLeave={() => setChartHover(null)}
                                      onTouchEnd={() => setChartHover(null)}
                                    >
                                      {/* Vertical Hour Gridlines & X-Axis Labels */}
                                      {hourTicks.map((tk, tIdx) => (
                                        <g key={`rtick-${tIdx}-${tk.idx}`}>
                                          <line
                                            x1={tk.x}
                                            y1={padT}
                                            x2={tk.x}
                                            y2={h - padB}
                                            stroke="var(--line)"
                                            strokeOpacity="0.45"
                                            strokeDasharray="2 4"
                                            strokeWidth="1"
                                          />
                                          <text
                                            x={tk.x}
                                            y={h - 10}
                                            textAnchor={tIdx === 0 ? 'start' : tIdx === hourTicks.length - 1 ? 'end' : 'middle'}
                                            fontSize="10"
                                            fontWeight="600"
                                            fill="var(--muted)"
                                            fontFamily="monospace"
                                          >
                                            {tk.label}
                                          </text>
                                        </g>
                                      ))}
                                      <line x1={padL} y1={h - padB} x2={w - padR} y2={h - padB} stroke="var(--line)" strokeWidth="1" />
                                      <text x="4" y={padT + 9} fontSize="9.5" fill="var(--muted)" fontFamily="monospace">+{fmt(maxV, 1)}</text>
                                      <text x="4" y={yAt(0) + 3} fontSize="9.5" fill="var(--muted)" fontFamily="monospace">0.0</text>
                                      <text x="4" y={h - padB - 2} fontSize="9.5" fill="var(--muted)" fontFamily="monospace">{fmt(minV, 1)}</text>
                                      <line x1={padL} y1={yAt(0)} x2={w - padR} y2={yAt(0)} stroke="var(--line)" strokeDasharray="4 4" strokeWidth="1" />

                                      {/* Post-cross expansion shaded zone */}
                                      <polygon
                                        points={expansionPolygon}
                                        fill={isPairBuy ? 'rgba(13, 159, 110, 0.12)' : 'rgba(220, 38, 38, 0.12)'}
                                      />

                                      {/* Historical Cross Markers (subtle dots; hover or click table for exact timestamp) */}
                                      {allRawCrosses.map((hc, hcIdx) => {
                                        if (Math.abs(hc.idx - crossIdx) <= 1) return null;
                                        const hx = xAt(hc.idx);
                                        const hy = yAt((sA.values[hc.idx][1] + sB.values[hc.idx][1]) / 2);
                                        const hCol = hc.action === 'BUY' ? '#0d9f6e' : '#dc2626';
                                        return (
                                          <g key={`hcross-${hc.idx}-${hcIdx}`} pointerEvents="none">
                                            <line
                                              x1={hx}
                                              y1={padT}
                                              x2={hx}
                                              y2={h - padB}
                                              stroke={hCol}
                                              strokeOpacity="0.22"
                                              strokeWidth="1"
                                              strokeDasharray="2 3"
                                            />
                                            <circle cx={hx} cy={hy} r="3.8" fill={hCol} fillOpacity="0.82" stroke="#ffffff" strokeWidth="1.2" />
                                          </g>
                                        );
                                      })}

                                      {/* Earlier Retest Markers (subtle amber dots) */}
                                      {allRawRetests.map((rt, rIdx) => {
                                        if (retestList.some(cur => Math.abs(cur.idx - rt.idx) <= 1)) return null;
                                        const rx = xAt(rt.idx);
                                        const rMidY = yAt((sA.values[rt.idx][1] + sB.values[rt.idx][1]) / 2);
                                        return (
                                          <circle
                                            key={`hrt-${rt.idx}-${rIdx}`}
                                            cx={rx}
                                            cy={rMidY}
                                            r="3.5"
                                            fill="#f59e0b"
                                            fillOpacity="0.78"
                                            stroke="#ffffff"
                                            strokeWidth="1.2"
                                            pointerEvents="none"
                                          />
                                        );
                                      })}

                                      {/* Vertical line at Latest Cross Point */}
                                      <line
                                        x1={crossX}
                                        y1={padT}
                                        x2={crossX}
                                        y2={h - padB}
                                        stroke={isPairBuy ? '#0d9f6e' : '#dc2626'}
                                        strokeWidth="1.5"
                                        strokeDasharray="3 3"
                                      />
                                      {/* Latest Retest & Expand Again Markers (label only the newest retest cleanly) */}
                                      {retestList.map((rt, rIdx) => {
                                        const clamped = Math.min(len - 1, Math.max(0, rt.idx));
                                        const rx = xAt(clamped);
                                        const ya = yAt(sA.values[clamped][1]);
                                        const yb = yAt(sB.values[clamped][1]);
                                        const rMidY = (ya + yb) / 2;
                                        const isNewestRt = rIdx === retestList.length - 1;
                                        return (
                                          <g key={`rt-${rt.idx}-${rIdx}`}>
                                            <line x1={rx} y1={padT} x2={rx} y2={h - padB} stroke="#d97706" strokeWidth={isNewestRt ? '1.4' : '1'} strokeOpacity={isNewestRt ? '0.85' : '0.4'} strokeDasharray="4 3" />
                                            <line x1={rx} y1={ya} x2={rx} y2={yb} stroke="#d97706" strokeWidth={isNewestRt ? '2.8' : '2'} />
                                            <circle cx={rx} cy={rMidY} r={isNewestRt ? '5.5' : '4'} fill="#f59e0b" stroke="#ffffff" strokeWidth="1.6" />
                                            {isNewestRt && (
                                              <text
                                                x={Math.min(w - padR - 135, Math.max(padL + 6, rx + 8))}
                                                y={padT + 13}
                                                fontSize="10"
                                                fontWeight="700"
                                                fill="#d97706"
                                              >
                                                Retest &amp; Lanjut {rt.timeWib}
                                              </text>
                                            )}
                                          </g>
                                        );
                                      })}

                                        <polyline fill="none" stroke={ccyB.color} strokeWidth="2.2" points={ptsB} />
                                        <polyline fill="none" stroke={ccyA.color} strokeWidth="2.5" points={ptsA} />

                                        <circle cx={crossX} cy={crossY} r="5.5" fill={isPairBuy ? '#0d9f6e' : '#dc2626'} stroke="#ffffff" strokeWidth="2" />
                                        <text
                                          x={Math.min(w - padR - 130, Math.max(padL + 6, crossX + 8))}
                                          y={Math.max(padT + 26, crossY - 10)}
                                          fontSize="10.5"
                                          fontWeight="700"
                                          fill="var(--ink)"
                                        >
                                          {activeChartPair.rawLineHasBiasCross !== false ? `Cross ${biasAction}` : `Balik ${biasAction}`} {activeChartPair.rawLineCrossWib}
                                        </text>

                                      {/* Active Signal Entry Pill */}
                                      {(() => {
                                        const lastRt = retestList.length > 0 ? retestList[retestList.length - 1] : null;
                                        const entryIdx = lastRt ? Math.min(len - 1, Math.max(0, lastRt.idx)) : crossIdx;
                                        const ex = xAt(entryIdx);
                                        const ey = yAt((sA.values[entryIdx][1] + sB.values[entryIdx][1]) / 2);
                                        const entryTag = `ENTRY ${isPairBuy ? 'BUY ▲' : 'SELL ▼'}`;
                                        const tagW = 94;
                                        const tagX = ex + tagW + 10 > w - padR ? Math.max(padL + 4, ex - tagW - 8) : ex + 8;
                                        const tagY = Math.min(h - padB - 24, Math.max(padT + 4, ey + 10));
                                        return (
                                          <g pointerEvents="none">
                                            <rect x={tagX} y={tagY} width={tagW} height="20" rx="5" fill={isPairBuy ? '#0d9f6e' : '#dc2626'} />
                                            <text
                                              x={tagX + tagW / 2}
                                              y={tagY + 13.5}
                                              textAnchor="middle"
                                              fontSize="10"
                                              fontWeight="800"
                                              fill="#ffffff"
                                              fontFamily="monospace"
                                            >
                                              {entryTag}
                                            </text>
                                          </g>
                                        );
                                      })()}

                                      {/* Interactive Crosshair & Hour Tracking Tooltip */}
                                      {hoverIdx !== null && (() => {
                                        const hx = xAt(hoverIdx);
                                        const hya = yAt(dispAVal);
                                        const hyb = yAt(dispBVal);
                                        const tipW = 186;
                                        const tipH = 60;
                                        const tipX = hx + tipW + 14 > w - padR ? Math.max(padL + 4, hx - tipW - 10) : hx + 10;
                                        const tipY = padT + 4;
                                        return (
                                          <g pointerEvents="none">
                                            <line x1={hx} y1={padT} x2={hx} y2={h - padB} stroke="var(--ink)" strokeOpacity="0.6" strokeWidth="1.2" strokeDasharray="3 3" />
                                            <circle cx={hx} cy={hya} r="4.5" fill={ccyA.color} stroke="#ffffff" strokeWidth="1.5" />
                                            <circle cx={hx} cy={hyb} r="4.5" fill={ccyB.color} stroke="#ffffff" strokeWidth="1.5" />
                                            <rect x={tipX} y={tipY} width={tipW} height={tipH} rx="8" fill="var(--surface)" stroke="var(--line)" strokeWidth="1.2" />
                                            <text x={tipX + 10} y={tipY + 17} fontSize="11" fontWeight="800" fill="var(--ink)" fontFamily="monospace">
                                              {fmtFullWibLabel(dispTs)}
                                            </text>
                                            <text x={tipX + 10} y={tipY + 34} fontSize="10.5" fontWeight="700" fill="var(--ink)" fontFamily="monospace">
                                              {activeChartPair.a}: {fmt(dispAVal, 2)} · {activeChartPair.b}: {fmt(dispBVal, 2)}
                                            </text>
                                            <text x={tipX + 10} y={tipY + 50} fontSize="10.5" fontWeight="700" fill={dispSpread >= 0 ? '#0d9f6e' : '#dc2626'} fontFamily="monospace">
                                              Selisih: {signed(dispSpread)}
                                            </text>
                                          </g>
                                        );
                                      })()}
                                    </svg>
                                    </div>

                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                      {activeChartPair.rawLineHasBiasCross !== false ? `Cross ${biasAction}` : `Titik balik ${biasAction}`}:{' '}
                                      <strong className="text-slate-700 dark:text-slate-200">{activeChartPair.rawLineCrossWib}</strong>
                                      {activeChartPair.latestRawRetestWib !== '—' && (
                                        <>
                                          {' '}
                                          · Retest &amp; lanjut:{' '}
                                          <strong className="text-slate-700 dark:text-slate-200">{activeChartPair.latestRawRetestWib}</strong>
                                        </>
                                      )}
                                    </p>
                                  </div>
                                );
                              })() : (
                                <div className="p-8 flex-1 flex items-center justify-center text-xs text-slate-400">
                                  Menunggu sinkronisasi grafik kekuatan mata uang...
                                </div>
                              )
                            ) : vInfo && bars.length >= 4 ? (() => {
                                const n = bars.length;
                                const w = 680;
                                const h = 290;
                                const padL = 54;
                                const padR = 16;
                                const padT = 20;
                                const priceH = 152;
                                const volGap = 18;
                                const volTop = padT + priceH + volGap;
                                const volH = 54;
                                const padB = 30;
                                const axisY = volTop + volH;
                                const pw = w - padL - padR;

                                let pMin = Infinity;
                                let pMax = -Infinity;
                                let maxRvol = 1.6;
                                for (const b of bars) {
                                  if (b.price < pMin) pMin = b.price;
                                  if (b.vwap < pMin) pMin = b.vwap;
                                  if (b.price > pMax) pMax = b.price;
                                  if (b.vwap > pMax) pMax = b.vwap;
                                  if (b.rvol > maxRvol) maxRvol = b.rvol;
                                }
                                const pPad = Math.max(1e-5, (pMax - pMin) * 0.14);
                                pMin -= pPad;
                                pMax += pPad;

                                const xAt = (i: number) => padL + (i / Math.max(1, n - 1)) * pw;
                                const yPrice = (val: number) => padT + ((pMax - val) / Math.max(1e-6, pMax - pMin)) * priceH;
                                const yRvol = (rv: number) => volTop + volH - (Math.min(maxRvol, rv) / maxRvol) * volH;

                                const vwapTicks: Array<{ idx: number; x: number; label: string }> = [];
                                const vTickCount = 7;
                                let lastVx = -999;
                                for (let k = 0; k <= vTickCount; k++) {
                                  let idx = Math.round((k / vTickCount) * (n - 1));
                                  if (k > 0 && k < vTickCount) {
                                    let bestIdx = idx;
                                    let bestDist = 999;
                                    for (let s = Math.max(1, idx - 2); s <= Math.min(n - 2, idx + 2); s++) {
                                      const m = new Date(bars[s].t).getUTCMinutes();
                                      const d = Math.min(m, 60 - m);
                                      if (d < bestDist) {
                                        bestDist = d;
                                        bestIdx = s;
                                      }
                                    }
                                    if (bestDist <= 15) idx = bestIdx;
                                  }
                                  const tx = xAt(idx);
                                  if (tx - lastVx >= 84 || k === vTickCount) {
                                    if (k === vTickCount && vwapTicks.length > 0 && tx - vwapTicks[vwapTicks.length - 1].x < 72) {
                                      vwapTicks.pop();
                                    }
                                    vwapTicks.push({ idx, x: tx, label: `${fmtHourOnlyWib(bars[idx].t)} WIB` });
                                    lastVx = tx;
                                  }
                                }

                                let vHoverIdx: number | null = null;
                                if (chartHover) {
                                  if (chartHover.source === 'vwap') {
                                    vHoverIdx = Math.min(n - 1, Math.max(0, chartHover.idx));
                                  } else {
                                    let bestIdx = 0;
                                    let bestDiff = Infinity;
                                    for (let i = 0; i < n; i++) {
                                      const d = Math.abs(bars[i].t - chartHover.ts);
                                      if (d < bestDiff) {
                                        bestDiff = d;
                                        bestIdx = i;
                                      }
                                    }
                                    if (bestDiff <= 25 * 60 * 1000) {
                                      vHoverIdx = bestIdx;
                                    }
                                  }
                                }

                                const clientToSvgX2 = (clientX: number, clientY: number, svgEl: SVGSVGElement) => {
                                  const ctm = svgEl.getScreenCTM();
                                  if (ctm) {
                                    const pt = svgEl.createSVGPoint();
                                    pt.x = clientX;
                                    pt.y = clientY;
                                    return pt.matrixTransform(ctm.inverse()).x;
                                  }
                                  const rect = svgEl.getBoundingClientRect();
                                  if (!rect.width || !rect.height) return padL;
                                  const scale = Math.min(rect.width / w, rect.height / h);
                                  const offsetX = (rect.width - w * scale) / 2;
                                  return (clientX - rect.left - offsetX) / scale;
                                };

                                const handleVwapPointer = (clientX: number, clientY: number, svgEl: SVGSVGElement) => {
                                  const svgX = clientToSvgX2(clientX, clientY, svgEl);
                                  const ratio = Math.max(0, Math.min(1, (svgX - padL) / Math.max(1, pw)));
                                  const idx = Math.round(ratio * (n - 1));
                                  setChartHover({ ts: bars[idx].t, source: 'vwap', idx });
                                };

                                const pricePts = bars.map((b, i) => `${xAt(i).toFixed(1)},${yPrice(b.price).toFixed(1)}`).join(' ');
                                const vwapPts = bars.map((b, i) => `${xAt(i).toFixed(1)},${yPrice(b.vwap).toFixed(1)}`).join(' ');
                                const barW = Math.max(4, Math.min(12, pw / n - 2));
                                const lastBar = bars[n - 1];
                                const hBar = vHoverIdx !== null ? bars[vHoverIdx] : null;
                                const hDiffPct = hBar && hBar.vwap > 0 ? ((hBar.price - hBar.vwap) / hBar.vwap) * 100 : vInfo.vwapDiffPct;

                                // Pick latest matching VWAP crossover as hero, others as compact historical markers
                                const heroVwapIdx = (() => {
                                  for (let k = allVwapCrosses.length - 1; k >= 0; k--) {
                                    if (allVwapCrosses[k].action === (isPairBuy ? 'BUY' : 'SELL')) return allVwapCrosses[k].barIdx;
                                  }
                                  return allVwapCrosses.length ? allVwapCrosses[allVwapCrosses.length - 1].barIdx : -1;
                                })();

                                return (
                                  <div className="p-5 flex-1 flex flex-col justify-between space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                                          <span
                                            className="w-2.5 h-2.5 rounded-full"
                                            style={{ backgroundColor: isPairBuy ? '#10B981' : '#E11D48' }}
                                          />
                                          <span>Harga Spot</span>
                                          <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                                            {fmt(hBar ? hBar.price : vInfo.spotPrice, priceDec)}
                                          </span>
                                        </span>
                                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                                          <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                                          <span>{uiSimpleMode ? 'Harga Wajar' : 'VWAP 24H'}</span>
                                          <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                                            {fmt(hBar ? hBar.vwap : vInfo.vwap, priceDec)}
                                          </span>
                                        </span>
                                      </div>

                                      {hBar ? (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                          <strong className="text-slate-800 dark:text-slate-200">{fmtFullWibLabel(hBar.t)}</strong> · RVOL{' '}
                                          <strong className="text-slate-800 dark:text-slate-200">{formatRvolCue(hBar.rvol)}</strong>
                                        </span>
                                      ) : (
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                          RVOL <strong className="text-slate-700 dark:text-slate-200">{formatRvolCue(vInfo.rvolNow)}</strong>
                                        </span>
                                      )}
                                    </div>

                                    <div className="relative w-full rounded-xl bg-slate-50/70 dark:bg-[#0B0E14] border border-slate-200/60 dark:border-slate-800/90 overflow-hidden p-2">
                                      <svg
                                        viewBox={`0 0 ${w} ${h}`}
                                        className="bento-svg-chart cursor-crosshair"
                                        role="img"
                                        aria-label={`Grafik Harga vs VWAP dan Volume Relatif ${activeChartPair.pair}`}
                                        onMouseDown={e => handleVwapPointer(e.clientX, e.clientY, e.currentTarget)}
                                        onMouseMove={e => handleVwapPointer(e.clientX, e.clientY, e.currentTarget)}
                                      onTouchStart={e => {
                                        if (e.touches[0]) handleVwapPointer(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
                                      }}
                                      onTouchMove={e => {
                                        if (e.touches[0]) handleVwapPointer(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
                                      }}
                                      onMouseLeave={() => setChartHover(null)}
                                      onTouchEnd={() => setChartHover(null)}
                                    >
                                      {vwapTicks.map((tk, tIdx) => (
                                        <g key={`vtick-${tIdx}-${tk.idx}`}>
                                          <line x1={tk.x} y1={padT} x2={tk.x} y2={axisY} stroke="var(--line)" strokeOpacity="0.45" strokeDasharray="2 4" strokeWidth="1" />
                                          <text
                                            x={tk.x}
                                            y={h - Math.max(6, padB - 18)}
                                            textAnchor={tIdx === 0 ? 'start' : tIdx === vwapTicks.length - 1 ? 'end' : 'middle'}
                                            fontSize="10"
                                            fontWeight="600"
                                            fill="var(--muted)"
                                            fontFamily="monospace"
                                          >
                                            {tk.label}
                                          </text>
                                        </g>
                                      ))}
                                      <line x1={padL} y1={axisY} x2={w - padR} y2={axisY} stroke="var(--line)" strokeWidth="1" />

                                      <polyline fill="none" stroke="#d97706" strokeWidth="2.2" strokeDasharray="6 4" points={vwapPts} />
                                      <polyline fill="none" stroke={isPairBuy ? '#0d9f6e' : '#dc2626'} strokeWidth="2.4" points={pricePts} />

                                      {/* ALL Historical + Active VWAP Crossover Entry Markers */}
                                      <g pointerEvents="none">
                                        {allVwapCrosses.map((vc, vcIdx) => {
                                          const vx = xAt(vc.barIdx);
                                          const vy = yPrice(vc.price);
                                          const col = vc.action === 'BUY' ? '#0d9f6e' : '#dc2626';
                                          const isHero = vc.barIdx === heroVwapIdx;
                                          if (!isHero) {
                                            return (
                                              <g key={`vhist-${vc.barIdx}-${vcIdx}`}>
                                                <line x1={vx} y1={padT} x2={vx} y2={axisY} stroke={vc.isConfluenceAPlus ? '#d97706' : col} strokeOpacity={vc.isConfluenceAPlus ? '0.45' : '0.2'} strokeWidth={vc.isConfluenceAPlus ? '1.2' : '1'} strokeDasharray="2 3" />
                                                {vc.isConfluenceAPlus && (
                                                  <circle cx={vx} cy={vy} r="7.5" fill="none" stroke="#f59e0b" strokeWidth="1.5" />
                                                )}
                                                <polygon
                                                  points={`${vx},${vy - 4.2} ${vx + 4.2},${vy} ${vx},${vy + 4.2} ${vx - 4.2},${vy}`}
                                                  fill={col}
                                                  fillOpacity="0.86"
                                                  stroke="#ffffff"
                                                  strokeWidth="1.1"
                                                />
                                              </g>
                                            );
                                          }
                                          const label = `${vc.isConfluenceAPlus ? 'A+ ' : ''}ENTRY ${vc.action} ${vc.action === 'BUY' ? '▲' : '▼'} ${fmtHourOnlyWib(vc.ts)} · ${fmt(vc.price, priceDec)}`;
                                          const bw = vc.isConfluenceAPlus ? 184 : 166;
                                          const bx = vx + bw + 8 > w - padR ? Math.max(padL + 4, vx - bw - 8) : vx + 8;
                                          const by = vy - 28 < padT ? Math.min(padT + priceH - 22, vy + 10) : vy - 28;
                                          return (
                                            <g key={`vhero-${vc.barIdx}`}>
                                              <line x1={vx} y1={padT} x2={vx} y2={axisY} stroke={col} strokeOpacity="0.58" strokeWidth="1.4" strokeDasharray="4 3" />
                                              {vc.isConfluenceAPlus && (
                                                <circle cx={vx} cy={vy} r="10" fill="none" stroke="#f59e0b" strokeWidth="2" />
                                              )}
                                              <polygon
                                                points={`${vx},${vy - 6} ${vx + 6},${vy} ${vx},${vy + 6} ${vx - 6},${vy}`}
                                                fill={col}
                                                stroke="#ffffff"
                                                strokeWidth="1.5"
                                              />
                                              <rect x={bx} y={by} width={bw} height="19" rx="5" fill={col} stroke={vc.isConfluenceAPlus ? '#f59e0b' : 'none'} strokeWidth={vc.isConfluenceAPlus ? '1.3' : '0'} />
                                              <text x={bx + bw / 2} y={by + 13} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#ffffff" fontFamily="monospace">
                                                {label}
                                              </text>
                                            </g>
                                          );
                                        })}

                                        {/* Historical Indicator Cross/Retest Pins Mapped onto VWAP Window */}
                                        {[
                                          ...allRawCrosses.map(c => ({ ts: c.ts, kind: 'CROSS' as const, action: c.action })),
                                          ...allRawRetests.map(r => ({ ts: r.ts, kind: 'RETEST' as const, action: r.action })),
                                        ].map((indEv, idxEv) => {
                                          const near = findNearestBar(indEv.ts);
                                          if (near.barIdx < 0 || !near.bar) return null;
                                          if (heroVwapIdx >= 0 && Math.abs(near.barIdx - heroVwapIdx) < 2) return null;
                                          const ix = xAt(near.barIdx);
                                          const iy = yPrice(near.bar.price);
                                          const isLatestInd =
                                            indEv.ts === Math.max(latestRawCrossTs, latestRawRetestTs);
                                          if (!isLatestInd) {
                                            return (
                                              <circle
                                                key={`indpin-${idxEv}`}
                                                cx={ix}
                                                cy={iy}
                                                r="3.5"
                                                fill="#f59e0b"
                                                fillOpacity="0.8"
                                                stroke="#ffffff"
                                                strokeWidth="1.1"
                                              />
                                            );
                                          }
                                          const label = `${indEv.kind} ${fmtHourOnlyWib(near.bar.t)} @ ${fmt(near.bar.price, priceDec)}`;
                                          const bw = 148;
                                          const bx = ix + bw + 8 > w - padR ? Math.max(padL + 4, ix - bw - 8) : ix + 8;
                                          const by = iy + 10 > padT + priceH - 20 ? Math.max(padT + 2, iy - 26) : iy + 10;
                                          return (
                                            <g key={`indhero-${idxEv}`}>
                                              <line x1={ix} y1={padT} x2={ix} y2={axisY} stroke="#d97706" strokeOpacity="0.6" strokeWidth="1.3" strokeDasharray="3 3" />
                                              <circle cx={ix} cy={iy} r="5" fill="#f59e0b" stroke="#ffffff" strokeWidth="1.5" />
                                              <rect x={bx} y={by} width={bw} height="18" rx="4" fill="#b45309" />
                                              <text x={bx + bw / 2} y={by + 12.5} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#ffffff" fontFamily="monospace">
                                                {label}
                                              </text>
                                            </g>
                                          );
                                        })}
                                      </g>

                                      {/* Latest Price & VWAP dots + Live Entry Price Pill */}
                                      <circle cx={xAt(n - 1)} cy={yPrice(lastBar.price)} r="4.5" fill={isPairBuy ? '#0d9f6e' : '#dc2626'} stroke="#ffffff" strokeWidth="1.5" />
                                      <circle cx={xAt(n - 1)} cy={yPrice(lastBar.vwap)} r="4" fill="#d97706" stroke="#ffffff" strokeWidth="1.5" />
                                      {(() => {
                                        const lx = xAt(n - 1);
                                        const ly = yPrice(lastBar.price);
                                        const pillW = 86;
                                        const px = Math.max(padL + 4, lx - pillW - 8);
                                        const py = Math.min(padT + priceH - 20, Math.max(padT + 2, ly - 9));
                                        return (
                                          <g pointerEvents="none">
                                            <rect x={px} y={py} width={pillW} height="18" rx="4" fill="var(--surface)" stroke={isPairBuy ? '#0d9f6e' : '#dc2626'} strokeWidth="1.2" />
                                            <text x={px + pillW / 2} y={py + 12.5} textAnchor="middle" fontSize="9.5" fontWeight="800" fill={isPairBuy ? '#0d9f6e' : '#dc2626'} fontFamily="monospace">
                                              {isPairBuy ? 'BUY' : 'SELL'} {fmt(lastBar.price, priceDec)}
                                            </text>
                                          </g>
                                        );
                                      })()}

                                      <text x="4" y={padT + 10} fontSize="10" fill="var(--muted)" fontFamily="monospace">{fmt(pMax, priceDec)}</text>
                                      <text x="4" y={padT + priceH} fontSize="10" fill="var(--muted)" fontFamily="monospace">{fmt(pMin, priceDec)}</text>
                                      <line x1={padL} y1={yRvol(1.0)} x2={w - padR} y2={yRvol(1.0)} stroke="var(--line)" strokeDasharray="3 3" strokeWidth="1" />
                                      <text x="4" y={yRvol(1.0) + 3} fontSize="9.5" fill="var(--muted)" fontFamily="monospace">RVOL 1.0x</text>

                                      {bars.map((b, i) => {
                                        const cx = xAt(i);
                                        const yTop = yRvol(b.rvol);
                                        const rectH = Math.max(2, volTop + volH - yTop);
                                        const isHighVol = b.rvol >= 1.15;
                                        const aboveVwap = b.price >= b.vwap;
                                        const fillCol = isHighVol
                                          ? aboveVwap
                                            ? '#0d9f6e'
                                            : '#dc2626'
                                          : 'rgba(120, 138, 128, 0.42)';
                                        const isHovered = vHoverIdx === i;
                                        return (
                                          <rect
                                            key={`rvol-${i}`}
                                            x={cx - barW / 2}
                                            y={yTop}
                                            width={barW}
                                            height={rectH}
                                            rx="1.5"
                                            fill={fillCol}
                                            stroke={isHovered ? 'var(--ink)' : 'none'}
                                            strokeWidth={isHovered ? '1.5' : '0'}
                                          />
                                        );
                                      })}

                                      {vHoverIdx !== null && hBar && (() => {
                                        const hx = xAt(vHoverIdx);
                                        const hyp = yPrice(hBar.price);
                                        const hyv = yPrice(hBar.vwap);
                                        const tipW = 204;
                                        const tipH = 60;
                                        const tipX = hx + tipW + 14 > w - padR ? Math.max(padL + 4, hx - tipW - 10) : hx + 10;
                                        const tipY = padT + 2;
                                        return (
                                          <g pointerEvents="none">
                                            <line x1={hx} y1={padT} x2={hx} y2={axisY} stroke="var(--ink)" strokeOpacity="0.6" strokeWidth="1.2" strokeDasharray="3 3" />
                                            <circle cx={hx} cy={hyp} r="4.5" fill={isPairBuy ? '#0d9f6e' : '#dc2626'} stroke="#ffffff" strokeWidth="1.5" />
                                            <circle cx={hx} cy={hyv} r="4.5" fill="#d97706" stroke="#ffffff" strokeWidth="1.5" />
                                            <rect x={tipX} y={tipY} width={tipW} height={tipH} rx="8" fill="var(--surface)" stroke="var(--line)" strokeWidth="1.2" />
                                            <text x={tipX + 10} y={tipY + 17} fontSize="11" fontWeight="800" fill="var(--ink)" fontFamily="monospace">
                                              {fmtFullWibLabel(hBar.t)}
                                            </text>
                                            <text x={tipX + 10} y={tipY + 34} fontSize="10.5" fontWeight="700" fill="var(--ink)" fontFamily="monospace">
                                              Spot: {fmt(hBar.price, priceDec)} · VWAP: {fmt(hBar.vwap, priceDec)}
                                            </text>
                                            <text x={tipX + 10} y={tipY + 50} fontSize="10.5" fontWeight="700" fill={hDiffPct >= 0 ? '#0d9f6e' : '#dc2626'} fontFamily="monospace">
                                              Jarak: {hDiffPct >= 0 ? '+' : ''}{fmt(hDiffPct, 2)}% · RVOL: {fmt(hBar.rvol, 2)}x
                                            </text>
                                          </g>
                                        );
                                        })()}
                                      </svg>
                                      </div>

                                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                        {uiSimpleMode ? 'Jarak Harga Wajar' : 'Jarak VWAP'}:{' '}
                                        <strong className={vInfo.vwapDiffPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                          {vInfo.vwapDiffPct >= 0 ? '+' : ''}
                                          {fmt(vInfo.vwapDiffPct, 2)}%
                                        </strong>{' '}
                                        · Puncak <strong className="text-slate-700 dark:text-slate-200">{fmt(vInfo.rvolPeak, 2)}x</strong> · Sinyal {biasAction}:{' '}
                                        <strong className="text-slate-700 dark:text-slate-200">{allVwapCrosses.length}x</strong>
                                      </p>
                                    </div>
                                  );
                                })() : (
                                  <div className="p-8 flex-1 flex items-center justify-center text-xs text-slate-400">
                                    Menghitung VWAP dan volume real-time...
                                  </div>
                                )}
                                  </div>
                                </div>

                                {/* =====================================================
                                     RIGHT PANE (6 cols = 50%): Interactive Signal History Table
                                ====================================================== */}
                                <div className="lg:col-span-6 flex flex-col">
                                  <div className="bento-card overflow-hidden flex-1 flex flex-col">
                                    <div className="px-5 py-3 border-b border-slate-200/70 dark:border-slate-800 space-y-2.5 bg-slate-50/50 dark:bg-slate-900/40">
                                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                                        <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                                          Riwayat Sinyal — {activeChartPair.pair}
                                        </h3>
                                        <span className="text-[11px] text-slate-400 tabular-nums">
                                          {filteredHistoryItems.length} sinyal ditampilkan
                                        </span>
                                      </div>

                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        {/* Left group: Source filter */}
                                        <div className="inline-flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800">
                                          <button
                                            type="button"
                                            onClick={() => setEntryHistoryFilter('all')}
                                            className={`px-2 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                              entryHistoryFilter === 'all'
                                                ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                : 'font-medium text-slate-500 dark:text-slate-400'
                                            }`}
                                          >
                                            Semua · {rawHistoryItems.length}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEntryHistoryFilter('indicator')}
                                            className={`px-2 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                              entryHistoryFilter === 'indicator'
                                                ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                : 'font-medium text-slate-500 dark:text-slate-400'
                                            }`}
                                          >
                                            Indikator · {allRawCrosses.length + allRawRetests.length}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEntryHistoryFilter('vwap')}
                                            className={`px-2 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                              entryHistoryFilter === 'vwap'
                                                ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                : 'font-medium text-slate-500 dark:text-slate-400'
                                            }`}
                                          >
                                            VWAP · {allVwapCrosses.length}
                                          </button>
                                        </div>

                                        {/* Right group: Bias & A+ filter */}
                                        <div className="flex items-center gap-1.5">
                                          <div className="inline-flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800">
                                            <button
                                              type="button"
                                              onClick={() => setEntryBiasScope('current')}
                                              className={`px-2 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                                entryBiasScope === 'current'
                                                  ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                  : 'font-medium text-slate-500 dark:text-slate-400'
                                              }`}
                                            >
                                              Bias {biasAction}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setEntryBiasScope('all_bias')}
                                              className={`px-2 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                                entryBiasScope === 'all_bias'
                                                  ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                                  : 'font-medium text-slate-500 dark:text-slate-400'
                                              }`}
                                            >
                                              Semua
                                            </button>
                                          </div>

                                          <button
                                            type="button"
                                            onClick={() => setOnlyConfluenceFilter(prev => !prev)}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                              onlyConfluenceFilter
                                                ? 'font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                                                : 'font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700'
                                            }`}
                                          >
                                            {uiSimpleMode ? `A+ Terbaik · ${aPlusCount}` : `A+ Konfluensi · ${aPlusCount}`}
                                          </button>
                                        </div>
                                      </div>
                                    </div>

                                    {filteredHistoryItems.length === 0 ? (
                                      <div className="p-8 flex-1 flex items-center justify-center text-center text-xs text-slate-400">
                                        <span>
                                          Belum ada riwayat sinyal{' '}
                                          {onlyConfluenceFilter ? <><strong>{uiSimpleMode ? 'A+ Terbaik' : 'A+ Konfluensi'}</strong>{' '}</> : null}
                                          {entryBiasScope === 'current' ? <>searah bias <strong>{biasAction}</strong>{' '}</> : null}
                                          pada filter ini. Coba pilih rentang <strong>2 Hari</strong> atau matikan filter A+.
                                        </span>
                                      </div>
                                    ) : (
                                      <div className="overflow-x-auto flex-1 max-h-[325px] overflow-y-auto">
                                        <table className="w-full text-left border-collapse">
                                          <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200/70 dark:border-slate-800 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                            <tr>
                                              <th className="py-2.5 pl-4 pr-2.5">Waktu</th>
                                              <th className="py-2.5 px-2.5">Sinyal</th>
                                              <th className="py-2.5 px-2.5">Pemicu</th>
                                              <th className="py-2.5 px-2.5">Harga</th>
                                              <th className="py-2.5 pl-2.5 pr-4 text-right">Pergerakan</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                                            {filteredHistoryItems.map(item => {
                                              const isActiveHovered =
                                                chartHover &&
                                                Math.abs(chartHover.ts - item.ts) <= 10 * 60 * 1000;
                                              const isBuyItem = item.action === 'BUY';
                                              return (
                                                <tr
                                                  key={item.id}
                                                  onMouseEnter={() =>
                                                    setChartHover({ ts: item.ts, source: item.hoverSource, idx: item.hoverIdx })
                                                  }
                                                  onClick={() => {
                                                    setChartHover({ ts: item.ts, source: item.hoverSource, idx: item.hoverIdx });
                                                  }}
                                                  className={`cursor-pointer transition-colors ${
                                                    isActiveHovered
                                                      ? 'bg-slate-100/90 dark:bg-slate-800/80'
                                                      : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                                                  } ${!item.matchesCurrentBias ? 'opacity-70' : ''}`}
                                                >
                                                  <td className="py-2.5 pl-4 pr-2.5 whitespace-nowrap tabular-nums">
                                                    <div className="font-bold text-slate-900 dark:text-white">{item.fullWib}</div>
                                                    <div className="text-[11px] text-slate-400">{item.agoLabel}</div>
                                                  </td>
                                                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                                                    <div className="font-extrabold text-xs">
                                                      <span className={isBuyItem ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                                                        {isBuyItem ? '▲ BUY' : '▼ SELL'}
                                                      </span>
                                                      {item.confluenceTier === 'aplus' && (
                                                        <span className="font-bold text-slate-900 dark:text-white">
                                                          {' '}· A+
                                                        </span>
                                                      )}
                                                    </div>
                                                    <div className="text-[11px] text-slate-400">
                                                      {item.confluenceTier === 'aplus'
                                                        ? uiSimpleMode
                                                          ? 'Terbaik'
                                                          : 'Konfluensi'
                                                        : item.confluenceTier === 'vwap_ok'
                                                        ? uiSimpleMode
                                                          ? 'Searah'
                                                          : 'VWAP OK'
                                                        : !item.matchesCurrentBias
                                                        ? 'Bias Lama'
                                                        : item.isLatestHero
                                                        ? 'Terbaru'
                                                        : 'Standar'}
                                                    </div>
                                                  </td>
                                                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                                                    <div className="font-semibold text-slate-800 dark:text-slate-200">{item.kindLabel}</div>
                                                    <div className="text-[11px] text-slate-400">
                                                      {item.spreadAtEntry !== null
                                                        ? `Selisih ${signed(item.spreadAtEntry)}`
                                                        : 'Di luar jendela'}
                                                    </div>
                                                  </td>
                                                  <td className="py-2.5 px-2.5 whitespace-nowrap tabular-nums">
                                                    {item.moveStats ? (
                                                      <>
                                                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                                                          {fmt(item.moveStats.entryPrice, priceDec)}
                                                        </div>
                                                        <div className="text-[11px] text-slate-400">
                                                          RVOL {fmt(item.rvolOverride ?? item.moveStats.rvolAtEntry, 2)}x
                                                        </div>
                                                      </>
                                                    ) : (
                                                      <>
                                                        <div className="font-semibold text-slate-500 dark:text-slate-400">Spot —</div>
                                                        <div className="text-[11px] text-slate-400">Di luar 24H</div>
                                                      </>
                                                    )}
                                                  </td>
                                                  <td className="py-2.5 pl-2.5 pr-4 text-right whitespace-nowrap tabular-nums">
                                                    {item.moveStats ? (
                                                      <>
                                                        <div
                                                          className={`font-mono font-bold ${
                                                            item.moveStats.currPips >= 0
                                                              ? 'text-emerald-600 dark:text-emerald-400'
                                                              : 'text-rose-600 dark:text-rose-400'
                                                          }`}
                                                        >
                                                          {item.moveStats.currPips >= 0 ? '+' : ''}
                                                          {item.moveStats.currPips} pips
                                                        </div>
                                                        <div className="text-[11px] text-slate-400 font-mono">
                                                          Maks +{Math.max(0, item.moveStats.mfePips)}
                                                        </div>
                                                      </>
                                                    ) : (
                                                      <>
                                                        <div className="font-mono font-bold text-slate-700 dark:text-slate-300">
                                                          {signed(activeChartPair.rawLineSpreadNow)}
                                                        </div>
                                                        <div className="text-[11px] text-slate-400">Lihat grafik</div>
                                                      </>
                                                    )}
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* =====================================================
                                   FULL-WIDTH BOTTOM ROW: Live TradingView Widget
                              ====================================================== */}
                              <div id="tradingViewWidgetCard" className="bento-card overflow-hidden">
                                <div className="px-5 py-3 border-b border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/40">
                                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                                    TradingView ·{' '}
                                    <span className="font-mono text-slate-600 dark:text-slate-300">
                                      {getTradingViewSymbol(activeChartPair.pair, 'Forex')}
                                    </span>
                                  </h3>

                                  <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200/70 dark:border-slate-800">
                                    {([
                                      { id: '5', label: '5m' },
                                      { id: '15', label: '15m' },
                                      { id: '60', label: '1H' },
                                      { id: '240', label: '4H' },
                                    ] as const).map(tfOpt => (
                                      <button
                                        key={tfOpt.id}
                                        type="button"
                                        onClick={() => setTvInterval(tfOpt.id)}
                                        className={`px-2.5 py-1 rounded-md text-[11px] transition-all whitespace-nowrap shrink-0 ${
                                          tvInterval === tfOpt.id
                                            ? 'font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                                            : 'font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                      >
                                        {tfOpt.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                <div className="min-h-[460px]">
                                  <TradingViewChart
                                    pair={activeChartPair.pair}
                                    category="Forex"
                                    isDark={isDark}
                                    activeHorizons={activeHorizons}
                                    intervalOverride={tvInterval}
                                    height={480}
                                    seamless
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                    </>
                  ) : null}
                </section>
              </>
            );
          })()}

          {/* Quiet Footer */}
          <footer className="border-t border-slate-200/70 dark:border-slate-800/80 pt-5 pb-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>ArahMarket · Monitor Kekuatan Mata Uang &amp; Peluang Entry</span>
            <span className="font-mono tabular-nums">{clockTime}</span>
          </footer>
        </main>
      </div>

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
          {!isOwnerAdmin && (
            <div className="notice" style={{ marginTop: '12px' }}>
              Pengubahan dan pengujian endpoint Worker custom dibatasi khusus pemilik terautentikasi.
            </div>
          )}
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
              color: modalData.score > DIRECTION_THRESHOLD ? 'var(--green)' : modalData.score < -DIRECTION_THRESHOLD ? 'var(--red)' : 'var(--muted)',
              margin: '12px 0',
            }}
          >
            {signed(modalData.score)}
          </div>
          <p>
            {modalData.name} ({modalData.code}) memiliki momentum{' '}
            <strong>
              {modalData.score > DIRECTION_THRESHOLD ? 'Bullish (Menguat)' : modalData.score < -DIRECTION_THRESHOLD ? 'Bearish (Melemah)' : 'Netral / Konsolidasi'}
            </strong>{' '}
            dalam rentang waktu {modalData.tf} terakhir dari feed data real-time.
          </p>
        </dialog>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold shadow-2xl border border-white/10"
          role="status"
        >
          <span>{toastMessage}</span>
        </div>
      )}

      {/* PWA Offline Indicator */}
      <OfflineIndicator />
      {/* --- MODAL PENGATURAN & ATURAN ALERT TELEGRAM --- */}
      {telegramModalOpen && (
        <div
          className="tg-modal-overlay"
          onClick={() => setTelegramModalOpen(false)}
        >
          <div
            className="tg-modal-panel"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-label="Pengaturan Alert Telegram"
          >
            <div className="tg-modal-header">
              <div className="tg-modal-title-wrap">
                <div className="tg-modal-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="m22 2-7 20-4-9-9-4Z" />
                    <path d="M22 2 11 13" />
                  </svg>
                </div>
                <div>
                  <h3>Alert Sinyal ke Telegram (Mode Tersembunyi)</h3>
                  <span className={`tg-status-sub ${telegramEnabled ? 'on' : ''}`}>
                    {telegramEnabled ? '● Auto-Scanner Aktif (Tiap 60 Detik)' : '○ Auto-Scanner Nonaktif'} · Shortcut: Alt + T
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="tg-modal-close"
                onClick={() => setTelegramModalOpen(false)}
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            {/* Tabs */}
            <div className="tg-modal-tabs" role="tablist">
              <button
                type="button"
                className={`tg-tab-btn ${telegramTab === 'connect' ? 'active' : ''}`}
                onClick={() => setTelegramTab('connect')}
              >
                Koneksi &amp; Auto-Alert
              </button>
              <button
                type="button"
                className={`tg-tab-btn ${telegramTab === 'worker247' ? 'active' : ''}`}
                onClick={() => {
                  setTelegramTab('worker247');
                  handleCheckWorker247();
                }}
              >
                Mode 24/7 Anti-Sleep
              </button>
              <button
                type="button"
                className={`tg-tab-btn ${telegramTab === 'custom' ? 'active' : ''}`}
                onClick={() => setTelegramTab('custom')}
              >
                Alert Custom Pair ({pairAlerts.filter(a => a.active && !a.triggered).length})
              </button>
              <button
                type="button"
                className={`tg-tab-btn ${telegramTab === 'logs' ? 'active' : ''}`}
                onClick={() => {
                  refreshTelegramLogs();
                  setTelegramTab('logs');
                }}
              >
                Riwayat ({tgAlertLogs.length})
              </button>
            </div>

            <div className="tg-modal-body">
              {(() => {
                const mkt = getMarketStatus('Forex');
                if (!mkt.isOpen) {
                  return (
                    <div className="tg-holiday-notice closed">
                      <strong>{mkt.statusLabel} — Pengiriman Sinyal Dijeda</strong>
                      <span>
                        Tidak ada sinyal entry yang dikirim ke Telegram saat akhir pekan/hari libur. Auto-Alert akan otomatis berjalan kembali saat pasar buka ({mkt.reopenWib}).
                      </span>
                    </div>
                  );
                }
                if (mkt.holidayCurrencies.length > 0) {
                  return (
                    <div className="tg-holiday-notice partial">
                      <strong>Bank Holiday Hari Ini: {mkt.holidayCurrencies.join(', ')}</strong>
                      <span>
                        Pair mata uang yang sedang libur bank otomatis dilewati dari scan Telegram.
                      </span>
                    </div>
                  );
                }
                return null;
              })()}

              {!isOwnerAdmin ? (
                <div className="tg-section-card" style={{ textAlign: 'center', padding: '24px' }}>
                  <div className="tg-section-head" style={{ justifyContent: 'center' }}>
                    <strong>Verifikasi Pemilik Diperlukan</strong>
                  </div>
                  <p className="tg-help-text" style={{ marginBottom: '16px' }}>
                    {authUser
                      ? `Masuk sebagai ${authUser.email}. Pengaturan Telegram Bot & Worker 24/7 hanya dapat diakses oleh akun pemilik resmi.`
                      : 'Masuk dengan akun Google pemilik untuk mengelola bot Telegram, scan manual, dan sinkronisasi Cloudflare Worker 24/7.'}
                  </p>
                  <div className="tg-btn-row" style={{ justifyContent: 'center' }}>
                    {!authUser ? (
                      <button
                        type="button"
                        className="tg-btn-primary"
                        onClick={handleOwnerGoogleLogin}
                        disabled={isLoggingInOwner}
                      >
                        {isLoggingInOwner ? 'Memverifikasi...' : 'Masuk dengan Google'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="tg-btn-secondary"
                        onClick={() => logoutUser().catch(() => {})}
                      >
                        Keluar &amp; Ganti Akun
                      </button>
                    )}
                  </div>
                </div>
              ) : telegramTab === 'connect' && (
                <>
                  {/* 1. Koneksi Bot Token & Chat ID */}
                  <div className="tg-section-card">
                    <div className="tg-section-head">
                      <strong>1. Sambungkan Bot Telegram Anda</strong>
                      <span className="tg-masked-pill mono">
                        {telegramCustomToken.trim() && telegramCustomChatId.trim()
                          ? `Bot Custom (${telegramMaskedChatId || 'Siap'})`
                          : telegramServerConfigured
                          ? `Server: ${telegramMaskedToken} · ${telegramMaskedChatId}`
                          : 'Belum Terisi'}
                      </span>
                    </div>
                    <p className="tg-help-text">
                      Masukkan <strong>Bot Token</strong> (dari @BotFather) dan <strong>Chat ID</strong> Anda (dari @userinfobot), atau kosongkan untuk memakai bot server yang sudah terhubung.
                    </p>
                    <div className="tg-input-grid">
                      <div className="tg-field">
                        <label htmlFor="tgBotTokenInput">Telegram Bot Token</label>
                        <input
                          id="tgBotTokenInput"
                          type="password"
                          value={telegramCustomToken}
                          onChange={e => setTelegramCustomToken(e.target.value)}
                          placeholder="Contoh: 123456789:AAF... (Opsional)"
                        />
                      </div>
                      <div className="tg-field">
                        <label htmlFor="tgChatIdInput">Telegram Chat ID</label>
                        <input
                          id="tgChatIdInput"
                          type="text"
                          value={telegramCustomChatId}
                          onChange={e => setTelegramCustomChatId(e.target.value)}
                          placeholder="Contoh: 6296313157 (Opsional)"
                        />
                      </div>
                    </div>
                    <div className="tg-btn-row">
                      <button
                        type="button"
                        className="tg-btn-secondary"
                        onClick={handleTestTelegramNotification}
                        disabled={isTestingTelegram}
                      >
                        {isTestingTelegram ? 'Mengirim Tes...' : 'Tes Kirim Pesan ke Telegram'}
                      </button>
                    </div>
                  </div>

                  {/* 2. Pengaturan Auto-Alert Scanner */}
                  <div className="tg-section-card">
                    <div className="tg-section-head">
                      <strong>2. Aturan Auto-Alert Sinyal (Otomatis 24 Jam)</strong>
                      <label className="tg-switch-label">
                        <input
                          type="checkbox"
                          checked={telegramEnabled}
                          onChange={e => handleSaveTelegramAutoConfig(e.target.checked)}
                        />
                        <span>{telegramEnabled ? 'Aktif' : 'Mati'}</span>
                      </label>
                    </div>

                    <div className="tg-checklist">
                      <label className="tg-check-item">
                        <input
                          type="checkbox"
                          checked={tgRequireAPlus}
                          onChange={e => setTgRequireAPlus(e.target.checked)}
                        />
                        <div>
                          <strong>Filter Akurasi Tinggi Grade A+ · Disarankan</strong>
                          <small>
                            Wajib selaras tren 1H–8H, minimal 6 dari 9 timeframe searah, tembus VWAP sehat, bebas stop-hunt dan pelemahan dini
                          </small>
                        </div>
                      </label>

                      <label className="tg-check-item">
                        <input
                          type="checkbox"
                          checked={tgOnlyLiquidSessions}
                          onChange={e => setTgOnlyLiquidSessions(e.target.checked)}
                        />
                        <div>
                          <strong>Khusus Sesi Likuid London &amp; New York · 13.00–00.00 WIB</strong>
                          <small>Lewati sinyal otomatis saat sesi Asia tipis agar terhindar dari gerak palsu</small>
                        </div>
                      </label>

                      <label className="tg-check-item">
                        <input
                          type="checkbox"
                          checked={tgTriggerRetest}
                          onChange={e => setTgTriggerRetest(e.target.checked)}
                        />
                        <div>
                          <strong>Pantulan Lanjut Setelah Retest</strong>
                          <small>Kirim alert saat 2 garis mata uang sempat menyempit lalu memantul melebar lagi</small>
                        </div>
                      </label>

                      <label className="tg-check-item">
                        <input
                          type="checkbox"
                          checked={tgTriggerVwap}
                          onChange={e => setTgTriggerVwap(e.target.checked)}
                        />
                        <div>
                          <strong>Konfirmasi Ekspansi VWAP &amp; Volume RVOL</strong>
                          <small>Kirim alert saat harga searah VWAP dan didukung lonjakan volume CME futures</small>
                        </div>
                      </label>

                      <label className="tg-check-item">
                        <input
                          type="checkbox"
                          checked={tgTriggerCross}
                          onChange={e => setTgTriggerCross(e.target.checked)}
                        />
                        <div>
                          <strong>Cross Indikator Baru · Terkuat vs Terlemah</strong>
                          <small>Kirim alert saat 2 mata uang baru bersilangan dalam 45 menit terakhir</small>
                        </div>
                      </label>

                      <label className="tg-check-item">
                        <input
                          type="checkbox"
                          checked={tgTriggerEarlyShift}
                          onChange={e => setTgTriggerEarlyShift(e.target.checked)}
                        />
                        <div>
                          <strong>Alert Deteksi Dini Pembalikan Mata Uang</strong>
                          <small>Kirim peringatan awal saat mata uang peringkat atas mulai melemah atau peringkat bawah mulai menguat</small>
                        </div>
                      </label>
                    </div>

                    <div className="tg-options-grid">
                      <div className="tg-field">
                        <label htmlFor="tgTargetModeSelect">Target Pair Dipantau</label>
                        <select
                          id="tgTargetModeSelect"
                          value={tgTargetMode}
                          onChange={e => setTgTargetMode(e.target.value as 'top3' | 'all28' | 'custom')}
                        >
                          <option value="top3">Top 3 Pair Teratas · Terkuat vs Terlemah</option>
                          <option value="all28">Semua Pair Strong vs Weak · 28 Pair</option>
                          <option value="custom">Hanya Pair Pilihan Khusus</option>
                        </select>
                      </div>

                      <div className="tg-field">
                        <label htmlFor="tgMinRvolSelect">Filter Volume Minimal RVOL</label>
                        <select
                          id="tgMinRvolSelect"
                          value={String(tgMinRvol)}
                          onChange={e => setTgMinRvol(parseFloat(e.target.value))}
                        >
                          <option value="0.7">Semua Volume &gt;= 0.70x</option>
                          <option value="1">Volume Normal &gt;= 1.00x · Disarankan</option>
                          <option value="1.15">Volume Kuat &gt;= 1.15x</option>
                          <option value="1.35">Lonjakan Breakout &gt;= 1.35x</option>
                        </select>
                      </div>

                      <div className="tg-field">
                        <label htmlFor="tgCooldownSelect">Jeda Anti-Spam per Pair &amp; Arah</label>
                        <select
                          id="tgCooldownSelect"
                          value={String(tgCooldown)}
                          onChange={e => setTgCooldown(parseInt(e.target.value, 10))}
                        >
                          <option value="15">15 Menit</option>
                          <option value="30">30 Menit · Disarankan</option>
                          <option value="60">60 Menit</option>
                          <option value="120">2 Jam</option>
                        </select>
                      </div>
                    </div>

                    {tgTargetMode === 'custom' && (
                      <div className="tg-field" style={{ marginTop: '10px' }}>
                        <label>Pair Dipilih (Klik untuk pilih/hapus)</label>
                        <div className="tg-pair-chips">
                          {categorySortedPairs.slice(0, 14).map((item: any) => {
                            const selected = tgTargetPairs.includes(item.pair);
                            return (
                              <button
                                key={item.pair}
                                type="button"
                                className={`tg-pair-chip ${selected ? 'active' : ''}`}
                                onClick={() =>
                                  setTgTargetPairs(prev =>
                                    prev.includes(item.pair)
                                      ? prev.filter(x => x !== item.pair)
                                      : [...prev, item.pair]
                                  )
                                }
                              >
                                {item.pair}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="tg-btn-row" style={{ marginTop: '14px' }}>
                      <button
                        type="button"
                        className="tg-btn-primary"
                        onClick={() => handleSaveTelegramAutoConfig(true)}
                        disabled={isSavingTgConfig}
                      >
                        {isSavingTgConfig ? 'Menyimpan...' : 'Simpan & Aktifkan Auto-Alert'}
                      </button>
                      <button
                        type="button"
                        className="tg-btn-secondary"
                        onClick={handleScanNowTelegram}
                        disabled={isScanningTgNow}
                      >
                        {isScanningTgNow ? 'Memindai...' : 'Scan & Kirim Sinyal Sekarang'}
                      </button>
                      <button
                        type="button"
                        className="tg-btn-secondary"
                        onClick={() => handleSendCurrentSignalToTelegram()}
                        disabled={isSendingTelegram}
                      >
                        {isSendingTelegram ? 'Mengirim...' : `Kirim ${currentSelectedObj.pair}`}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {isOwnerAdmin && telegramTab === 'custom' && (
                <div className="tg-section-card">
                  <div className="tg-section-head">
                    <strong>Pasang Alert Target Harga / Selisih Kekuatan</strong>
                  </div>
                  <p className="tg-help-text">
                    Setiap aturan custom yang terpicu akan berbunyi di browser dan <strong>otomatis terkirim ke Telegram Anda</strong>.
                  </p>

                  <div className="tg-custom-form">
                    <div className="tg-field">
                      <label htmlFor="customRulePair">Pair Forex</label>
                      <select
                        id="customRulePair"
                        value={newRulePair}
                        onChange={e => setNewRulePair(e.target.value)}
                      >
                        {categorySortedPairs.map((p: any) => (
                          <option key={p.pair} value={p.pair}>
                            {p.pair} {p.price ? `(${fmt(p.price, p.pair.includes('JPY') ? 3 : 5)})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="tg-field">
                      <label htmlFor="customRuleCond">Kondisi Pemicu</label>
                      <select
                        id="customRuleCond"
                        value={newRuleCondition}
                        onChange={e => setNewRuleCondition(e.target.value as any)}
                      >
                        <option value="abs_gte">Selisih Kekuatan &gt;= (%)</option>
                        <option value="bull_gte">Kekuatan Bullish &gt;= (%)</option>
                        <option value="bear_lte">Kekuatan Bearish &lt;= (-%)</option>
                        <option value="rank_extreme">Matchup Ekstrem (#1-#2 vs #7-#8)</option>
                        <option value="price_above">Harga Tembus Di Atas &gt;=</option>
                        <option value="price_below">Harga Tembus Di Bawah &lt;=</option>
                      </select>
                    </div>

                    {newRuleCondition !== 'rank_extreme' && (
                      <div className="tg-field">
                        <label htmlFor="customRuleThresh">Nilai Target</label>
                        <input
                          id="customRuleThresh"
                          type="number"
                          step="any"
                          value={newRuleThreshold}
                          onChange={e => setNewRuleThreshold(e.target.value)}
                          placeholder={newRuleCondition.startsWith('price') ? '1.1050' : '0.8'}
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      className="tg-btn-primary"
                      style={{ alignSelf: 'flex-end' }}
                      onClick={() => {
                        const num = parseFloat(newRuleThreshold);
                        if (newRuleCondition !== 'rank_extreme' && !Number.isFinite(num)) {
                          showToast('Masukkan angka target yang valid.');
                          return;
                        }
                        handleAddPairAlert({
                          pair: newRulePair,
                          type: newRuleCondition.startsWith('price') ? 'price' : 'divergence',
                          condition: newRuleCondition,
                          threshold: newRuleCondition === 'rank_extreme' ? 1 : num,
                          active: true,
                        });
                      }}
                    >
                      + Tambah Alert
                    </button>
                  </div>

                  <div className="tg-rules-list">
                    {pairAlerts.length === 0 ? (
                      <div className="tg-empty">Belum ada alert custom yang dipasang.</div>
                    ) : (
                      pairAlerts.map(r => (
                        <div key={r.id} className={`tg-rule-row ${r.triggered ? 'triggered' : ''}`}>
                          <div>
                            <strong>{r.pair}</strong>{' '}
                            <span className="small muted">
                              •{' '}
                              {r.condition === 'abs_gte'
                                ? `Disparitas >= ${r.threshold}%`
                                : r.condition === 'bull_gte'
                                ? `Bullish >= +${r.threshold}%`
                                : r.condition === 'bear_lte'
                                ? `Bearish <= -${Math.abs(r.threshold)}%`
                                : r.condition === 'rank_extreme'
                                ? 'Matchup Ekstrem (#1-#2 vs #7-#8)'
                                : r.condition === 'price_above'
                                ? `Harga >= ${r.threshold}`
                                : `Harga <= ${r.threshold}`}
                            </span>
                            {r.triggered && (
                              <div className="tg-rule-hit">Terpicu pukul {r.triggeredAt}</div>
                            )}
                          </div>
                          <div className="tg-rule-actions">
                            {r.triggered ? (
                              <button type="button" onClick={() => handleResetAlert(r.id)}>
                                Ulangi
                              </button>
                            ) : (
                              <button type="button" onClick={() => handleToggleAlertActive(r.id)}>
                                {r.active ? 'Jeda' : 'Aktifkan'}
                              </button>
                            )}
                            <button type="button" className="danger" onClick={() => handleDeleteAlert(r.id)}>
                              Hapus
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {isOwnerAdmin && telegramTab === 'worker247' && (
                <div className="tg-section-card">
                  <div className="tg-section-head">
                    <strong>Scanner Otomatis 24/7 Anti-Sleep (Cloudflare Cron)</strong>
                    <span className="tg-masked-pill mono">
                      {tgWorkerStatus?.checked
                        ? tgWorkerStatus.supports247
                          ? `Siap 24/7 (v${tgWorkerStatus.version})`
                          : `Perlu Update (v${tgWorkerStatus.version})`
                        : 'Belum Dicek'}
                    </span>
                  </div>
                  <p className="tg-help-text">
                    Agar Auto-Alert tetap berjalan <strong>otomatis 24/7 tanpa sleep</strong> meski browser ditutup atau server Cloud Run idle, jalankan scanner langsung di <strong>Cloudflare Worker Cron Trigger</strong> Anda.
                  </p>

                  <div className="tg-input-grid">
                    <div className="tg-field">
                      <label htmlFor="tgWorkerUrlInput">Cloudflare Worker URL</label>
                      <input
                        id="tgWorkerUrlInput"
                        type="text"
                        value={tgWorkerUrl}
                        onChange={e => setTgWorkerUrl(e.target.value)}
                        placeholder="https://biarmarket.danwil028.workers.dev"
                      />
                    </div>
                    <div className="tg-field">
                      <label htmlFor="tgWorkerKeyInput">Worker Secret Key (FLOW_API_KEY)</label>
                      <input
                        id="tgWorkerKeyInput"
                        type="password"
                        value={tgWorkerApiKey}
                        onChange={e => setTgWorkerApiKey(e.target.value)}
                        placeholder="Secret key Worker Anda"
                      />
                    </div>
                  </div>

                  <div className="tg-btn-row" style={{ flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="tg-btn-secondary"
                      onClick={handleCopyWorkerScript247}
                      disabled={isCopyingWorkerScript}
                    >
                      {isCopyingWorkerScript ? 'Menyalin...' : '1. Copy Script Worker v3.6.0'}
                    </button>
                    <button
                      type="button"
                      className="tg-btn-primary"
                      onClick={handleSyncToWorker247}
                      disabled={isSyncingWorker247}
                    >
                      {isSyncingWorker247 ? 'Menyinkronkan...' : '2. Sync Aturan ke Worker'}
                    </button>
                    <button
                      type="button"
                      className="tg-btn-secondary"
                      onClick={handleWorkerScanNow}
                      disabled={isScanningTgNow}
                    >
                      {isScanningTgNow ? 'Memindai...' : '3. Test Scan dari Worker'}
                    </button>
                    <button
                      type="button"
                      className="tg-btn-secondary"
                      onClick={handleCheckWorker247}
                      disabled={isCheckingWorker247}
                    >
                      {isCheckingWorker247 ? 'Mengecek...' : 'Cek Status Worker'}
                    </button>
                  </div>

                  <div className="tg-holiday-notice partial" style={{ marginTop: '6px' }}>
                    <strong>Panduan Aktivasi 1x — Aman &amp; 100% Tanpa Sleep:</strong>
                    <span>
                      1. Klik <strong>1. Copy Script Worker v3.6.0</strong> di atas.<br />
                      2. Buka Dashboard Cloudflare Workers Anda → pilih Worker → <strong>Edit Code</strong> → paste semua isi script → klik <strong>Deploy</strong>.<br />
                      3. Di tab <strong>Settings → Variables and Secrets</strong>, simpan <code>FLOW_API_KEY</code>, <code>TG_BOT_TOKEN</code>, <code>TG_CHAT_ID</code> (sebagai Secret), dan <code>ALLOWED_ORIGIN</code> (URL aplikasi Anda).<br />
                      4. Masuk ke tab <strong>Settings → Triggers → Cron Triggers → Add</strong>, masukkan <code>* * * * *</code> atau <code>*/5 * * * *</code>.<br />
                      5. Isi <strong>Worker Secret Key FLOW_API_KEY</strong> (sementara di sesi ini, tidak disimpan di browser) lalu klik <strong>2. Sync Aturan ke Worker</strong>.
                    </span>
                  </div>

                  {tgWorkerStatus?.logs && tgWorkerStatus.logs.length > 0 && (
                    <div className="tg-logs-list" style={{ marginTop: '8px' }}>
                      {tgWorkerStatus.logs.slice(0, 6).map(log => (
                        <div key={log.id} className={`tg-log-row ${log.ok ? 'ok' : 'err'}`}>
                          <div className="tg-log-top">
                            <strong>{log.pair} · {log.direction} (Worker 24/7)</strong>
                            <span className="mono small muted">{log.timeWib}</span>
                          </div>
                          <div className="small">{log.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isOwnerAdmin && telegramTab === 'logs' && (
                <div className="tg-section-card">
                  <div className="tg-section-head">
                    <strong>Riwayat Sinyal Alert Terkirim ke Telegram</strong>
                    <button type="button" className="tg-mini-btn" onClick={refreshTelegramLogs}>
                      Refresh
                    </button>
                  </div>
                  {tgAlertLogs.length === 0 ? (
                    <div className="tg-empty">
                      Belum ada alert yang terkirim pada sesi server ini. Gunakan tombol "Scan &amp; Kirim Sinyal Sekarang" pada tab Koneksi &amp; Auto-Alert untuk menguji.
                    </div>
                  ) : (
                    <div className="tg-logs-list">
                      {tgAlertLogs.map(log => (
                        <div key={log.id} className={`tg-log-row ${log.ok ? 'ok' : 'err'}`}>
                          <div className="tg-log-top">
                            <strong>
                              {log.pair} · {log.direction}
                            </strong>
                            <span className="mono small muted">{log.timeWib}</span>
                          </div>
                          <div className="small">{log.detail}</div>
                          {!log.ok && log.error && (
                            <div className="small" style={{ color: 'var(--red)', marginTop: '2px' }}>
                              Error: {log.error}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* --- PANDUAN CEPAT MODAL --- */}
      {showQuickGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Panduan Cara Pakai Tools"
          onClick={() => setShowQuickGuide(false)}
        >
          <div className="bento-card max-w-lg w-full p-6 space-y-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-slate-800">
              <div>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Panduan Singkat
                </span>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  Cara Membaca Sinyal dalam 3 Langkah
                </h3>
              </div>
              <button
                type="button"
                aria-label="Tutup panduan"
                onClick={() => setShowQuickGuide(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <div className="pb-3.5">
                <strong className="text-slate-900 dark:text-white block mb-1">
                  1. Spektrum Kekuatan · Peringkat 1 vs 8
                </strong>
                Pasangkan mata uang terkuat <strong className="text-emerald-600 dark:text-emerald-400">peringkat 1</strong> melawan terlemah{' '}
                <strong className="text-rose-600 dark:text-rose-400">peringkat 8</strong> sebagai arah tren utama. Misalnya jika USD terkuat dan JPY terlemah, fokus cari peluang <strong>BUY USD/JPY</strong>.
              </div>
              <div className="py-3.5">
                <strong className="text-slate-900 dark:text-white block mb-1">
                  2. Peluang Teratas &amp; Volume
                </strong>
                Perhatikan linimasa <strong>Awal Mulai → Pantulan Lanjut</strong> pada 3 kartu teratas. Utamakan status{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">Valid Berjalan</strong> dengan volume normal atau ramai minimal 0,90x.
              </div>
              <div className="pt-3.5">
                <strong className="text-slate-900 dark:text-white block mb-1">
                  3. Grafik Detail &amp; Batas Batal
                </strong>
                Bandingkan jarak kekuatan indikator dan <strong>Harga Wajar / VWAP</strong> di panel kiri dengan pergerakan candlestick di <strong>TradingView</strong> sebelum masuk posisi.
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowQuickGuide(false)}
                className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold transition-colors"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}