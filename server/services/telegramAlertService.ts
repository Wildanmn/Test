import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { ForexVwapMetrics, TelegramAlertConfig, TelegramAlertLog } from '../types.ts';
import { AppError } from '../utils/errors.ts';
import { assertSafeOutboundUrl, fetchWithCircuitAndRetry, safePinnedOutboundFetch } from '../utils/http.ts';
import { DEFAULT_WORKER_URL } from './flowMonitorService.ts';
import {
  ALL_28_FOREX_PAIRS,
  computeForexVwapData,
  fetchCurrencyStrengthSeries,
  getWibSessionInfo,
} from './marketDataService.ts';
import { getMarketStatusSummary } from './newsPipelineService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const TG_RUNTIME_DIR = path.join(PROJECT_ROOT, '.tg-runtime');

function resolveTgFilePath(filename: string, legacyTmpPath: string): string {
  try {
    if (!fs.existsSync(TG_RUNTIME_DIR)) {
      fs.mkdirSync(TG_RUNTIME_DIR, { recursive: true });
    }
    const target = path.join(TG_RUNTIME_DIR, filename);
    if (!fs.existsSync(target) && fs.existsSync(legacyTmpPath)) {
      fs.copyFileSync(legacyTmpPath, target);
    }
    return target;
  } catch {
    return legacyTmpPath;
  }
}

const TG_CONFIG_FILE = resolveTgFilePath('tg_config.json', '/tmp/arahmarket_tg_config.json');
const TG_LOGS_FILE = resolveTgFilePath('tg_logs.json', '/tmp/arahmarket_tg_logs.json');

const tgAlertConfig: TelegramAlertConfig = {
  enabled: false,
  botToken: '',
  chatId: '',
  triggerOnCross: true,
  triggerOnRetestExpand: true,
  triggerOnStrongVwap: true,
  triggerOnEarlyShift: false,
  requireAPlusQuality: true,
  onlyLiquidSessions: false,
  minRvol: 1.0,
  cooldownMinutes: 30,
  targetMode: 'top3',
  customPairs: [],
};

const tgCooldownMap = new Map<string, number>();
const tgAlertLogs: TelegramAlertLog[] = [];
let tgScannerTimer: ReturnType<typeof setInterval> | null = null;

function getNonSecretDiskConfig() {
  return {
    enabled: tgAlertConfig.enabled,
    triggerOnCross: tgAlertConfig.triggerOnCross,
    triggerOnRetestExpand: tgAlertConfig.triggerOnRetestExpand,
    triggerOnStrongVwap: tgAlertConfig.triggerOnStrongVwap,
    triggerOnEarlyShift: tgAlertConfig.triggerOnEarlyShift,
    requireAPlusQuality: tgAlertConfig.requireAPlusQuality,
    onlyLiquidSessions: tgAlertConfig.onlyLiquidSessions,
    minRvol: tgAlertConfig.minRvol,
    cooldownMinutes: tgAlertConfig.cooldownMinutes,
    targetMode: tgAlertConfig.targetMode,
    customPairs: tgAlertConfig.customPairs,
  };
}

function saveTgConfigToDisk(): void {
  try {
    if (!fs.existsSync(TG_RUNTIME_DIR)) {
      fs.mkdirSync(TG_RUNTIME_DIR, { recursive: true });
    }
    fs.writeFileSync(TG_CONFIG_FILE, JSON.stringify(getNonSecretDiskConfig(), null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // ignore disk write issues
  }
}

function saveTgLogsToDisk(): void {
  try {
    if (!fs.existsSync(TG_RUNTIME_DIR)) {
      fs.mkdirSync(TG_RUNTIME_DIR, { recursive: true });
    }
    fs.writeFileSync(TG_LOGS_FILE, JSON.stringify(tgAlertLogs.slice(0, 25), null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // ignore disk write issues
  }
}

function scrubLegacySecretsFromFile(filePath: string): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (raw && typeof raw === 'object' && ('botToken' in raw || 'chatId' in raw)) {
      delete raw.botToken;
      delete raw.chatId;
      fs.writeFileSync(filePath, JSON.stringify(raw, null, 2), { encoding: 'utf8', mode: 0o600 });
    }
  } catch {
    // ignore scrub issues
  }
}

export function loadTgConfigFromDisk(): void {
  try {
    if (fs.existsSync(TG_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TG_CONFIG_FILE, 'utf8'));
      const hadLegacySecrets = Boolean(parsed && typeof parsed === 'object' && ('botToken' in parsed || 'chatId' in parsed));
      if (typeof parsed.enabled === 'boolean') tgAlertConfig.enabled = parsed.enabled;
      if (typeof parsed.triggerOnCross === 'boolean') tgAlertConfig.triggerOnCross = parsed.triggerOnCross;
      if (typeof parsed.triggerOnRetestExpand === 'boolean') tgAlertConfig.triggerOnRetestExpand = parsed.triggerOnRetestExpand;
      if (typeof parsed.triggerOnStrongVwap === 'boolean') tgAlertConfig.triggerOnStrongVwap = parsed.triggerOnStrongVwap;
      if (typeof parsed.triggerOnEarlyShift === 'boolean') tgAlertConfig.triggerOnEarlyShift = parsed.triggerOnEarlyShift;
      if (typeof parsed.requireAPlusQuality === 'boolean') tgAlertConfig.requireAPlusQuality = parsed.requireAPlusQuality;
      if (typeof parsed.onlyLiquidSessions === 'boolean') tgAlertConfig.onlyLiquidSessions = parsed.onlyLiquidSessions;
      if (typeof parsed.minRvol === 'number' && Number.isFinite(parsed.minRvol)) tgAlertConfig.minRvol = parsed.minRvol;
      if (typeof parsed.cooldownMinutes === 'number' && Number.isFinite(parsed.cooldownMinutes)) {
        tgAlertConfig.cooldownMinutes = parsed.cooldownMinutes;
      }
      if (parsed.targetMode === 'top3' || parsed.targetMode === 'all28' || parsed.targetMode === 'custom') {
        tgAlertConfig.targetMode = parsed.targetMode;
      }
      if (Array.isArray(parsed.customPairs)) {
        tgAlertConfig.customPairs = parsed.customPairs;
      }
      if (hadLegacySecrets) {
        saveTgConfigToDisk();
      }
    }
    scrubLegacySecretsFromFile('/tmp/arahmarket_tg_config.json');
    if (fs.existsSync(TG_LOGS_FILE)) {
      const parsedLogs = JSON.parse(fs.readFileSync(TG_LOGS_FILE, 'utf8'));
      if (Array.isArray(parsedLogs)) {
        tgAlertLogs.splice(0, tgAlertLogs.length, ...parsedLogs.slice(0, 25));
      }
    }
  } catch {
    // ignore corrupt/missing file
  }
}

export function sanitizeTelegramLogText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\/bot[0-9]+:[A-Za-z0-9_-]+/gi, '/bot[REDACTED]')
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_TOKEN]');
}

