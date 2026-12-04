import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMarketProvenance,
  evaluateForexMarketStatus,
  getGoodFridayDateStr,
  getWibSessionInfo,
  validateCurrencyStrengthPayload,
} from '../server/services/marketDataService.ts';

describe('Market Data Provenance & Schema Verification', () => {
  it('validates healthy 8-currency strength series and flags missing currencies or frozen ticks', () => {
    const now = Date.now();
    const ccys = ['USD', 'EUR', 'JPY', 'GBP', 'AUD', 'CHF', 'CAD', 'NZD'];
    const healthyPayload = ccys.map(key => ({ key, values: [[now - 60000, 1.5], [now, 2.0]] }));

    const okCheck = validateCurrencyStrengthPayload(healthyPayload);
    assert.equal(okCheck.valid, true);
    assert.equal(okCheck.series.length, 8);
    assert.deepEqual(okCheck.flags, []);

    const partialPayload = ccys.slice(0, 5).map(key => ({ key, values: [[now, 1.0]] }));
    const failCheck = validateCurrencyStrengthPayload(partialPayload);
    assert.equal(failCheck.valid, false);
    assert.ok(failCheck.flags.some(f => f.startsWith('MISSING_CURRENCIES:')));

    const frozenPayload = ccys.map(key => ({
      key,
      values: [[now - 3 * 3600 * 1000, 1.2]],
    }));
    const frozenCheck = validateCurrencyStrengthPayload(frozenPayload);
    assert.ok(frozenCheck.flags.includes('UPSTREAM_TICK_FROZEN'));
  });

  it('builds verified, stale, partial, and unverified provenance metadata accurately', () => {
    const now = Date.now();
    const fresh = buildMarketProvenance({
      source: 'currency-strength.com',
      upstreamSources: ['currency-strength.com'],
      fetchedAtMs: now - 10_000,
      maxFreshAgeSec: 120,
      schemaValid: true,
      crossCheckedCount: 8,
    });
    assert.equal(fresh.verificationStatus, 'verified');
    assert.equal(fresh.isStale, false);

    const stale = buildMarketProvenance({
      source: 'currency-strength.com (fallback)',
      upstreamSources: ['currency-strength.com'],
      fetchedAtMs: now - 300_000,
      maxFreshAgeSec: 120,
      schemaValid: true,
      crossCheckedCount: 8,
      isFallback: true,
    });
    assert.equal(stale.verificationStatus, 'stale');
    assert.equal(stale.isStale, true);
    assert.ok(stale.anomalyFlags.includes('STALE_DATA'));

    const unverified = buildMarketProvenance({
      source: 'unknown',
      upstreamSources: ['unknown'],
      fetchedAtMs: now,
      maxFreshAgeSec: 120,
      schemaValid: false,
      crossCheckedCount: 0,
    });
    assert.equal(unverified.verificationStatus, 'unverified');
    assert.ok(unverified.anomalyFlags.includes('SCHEMA_MISMATCH'));
  });
});

describe('Forex Market Status & Holiday Detection', () => {
  it('computes accurate Good Friday dates', () => {
    assert.equal(getGoodFridayDateStr(2025), '2025-04-18');
    assert.equal(getGoodFridayDateStr(2026), '2026-04-03');
  });

  it('classifies weekend closure vs open weekday vs bank holidays', () => {
    // Saturday 2026-04-04 12:00 UTC (Weekend)
    const sat = Date.UTC(2026, 3, 4, 12, 0, 0);
    const satStatus = evaluateForexMarketStatus({ nowMs: sat });
    assert.equal(satStatus.isClosed, true);
    assert.equal(satStatus.holidayType, 'weekend');

    // Good Friday 2026-04-03 14:00 UTC (10:00 NY)
    const goodFri = Date.UTC(2026, 3, 3, 14, 0, 0);
    const gfStatus = evaluateForexMarketStatus({ nowMs: goodFri });
    assert.equal(gfStatus.isClosed, true);
    assert.equal(gfStatus.holidayType, 'global_holiday');

    // Normal Tuesday 2026-04-07 14:00 UTC (10:00 NY) with fresh feed
    const tuesday = Date.UTC(2026, 3, 7, 14, 0, 0);
    const openStatus = evaluateForexMarketStatus({
      nowMs: tuesday,
      csSeries: [{ key: 'USD', values: [[tuesday - 60_000, 1.0]] }],
    });
    assert.equal(openStatus.isOpen, true);
    assert.equal(openStatus.holidayType, 'open');

    // Major Bank Holiday (USD + EUR closed)
    const majorHoliday = evaluateForexMarketStatus({
      nowMs: tuesday,
      holidays: [
        { title: 'US Holiday', country: 'USD', date: '2026-04-07', dateNy: '2026-04-07', dateWib: '2026-04-07' },
        { title: 'EU Holiday', country: 'EUR', date: '2026-04-07', dateNy: '2026-04-07', dateWib: '2026-04-07' },
      ],
    });
    assert.equal(majorHoliday.isClosed, true);
    assert.equal(majorHoliday.holidayType, 'bank_holiday_major');

    // Single-currency Bank Holiday stays open with partial exclusion
    const partialHoliday = evaluateForexMarketStatus({
      nowMs: tuesday,
      holidays: [
        { title: 'Japan Bank Holiday', country: 'JPY', date: '2026-04-07', dateNy: '2026-04-07', dateWib: '2026-04-07' },
      ],
    });
    assert.equal(partialHoliday.isOpen, true);
    assert.equal(partialHoliday.holidayType, 'partial_bank_holiday');
    assert.deepEqual(partialHoliday.holidayCurrencies, ['JPY']);

    // Frozen feed >= 120m triggers feed_frozen closure
    const frozenStatus = evaluateForexMarketStatus({
      nowMs: tuesday,
      csSeries: [{ key: 'USD', values: [[tuesday - 150 * 60_000, 1.0]] }],
    });
    assert.equal(frozenStatus.isClosed, true);
    assert.equal(frozenStatus.holidayType, 'feed_frozen');
  });

  it('reports WIB session liquidity windows', () => {
    // 20:00 WIB = 13:00 UTC -> London-NY Overlap
    const overlapUtc = Date.UTC(2026, 3, 7, 13, 0, 0);
    const info = getWibSessionInfo(overlapUtc);
    assert.equal(info.isLiquid, true);
    assert.ok(info.label.includes('Overlap'));
  });
});
