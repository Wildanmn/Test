import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSortedScores,
  findPairOpportunities,
  parseCurrencyStrengthData,
} from '../src/services/currencyStrengthEngine.ts';
import { evaluateFlowValidationRules } from '../src/services/flowMonitorEngine.ts';
import {
  canonicalPairName,
  formatSnapshot,
  ingestFlowWebhook,
  normalizeFlowItem,
} from '../server/services/flowMonitorService.ts';
import { AppError } from '../server/utils/errors.ts';
import type { FlowItem } from '../src/types/forex.ts';

describe('Currency Strength Bias Engine', () => {
  it('parses currency strength JSON into bounded 0.50..9.80 scores and sorted ranks', () => {
    const now = Date.now();
    const raw = [
      { key: 'USD', values: [[now - 60000, 14], [now, 21]] },
      { key: 'EUR', values: [[now - 60000, -10.5], [now, -14]] },
      { key: 'JPY', values: [[now - 60000, 0], [now, 0]] },
      { key: 'GBP', values: [[now - 60000, 3.5], [now, 7]] },
    ];

    const parsed = parseCurrencyStrengthData(raw);
    assert.equal(parsed.currentScores.USD, 8);
    assert.equal(parsed.currentScores.EUR, 3);
    assert.equal(parsed.currentScores.JPY, 5);
    assert.equal(parsed.currentScores.GBP, 6);
    assert.equal(parsed.history.length, 2);

    const ranked = calculateSortedScores(parsed.currentScores);
    assert.equal(ranked[0].currency, 'USD');
    assert.equal(ranked[0].rank, 1);
    assert.equal(ranked[ranked.length - 1].currency, 'EUR');

    const opps = findPairOpportunities(parsed.currentScores);
    const eurusd = opps.find(o => o.pair === 'EURUSD');
    assert.ok(eurusd);
    assert.equal(eurusd.direction, 'SHORT');
    assert.equal(eurusd.signalStrength, 'STRONG');
    assert.equal(eurusd.strengthGap, 5);
  });
});

describe('Flow Monitor Validation Rules (4 Pillars)', () => {
  const sampleValidLongs: FlowItem[] = [
    { p: 'XAUUSD', pair: 'GOLD', pct: 0.42, price: 3025, dir: 'LONG' },
    { p: 'XAGUSD', pair: 'SILVER', pct: 0.35, price: 34.2, dir: 'LONG' },
    { p: 'COPPER', pair: 'COPPER', pct: 0.21, price: 4.5, dir: 'LONG' },
    { p: 'USOIL', pair: 'USOIL', pct: 0.18, price: 72.1, dir: 'LONG' },
    { p: 'UKOIL', pair: 'UKOIL', pct: -0.05, price: 76.4, dir: 'SHORT' },
  ];

  it('approves STRONG_VALID inside X:05..X:30 with >=4 aligned & >=0.10% momentum', () => {
    const validMinute = new Date('2026-04-06T14:15:00Z');
    const state = evaluateFlowValidationRules(sampleValidLongs, validMinute);
    assert.equal(state.timeStatus, 'VALID');
    assert.equal(state.timeWindowValid, true);
    assert.equal(state.confluenceValid, true);
    assert.equal(state.thresholdValid, true);
    assert.equal(state.dominantDirection, 'LONG');
    assert.equal(state.overallSignal, 'STRONG_VALID');
  });

  it('rejects entries before X:05 as INITIALIZING and after X:30 as LATE_ENTRY', () => {
    const initTime = new Date('2026-04-06T14:02:00Z');
    const lateTime = new Date('2026-04-06T14:42:00Z');

    const initState = evaluateFlowValidationRules(sampleValidLongs, initTime);
    assert.equal(initState.timeStatus, 'INITIALIZING');
    assert.equal(initState.overallSignal, 'FILTERED_OUT');

    const lateState = evaluateFlowValidationRules(sampleValidsWithStrongPct(sampleValidLongs), lateTime);
    assert.equal(lateState.timeStatus, 'LATE_ENTRY');
    assert.equal(lateState.overallSignal, 'FILTERED_OUT');
  });
});

function sampleValidsWithStrongPct(list: FlowItem[]): FlowItem[] {
  return list.map(item => ({ ...item }));
}

describe('Server Flow Webhook Ingestion & Normalization', () => {
  it('maps TradingView symbol aliases to canonical ArahMarket names', () => {
    assert.equal(canonicalPairName('OANDA:XAUUSD', 'metals'), 'GOLD');
    assert.equal(canonicalPairName('TVC:SPX', 'inst'), 'US500');
    assert.equal(canonicalPairName('BINANCE:BTCUSDT', 'crypto'), 'BTC');
  });

  it('normalizes flow items and assigns fallback direction from ROC pct', () => {
    const item = normalizeFlowItem({ symbol: 'OANDA:XAUUSD', price: 3025.4, chg: 0.256 }, 'metals');
    assert.ok(item);
    assert.equal(item.pair, 'GOLD');
    assert.equal(item.p, 'XAUUSD');
    assert.equal(item.pct, 0.26);
    assert.equal(item.dir, 'LONG');

    assert.equal(normalizeFlowItem({ symbol: 'UNKNOWN', chg: 1.0 }, 'metals'), null);
  });

  it('ingests webhook payloads and rejects malformed webhook bodies', () => {
    assert.throws(() => ingestFlowWebhook({ foo: 'bar' }), (err: unknown) => {
      return err instanceof AppError && err.code === 'VALIDATION_ERROR' && err.statusCode === 400;
    });

    const ts = Date.now();
    const res = ingestFlowWebhook({
      t: ts,
      tf: '15',
      metals: [
        { pair: 'XAUUSD', pct: 0.22, price: 3010 },
        { pair: 'XAGUSD', pct: 0.31, price: 34.2 },
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.counts.metals, 2);

    const emptySnap = formatSnapshot({});
    assert.equal(emptySnap.status, 'waiting_data');
    assert.equal(emptySnap.complete, false);
  });
});