function recordAlertLog(entry: Omit<TelegramAlertLog, 'id' | 'timestamp' | 'timeWib'>): void {
  const now = Date.now();
  const timeWib =
    new Date(now).toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }) + ' WIB';
  tgAlertLogs.unshift({
    id: `tga_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    timeWib,
    ...entry,
    detail: sanitizeTelegramLogText(entry.detail),
    ...(entry.error ? { error: sanitizeTelegramLogText(entry.error) } : {}),
  });
  if (tgAlertLogs.length > 25) tgAlertLogs.length = 25;
  saveTgLogsToDisk();
}

function getEffectiveTgCreds(overrideToken?: string, overrideChatId?: string) {
  const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const envChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  const botToken = (overrideToken || envToken || tgAlertConfig.botToken).trim();
  const chatId = (overrideChatId || envChatId || tgAlertConfig.chatId).trim();
  return { botToken, chatId };
}

export function maskToken(str: string): string {
  if (!str || str.length < 10) return '••••••••';
  return `${str.slice(0, 4)}••••••••${str.slice(-4)}`;
}

function escMd(raw: unknown): string {
  return String(raw ?? '').replace(/([_*`\[])/g, '\\$1');
}

function cleanTgCopy(raw: unknown): string {
  return String(raw ?? '')
    .replace(/#(\d+)/g, 'Peringkat $1')
    .replace(/[()]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function sendTelegramMarkdown(text: string, overrideToken?: string, overrideChatId?: string) {
  const { botToken, chatId } = getEffectiveTgCreds(overrideToken, overrideChatId);
  if (!botToken || !chatId) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Kredensial Telegram belum tersedia. Konfigurasi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di environment server.'
    );
  }
  const telegramUrl = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
  const tgRes = await fetchWithCircuitAndRetry(
    telegramUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      }),
    },
    { timeoutMs: 7000, retries: 0, allowRedirects: false }
  );
  const data = await tgRes.json().catch(() => ({}));
  if (!tgRes.ok || !data.ok) {
    throw new AppError(
      400,
      'UPSTREAM_UNAVAILABLE',
      sanitizeTelegramLogText(data.description || 'Gagal mengirim pesan via Telegram API.')
    );
  }
  return data;
}

export function formatTelegramSignalMessage(signal: any): string {
  const dirUpper = String(signal.direction || '').toUpperCase();
  const isBull = dirUpper.includes('BULL') || dirUpper.includes('BUY');
  const badge = isBull ? '*POTENSI BUY Naik*' : '*POTENSI SELL Turun*';
  const arrow = isBull ? '▲' : '▼';
  const tvSym = String(signal.pair || 'EUR/USD').replace('/', '').toUpperCase();
  const sessionInfo = signal.sessionLabel || getWibSessionInfo().label;

  const lines: string[] = [
    '*ARAHMARKET FOREX SIGNAL*',
    '━━━━━━━━━━━━━━━━━━━━',
    `*Pair:* \`${signal.pair}\` · ${badge}`,
  ];

  if (signal.qualityLabel) lines.push(`*Kualitas:* ${escMd(cleanTgCopy(signal.qualityLabel))}`);
  if (signal.triggerReason) lines.push(`*Pemicu:* ${escMd(cleanTgCopy(signal.triggerReason))}`);
  if (signal.matchupText) lines.push(`*Matchup:* ${escMd(cleanTgCopy(signal.matchupText))}`);

  const spreadStr =
    signal.value !== undefined && signal.value !== null
      ? `${Number(signal.value) > 0 ? '+' : ''}${Number(signal.value).toFixed(2)}%`
      : '—';
  const tfText =
    signal.alignedTfs !== undefined && signal.totalTfs
      ? ` · *Selaras:* \`${signal.alignedTfs} dari ${signal.totalTfs} TF\``
      : '';
  lines.push(`*Selisih Kekuatan:* \`${spreadStr}\`${tfText}`);

  if (signal.price) {
    lines.push(`*Harga Live:* \`${signal.price}\` · *Sesi:* ${escMd(sessionInfo)}`);
  } else {
    lines.push(`*Sesi Pasar:* ${escMd(sessionInfo)}`);
  }

  if (
    (signal.rawLineCrossWib && signal.rawLineCrossWib !== '—') ||
    (signal.latestRawRetestWib && signal.latestRawRetestWib !== '—')
  ) {
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('*Timing Indikator:*');
    if (signal.rawLineCrossWib && signal.rawLineCrossWib !== '—') {
      const ago = signal.rawLineCrossAgo ? ` · ${escMd(signal.rawLineCrossAgo)}` : '';
      lines.push(`• *Cross Awal:* \`${signal.rawLineCrossWib}\`${ago}`);
    }
    if (signal.latestRawRetestWib && signal.latestRawRetestWib !== '—') {
      const ago = signal.latestRawRetestAgo ? ` · ${escMd(signal.latestRawRetestAgo)}` : '';
      lines.push(`• *Pantulan Lanjut:* \`${signal.latestRawRetestWib}\`${ago}`);
    }
  }

  if (signal.vwapInfo) {
    const diffPct = Number(signal.vwapInfo.vwapDiffPct || 0);
    const diffSign = diffPct >= 0 ? '+' : '';
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('*Validasi VWAP & Volume:*');
    lines.push(`• *Status:* ${escMd(cleanTgCopy(signal.breakoutConfirmLabel || 'Aktif'))}`);
    lines.push(`• *VWAP 24H:* \`${signal.vwapInfo.vwap}\` · jarak ${diffSign}${diffPct.toFixed(2)}%`);
    lines.push(
      `• *Volume RVOL:* \`${Number(signal.vwapInfo.rvolNow).toFixed(2)}x\` · puncak \`${Number(
        signal.vwapInfo.rvolPeak
      ).toFixed(2)}x\``
    );
  }

  lines.push('━━━━━━━━━━━━━━━━━━━━');
  lines.push('*Keselarasan Timeframe:*');
  if (signal.horizons && Array.isArray(signal.horizons) && signal.horizons.length > 0) {
    for (const h of signal.horizons) {
      lines.push(`• *${escMd(cleanTgCopy(h.title))}:* ${escMd(cleanTgCopy(h.dir))} · ${escMd(cleanTgCopy(h.detail))}`);
    }
  } else {
    lines.push(`• Swing 4H–8H: ${arrow} Aktif`);
    lines.push(`• Intraday 1H–3H: ${arrow} Aktif`);
    lines.push(`• Scalping 5M–15M: ${arrow} Aktif`);
  }

  const invalidationText =
    signal.invalidationText ||
    (signal.vwapInfo?.vwap
      ? isBull
        ? `Harga tutup di bawah VWAP ${signal.vwapInfo.vwap} atau selisih 1H–8H berbalik negatif`
        : `Harga tutup di atas VWAP ${signal.vwapInfo.vwap} atau selisih 1H–8H berbalik positif`
      : 'Selisih kekuatan berbalik melewati 0,00% atau tren 1H–8H patah arah');

  lines.push('━━━━━━━━━━━━━━━━━━━━');
  lines.push(`*Batas Batal:* ${escMd(cleanTgCopy(invalidationText))}`);
  lines.push(`[Buka Chart TradingView](https://www.tradingview.com/chart/?symbol=FX:${tvSym})`);
  lines.push(`_${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }).replace(/:/g, '.')} WIB · ArahMarket_`);

  return lines.join('\n');
}

