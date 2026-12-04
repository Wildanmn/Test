export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'SSRF_BLOCKED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface ApiErrorDetail {
  code: ApiErrorCode;
  message: string;
  details?: unknown;
  requestId: string;
}

export interface ApiErrorEnvelope {
  ok: false;
  error: ApiErrorDetail;
  timestamp: string;
}

export type VerificationStatus = 'verified' | 'partial' | 'degraded' | 'stale' | 'unverified';

export interface MarketProvenance {
  source: string;
  upstreamSources: string[];
  fetchedAt: string;
  ageSeconds: number;
  isStale: boolean;
  verificationStatus: VerificationStatus;
  anomalyFlags: string[];
  schemaValid: boolean;
  crossCheckedCount: number;
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export type FlowCategoryKey = 'inst' | 'metals' | 'crypto';

export interface FlowCategoryState {
  latest: {
    cat: FlowCategoryKey;
    t: number;
    tf: string;
    receivedAt: number;
    data: NormalizedFlowItem[];
  } | null;
  history: Array<{
    cat: FlowCategoryKey;
    t: number;
    tf: string;
    receivedAt: number;
    data: NormalizedFlowItem[];
  }>;
}

export interface NormalizedFlowItem {
  pair: string;
  p: string;
  pct: number;
  price: number | null;
  dir: string;
  tf: Record<string, unknown> | null;
  c: number | null;
  o: number | null;
  h: number | null;
  l: number | null;
  v: number | null;
  ema20: number | null;
  src: string | null;
}

export interface ForexQuoteEntry {
  price: number;
  changePct: number;
  updatedAt: number;
}

export interface ForexVwapBar {
  t: number;
  price: number;
  vwap: number;
  rvol: number;
}

export interface ForexVwapMetrics {
  pair: string;
  spotPrice: number;
  vwap: number;
  vwapDiffPct: number;
  vwapBias: 'BUY' | 'SELL' | 'NEUTRAL';
  rvolNow: number;
  rvolPeak: number;
  vwaSlopePct: number;
  hasRealVolume: boolean;
  series: ForexVwapBar[];
}

export interface RealNewsArticle {
  id: string;
  title: string;
  summary: string;
  source: string;
  link: string;
  publishedAt: string;
  dateKeyWib: string;
  dateWib: string;
  timeWib: string;
  category: string;
  direction: 'bullish' | 'bearish' | 'neutral';
  targetCcy: string;
  rationale: string;
}

export interface TelegramAlertLog {
  id: string;
  timestamp: number;
  timeWib: string;
  pair: string;
  triggerType: string;
  direction: string;
  detail: string;
  ok: boolean;
  error?: string;
}

export interface TelegramAlertConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  triggerOnCross: boolean;
  triggerOnRetestExpand: boolean;
  triggerOnStrongVwap: boolean;
  triggerOnEarlyShift: boolean;
  requireAPlusQuality: boolean;
  onlyLiquidSessions: boolean;
  minRvol: number;
  cooldownMinutes: number;
  targetMode: 'top3' | 'all28' | 'custom';
  customPairs: string[];
}
