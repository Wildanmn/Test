// Data Contracts for ArahMarket News & Economic Calendar Module
// Strictly adheres to data contract specification

export type EventType =
  | 'data_release'
  | 'speech'
  | 'policy_decision'
  | 'auction'
  | 'minutes'
  | 'other';

export type ImpactLevel = 'high' | 'med' | 'low';

export type VerificationStatus = 'verified' | 'early_report' | 'unconfirmed' | 'retracted';
export type ContentStatus = 'scheduled' | 'in_progress' | 'content_pending' | 'partial' | 'available' | 'released';
export type AnalysisStatus = 'available' | 'pending' | 'insufficient_data';
export type Tone = 'hawkish' | 'dovish' | 'mixed' | 'neutral' | 'unassessed';
export type Direction = 'bullish' | 'bearish' | 'mixed' | 'uncertain';

export interface NumericalResult {
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  previous_original: number | null;
  unit: string; // e.g. "%", "K", "M", "B", "pts", ""
  period?: string; // e.g. "m/m", "y/y", "weekly"
  surprise: number | null; // e.g. +0.1
  surprise_unit?: string; // e.g. "pp", "K", "%"
  raw_actual?: string | null;
  raw_forecast?: string | null;
  raw_previous?: string | null;
}

export interface StatementData {
  speaker: string;
  role: string;
  summary: string;
  key_points: string[];
  tone: Tone;
  coverage: 'partial' | 'full' | 'unknown';
  evidence_refs?: string[];
}

export interface NewsFact {
  category: string;
  facts: string;
  summary: string;
  related_event_id?: string;
  observed_move?: string;
  is_breaking?: boolean;
}

export interface AssetImpact {
  asset_id: string; // From the 15 configured assets: EUR/USD, USD/JPY, GBP/USD, AUD/USD, USD/CAD, USD/CHF, NZD/USD, EUR/JPY, GBP/JPY, US500, NAS100, US30, GOLD, USOIL, BTC
  direction: Direction;
  rationale: string;
  evidence_refs?: string[];
  horizon?: 'IMMEDIATE' | 'SHORT' | 'SESSION' | 'MULTI_DAY';
  observed_move?: string;
}

export interface ArahMarketEvent {
  id: string;
  event_type: EventType;
  title: string;
  country: string; // Country / Currency code (e.g. USD, EUR, IDR)
  scheduled_at: string; // ISO UTC
  occurred_at?: string; // ISO UTC
  published_at?: string; // ISO UTC
  received_at?: string; // ISO UTC
  updated_at?: string; // ISO UTC

  // WIB presentation helpers
  time_wib: string; // e.g. "19:30 WIB"
  date_wib: string; // e.g. "08 Okt 2026"
  day_type?: 'today' | 'tomorrow' | 'week';

  impact_level: ImpactLevel;
  impact_label: string; // e.g. "Dampak tinggi"
  status_label: string; // e.g. "Hasil tersedia", "Menunggu hasil", "Isi parsial", "Terjadwal"

  verification_status: VerificationStatus;
  content_status: ContentStatus;
  analysis_status: AnalysisStatus;

  // Type-specific payloads
  numerical_result?: NumericalResult;
  statement?: StatementData;
  news?: NewsFact;

  // Impacted assets (max 3 on card, detailed in modal)
  impacts: AssetImpact[];

  // Factual one-liner description directly below numbers
  factual_sentence?: string;
  // Summary for card & modal
  summary_text?: string;

  // Internal audit only (never rendered in public UI)
  source_internal?: string;
  raw_text_internal?: string;
}

export interface NewsCardItem {
  id: string;
  category: string;
  title: string;
  time_wib: string;
  date_wib: string;
  published_at: string;
  facts: string;
  verification_status: VerificationStatus;
  verification_label: string; // "Laporan awal", "Belum terkonfirmasi", "Terverifikasi"
  is_breaking: boolean;
  impacts: AssetImpact[];
  summary: string;
  source_internal?: string;
}