function formatTelegramEarlyShiftMessage(shift: any): string {
  const isWeaken = shift.earlyWarning === 'weakening';
  const titleBadge = isWeaken ? '*MULAI MELEMAH DARI PUNCAK*' : '*MULAI MENGUAT DARI DASAR*';
  const pairClean = String(shift.recommendedPair || 'EUR/USD').replace('/', '').toUpperCase();
  return [
    '*ARAHMARKET · DETEKSI DINI PEMBALIKAN*',
    '━━━━━━━━━━━━━━━━━━━━',
    `*Mata Uang:* \`${shift.code}\` · ${titleBadge}`,
    `*Posisi Kekuatan:* Peringkat ${shift.currRank} dari sebelumnya peringkat ${shift.extremeRank}`,
    `*Momentum 15M–30M:* \`${shift.rawDelta30m >= 0 ? '+' : ''}${Number(shift.rawDelta30m).toFixed(2)}%\` · *Mulai Bergeser:* \`${shift.earlyTurnWib}\``,
    `*Pemicu:* ${escMd(shift.detailText)}`,
    '━━━━━━━━━━━━━━━━━━━━',
    `*Rekomendasi Pantau:* \`${shift.recommendedPair}\` · ${escMd(shift.recommendedAction)}`,
    `[Buka Chart TradingView](https://www.tradingview.com/chart/?symbol=FX:${pairClean})`,
    `_${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }).replace(/:/g, '.')} WIB · Deteksi Dini ArahMarket_`,
  ].join('\n');
}

