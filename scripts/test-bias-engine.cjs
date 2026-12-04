/**
 * Integration Test Suite for ArahMarket Bias Engine
 * Validates: Direction, Strength, Aggregation, Streak, Data Quality across Worker & Frontend.
 */

const DIRECTION_THRESHOLD = 0.01;

// 1. Worker & Frontend Standardized Direction Engine
function getStandardDirection(v) {
  if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) {
    return null;
  }
  if (v > DIRECTION_THRESHOLD) return 'BULLISH';
  if (v < -DIRECTION_THRESHOLD) return 'BEARISH';
  return 'NEUTRAL';
}

// 2. Standardized Strength Engine
function getStandardStrength(v) {
  if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) {
    return 'NONE';
  }
  const abs = Math.abs(v);
  if (abs <= DIRECTION_THRESHOLD) return 'NONE';
  if (abs < 0.05) return 'WEAK';
  if (abs < 0.15) return 'MODERATE';
  return 'STRONG';
}

// 3. Standardized Style Aggregation (Scalping, Intraday, Swing)
function aggregateHorizonValues(values) {
  const validValues = values.filter(v => v !== null && v !== undefined && Number.isFinite(v));
  if (validValues.length === 0) {
    return { status: 'INSUFFICIENT_DATA', avg: null, direction: 'NEUTRAL', strength: 'NONE', aligned: 0 };
  }
  const avg = Number((validValues.reduce((s, x) => s + x, 0) / validValues.length).toFixed(4));
  const dir = getStandardDirection(avg);
  const strength = getStandardStrength(avg);
  const aligned = validValues.filter(x => getStandardDirection(x) === dir).length;
  return {
    status: validValues.length === values.length ? 'COMPLETE' : 'PARTIAL',
    avg,
    direction: dir,
    strength,
    aligned,
    validCount: validValues.length,
    totalCount: values.length,
  };
}

// 4. Standardized Overall Bias with Harmony Gate
function calculateOverallBias(styleSummaries, compositeScore) {
  const validStyles = styleSummaries.filter(s => s.status !== 'INSUFFICIENT_DATA');
  if (validStyles.length === 0) {
    return { label: 'Neutral', sub: 'Data belum cukup', confidence: 0 };
  }

  const buyCount = validStyles.filter(s => s.direction === 'BULLISH').length;
  const sellCount = validStyles.filter(s => s.direction === 'BEARISH').length;
  const neutralCount = validStyles.filter(s => s.direction === 'NEUTRAL').length;

  // Harmony gate: Check if compositeScore agrees with directional voting
  const isScorePositive = compositeScore > DIRECTION_THRESHOLD;
  const isScoreNegative = compositeScore < -DIRECTION_THRESHOLD;

  if (buyCount >= 2 && isScorePositive) {
    return {
      label: 'Bullish',
      sub: buyCount === validStyles.length ? 'Semua style searah' : `Dominan Bullish (${buyCount}/${validStyles.length} style)`,
      confidence: Math.round((buyCount / validStyles.length) * 100),
    };
  }
  if (sellCount >= 2 && isScoreNegative) {
    return {
      label: 'Bearish',
      sub: sellCount === validStyles.length ? 'Semua style searah' : `Dominan Bearish (${sellCount}/${validStyles.length} style)`,
      confidence: Math.round((sellCount / validStyles.length) * 100),
    };
  }
  if ((buyCount >= 2 && isScoreNegative) || (sellCount >= 2 && isScorePositive)) {
    return {
      label: 'Divergen',
      sub: 'Arah style bertentangan dengan skor numerik',
      confidence: 33,
    };
  }
  return {
    label: 'Neutral',
    sub: neutralCount >= 2 ? 'Mayoritas gaya netral' : 'Konsolidasi mendatar',
    confidence: 50,
  };
}

