import type {
  ArahMarketEvent,
  NewsCardItem,
  EventType,
  NumericalResult,
  AssetImpact,
  StatementData
} from '../types/arahNews';

// Parser helper for numerical values and units
export function parseEconomicNumber(raw: string | null | undefined): { val: number | null; unit: string; period: string } {
  if (!raw || raw.trim() === '—' || raw.trim() === '-' || raw.trim().toLowerCase() === 'null') {
    return { val: null, unit: '', period: '' };
  }
  const str = raw.trim();
  let period = '';
  if (/m\/m/i.test(str)) period = 'm/m';
  else if (/y\/y/i.test(str)) period = 'y/y';
  else if (/q\/q/i.test(str)) period = 'q/q';

  let unit = '';
  if (str.includes('%')) unit = '%';
  else if (/K\b/i.test(str)) unit = 'K';
  else if (/M\b/i.test(str)) unit = 'M';
  else if (/B\b/i.test(str)) unit = 'B';
  else if (/pts\b/i.test(str)) unit = 'pts';

  // extract pure number including signs and decimals
  const match = str.match(/[-+]?[0-9]*\.?[0-9]+/);
  if (!match) return { val: null, unit, period };

  const parsed = parseFloat(match[0]);
  if (isNaN(parsed)) return { val: null, unit, period };

  return { val: parsed, unit, period };
}

// Format numerical display: strictly shows real numbers, null -> '—'
export function formatNumValue(val: number | null, unit: string = ''): string {
  if (val === null || val === undefined) return '—';
  // If unit is %, show with comma/dot
  const strVal = String(val).replace('.', ',');
  return `${strVal}${unit}`;
}

// Compute mathematically sound Surprise = Actual - Forecast
// e.g. 0.3% vs 0.2% -> +0,1 pp (percentage points)
export function computeSurprise(
  act: number | null,
  fct: number | null,
  unit: string
): { surprise: number | null; surpriseStr: string; label: string } {
  if (act === null || fct === null) {
    return { surprise: null, surpriseStr: '—', label: '' };
  }

  const diff = Math.round((act - fct) * 1000) / 1000;
  const sign = diff > 0 ? '+' : '';
  const diffStr = `${sign}${String(diff).replace('.', ',')}`;

  let surpriseUnit = unit;
  if (unit === '%') surpriseUnit = 'pp'; // percentage points

  const display = `${diffStr} ${surpriseUnit}`.trim();
  const label = diff > 0 ? 'di atas perkiraan' : diff < 0 ? 'di bawah perkiraan' : 'sesuai perkiraan';

  return { surprise: diff, surpriseStr: display, label };
}

// Determine Event Type systematically
export function detectEventType(title: string): EventType {
  const t = title.toLowerCase();
  if (/speaks|speech|remarks|testifies|press conference/i.test(t)) return 'speech';
  if (/minutes|notulen/i.test(t)) return 'minutes';
  if (/rate decision|interest rate|cash rate|fomc statement/i.test(t)) return 'policy_decision';
  if (/bond auction|auction/i.test(t)) return 'auction';
  if (/pmi|cpi|ppi|claims|payroll|gdp|retail sales|trade balance|orders|confidence|inflation|employment/i.test(t)) {
    return 'data_release';
  }
  return 'data_release';
}

// Format Date / Time to WIB
export function toWibTime(dateStr: string): { timeWib: string; dateWib: string } {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return { timeWib: '—', dateWib: '—' };
    const timeWib = d.toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }) + ' WIB';
    const dateWib = d.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
    });
    return { timeWib, dateWib };
  } catch {
    return { timeWib: '—', dateWib: '—' };
  }
}