export async function runTelegramAutoScan(forceSendTop1 = false) {
  const summary: { scanned: number; sent: number; candidates: string[]; errors: string[] } = {
    scanned: 0,
    sent: 0,
    candidates: [],
    errors: [],
  };

  try {
    const [csRes, vwapRes] = await Promise.all([
      fetchCurrencyStrengthSeries(false),
      computeForexVwapData().catch(() => ({ ok: false, pairs: {} as Record<string, ForexVwapMetrics> })),
    ]);

    const csSeries = csRes?.data || [];
    const marketStatus = await getMarketStatusSummary();
    if (!marketStatus.isOpen) {
      summary.errors.push(`${marketStatus.statusLabel}: Tidak ada sinyal yang dikirim pada hari libur atau pasar tutup.`);
      return summary;
    }

    const sessionInfo = getWibSessionInfo();
    if (!forceSendTop1 && tgAlertConfig.onlyLiquidSessions && !sessionInfo.isLiquid) {
      return summary;
    }
    if (!Array.isArray(csSeries) || csSeries.length < 2) return summary;

    const holidayCcySet = new Set<string>(marketStatus.holidayCurrencies || []);
    const vwapPairs = (vwapRes && 'pairs' in vwapRes ? vwapRes.pairs : {}) as Record<string, ForexVwapMetrics>;

    const fmtWib = (ms: number) =>
      new Date(ms)
        .toLocaleTimeString('id-ID', {
          timeZone: 'Asia/Jakarta',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
        .replace(':', '.') + ' WIB';

    const fmtAgo = (mins: number) => {
      if (mins < 60) return `${mins} mnt lalu`;
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return m > 0 ? `${h}j ${m}m lalu` : `${h} jam lalu`;
    };

    const evalSeriesAt = (values: [number, number][], idx: number, offsets: number[]) => {
      const latest = values[idx][1];
      let sum = 0;
      for (const off of offsets) {
        const prev = values[Math.max(0, idx - off)][1];
        sum += latest - prev;
      }
      return sum / offsets.length;
    };

    const allOffsets = [1, 2, 3, 12, 24, 36, 48, 72, 96];
    const ccyStrengths = csSeries.map(s => {
      const lastIdx = Math.max(0, s.values.length - 1);
      const scalp = s.values.length >= 2 ? evalSeriesAt(s.values, lastIdx, [1, 2, 3]) : 0;
      const intra = s.values.length >= 2 ? evalSeriesAt(s.values, lastIdx, [12, 24, 36]) : 0;
      const swing = s.values.length >= 2 ? evalSeriesAt(s.values, lastIdx, [48, 72, 96]) : 0;
      const composite = (scalp + intra + swing) / 3;
      return { code: s.key, scalp, intra, swing, composite, values: s.values };
    });

    ccyStrengths.sort((a, b) => b.composite - a.composite);
    const rankMap: Record<string, number> = {};
    ccyStrengths.forEach((c, i) => {
      rankMap[c.code] = i + 1;
    });

    const earlyShiftByCode: Record<string, any> = {};
    const minLenAll = Math.min(...ccyStrengths.map(c => c.values.length));
    if (Number.isFinite(minLenAll) && minLenAll >= 20) {
      const startIdx = Math.min(minLenAll - 8, 12);
      const lastIdx = minLenAll - 1;
      const lookbackStart = Math.max(startIdx, lastIdx - 48);
      const timelineScores: Record<string, number[]> = {};
      const timelineRanks: Record<string, number[]> = {};
      for (const c of ccyStrengths) {
        timelineScores[c.code] = new Array(minLenAll).fill(0);
        timelineRanks[c.code] = new Array(minLenAll).fill(4);
      }
      for (let idx = startIdx; idx < minLenAll; idx++) {
        const bar = ccyStrengths
          .map(c => ({ code: c.code, score: Number(evalSeriesAt(c.values, idx, allOffsets).toFixed(2)), raw: c.values[idx][1] }))
          .sort((a, b) => (Math.abs(b.score - a.score) > 0.001 ? b.score - a.score : b.raw - a.raw));
        bar.forEach((it, rIdx) => {
          timelineScores[it.code][idx] = it.score;
          timelineRanks[it.code][idx] = rIdx + 1;
        });
      }

      for (const c of ccyStrengths) {
        if (holidayCcySet.has(c.code)) continue;
        const scores = timelineScores[c.code];
        const ranks = timelineRanks[c.code];
        const currScore = scores[lastIdx];
        const currRank = ranks[lastIdx];
        let peakIdx = lookbackStart;
        let troughIdx = lookbackStart;
        for (let i = lookbackStart; i <= lastIdx; i++) {
          if (scores[i] > scores[peakIdx]) peakIdx = i;
          if (scores[i] < scores[troughIdx]) troughIdx = i;
        }
        const rawNow = c.values[lastIdx][1];
        const raw15m = c.values[Math.max(startIdx, lastIdx - 3)][1];
        const raw30m = c.values[Math.max(startIdx, lastIdx - 6)][1];
        const rawDelta15m = Number((rawNow - raw15m).toFixed(2));
        const rawDelta30m = Number((rawNow - raw30m).toFixed(2));
        const scoreDelta15m = currScore - scores[Math.max(startIdx, lastIdx - 3)];
        const scoreDelta30m = currScore - scores[Math.max(startIdx, lastIdx - 6)];

        const peakScore = scores[peakIdx];
        const peakRank = ranks[peakIdx];
        const fadeFromPeak = peakScore - currScore;
        const rankSlip = currRank - peakRank;

        const troughScore = scores[troughIdx];
        const troughRank = ranks[troughIdx];
        const bounceFromTrough = currScore - troughScore;
        const rankClimb = troughRank - currRank;

        const canEarlyWeaken =
          peakIdx <= lastIdx - 2 &&
          currScore > -0.15 &&
          (peakScore >= 0.15 || peakRank <= 3) &&
          (fadeFromPeak >= Math.max(0.08, peakScore * 0.25) || (rankSlip >= 2 && fadeFromPeak >= 0.05)) &&
          (rawDelta15m <= -0.02 || scoreDelta15m <= -0.03) &&
          (rawDelta30m <= -0.02 || scoreDelta30m <= -0.04);

        const canEarlyStrengthen =
          troughIdx <= lastIdx - 2 &&
          currScore < 0.15 &&
          (troughScore <= -0.15 || troughRank >= 6) &&
          (bounceFromTrough >= Math.max(0.08, Math.abs(troughScore) * 0.25) || (rankClimb >= 2 && bounceFromTrough >= 0.05)) &&
          (rawDelta15m >= 0.02 || scoreDelta15m >= 0.03) &&
          (rawDelta30m >= 0.02 || scoreDelta30m >= 0.04);

        let earlyWarning: 'weakening' | 'strengthening' | null = null;
        if (canEarlyWeaken && canEarlyStrengthen) earlyWarning = rawDelta30m <= 0 ? 'weakening' : 'strengthening';
        else if (canEarlyWeaken) earlyWarning = 'weakening';
        else if (canEarlyStrengthen) earlyWarning = 'strengthening';

        if (earlyWarning === 'weakening') {
          let turnIdx = Math.min(lastIdx, peakIdx + 1);
          for (let t = peakIdx + 1; t <= lastIdx; t++) {
            if (scores[t] <= peakScore - 0.02) {
              turnIdx = t;
              break;
            }
          }
          earlyShiftByCode[c.code] = {
            code: c.code,
            currRank,
            extremeRank: peakRank,
            earlyWarning,
            rawDelta30m,
            earlyTurnWib: fmtWib(c.values[turnIdx][0]),
            detailText: `Momentum ${c.code} turun dari puncak peringkat ${peakRank} dengan laju 30M ${rawDelta30m.toFixed(2)}%`,
            priority: fadeFromPeak + Math.max(0, rankSlip) * 0.12 + Math.abs(Math.min(0, rawDelta30m)),
          };
        } else if (earlyWarning === 'strengthening') {
          let turnIdx = Math.min(lastIdx, troughIdx + 1);
          for (let t = troughIdx + 1; t <= lastIdx; t++) {
            if (scores[t] >= troughScore + 0.02) {
              turnIdx = t;
              break;
            }
          }
          earlyShiftByCode[c.code] = {
            code: c.code,
            currRank,
            extremeRank: troughRank,
            earlyWarning,
            rawDelta30m,
            earlyTurnWib: fmtWib(c.values[turnIdx][0]),
            detailText: `Pantulan ${c.code} menguat dari dasar peringkat ${troughRank} dengan laju 30M +${rawDelta30m.toFixed(2)}%`,
            priority: bounceFromTrough + Math.max(0, rankClimb) * 0.12 + Math.max(0, rawDelta30m),
          };
        }
      }
    }

    const evaluatedPairs: any[] = [];
    for (const pairKey of ALL_28_FOREX_PAIRS) {
      const [a, b] = pairKey.split('/');
      if (holidayCcySet.has(a) || holidayCcySet.has(b)) continue;
      const sA = ccyStrengths.find(c => c.code === a);
      const sB = ccyStrengths.find(c => c.code === b);
      if (!sA || !sB) continue;

      const rankA = rankMap[a] || 4;
      const rankB = rankMap[b] || 5;
      const isStrongVsWeak = (rankA <= 3 && rankB >= 6) || (rankB <= 3 && rankA >= 6);
      const spreadVal = Number((sA.composite - sB.composite).toFixed(2));
      const entryAction = spreadVal > 0.01 ? 'BUY' : spreadVal < -0.01 ? 'SELL' : 'WAIT';
      if (entryAction === 'WAIT') continue;

      const len = Math.min(sA.values.length, sB.values.length);
      if (len < 8) continue;
      const latestTs = sA.values[len - 1][0];
      const rawDiffNow = sA.values[len - 1][1] - sB.values[len - 1][1];
      const targetSign = rawDiffNow >= 0 ? 1 : -1;

      let alignedTfs = 0;
      for (const off of allOffsets) {
        const diffTf =
          sA.values[len - 1][1] -
          sA.values[Math.max(0, len - 1 - off)][1] -
          (sB.values[len - 1][1] - sB.values[Math.max(0, len - 1 - off)][1]);
        if ((entryAction === 'BUY' && diffTf > 0.005) || (entryAction === 'SELL' && diffTf < -0.005)) {
          alignedTfs++;
        }
      }

      const swingSpread = Number((sA.swing - sB.swing).toFixed(2));
      const intraSpread = Number((sA.intra - sB.intra).toFixed(2));
      const scalpSpread = Number((sA.scalp - sB.scalp).toFixed(2));
      const swingAligned = entryAction === 'BUY' ? swingSpread > 0.005 : swingSpread < -0.005;
      const intraAligned = entryAction === 'BUY' ? intraSpread > 0.005 : intraSpread < -0.005;
      const scalpAligned = entryAction === 'BUY' ? scalpSpread > 0.005 : scalpSpread < -0.005;

      const absNow = Math.abs(rawDiffNow);
      const abs3 = len >= 4 ? Math.abs(sA.values[len - 4][1] - sB.values[len - 4][1]) : absNow;
      const abs6 = len >= 7 ? Math.abs(sA.values[len - 7][1] - sB.values[len - 7][1]) : absNow;
      const spreadIsExpanding = absNow >= abs3 - 0.05;
      const isFading = len >= 7 && absNow < abs3 - 0.12 && absNow < abs6 - 0.08;

      let rCrossIdx = 0;
      for (let idx = len - 1; idx >= 1; idx--) {
        const dHere = sA.values[idx][1] - sB.values[idx][1];
        const dPrev = sA.values[idx - 1][1] - sB.values[idx - 1][1];
        if ((targetSign > 0 && dPrev <= 0 && dHere > 0) || (targetSign < 0 && dPrev >= 0 && dHere < 0)) {
          rCrossIdx = idx;
          break;
        }
      }
      const crossTs = sA.values[rCrossIdx][0];
      const crossAgeMins = Math.max(5, Math.round((latestTs - crossTs) / 60000));

      const rawGaps = Array.from({ length: len }, (_, i) => Math.abs(sA.values[i][1] - sB.values[i][1]));
      let latestRetestTs = 0;
      for (let idx = len - 3; idx >= rCrossIdx + 3; idx--) {
        const gHere = rawGaps[idx];
        if (gHere <= rawGaps[idx - 1] && gHere <= rawGaps[idx - 2] && gHere <= rawGaps[idx + 1] && gHere <= rawGaps[idx + 2]) {
          let pBefore = gHere;
          for (let k = Math.max(rCrossIdx + 1, idx - 18); k < idx; k++) if (rawGaps[k] > pBefore) pBefore = rawGaps[k];
          let pAfter = gHere;
          for (let k = idx + 1; k <= Math.min(len - 1, idx + 18); k++) if (rawGaps[k] > pAfter) pAfter = rawGaps[k];
          if (pBefore - gHere >= 0.12 && pAfter - gHere >= 0.15) {
            latestRetestTs = sA.values[idx][0];
            break;
          }
        }
      }
      const retestAgeMins = latestRetestTs > 0 ? Math.max(5, Math.round((latestTs - latestRetestTs) / 60000)) : 9999;

      const vwapInfo = vwapPairs[pairKey] || null;
      const vwapConfirms = vwapInfo
        ? (entryAction === 'BUY' && vwapInfo.vwapDiffPct > 0.005) || (entryAction === 'SELL' && vwapInfo.vwapDiffPct < -0.005)
        : false;
      const rvolNow = vwapInfo?.rvolNow ?? 0;
      const hasMinRvol = vwapInfo ? rvolNow >= tgAlertConfig.minRvol : false;
      const hasHighVol = vwapInfo
        ? rvolNow >= tgAlertConfig.minRvol && (rvolNow >= 1.1 || vwapInfo.rvolPeak >= Math.max(1.25, tgAlertConfig.minRvol))
        : false;
      const isOverextended = vwapInfo ? Math.abs(vwapInfo.vwapDiffPct) >= 0.42 : false;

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

      const strongCode = entryAction === 'BUY' ? a : b;
      const weakCode = entryAction === 'BUY' ? b : a;
      const counterShiftRisk =
        earlyShiftByCode[strongCode]?.earlyWarning === 'weakening' ||
        earlyShiftByCode[weakCode]?.earlyWarning === 'strengthening';

      const isAPlus =
        isStrongVsWeak &&
        swingAligned &&
        intraAligned &&
        alignedTfs >= 6 &&
        vwapConfirms &&
        !isOverextended &&
        hasMinRvol &&
        spreadIsExpanding &&
        !isFading &&
        !hadRecentVwapSnapback &&
        !counterShiftRisk;

      const qualityLabel = isAPlus
        ? 'Grade A+ · Konfluensi Penuh'
        : vwapConfirms && swingAligned && intraAligned && !hadRecentVwapSnapback && !isOverextended
        ? 'Grade A · Searah VWAP & Tren 1H–8H'
        : !vwapConfirms || hadRecentVwapSnapback || isOverextended
        ? 'Grade C · Waspada Fakeout'
        : 'Grade B · Konfirmasi Parsial';

      const strongSide = rankA < rankB ? `${a} peringkat ${rankA}` : `${b} peringkat ${rankB}`;
      const weakSide = rankA < rankB ? `${b} peringkat ${rankB}` : `${a} peringkat ${rankA}`;

      const vwapTierLabel = !vwapInfo
        ? 'VWAP Memuat'
        : hadRecentVwapSnapback
        ? 'WASPADA SNAPBACK VWAP'
        : isOverextended
        ? 'HARGA SUDAH TERLALU JAUH DARI VWAP'
        : vwapConfirms && hasHighVol
        ? 'EKSPANSI KUAT · VWAP & VOL'
        : vwapConfirms
        ? 'TERKONFIRMASI VWAP'
        : 'BELUM TEMBUS VWAP';

      const horizons = [
        { title: 'Swing 4H–8H', dir: swingAligned ? `Searah ${entryAction}` : 'Berlawanan', detail: `${swingSpread >= 0 ? '+' : ''}${swingSpread.toFixed(2)}%` },
        { title: 'Intraday 1H–3H', dir: intraAligned ? `Searah ${entryAction}` : 'Berlawanan', detail: `${intraSpread >= 0 ? '+' : ''}${intraSpread.toFixed(2)}%` },
        { title: 'Scalping 5M–15M', dir: scalpAligned ? `Searah ${entryAction}` : 'Koreksi', detail: `${scalpSpread >= 0 ? '+' : ''}${scalpSpread.toFixed(2)}%` },
      ];

      const invalidationText = vwapInfo?.vwap
        ? entryAction === 'BUY'
          ? `Harga tutup di bawah VWAP ${vwapInfo.vwap} atau selisih 1H–8H berbalik negatif`
          : `Harga tutup di atas VWAP ${vwapInfo.vwap} atau selisih 1H–8H berbalik positif`
        : 'Selisih kekuatan berbalik melewati 0,00% atau tren 1H–8H patah arah';

      const sortScore =
        Math.abs(spreadVal) *
        (isStrongVsWeak ? 1.45 : 0.8) *
        (isAPlus ? 1.55 : vwapConfirms && swingAligned && intraAligned ? 1.15 : 0.72) *
        (hadRecentVwapSnapback || isOverextended ? 0.5 : 1.0);

      evaluatedPairs.push({
        pair: pairKey,
        direction: entryAction,
        value: spreadVal,
        price: vwapInfo?.spotPrice,
        isStrongVsWeak,
        isAPlus,
        alignedTfs,
        totalTfs: allOffsets.length,
        swingAligned,
        intraAligned,
        qualityLabel,
        horizons,
        invalidationText,
        sessionLabel: sessionInfo.label,
        matchupText: `${strongSide} Kuat vs ${weakSide} Lemah`,
        rawLineCrossWib: fmtWib(crossTs),
        rawLineCrossAgo: fmtAgo(crossAgeMins),
        crossAgeMins,
        latestRawRetestWib: latestRetestTs > 0 ? fmtWib(latestRetestTs) : '—',
        latestRawRetestAgo: latestRetestTs > 0 ? fmtAgo(retestAgeMins) : '—',
        retestAgeMins,
        vwapInfo,
        vwapConfirms,
        hasHighVol,
        breakoutConfirmLabel: vwapTierLabel,
        sortScore,
      });
    }

    evaluatedPairs.sort((x, y) => y.sortScore - x.sortScore);
    const strongWeakPool = evaluatedPairs.filter(p => p.isStrongVsWeak);
    const pool =
      tgAlertConfig.targetMode === 'custom' && tgAlertConfig.customPairs.length > 0
        ? evaluatedPairs.filter(p => tgAlertConfig.customPairs.includes(p.pair))
        : tgAlertConfig.targetMode === 'all28'
        ? strongWeakPool
        : (strongWeakPool.length >= 3 ? strongWeakPool : evaluatedPairs).slice(0, 3);

    summary.scanned = pool.length;
    const now = Date.now();
    const cooldownMs = Math.max(5, tgAlertConfig.cooldownMinutes) * 60 * 1000;

    for (const item of pool) {
      if (!forceSendTop1 && tgAlertConfig.requireAPlusQuality && !item.isAPlus) continue;

      let triggerReason = '';
      let triggerType = '';

      if (tgAlertConfig.triggerOnRetestExpand && item.retestAgeMins <= 45 && (!tgAlertConfig.requireAPlusQuality || item.isAPlus)) {
        triggerType = 'retest_expand';
        triggerReason = `Pantulan Lanjut Setelah Retest · ${item.latestRawRetestWib}`;
      } else if (tgAlertConfig.triggerOnStrongVwap && item.vwapConfirms && item.hasHighVol && item.swingAligned && item.intraAligned) {
        triggerType = 'vwap_rvol_breakout';
        triggerReason = `Ekspansi Kuat Searah VWAP & RVOL ${item.vwapInfo.rvolNow}x`;
      } else if (tgAlertConfig.triggerOnCross && item.crossAgeMins <= 45 && (!tgAlertConfig.requireAPlusQuality || item.isAPlus)) {
        triggerType = 'fresh_cross';
        triggerReason = `Cross Indikator Baru Terkonfirmasi · ${item.rawLineCrossWib}`;
      }

      if (!triggerType) continue;
      summary.candidates.push(`${item.pair} · ${triggerType}`);

      const cdKey = `${item.pair}::${item.direction}`;
      const lastSentAt = tgCooldownMap.get(cdKey) || 0;
      if (!forceSendTop1 && now - lastSentAt < cooldownMs) continue;

      try {
        const msg = formatTelegramSignalMessage({ ...item, triggerReason });
        await sendTelegramMarkdown(msg);
        tgCooldownMap.set(cdKey, now);
        summary.sent++;
        recordAlertLog({
          pair: item.pair,
          triggerType,
          direction: item.direction,
          detail: `${item.qualityLabel} · ${triggerReason}`,
          ok: true,
        });
        if (forceSendTop1) break;
      } catch (err: any) {
        summary.errors.push(`${item.pair}: ${err.message}`);
        recordAlertLog({
          pair: item.pair,
          triggerType,
          direction: item.direction,
          detail: triggerReason,
          ok: false,
          error: err.message,
        });
      }
    }

    if (tgAlertConfig.triggerOnEarlyShift && !forceSendTop1) {
      const earlyCandidates = Object.values(earlyShiftByCode).sort((x, y) => y.priority - x.priority);
      const strongestCode = ccyStrengths[0]?.code || 'USD';
      const weakestCode = ccyStrengths[ccyStrengths.length - 1]?.code || 'JPY';
      for (const es of earlyCandidates.slice(0, 2)) {
        const cdKey = `${es.code}::early_${es.earlyWarning}`;
        const lastSentAt = tgCooldownMap.get(cdKey) || 0;
        if (now - lastSentAt < cooldownMs) continue;

        const partner = es.earlyWarning === 'weakening' ? weakestCode : strongestCode;
        const candidateDirect = `${es.code}/${partner}`;
        const candidateInverse = `${partner}/${es.code}`;
        const recPair = ALL_28_FOREX_PAIRS.includes(candidateDirect)
          ? candidateDirect
          : ALL_28_FOREX_PAIRS.includes(candidateInverse)
          ? candidateInverse
          : 'EUR/USD';
        const isBase = recPair.startsWith(es.code);
        const recAction =
          es.earlyWarning === 'weakening'
            ? isBase
              ? 'Waspada Potensi SELL atau Ambil Profit BUY'
              : 'Waspada Potensi BUY atau Ambil Profit SELL'
            : isBase
            ? 'Pantau Peluang Rebound BUY Awal'
            : 'Pantau Peluang Rebound SELL Awal';

        try {
          const msg = formatTelegramEarlyShiftMessage({
            ...es,
            recommendedPair: recPair,
            recommendedAction: recAction,
          });
          await sendTelegramMarkdown(msg);
          tgCooldownMap.set(cdKey, now);
          summary.sent++;
          summary.candidates.push(`${es.code} · early_${es.earlyWarning}`);
          recordAlertLog({
            pair: recPair,
            triggerType: `early_${es.earlyWarning}`,
            direction: es.earlyWarning === 'weakening' ? 'MELEMAH' : 'MENGUAT',
            detail: es.detailText,
            ok: true,
          });
        } catch (err: any) {
          summary.errors.push(`${es.code}: ${err.message}`);
        }
      }
    }

    if (forceSendTop1 && summary.sent === 0 && pool.length > 0) {
      const top1 = pool.find(p => p.isAPlus) || pool.find(p => p.vwapConfirms && !p.hadRecentVwapSnapback) || pool[0];
      const reason = top1.isAPlus
        ? 'Scan Manual: Setup Terkuat Grade A+ Konfluensi Penuh'
        : top1.vwapConfirms
        ? 'Scan Manual: Setup Terkuat Searah VWAP'
        : 'Scan Manual: Setup Terkuat Saat Ini';
      try {
        const msg = formatTelegramSignalMessage({ ...top1, triggerReason: reason });
        await sendTelegramMarkdown(msg);
        summary.sent++;
        summary.candidates.push(`${top1.pair} · manual_top1`);
        recordAlertLog({
          pair: top1.pair,
          triggerType: 'manual_top1',
          direction: top1.direction,
          detail: `${top1.qualityLabel} · ${reason}`,
          ok: true,
        });
      } catch (err: any) {
        summary.errors.push(err.message);
        recordAlertLog({
          pair: top1.pair,
          triggerType: 'manual_top1',
          direction: top1.direction,
          detail: reason,
          ok: false,
          error: err.message,
        });
      }
    }
  } catch (err: any) {
    summary.errors.push(err.message || 'Scan error');
  }
  return summary;
}

export function syncTelegramScannerLoop(): void {
  if (tgScannerTimer) {
    clearInterval(tgScannerTimer);
    tgScannerTimer = null;
  }
  if (tgAlertConfig.enabled) {
    tgScannerTimer = setInterval(() => {
      runTelegramAutoScan(false).catch(() => {});
    }, 60 * 1000);
  }
}

export function getTelegramBasicStatus() {
  const { botToken, chatId } = getEffectiveTgCreds();
  const isConfigured = Boolean(botToken && chatId);
  return {
    ok: true,
    isConfigured,
    hasCustomCredentials: Boolean(tgAlertConfig.botToken && tgAlertConfig.chatId),
    maskedBotToken: isConfigured ? maskToken(botToken) : '',
    maskedChatId: isConfigured ? maskToken(chatId) : '',
  };
}

export async function getTelegramAutoStatus() {
  const { botToken, chatId } = getEffectiveTgCreds();
  const marketStatus = await getMarketStatusSummary().catch(() => null);
  return {
    ok: true,
    enabled: tgAlertConfig.enabled,
    hasCustomCredentials: Boolean(tgAlertConfig.botToken && tgAlertConfig.chatId),
    maskedBotToken: botToken ? maskToken(botToken) : '',
    maskedChatId: chatId ? maskToken(chatId) : '',
    triggerOnCross: tgAlertConfig.triggerOnCross,
    triggerOnRetestExpand: tgAlertConfig.triggerOnRetestExpand,
    triggerOnStrongVwap: tgAlertConfig.triggerOnStrongVwap,
    triggerOnEarlyShift: tgAlertConfig.triggerOnEarlyShift,
    requireAPlusQuality: tgAlertConfig.requireAPlusQuality,
    onlyLiquidSessions: tgAlertConfig.onlyLiquidSessions,
    minRvol: tgAlertConfig.minRvol,
    cooldownMinutes: tgAlertConfig.cooldownMinutes,
    targetMode: tgAlertConfig.targetMode,
    customPairs: tgAlertConfig.customPairs,
    logs: tgAlertLogs,
    marketStatus: marketStatus
      ? {
          isOpen: marketStatus.isOpen,
          statusLabel: marketStatus.statusLabel,
          reopenWib: marketStatus.reopenWib,
          holidayCurrencies: marketStatus.holidayCurrencies,
        }
      : null,
  };
}

export async function updateTelegramAutoConfig(body: any) {
  if (!body || typeof body !== 'object') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Body konfigurasi Telegram tidak valid.');
  }
  if (typeof body.enabled === 'boolean') tgAlertConfig.enabled = body.enabled;
  if (typeof body.botToken === 'string' && body.botToken.trim()) tgAlertConfig.botToken = body.botToken.trim();
  if (typeof body.chatId === 'string' && body.chatId.trim()) tgAlertConfig.chatId = body.chatId.trim();
  if (typeof body.triggerOnCross === 'boolean') tgAlertConfig.triggerOnCross = body.triggerOnCross;
  if (typeof body.triggerOnRetestExpand === 'boolean') tgAlertConfig.triggerOnRetestExpand = body.triggerOnRetestExpand;
  if (typeof body.triggerOnStrongVwap === 'boolean') tgAlertConfig.triggerOnStrongVwap = body.triggerOnStrongVwap;
  if (typeof body.triggerOnEarlyShift === 'boolean') tgAlertConfig.triggerOnEarlyShift = body.triggerOnEarlyShift;
  if (typeof body.requireAPlusQuality === 'boolean') tgAlertConfig.requireAPlusQuality = body.requireAPlusQuality;
  if (typeof body.onlyLiquidSessions === 'boolean') tgAlertConfig.onlyLiquidSessions = body.onlyLiquidSessions;
  if (typeof body.minRvol === 'number' && Number.isFinite(body.minRvol)) {
    tgAlertConfig.minRvol = Math.max(0.1, Math.min(5, body.minRvol));
  }
  if (typeof body.cooldownMinutes === 'number' && Number.isFinite(body.cooldownMinutes)) {
    tgAlertConfig.cooldownMinutes = Math.max(5, Math.min(240, body.cooldownMinutes));
  }
  if (body.targetMode === 'top3' || body.targetMode === 'all28' || body.targetMode === 'custom') {
    tgAlertConfig.targetMode = body.targetMode;
  }
  if (Array.isArray(body.customPairs)) {
    tgAlertConfig.customPairs = body.customPairs.map((p: any) => String(p).toUpperCase().trim()).filter(Boolean).slice(0, 28);
  }

  saveTgConfigToDisk();
  syncTelegramScannerLoop();

  let scanResult: { scanned: number; sent: number; candidates: string[]; errors: string[] } | null = null;
  if (tgAlertConfig.enabled && body.runImmediate !== false) {
    scanResult = await runTelegramAutoScan(false);
  }

  const marketStatus = await getMarketStatusSummary().catch(() => null);
  const { botToken, chatId } = getEffectiveTgCreds();
  return {
    ok: true,
    enabled: tgAlertConfig.enabled,
    hasCustomCredentials: Boolean(tgAlertConfig.botToken && tgAlertConfig.chatId),
    maskedBotToken: botToken ? maskToken(botToken) : '',
    maskedChatId: chatId ? maskToken(chatId) : '',
    requireAPlusQuality: tgAlertConfig.requireAPlusQuality,
    onlyLiquidSessions: tgAlertConfig.onlyLiquidSessions,
    triggerOnEarlyShift: tgAlertConfig.triggerOnEarlyShift,
    scanResult,
    logs: tgAlertLogs,
    marketClosed: marketStatus ? !marketStatus.isOpen : false,
    message: tgAlertConfig.enabled
      ? marketStatus && !marketStatus.isOpen
        ? `Auto-Alert aktif. Pasar sedang libur ${marketStatus.statusLabel}, sinyal otomatis jalan saat buka ${marketStatus.reopenWib}.`
        : scanResult && scanResult.sent > 0
        ? `Auto-Alert aktif dan ${scanResult.sent} sinyal terfilter terkirim ke Telegram.`
        : 'Auto-Alert Telegram diaktifkan dengan filter akurasi tinggi setiap 60 detik.'
      : 'Auto-Alert Telegram dinonaktifkan.',
  };
}

export async function scanTelegramNow(body: any) {
  if (typeof body?.botToken === 'string' && body.botToken.trim()) {
    tgAlertConfig.botToken = body.botToken.trim();
  }
  if (typeof body?.chatId === 'string' && body.chatId.trim()) {
    tgAlertConfig.chatId = body.chatId.trim();
  }
  saveTgConfigToDisk();
  const result = await runTelegramAutoScan(true);
  return {
    ok: result.errors.length === 0 || result.sent > 0,
    ...result,
    logs: tgAlertLogs,
  };
}

export async function sendTestTelegramMessage(body: any) {
  const { botToken, chatId } = getEffectiveTgCreds(body?.botToken, body?.chatId);
  if (!botToken || !chatId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Bot Token dan Chat ID wajib diisi.');
  }
  const testMessage =
    `*ArahMarket Intelligence — Telegram Terhubung*\n\n` +
    `Integrasi notifikasi alert Telegram berhasil terhubung.\n` +
    `Sinyal Grade A+ berkonfluensi Multi-TF, VWAP, dan RVOL siap dikirim langsung ke Telegram Anda.\n\n` +
    `_${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }).replace(/:/g, '.')} WIB_`;

  await sendTelegramMarkdown(testMessage, botToken, chatId);
  return { ok: true, message: 'Tes notifikasi Telegram berhasil terkirim ke Telegram Anda.' };
}

export async function sendManualTelegramSignal(body: any) {
  const { botToken, chatId } = getEffectiveTgCreds(body?.botToken, body?.chatId);
  const signal = body?.signal;
  if (!botToken || !chatId || !signal || !signal.pair) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Kredensial dan data sinyal lengkap diperlukan.');
  }
  const marketStatus = await getMarketStatusSummary();
  if (!marketStatus.isOpen) {
    throw new AppError(400, 'VALIDATION_ERROR', `${marketStatus.statusLabel}: Tidak ada sinyal yang dikirim pada hari libur/pasar tutup.`);
  }
  const msg = formatTelegramSignalMessage(signal);
  await sendTelegramMarkdown(msg, botToken, chatId);
  recordAlertLog({
    pair: String(signal.pair || 'FOREX'),
    triggerType: String(signal.triggerType || 'manual_or_rule'),
    direction: String(signal.direction || 'SIGNAL'),
    detail: String(signal.triggerReason || 'Kirim Langsung dari Workspace'),
    ok: true,
  });
  return { ok: true, message: `Sinyal ${signal.pair} berhasil dikirim ke Telegram!`, logs: tgAlertLogs };
}