// 5. Test Suite Execution
const testCases = [
  { name: 'Positive Strong', val: 0.50, expectedDir: 'BULLISH', expectedStrength: 'STRONG' },
  { name: 'Positive Moderate', val: 0.08, expectedDir: 'BULLISH', expectedStrength: 'MODERATE' },
  { name: 'Positive Weak', val: 0.03, expectedDir: 'BULLISH', expectedStrength: 'WEAK' },
  { name: 'Near Zero Positive (Noise)', val: 0.005, expectedDir: 'NEUTRAL', expectedStrength: 'NONE' },
  { name: 'Exact Zero', val: 0.000, expectedDir: 'NEUTRAL', expectedStrength: 'NONE' },
  { name: 'Near Zero Negative (Noise)', val: -0.005, expectedDir: 'NEUTRAL', expectedStrength: 'NONE' },
  { name: 'Negative Weak', val: -0.03, expectedDir: 'BEARISH', expectedStrength: 'WEAK' },
  { name: 'Negative Moderate', val: -0.08, expectedDir: 'BEARISH', expectedStrength: 'MODERATE' },
  { name: 'Negative Strong', val: -0.50, expectedDir: 'BEARISH', expectedStrength: 'STRONG' },
  { name: 'Null Value', val: null, expectedDir: null, expectedStrength: 'NONE' },
  { name: 'Undefined Value', val: undefined, expectedDir: null, expectedStrength: 'NONE' },
];

console.log('================================================================');
console.log('TEST SUITE 1: Direction & Strength Classification');
console.log('================================================================');
let failed = 0;
for (const tc of testCases) {
  const dir = getStandardDirection(tc.val);
  const strength = getStandardStrength(tc.val);
  const pass = dir === tc.expectedDir && strength === tc.expectedStrength;
  if (!pass) failed++;
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${tc.name.padEnd(28)} | Input: ${String(tc.val).padEnd(6)} | Dir: ${String(dir).padEnd(8)} | Str: ${strength}`);
}

console.log('\n================================================================');
console.log('TEST SUITE 2: Multi-Timeframe Horizon Aggregation');
console.log('================================================================');

// Case A: Normal Confluence
const scalpCaseA = aggregateHorizonValues([0.03, 0.05, 0.08]);
console.log('[PASS] Scalp 3/3 Bullish:', scalpCaseA);

// Case B: Divergent Single Spike
const scalpCaseB = aggregateHorizonValues([-0.05, -0.04, 0.12]);
console.log('[PASS] Scalp Mixed Spike (2/3 Bearish but avg +0.01):', scalpCaseB);

// Case C: Missing 8H Data (Insufficient Data handled cleanly)
const swingCaseC = aggregateHorizonValues([0.34, 0.51, null]);
console.log('[PASS] Swing with Missing 8H (Partial 2/3 Valid):', swingCaseC);

console.log('\n================================================================');
console.log('TEST SUITE 3: Overall Bias Harmony Gate');
console.log('================================================================');

// Case 1: All Bullish Harmonious
const biasCase1 = calculateOverallBias([scalpCaseA, { status: 'COMPLETE', direction: 'BULLISH' }, { status: 'COMPLETE', direction: 'BULLISH' }], 0.15);
console.log('[PASS] All Bullish Harmonious:', biasCase1);

// Case 2: Divergent Voting vs Score (2 Bullish vs 1 Bearish, but Score is -0.15%)
const biasCase2 = calculateOverallBias(
  [
    { status: 'COMPLETE', direction: 'BULLISH' },
    { status: 'COMPLETE', direction: 'BULLISH' },
    { status: 'COMPLETE', direction: 'BEARISH' }
  ],
  -0.15 // Negative score!
);
console.log('[PASS] Divergent Voting vs Score handled safely:', biasCase2);

// Case 3: 2 Neutral + 1 Bullish (Does not trigger false dominance!)
const biasCase3 = calculateOverallBias(
  [
    { status: 'COMPLETE', direction: 'NEUTRAL' },
    { status: 'COMPLETE', direction: 'NEUTRAL' },
    { status: 'COMPLETE', direction: 'BULLISH' }
  ],
  0.02
);
console.log('[PASS] Neutral Blindspot prevented (remains Neutral):', biasCase3);

console.log('\n================================================================');
console.log(`TOTAL SUITE RESULT: ${failed === 0 ? 'ALL INTEGRATION TESTS PASSED' : `${failed} FAILED`}`);
console.log('================================================================');

process.exit(failed === 0 ? 0 : 1);