export async function runCronTelegramScan() {
  if (!tgAlertConfig.enabled) {
    return { ok: true, skipped: 'disabled', message: 'Auto-Alert Telegram nonaktif.' };
  }
  const result = await runTelegramAutoScan(false);
  return { ok: true, ...result };
}

export function getWorkerScriptContent() {
  const scriptPath = path.join(PROJECT_ROOT, 'cloudflare-worker.js');
  const code = fs.readFileSync(scriptPath, 'utf8');
  return { ok: true, filename: 'cloudflare-worker.js', code };
}

export async function checkTelegramWorkerStatus(rawWorkerUrl?: string, rawWorkerApiKey?: string) {
  const targetRaw = String(rawWorkerUrl || DEFAULT_WORKER_URL || '').trim();
  const safeUrl = await assertSafeOutboundUrl(targetRaw);
  const workerApiKey = String(
    rawWorkerApiKey || process.env.FLOW_API_KEY || process.env.API_KEY || ''
  ).trim();
  const statusHeaders: Record<string, string> = { Accept: 'application/json' };
  if (workerApiKey) statusHeaders['X-Api-Key'] = workerApiKey;

  const [rootRes, tgRes] = await Promise.allSettled([
    safePinnedOutboundFetch(`${safeUrl}/`, { headers: { Accept: 'application/json' } }, { timeoutMs: 6000, retries: 0 }),
    safePinnedOutboundFetch(`${safeUrl}/tg-status`, { headers: statusHeaders }, { timeoutMs: 6000, retries: 0 }),
  ]);

  let rootData: any = null;
  if (rootRes.status === 'fulfilled' && rootRes.value.ok) {
    rootData = await rootRes.value.json().catch(() => null);
  }

  if (tgRes.status === 'fulfilled' && tgRes.value.ok) {
    const tgData = await tgRes.value.json().catch(() => null);
    if (tgData && tgData.ok) {
      return {
        ok: true,
        workerUrl: safeUrl,
        supports247: true,
        version: tgData.version || rootData?.version || '3.6.0',
        ...tgData,
      };
    }
  }

  const tgHttpStatus = tgRes.status === 'fulfilled' ? tgRes.value.status : 0;
  return {
    ok: true,
    workerUrl: safeUrl,
    supports247: false,
    authRequired: tgHttpStatus === 401 || tgHttpStatus === 403 || tgHttpStatus === 503,
    version: rootData?.version || 'unknown',
    reachable: Boolean(rootData),
    message:
      tgHttpStatus === 401 || tgHttpStatus === 403
        ? 'Worker terhubung, namun autentikasi FLOW_API_KEY diperlukan untuk membaca status Telegram 24/7.'
        : tgHttpStatus === 503
        ? 'Worker terhubung, namun secret FLOW_API_KEY belum dikonfigurasi pada Cloudflare Worker.'
        : rootData
        ? `Worker online (v${rootData.version || '?'}), namun belum memiliki engine Telegram 24/7.`
        : 'Worker tidak merespons.',
  };
}

export async function syncTelegramToWorker(body: any) {
  const workerUrl = await assertSafeOutboundUrl(String(body?.workerUrl || DEFAULT_WORKER_URL || ''));
  const workerApiKey = String(body?.workerApiKey || process.env.FLOW_API_KEY || process.env.API_KEY || '').trim();
  if (!workerApiKey) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Secret FLOW_API_KEY Worker wajib diisi atau dikonfigurasi di environment server.'
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Api-Key': workerApiKey,
  };

  // Security hygiene: never push plaintext botToken or chatId into Cloudflare KV.
  // Operational rules only are stored in KV; secrets live in Cloudflare Worker Secrets (TG_BOT_TOKEN, TG_CHAT_ID).
  const payload = {
    enabled: typeof body.enabled === 'boolean' ? body.enabled : tgAlertConfig.enabled,
    triggerOnCross: typeof body.triggerOnCross === 'boolean' ? body.triggerOnCross : tgAlertConfig.triggerOnCross,
    triggerOnRetestExpand: typeof body.triggerOnRetestExpand === 'boolean' ? body.triggerOnRetestExpand : tgAlertConfig.triggerOnRetestExpand,
    triggerOnStrongVwap: typeof body.triggerOnStrongVwap === 'boolean' ? body.triggerOnStrongVwap : tgAlertConfig.triggerOnStrongVwap,
    triggerOnEarlyShift: typeof body.triggerOnEarlyShift === 'boolean' ? body.triggerOnEarlyShift : tgAlertConfig.triggerOnEarlyShift,
    requireAPlusQuality: typeof body.requireAPlusQuality === 'boolean' ? body.requireAPlusQuality : tgAlertConfig.requireAPlusQuality,
    onlyLiquidSessions: typeof body.onlyLiquidSessions === 'boolean' ? body.onlyLiquidSessions : tgAlertConfig.onlyLiquidSessions,
    minRvol: Number.isFinite(Number(body.minRvol)) ? Number(body.minRvol) : tgAlertConfig.minRvol,
    cooldownMinutes: Number.isFinite(Number(body.cooldownMinutes)) ? Number(body.cooldownMinutes) : tgAlertConfig.cooldownMinutes,
    targetMode: body.targetMode || tgAlertConfig.targetMode,
    customPairs: Array.isArray(body.customPairs) ? body.customPairs : tgAlertConfig.customPairs,
  };

  const wRes = await safePinnedOutboundFetch(
    `${workerUrl}/tg-config`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    { timeoutMs: 8000, retries: 0 }
  );

  if (wRes.status === 404) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Worker masih versi lama. Copy & Deploy kode Worker terbaru terlebih dahulu di dashboard Cloudflare.'
    );
  }
  const wData = await wRes.json().catch(() => ({}));
  if (!wRes.ok || !wData.ok) {
    throw new AppError(
      wRes.status || 400,
      'UPSTREAM_UNAVAILABLE',
      sanitizeTelegramLogText(wData.message || wData.error || `Gagal sinkron ke Worker (HTTP ${wRes.status}).`)
    );
  }
  return { ok: true, ...wData, workerUrl };
}

export async function triggerWorkerTelegramScan(body: any) {
  const workerUrl = await assertSafeOutboundUrl(String(body?.workerUrl || DEFAULT_WORKER_URL || ''));
  const workerApiKey = String(body?.workerApiKey || process.env.FLOW_API_KEY || process.env.API_KEY || '').trim();
  if (!workerApiKey) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Secret FLOW_API_KEY Worker wajib diisi atau dikonfigurasi di environment server.'
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Api-Key': workerApiKey,
  };

  const wRes = await safePinnedOutboundFetch(
    `${workerUrl}/tg-scan`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ force: body?.force !== false }),
    },
    { timeoutMs: 12000, retries: 0 }
  );
  if (wRes.status === 404) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Worker belum menggunakan script terbaru.');
  }
  const data = await wRes.json().catch(() => ({}));
  if (!wRes.ok) {
    throw new AppError(
      wRes.status || 400,
      'UPSTREAM_UNAVAILABLE',
      sanitizeTelegramLogText(data.message || data.error || `Worker scan gagal (HTTP ${wRes.status}).`)
    );
  }
  return data;
}
