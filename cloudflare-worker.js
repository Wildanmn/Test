/**
 * ArahMarket Flow Monitor & 24/7 Forex Telegram Auto-Scanner Worker (v3.6.0)
 *
 * Bindings:
 *   - DASHBOARD_KV (Cloudflare KV Namespace) — HANYA menyimpan snapshot pasar & aturan operasional non-rahasia
 * Secrets / Env Vars:
 *   - FLOW_API_KEY (or API_KEY) : Wajib ada untuk proteksi POST /fm, /webhook, /tg-config, /tg-scan, & GET /tg-status
 *   - TG_BOT_TOKEN              : Secret Telegram Bot Token (disimpan di Worker Secrets, bukan KV)
 *   - TG_CHAT_ID                : Secret Telegram Chat ID (disimpan di Worker Secrets, bukan KV)
 *   - ALLOWED_ORIGIN (or APP_URL): Daftar origin CORS yang diizinkan, dipisahkan koma
 *
 * Cron Trigger (Settings -> Triggers -> Cron Triggers):
 *   - "* * * * *" (setiap 1 menit) atau tiap 5 menit (cron 5-menit)
 *   - Berjalan 24/7 langsung di edge Cloudflare TANPA sleep dan TANPA browser terbuka.
 */

const VERSION = "3.6.0";
const VIEW_KEY = "arahmarket:v32:view";
const TG_CONFIG_KEY = "arahmarket:tg:config";
const TG_STATE_KEY = "arahmarket:tg:state";
const TG_CAL_KEY = "arahmarket:tg:cal";
const EDGE_TTL = 60;
const PREFIX = "arahmarket:v31:bar:";
const BAR_MS = 300000;
const RETENTION_SECONDS = 172800; // 48 jam
const MAX_HISTORY = 288;
const MAX_BODY_BYTES = 128 * 1024;

const TIMEFRAMES = [
  "5M", "10M", "15M",
  "1H", "2H", "3H",
  "4H", "6H", "8H",
];

const PAIRS = {
  crypto: ["BTC", "ETH", "SOL", "BNB", "XRP"],
  metals: ["XAUUSD", "XAGUSD", "COPPER", "USOIL", "UKOIL"],
  inst: ["US500", "US100", "US30", "US2000", "GER40"],
};

const ALIASES = {
  crypto: "crypto",
  metals: "metals",
  commodities: "metals",
  macro: "inst",
  inst: "inst",
  indices: "inst",
  indeks: "inst",
};

const ALL_28_FOREX_PAIRS = [
  "EUR/USD", "GBP/USD", "AUD/USD", "NZD/USD", "USD/CAD", "USD/CHF", "USD/JPY",
  "EUR/GBP", "EUR/AUD", "EUR/NZD", "EUR/CAD", "EUR/CHF", "EUR/JPY",
  "GBP/AUD", "GBP/NZD", "GBP/CAD", "GBP/CHF", "GBP/JPY",
  "AUD/NZD", "AUD/CAD", "AUD/CHF", "AUD/JPY",
  "NZD/CAD", "NZD/CHF", "NZD/JPY",
  "CAD/CHF", "CAD/JPY",
  "CHF/JPY",
];

function getAllowedOrigins(env) {
  const raw = String(env?.ALLOWED_ORIGIN || env?.ALLOWED_ORIGINS || env?.APP_URL || "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function isOriginAllowed(origin, env) {
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, "");
  const allowed = getAllowedOrigins(env);
  return allowed.includes(normalized);
}

function resolveCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const base = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key",
    "Vary": "Origin",
  };
  if (origin && isOriginAllowed(origin, env)) {
    return {
      ...base,
      "Access-Control-Allow-Origin": origin.trim().replace(/\/+$/, ""),
    };
  }
  return base;
}

function sanitizeWorkerText(raw) {
  return String(raw ?? "")
    .replace(/\/bot[0-9]+:[A-Za-z0-9_-]+/gi, "/bot[REDACTED]")
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]");
}

function json(data, status = 200, extra = {}, corsHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Vary": "Origin",
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    },
  });
}

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function num(value) {
  if (
    value === null ||
    value === undefined ||
    !["number", "string"].includes(typeof value) ||
    (typeof value === "string" && !value.trim())
  ) {
    return null;
  }
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

const DIRECTION_THRESHOLD = 0.01;

function dir(value) {
  if (value === null || value === undefined) return null;
  return value > DIRECTION_THRESHOLD ? "LONG" : value < -DIRECTION_THRESHOLD ? "SHORT" : "NEUTRAL";
}

function wib(timestamp) {
  return (
    new Date(timestamp).toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }) + " WIB"
  );
}

function fmtWibTime(ms) {
  return (
    new Date(ms).toLocaleTimeString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }) + " WIB"
  );
}

function fmtWibFullTime(ms) {
  return (
    new Date(ms).toLocaleTimeString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }) + " WIB"
  );
}

function fmtAgo(mins) {
  if (mins < 60) return `${mins} mnt lalu`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}j ${m}m lalu` : `${h} jam lalu`;
}

function maskToken(str) {
  if (!str || str.length < 10) return "••••••••";
  return str.slice(0, 4) + "••••••••" + str.slice(-4);
}

function escMd(raw) {
  return String(raw ?? "").replace(/([_*`\[])/g, "\\$1");
}

function barKey(timestamp) {
  return PREFIX + String(9999999999999 - timestamp).padStart(13, "0");
}

function parseItem(item, category) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    fail("Setiap item aset harus berupa object.");
  }
  const pair = String(item.p || item.pair || "").trim().toUpperCase();
  if (!PAIRS[category].includes(pair)) {
    fail(`Pair ${pair || "(kosong)"} tidak valid untuk ${category}.`);
  }
  const price = num(item.c ?? item.price);
  const open = num(item.o);
  if (price === null || price <= 0) {
    fail(`Harga ${pair} harus berupa angka positif.`);
  }
  if (item.tf !== undefined && (!item.tf || typeof item.tf !== "object" || Array.isArray(item.tf))) {
    fail(`tf untuk ${pair} harus berupa object.`);
  }
  const tf = {};
  const tfDir = {};
  for (const name of TIMEFRAMES) {
    const raw = item.tf?.[name];
    const value = num(raw);
    if (raw !== undefined && raw !== null && value === null) {
      fail(`Nilai ${name} untuk ${pair} tidak valid.`);
    }
    tf[name] = value;
  }
  if (tf["5M"] === null) {
    tf["5M"] = num(item.chg);
    if (tf["5M"] === null && open !== null && open > 0) {
      tf["5M"] = ((price - open) / open) * 100;
    }
  }
  if (tf["5M"] === null) {
    fail(`Perubahan 5M untuk ${pair} tidak tersedia.`);
  }
  for (const name of TIMEFRAMES) {
    tfDir[name] = dir(tf[name]);
  }
  const assetTimestamp = num(item.t);
  if (
    item.t !== undefined &&
    item.t !== null &&
    (assetTimestamp === null || !Number.isSafeInteger(assetTimestamp) || assetTimestamp <= 0)
  ) {
    fail(`Timestamp aset ${pair} tidak valid.`);
  }
  return {
    pair,
    p: pair,
    price,
    c: price,
    o: open,
    h: num(item.h),
    l: num(item.l),
    v: num(item.v),
    pct: tf["5M"],
    chg: tf["5M"],
    dir: tfDir["5M"],
    src: String(item.src || ""),
    assetBarTimestamp: assetTimestamp,
    tf,
    tfDir,
  };
}

function parsePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    fail("Payload harus berupa object JSON.");
  }
  const feedTf = String(payload.tf ?? "").toUpperCase();
  if (!["5", "5M"].includes(feedTf)) {
    fail("Feed harus menggunakan timeframe 5M, dengan tf: '5'.");
  }
  const timestamp = num(payload.t);
  const now = Date.now();
  if (
    timestamp === null ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    timestamp >= 9999999999999 ||
    timestamp % BAR_MS !== 0
  ) {
    fail("t harus timestamp awal bar 5M dalam milidetik.");
  }
  if (timestamp > now + 60000) {
    fail("Timestamp bar tidak boleh berada di masa depan.");
  }
  if (now - timestamp > RETENTION_SECONDS * 1000) {
    fail("Bar terlalu lama. Maksimal usia data 48 jam.");
  }
  if (!payload.categories || typeof payload.categories !== "object" || Array.isArray(payload.categories)) {
    fail("Kirim satu payload gabungan dengan categories: { macro: [...], metals: [...], crypto: [...] }.");
  }
  const groups = {};
  for (const [name, items] of Object.entries(payload.categories)) {
    const category = ALIASES[name.toLowerCase()];
    if (!category) fail(`Kategori tidak dikenal: ${name}.`);
    if (groups[category]) fail(`Kategori ${category} duplikat.`);
    if (!Array.isArray(items) || items.length > 5) {
      fail(`Kategori ${category} harus berupa array maksimal 5 aset.`);
    }
    const parsed = items.map((item) => parseItem(item, category));
    const unique = new Set(parsed.map((item) => item.pair));
    if (unique.size !== parsed.length) {
      fail(`Pair duplikat di kategori ${category}.`);
    }
    groups[category] = parsed;
  }
  for (const category of Object.keys(PAIRS)) {
    if (!groups[category]) fail(`Kategori ${category} belum dikirim.`);
  }
  const all = Object.values(groups).flat();
  if (!all.length) fail("Payload tidak berisi aset valid.");
  const byCategory = {};
  for (const category of Object.keys(PAIRS)) {
    byCategory[category] = {
      barTimestamp: timestamp,
      receivedAt: now,
      tf: "5",
      count: groups[category].length,
      expected: 5,
      missing: PAIRS[category].filter((pair) => !groups[category].some((item) => item.pair === pair)),
    };
  }
  const complete = Object.values(byCategory).every((category) => category.missing.length === 0);
  return {
    status: "ok",
    version: VERSION,
    mode: "5m",
    feedTimeframe: "5M",
    source: "tradingview_pine_webhook",
    timestamp: now,
    time: wib(now),
    barTimestamp: timestamp,
    barTime: wib(timestamp),
    crypto: groups.crypto,
    metals: groups.metals,
    inst: groups.inst,
    forex: [],
    byCategory,
    complete,
    synchronized: complete && all.every((item) => item.assetBarTimestamp === timestamp),
    mtfComplete: complete && all.every((item) => TIMEFRAMES.every((name) => item.tf[name] !== null)),
  };
}

async function readSnapshots(kv, limit = 30) {
  try {
    const listed = await kv.list({
      prefix: PREFIX,
      limit: Math.min(limit, 30),
    });
    if (!listed || !listed.keys || !listed.keys.length) return [];
    const values = await Promise.all(
      listed.keys.map((key) => kv.get(key.name, { type: "json" }).catch(() => null))
    );
    return values
      .filter((x) => x && typeof x.barTimestamp === "number")
      .sort((a, b) => a.barTimestamp - b.barTimestamp);
  } catch {
    return [];
  }
}

function streaksFrom(history) {
  const result = {};
  if (!history || !history.length) return result;
  const items = (s) => [...(s?.crypto || []), ...(s?.metals || []), ...(s?.inst || [])];
  const lastSnap = history.at(-1);
  if (!lastSnap) return result;
  for (const item of items(lastSnap)) {
    if (!item || !item.pair) continue;
    const byTf = {};
    for (const name of TIMEFRAMES) {
      const currentDir = dir(item.tf?.[name]);
      let count = 0, previousAsset = null, previousFeed = null;
      if (currentDir === "LONG" || currentDir === "SHORT") {
        for (let i = history.length - 1; i >= 0; i--) {
          const snapshot = history[i];
          if (!snapshot || typeof snapshot.barTimestamp !== "number") break;
          if (previousFeed !== null && previousFeed - snapshot.barTimestamp !== BAR_MS) break;
          previousFeed = snapshot.barTimestamp;
          const match = items(snapshot).find((x) => x?.pair === item.pair);
          const t = match?.assetBarTimestamp;
          if (!Number.isSafeInteger(t) || t <= 0) break;
          if (t === previousAsset) continue;
          if (previousAsset !== null && previousAsset - t !== BAR_MS) break;
          if (dir(match?.tf?.[name]) !== currentDir) break;
          count++;
          previousAsset = t;
        }
      }
      byTf[name] = { dir: currentDir || "NEUTRAL", count };
    }
    result[item.pair] = { dir: byTf["5M"]?.dir || "NEUTRAL", count: byTf["5M"]?.count || 0, tf: byTf };
  }
  return result;
}

function viewCacheKey(url) {
  return new Request(url.origin + "/__am_internal_view_v34", { method: "GET" });
}

async function readView(kv, url, ctx) {
  const cache = globalThis.caches?.default;
  const key = viewCacheKey(url);
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return await hit.json();
    } catch {}
  }
  const view = await kv.get(VIEW_KEY, { type: "json" });
  if (view && cache && ctx?.waitUntil) {
    try {
      const response = new Response(JSON.stringify(view), {
        headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${EDGE_TTL}` },
      });
      ctx.waitUntil(cache.put(key, response).catch(() => {}));
    } catch {}
  }
  return view;
}

function activeHistory(view) {
  const cutoff = Date.now() - RETENTION_SECONDS * 1000;
  return (view?.history || []).filter((s) => s && s.barTimestamp >= cutoff);
}

// ============================================================================
// 24/7 FOREX TELEGRAM AUTO-SCANNER ENGINE (NO SLEEP, RUNS ON CLOUDFLARE CRON)
// ============================================================================

function getGoodFridayDateStr(year) {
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
}

function getNyParts(ms) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    weekday: wdMap[map.weekday] ?? 0,
    hour: Number(map.hour) % 24,
    minute: Number(map.minute) || 0,
    year: Number(map.year),
    dateStr: `${map.year}-${map.month}-${map.day}`,
    mmdd: `${map.month}-${map.day}`,
  };
}

function getNextOpenWibLabel(fromMs) {
  let probe = Math.ceil((fromMs + 60000) / 3600000) * 3600000;
  for (let step = 0; step < 96; step++) {
    const p = getNyParts(probe);
    const isClosedStep =
      (p.weekday === 5 && p.hour >= 17) ||
      p.weekday === 6 ||
      (p.weekday === 0 && p.hour < 17) ||
      p.mmdd === "01-01" ||
      p.mmdd === "12-25" ||
      p.dateStr === getGoodFridayDateStr(p.year);
    if (!isClosedStep) {
      return (
        new Date(probe).toLocaleString("id-ID", {
          timeZone: "Asia/Jakarta",
          weekday: "long",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }) + " WIB"
      );
    }
    probe += 3600000;
  }
  return "Senin pagi WIB";
}

async function getCalendarHolidaysCached(kv) {
  const now = Date.now();
  if (kv) {
    try {
      const cached = await kv.get(TG_CAL_KEY, { type: "json" });
      if (cached && Array.isArray(cached.holidays) && now - (cached.ts || 0) < 6 * 3600 * 1000) {
        return cached.holidays;
      }
    } catch {}
  }

  try {
    const res = await fetch("https://nfs.faireconomy.media/ff_calendar_thisweek.json", {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return [];
    const list = await res.json();
    const holidays = (Array.isArray(list) ? list : [])
      .filter((ev) => String(ev.impact || "").toLowerCase() === "holiday")
      .map((ev) => {
        const ms = Date.parse(ev.date || "");
        const d = Number.isFinite(ms) ? new Date(ms) : new Date();
        return {
          title: ev.title || "Bank Holiday",
          country: String(ev.country || "").toUpperCase(),
          dateWib: new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Jakarta",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d),
          dateNy: new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/New_York",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d),
        };
      });
    if (kv && holidays.length >= 0) {
      await kv.put(TG_CAL_KEY, JSON.stringify({ ts: now, holidays }), { expirationTtl: 86400 }).catch(() => {});
    }
    return holidays;
  } catch {
    return [];
  }
}

async function getMarketStatusForWorker(kv, csSeries) {
  const now = Date.now();
  const ny = getNyParts(now);
  const isWeekend =
    (ny.weekday === 5 && ny.hour >= 17) ||
    ny.weekday === 6 ||
    (ny.weekday === 0 && ny.hour < 17);
  const reopenWib = getNextOpenWibLabel(now);

  if (isWeekend) {
    return {
      isOpen: false,
      statusLabel: "Pasar Libur (Akhir Pekan)",
      reopenWib,
      holidayCurrencies: [],
    };
  }

  const sessionNy = getNyParts(now + (ny.hour >= 17 ? 7 * 3600000 : 0));
  const goodFriday = getGoodFridayDateStr(sessionNy.year);
  if (sessionNy.mmdd === "01-01" || sessionNy.mmdd === "12-25" || sessionNy.dateStr === goodFriday) {
    return {
      isOpen: false,
      statusLabel: "Pasar Libur Global",
      reopenWib,
      holidayCurrencies: [],
    };
  }

  const holidays = await getCalendarHolidaysCached(kv);
  const majorCurrencies = new Set(["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD"]);
  const todayWibStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));

  const activeHolidaysToday = holidays.filter(
    (h) => h.dateNy === sessionNy.dateStr || h.dateNy === ny.dateStr || h.dateWib === todayWibStr
  );
  const holidayCurrencies = Array.from(
    new Set(
      activeHolidaysToday
        .map((h) => String(h.country || "").toUpperCase())
        .filter((c) => majorCurrencies.has(c) || c === "ALL")
    )
  );

  const majorHubsClosed =
    holidayCurrencies.includes("USD") &&
    (holidayCurrencies.includes("EUR") || holidayCurrencies.includes("GBP") || holidayCurrencies.length >= 3);
  if (holidayCurrencies.includes("ALL") || majorHubsClosed || holidayCurrencies.length >= 4) {
    return {
      isOpen: false,
      statusLabel: "Pasar Libur (Bank Holiday Pusat Utama)",
      reopenWib,
      holidayCurrencies,
    };
  }

  if (Array.isArray(csSeries) && csSeries.length > 0 && csSeries[0]?.values?.length > 0) {
    const vals = csSeries[0].values;
    const lastTs = vals[vals.length - 1][0];
    const ageMins = Math.round(Math.max(0, now - lastTs) / 60000);
    if (ageMins >= 120) {
      return {
        isOpen: false,
        statusLabel: "Pasar Libur (Feed Tidak Bergerak)",
        reopenWib,
        holidayCurrencies,
      };
    }
  }

  return {
    isOpen: true,
    statusLabel:
      holidayCurrencies.length > 0
        ? `Pasar Buka (Bank Holiday: ${holidayCurrencies.join(", ")})`
        : "Pasar Buka (Live)",
    reopenWib: "",
    holidayCurrencies,
  };
}

async function computeWorkerForexVwap() {
  const usdMajors = ["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDCAD", "USDCHF", "USDJPY"];
  const cmeFutures = [
    { ccy: "EUR", sym: "6E=F" },
    { ccy: "GBP", sym: "6B=F" },
    { ccy: "AUD", sym: "6A=F" },
    { ccy: "NZD", sym: "6N=F" },
    { ccy: "CAD", sym: "6C=F" },
    { ccy: "CHF", sym: "6S=F" },
    { ccy: "JPY", sym: "6J=F" },
  ];

  const fetchYahoo15m = async (symbol) => {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=2d&interval=15m`, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const result = j?.chart?.result?.[0];
    return {
      metaPrice: Number(result?.meta?.regularMarketPrice || 0),
      timestamps: result?.timestamp || [],
      quote: result?.indicators?.quote?.[0] || {},
    };
  };

  const [spotResults, futResults] = await Promise.all([
    Promise.allSettled(usdMajors.map((s) => fetchYahoo15m(`${s}=X`))),
    Promise.allSettled(cmeFutures.map((f) => fetchYahoo15m(f.sym).then((d) => ({ ...d, ccy: f.ccy })))),
  ]);

  const ccyTpBuckets = { USD: new Map() };
  const latestCcySpot = { USD: 1 };
  const allBucketSet = new Set();

  for (let i = 0; i < spotResults.length; i++) {
    const r = spotResults[i];
    if (r.status !== "fulfilled") continue;
    const sym = usdMajors[i];
    const isBaseUsd = sym.startsWith("USD");
    const ccy = isBaseUsd ? sym.slice(3, 6) : sym.slice(0, 3);
    const { timestamps, quote, metaPrice } = r.value;
    const highs = quote.high || [];
    const lows = quote.low || [];
    const closes = quote.close || [];
    if (Number.isFinite(metaPrice) && metaPrice > 0) {
      latestCcySpot[ccy] = isBaseUsd ? 1 / metaPrice : metaPrice;
    }
    const map = new Map();
    for (let k = 0; k < timestamps.length; k++) {
      const c = closes[k];
      if (c == null || !Number.isFinite(c) || c <= 0) continue;
      const h = highs[k] != null && highs[k] > 0 ? highs[k] : c;
      const l = lows[k] != null && lows[k] > 0 ? lows[k] : c;
      const rawTp = (h + l + c) / 3;
      const bucket = Math.floor(timestamps[k] / 900) * 900;
      map.set(bucket, { tp: isBaseUsd ? 1 / rawTp : rawTp, close: isBaseUsd ? 1 / c : c });
      allBucketSet.add(bucket);
    }
    ccyTpBuckets[ccy] = map;
  }

  const ccyRvolBuckets = {};
  const ccyLatestRvol = {};
  const ccyPeakRvol = {};

  for (const r of futResults) {
    if (r.status !== "fulfilled") continue;
    const { ccy, timestamps, quote } = r.value;
    const vols = quote.volume || [];
    const activeBars = [];
    for (let k = 0; k < timestamps.length; k++) {
      const v = vols[k];
      if (v != null && Number.isFinite(v) && v > 0) {
        activeBars.push({ bucket: Math.floor(timestamps[k] / 900) * 900, vol: v });
      }
    }
    if (!activeBars.length) continue;
    const meanVol = activeBars.reduce((acc, b) => acc + b.vol, 0) / activeBars.length;
    if (meanVol <= 0) continue;
    const rvolMap = new Map();
    const rvols = [];
    for (const b of activeBars) {
      const rv = Math.min(4.5, Math.max(0.15, b.vol / meanVol));
      rvolMap.set(b.bucket, rv);
      rvols.push(rv);
    }
    ccyRvolBuckets[ccy] = rvolMap;
    const tail3 = rvols.slice(-3);
    const tail8 = rvols.slice(-8);
    ccyLatestRvol[ccy] = Number((tail3.reduce((s, x) => s + x, 0) / tail3.length).toFixed(2));
    ccyPeakRvol[ccy] = Number(Math.max(...tail8).toFixed(2));
  }

  const activeFutCcys = Object.keys(ccyRvolBuckets);
  if (activeFutCcys.length > 0) {
    const usdMap = new Map();
    const futBuckets = new Set();
    for (const c of activeFutCcys) {
      for (const b of ccyRvolBuckets[c].keys()) futBuckets.add(b);
    }
    for (const b of futBuckets) {
      let sum = 0, cnt = 0;
      for (const c of activeFutCcys) {
        const v = ccyRvolBuckets[c].get(b);
        if (v != null) { sum += v; cnt++; }
      }
      if (cnt > 0) usdMap.set(b, sum / cnt);
    }
    ccyRvolBuckets["USD"] = usdMap;
    ccyLatestRvol["USD"] = Number((activeFutCcys.reduce((s, c) => s + (ccyLatestRvol[c] || 1), 0) / activeFutCcys.length).toFixed(2));
    ccyPeakRvol["USD"] = Number((activeFutCcys.reduce((s, c) => s + (ccyPeakRvol[c] || 1), 0) / activeFutCcys.length).toFixed(2));
  }

  const sortedBuckets = Array.from(allBucketSet).sort((a, b) => a - b).slice(-96);
  const getRvolAtBucket = (ccy, bucket, fallback) => {
    const map = ccyRvolBuckets[ccy];
    if (!map) return { val: fallback, isFallback: true };
    const exact = map.get(bucket);
    if (exact != null) return { val: exact, isFallback: false };
    const prev1 = map.get(bucket - 900);
    if (prev1 != null) return { val: prev1, isFallback: false };
    return { val: fallback * 0.65, isFallback: true };
  };

  const pairs = {};
  for (const pairKey of ALL_28_FOREX_PAIRS) {
    const [a, b] = pairKey.split("/");
    const decimals = pairKey.includes("JPY") ? 3 : 5;
    const mapA = ccyTpBuckets[a];
    const mapB = ccyTpBuckets[b];
    if (!mapA && a !== "USD") continue;
    if (!mapB && b !== "USD") continue;

    let cumPV = 0, cumV = 0;
    let lastRvolA = ccyLatestRvol[a] || 1;
    let lastRvolB = ccyLatestRvol[b] || 1;
    let lastSpot = 0;
    const vwapTail = [];

    for (const bucket of sortedBuckets) {
      const ptA = a === "USD" ? { tp: 1, close: 1 } : mapA?.get(bucket);
      const ptB = b === "USD" ? { tp: 1, close: 1 } : mapB?.get(bucket);
      if (!ptA || !ptB || ptB.tp <= 0 || ptB.close <= 0) continue;
      const tp = ptA.tp / ptB.tp;
      lastSpot = ptA.close / ptB.close;
      const rvA = getRvolAtBucket(a, bucket, lastRvolA);
      const rvB = getRvolAtBucket(b, bucket, lastRvolB);
      if (!rvA.isFallback) lastRvolA = rvA.val;
      if (!rvB.isFallback) lastRvolB = rvB.val;
      const barRvol = (rvA.val + rvB.val) / 2;
      cumPV += tp * barRvol;
      cumV += barRvol;
      if (cumV > 0) {
        vwapTail.push({ price: lastSpot, vwap: cumPV / cumV });
      }
    }

    const spotUsdA = latestCcySpot[a];
    const spotUsdB = latestCcySpot[b];
    const spotPrice = spotUsdA && spotUsdB ? spotUsdA / spotUsdB : lastSpot;
    if (!spotPrice || cumV <= 0) continue;

    const vwap = cumPV / cumV;
    const vwapDiffPct = ((spotPrice - vwap) / vwap) * 100;
    const rvolNow = Number((((ccyLatestRvol[a] || 1) + (ccyLatestRvol[b] || 1)) / 2).toFixed(2));
    const rvolPeak = Number(Math.max(ccyPeakRvol[a] || 1, ccyPeakRvol[b] || 1).toFixed(2));

    pairs[pairKey] = {
      pair: pairKey,
      spotPrice: Number(spotPrice.toFixed(decimals)),
      vwap: Number(vwap.toFixed(decimals)),
      vwapDiffPct: Number(vwapDiffPct.toFixed(3)),
      rvolNow,
      rvolPeak,
      series: vwapTail.slice(-10),
    };
  }
  return pairs;
}

function getWibSessionInfo(nowMs = Date.now()) {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    hour12: false,
  }).format(new Date(nowMs));
  const hour = Number.parseInt(hourStr, 10) % 24;
  if (hour >= 19 && hour <= 23) {
    return { label: "Overlap London – New York · Likuiditas Puncak", isLiquid: true };
  }
  if (hour >= 13 && hour < 19) {
    return { label: "Sesi Eropa · London", isLiquid: true };
  }
  if (hour >= 0 && hour < 5) {
    return { label: "Sesi New York Akhir", isLiquid: false };
  }
  return { label: "Sesi Asia · Likuiditas Tipis", isLiquid: false };
}

function cleanTgCopy(raw) {
  return String(raw ?? "")
    .replace(/#(\d+)/g, "Peringkat $1")
    .replace(/[()]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function formatTelegramSignalMessage(signal) {
  const dirUpper = String(signal.direction || "").toUpperCase();
  const isBull = dirUpper.includes("BULL") || dirUpper.includes("BUY");
  const badge = isBull ? "*POTENSI BUY Naik*" : "*POTENSI SELL Turun*";
  const arrow = isBull ? "▲" : "▼";
  const tvSym = String(signal.pair || "EUR/USD").replace("/", "").toUpperCase();
  const sessionInfo = signal.sessionLabel || getWibSessionInfo().label;

  const lines = [
    `*ARAHMARKET FOREX SIGNAL · 24/7*`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `*Pair:* \`${signal.pair}\` · ${badge}`,
  ];
  if (signal.qualityLabel) lines.push(`*Kualitas:* ${escMd(cleanTgCopy(signal.qualityLabel))}`);
  if (signal.triggerReason) lines.push(`*Pemicu:* ${escMd(cleanTgCopy(signal.triggerReason))}`);
  if (signal.matchupText) lines.push(`*Matchup:* ${escMd(cleanTgCopy(signal.matchupText))}`);

  const spreadStr = `${(signal.value > 0 ? "+" : "") + Number(signal.value || 0).toFixed(2)}%`;
  const tfText =
    signal.alignedTfs !== undefined && signal.totalTfs
      ? ` · *Selaras:* \`${signal.alignedTfs} dari ${signal.totalTfs} TF\``
      : "";
  lines.push(`*Selisih Kekuatan:* \`${spreadStr}\`${tfText}`);
  if (signal.price) {
    lines.push(`*Harga Live:* \`${signal.price}\` · *Sesi:* ${escMd(sessionInfo)}`);
  } else {
    lines.push(`*Sesi Pasar:* ${escMd(sessionInfo)}`);
  }

  if (
    (signal.rawLineCrossWib && signal.rawLineCrossWib !== "—") ||
    (signal.latestRawRetestWib && signal.latestRawRetestWib !== "—")
  ) {
    lines.push(`━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`*Timing Indikator:*`);
    if (signal.rawLineCrossWib && signal.rawLineCrossWib !== "—") {
      const ago = signal.rawLineCrossAgo ? ` · ${escMd(signal.rawLineCrossAgo)}` : "";
      lines.push(`• *Cross Awal:* \`${signal.rawLineCrossWib}\`${ago}`);
    }
    if (signal.latestRawRetestWib && signal.latestRawRetestWib !== "—") {
      const ago = signal.latestRawRetestAgo ? ` · ${escMd(signal.latestRawRetestAgo)}` : "";
      lines.push(`• *Pantulan Lanjut:* \`${signal.latestRawRetestWib}\`${ago}`);
    }
  }
  if (signal.vwapInfo) {
    const diffPct = Number(signal.vwapInfo.vwapDiffPct || 0);
    const diffSign = diffPct >= 0 ? "+" : "";
    lines.push(`━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`*Validasi VWAP & Volume:*`);
    lines.push(`• *Status:* ${escMd(cleanTgCopy(signal.breakoutConfirmLabel || "Aktif"))}`);
    lines.push(`• *VWAP 24H:* \`${signal.vwapInfo.vwap}\` · jarak ${diffSign}${diffPct.toFixed(2)}%`);
    lines.push(
      `• *Volume RVOL:* \`${Number(signal.vwapInfo.rvolNow).toFixed(2)}x\` · puncak \`${Number(
        signal.vwapInfo.rvolPeak
      ).toFixed(2)}x\``
    );
  }
  lines.push(`━━━━━━━━━━━━━━━━━━━━`);
  lines.push(`*Keselarasan Timeframe:*`);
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
      : "Selisih kekuatan berbalik melewati 0,00% atau tren 1H–8H patah arah");
  lines.push(`━━━━━━━━━━━━━━━━━━━━`);
  lines.push(`*Batas Batal:* ${escMd(cleanTgCopy(invalidationText))}`);
  lines.push(`[Buka Chart TradingView](https://www.tradingview.com/chart/?symbol=FX:${tvSym})`);
  lines.push(`_${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }).replace(/:/g, ".")} WIB · Cloudflare 24/7_`);
  return lines.join("\n");
}

function formatTelegramEarlyShiftMessage(shift) {
  const isWeaken = shift.earlyWarning === "weakening";
  const titleBadge = isWeaken ? "*MULAI MELEMAH DARI PUNCAK*" : "*MULAI MENGUAT DARI DASAR*";
  const pairClean = String(shift.recommendedPair || "EUR/USD").replace("/", "").toUpperCase();
  return [
    `*ARAHMARKET · DETEKSI DINI PEMBALIKAN*`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `*Mata Uang:* \`${shift.code}\` · ${titleBadge}`,
    `*Posisi Kekuatan:* Peringkat ${shift.currRank} dari sebelumnya peringkat ${shift.extremeRank}`,
    `*Momentum 15M–30M:* \`${shift.rawDelta30m >= 0 ? "+" : ""}${Number(shift.rawDelta30m).toFixed(2)}%\` · *Mulai Bergeser:* \`${shift.earlyTurnWib}\``,
    `*Pemicu:* ${escMd(shift.detailText)}`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `*Rekomendasi Pantau:* \`${shift.recommendedPair}\` · ${escMd(shift.recommendedAction)}`,
    `[Buka Chart TradingView](https://www.tradingview.com/chart/?symbol=FX:${pairClean})`,
    `_${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }).replace(/:/g, ".")} WIB · Cloudflare 24/7_`,
  ].join("\n");
}

async function sendTelegramMessage(botToken, chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "Markdown",
      disable_web_page_preview: true,
    }),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error("Telegram API redirect diblokir demi keamanan token.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(sanitizeWorkerText(data.description || `Telegram HTTP ${res.status}`));
  }
  return data;
}

async function getWorkerTgConfig(kv, env) {
  let saved = null;
  if (kv) {
    try {
      saved = await kv.get(TG_CONFIG_KEY, { type: "json" });
      if (saved && typeof saved === "object" && ("botToken" in saved || "chatId" in saved)) {
        const sanitizedRules = {
          enabled: Boolean(saved.enabled),
          triggerOnCross: saved.triggerOnCross !== false,
          triggerOnRetestExpand: saved.triggerOnRetestExpand !== false,
          triggerOnStrongVwap: saved.triggerOnStrongVwap !== false,
          triggerOnEarlyShift: Boolean(saved.triggerOnEarlyShift),
          requireAPlusQuality: saved.requireAPlusQuality !== false,
          onlyLiquidSessions: Boolean(saved.onlyLiquidSessions),
          minRvol: Number.isFinite(Number(saved.minRvol)) ? Number(saved.minRvol) : 1.0,
          cooldownMinutes: Number.isFinite(Number(saved.cooldownMinutes)) ? Number(saved.cooldownMinutes) : 30,
          targetMode: ["top3", "all28", "custom"].includes(saved.targetMode) ? saved.targetMode : "top3",
          customPairs: Array.isArray(saved.customPairs) ? saved.customPairs : [],
        };
        await kv.put(TG_CONFIG_KEY, JSON.stringify(sanitizedRules)).catch(() => {});
        saved = sanitizedRules;
      }
    } catch {}
  }
  const botToken = String(env.TG_BOT_TOKEN || "").trim();
  const chatId = String(env.TG_CHAT_ID || "").trim();
  return {
    enabled: saved ? Boolean(saved.enabled) : Boolean(botToken && chatId),
    botToken,
    chatId,
    triggerOnCross: saved?.triggerOnCross !== false,
    triggerOnRetestExpand: saved?.triggerOnRetestExpand !== false,
    triggerOnStrongVwap: saved?.triggerOnStrongVwap !== false,
    triggerOnEarlyShift: Boolean(saved?.triggerOnEarlyShift),
    requireAPlusQuality: saved?.requireAPlusQuality !== false,
    onlyLiquidSessions: Boolean(saved?.onlyLiquidSessions),
    minRvol: Number.isFinite(Number(saved?.minRvol)) ? Number(saved.minRvol) : 1.0,
    cooldownMinutes: Number.isFinite(Number(saved?.cooldownMinutes)) ? Number(saved.cooldownMinutes) : 30,
    targetMode: ["top3", "all28", "custom"].includes(saved?.targetMode) ? saved.targetMode : "top3",
    customPairs: Array.isArray(saved?.customPairs) ? saved.customPairs : [],
  };
}

async function runWorkerTelegramScan(env, forceSendTop1 = false) {
  const kv = env.DASHBOARD_KV;
  const cfg = await getWorkerTgConfig(kv, env);
  const summary = { ok: true, scanned: 0, sent: 0, candidates: [], errors: [], marketStatus: null };

  if (!cfg.enabled && !forceSendTop1) {
    return { ...summary, ok: true, skipped: "disabled" };
  }
  if (!cfg.botToken || !cfg.chatId) {
    return { ...summary, ok: false, errors: ["Bot Token / Chat ID belum terpasang di Worker."] };
  }

  let csSeries = [];
  try {
    const csRes = await fetch(`https://currency-strength.com/php/chart1d.json?id=${Date.now()}`, {
      headers: { "User-Agent": "Mozilla/5.0", Referer: "https://currency-strength.com/en/" },
    });
    if (csRes.ok) csSeries = await csRes.json();
  } catch (e) {
    summary.errors.push(`CS fetch error: ${e.message}`);
  }

  const marketStatus = await getMarketStatusForWorker(kv, csSeries);
  summary.marketStatus = marketStatus;
  if (!marketStatus.isOpen) {
    return {
      ...summary,
      skipped: marketStatus.statusLabel,
      errors: forceSendTop1 ? [`${marketStatus.statusLabel}: Tidak ada sinyal dikirim pada hari libur.`] : [],
    };
  }

  const sessionInfo = getWibSessionInfo();
  if (!forceSendTop1 && cfg.onlyLiquidSessions && !sessionInfo.isLiquid) {
    return { ...summary, ok: true, skipped: sessionInfo.label };
  }

  if (!Array.isArray(csSeries) || csSeries.length < 2) {
    return { ...summary, errors: ["Data Currency Strength tidak tersedia."] };
  }

  const vwapPairs = await computeWorkerForexVwap().catch(() => ({}));
  const holidayCcySet = new Set(marketStatus.holidayCurrencies || []);

  const evalSeriesAt = (values, idx, offsets) => {
    const latest = values[idx][1];
    let sum = 0;
    for (const off of offsets) sum += latest - values[Math.max(0, idx - off)][1];
    return sum / offsets.length;
  };

  const allOffsets = [1, 2, 3, 12, 24, 36, 48, 72, 96];
  const ccyStrengths = csSeries.map((s) => {
    const lastIdx = Math.max(0, s.values.length - 1);
    const scalp = s.values.length >= 2 ? evalSeriesAt(s.values, lastIdx, [1, 2, 3]) : 0;
    const intra = s.values.length >= 2 ? evalSeriesAt(s.values, lastIdx, [12, 24, 36]) : 0;
    const swing = s.values.length >= 2 ? evalSeriesAt(s.values, lastIdx, [48, 72, 96]) : 0;
    return { code: s.key, scalp, intra, swing, composite: (scalp + intra + swing) / 3, values: s.values };
  });
  ccyStrengths.sort((a, b) => b.composite - a.composite);
  const rankMap = {};
  ccyStrengths.forEach((c, i) => { rankMap[c.code] = i + 1; });

  const fmtDotWib = (ms) => fmtWibTime(ms).replace(":", ".");
  const earlyShiftByCode = {};
  const minLenAll = Math.min(...ccyStrengths.map((c) => c.values.length));
  if (Number.isFinite(minLenAll) && minLenAll >= 20) {
    const startIdx = Math.min(minLenAll - 8, 12);
    const lastIdx = minLenAll - 1;
    const lookbackStart = Math.max(startIdx, lastIdx - 48);
    const timelineScores = {};
    const timelineRanks = {};
    for (const c of ccyStrengths) {
      timelineScores[c.code] = new Array(minLenAll).fill(0);
      timelineRanks[c.code] = new Array(minLenAll).fill(4);
    }
    for (let idx = startIdx; idx < minLenAll; idx++) {
      const bar = ccyStrengths
        .map((c) => ({ code: c.code, score: Number(evalSeriesAt(c.values, idx, allOffsets).toFixed(2)), raw: c.values[idx][1] }))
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
      const rawDelta15m = Number((rawNow - c.values[Math.max(startIdx, lastIdx - 3)][1]).toFixed(2));
      const rawDelta30m = Number((rawNow - c.values[Math.max(startIdx, lastIdx - 6)][1]).toFixed(2));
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

      let earlyWarning = null;
      if (canEarlyWeaken && canEarlyStrengthen) earlyWarning = rawDelta30m <= 0 ? "weakening" : "strengthening";
      else if (canEarlyWeaken) earlyWarning = "weakening";
      else if (canEarlyStrengthen) earlyWarning = "strengthening";

      if (earlyWarning === "weakening") {
        let turnIdx = Math.min(lastIdx, peakIdx + 1);
        for (let t = peakIdx + 1; t <= lastIdx; t++) if (scores[t] <= peakScore - 0.02) { turnIdx = t; break; }
        earlyShiftByCode[c.code] = {
          code: c.code,
          currRank,
          extremeRank: peakRank,
          earlyWarning,
          rawDelta30m,
          earlyTurnWib: fmtDotWib(c.values[turnIdx][0]),
          detailText: `Momentum ${c.code} turun dari puncak peringkat ${peakRank} dengan laju 30M ${rawDelta30m.toFixed(2)}%`,
          priority: fadeFromPeak + Math.max(0, rankSlip) * 0.12 + Math.abs(Math.min(0, rawDelta30m)),
        };
      } else if (earlyWarning === "strengthening") {
        let turnIdx = Math.min(lastIdx, troughIdx + 1);
        for (let t = troughIdx + 1; t <= lastIdx; t++) if (scores[t] >= troughScore + 0.02) { turnIdx = t; break; }
        earlyShiftByCode[c.code] = {
          code: c.code,
          currRank,
          extremeRank: troughRank,
          earlyWarning,
          rawDelta30m,
          earlyTurnWib: fmtDotWib(c.values[turnIdx][0]),
          detailText: `Pantulan ${c.code} menguat dari dasar peringkat ${troughRank} dengan laju 30M +${rawDelta30m.toFixed(2)}%`,
          priority: bounceFromTrough + Math.max(0, rankClimb) * 0.12 + Math.max(0, rawDelta30m),
        };
      }
    }
  }

  const evaluatedPairs = [];
  for (const pairKey of ALL_28_FOREX_PAIRS) {
    const [a, b] = pairKey.split("/");
    if (holidayCcySet.has(a) || holidayCcySet.has(b)) continue;
    const sA = ccyStrengths.find((c) => c.code === a);
    const sB = ccyStrengths.find((c) => c.code === b);
    if (!sA || !sB) continue;

    const rankA = rankMap[a] || 4;
    const rankB = rankMap[b] || 5;
    const isStrongVsWeak = (rankA <= 3 && rankB >= 6) || (rankB <= 3 && rankA >= 6);
    const spreadVal = Number((sA.composite - sB.composite).toFixed(2));
    const entryAction = spreadVal > 0.01 ? "BUY" : spreadVal < -0.01 ? "SELL" : "WAIT";
    if (entryAction === "WAIT") continue;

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
      if ((entryAction === "BUY" && diffTf > 0.005) || (entryAction === "SELL" && diffTf < -0.005)) alignedTfs++;
    }
    const swingSpread = Number((sA.swing - sB.swing).toFixed(2));
    const intraSpread = Number((sA.intra - sB.intra).toFixed(2));
    const scalpSpread = Number((sA.scalp - sB.scalp).toFixed(2));
    const swingAligned = entryAction === "BUY" ? swingSpread > 0.005 : swingSpread < -0.005;
    const intraAligned = entryAction === "BUY" ? intraSpread > 0.005 : intraSpread < -0.005;
    const scalpAligned = entryAction === "BUY" ? scalpSpread > 0.005 : scalpSpread < -0.005;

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
      ? (entryAction === "BUY" && vwapInfo.vwapDiffPct > 0.005) || (entryAction === "SELL" && vwapInfo.vwapDiffPct < -0.005)
      : false;
    const rvolNow = vwapInfo?.rvolNow ?? 0;
    const hasMinRvol = vwapInfo ? rvolNow >= cfg.minRvol : false;
    const hasHighVol = vwapInfo
      ? rvolNow >= cfg.minRvol && (rvolNow >= 1.1 || vwapInfo.rvolPeak >= Math.max(1.25, cfg.minRvol))
      : false;
    const isOverextended = vwapInfo ? Math.abs(vwapInfo.vwapDiffPct) >= 0.42 : false;

    let hadRecentVwapSnapback = false;
    if (vwapInfo?.series && vwapInfo.series.length >= 4) {
      const tail = vwapInfo.series.slice(-8);
      const dirSign = entryAction === "SELL" ? -1 : 1;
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

    const strongCode = entryAction === "BUY" ? a : b;
    const weakCode = entryAction === "BUY" ? b : a;
    const counterShiftRisk =
      earlyShiftByCode[strongCode]?.earlyWarning === "weakening" ||
      earlyShiftByCode[weakCode]?.earlyWarning === "strengthening";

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
      ? "Grade A+ · Konfluensi Penuh"
      : vwapConfirms && swingAligned && intraAligned && !hadRecentVwapSnapback && !isOverextended
      ? "Grade A · Searah VWAP & Tren 1H–8H"
      : !vwapConfirms || hadRecentVwapSnapback || isOverextended
      ? "Grade C · Waspada Fakeout"
      : "Grade B · Konfirmasi Parsial";

    const strongSide = rankA < rankB ? `${a} peringkat ${rankA}` : `${b} peringkat ${rankB}`;
    const weakSide = rankA < rankB ? `${b} peringkat ${rankB}` : `${a} peringkat ${rankA}`;
    const vwapTierLabel = !vwapInfo
      ? "VWAP Memuat"
      : hadRecentVwapSnapback
      ? "WASPADA SNAPBACK VWAP"
      : isOverextended
      ? "HARGA SUDAH TERLALU JAUH DARI VWAP"
      : vwapConfirms && hasHighVol
      ? "EKSPANSI KUAT · VWAP & VOL"
      : vwapConfirms
      ? "TERKONFIRMASI VWAP"
      : "BELUM TEMBUS VWAP";

    const horizons = [
      {
        title: "Swing 4H–8H",
        dir: swingAligned ? `Searah ${entryAction}` : "Berlawanan",
        detail: `${swingSpread >= 0 ? "+" : ""}${swingSpread.toFixed(2)}%`,
      },
      {
        title: "Intraday 1H–3H",
        dir: intraAligned ? `Searah ${entryAction}` : "Berlawanan",
        detail: `${intraSpread >= 0 ? "+" : ""}${intraSpread.toFixed(2)}%`,
      },
      {
        title: "Scalping 5M–15M",
        dir: scalpAligned ? `Searah ${entryAction}` : "Koreksi",
        detail: `${scalpSpread >= 0 ? "+" : ""}${scalpSpread.toFixed(2)}%`,
      },
    ];

    const invalidationText = vwapInfo?.vwap
      ? entryAction === "BUY"
        ? `Harga tutup di bawah VWAP ${vwapInfo.vwap} atau selisih 1H–8H berbalik negatif`
        : `Harga tutup di atas VWAP ${vwapInfo.vwap} atau selisih 1H–8H berbalik positif`
      : "Selisih kekuatan berbalik melewati 0,00% atau tren 1H–8H patah arah";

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
      rawLineCrossWib: fmtDotWib(crossTs),
      rawLineCrossAgo: fmtAgo(crossAgeMins),
      crossAgeMins,
      latestRawRetestWib: latestRetestTs > 0 ? fmtDotWib(latestRetestTs) : "—",
      latestRawRetestAgo: latestRetestTs > 0 ? fmtAgo(retestAgeMins) : "—",
      retestAgeMins,
      vwapInfo,
      vwapConfirms,
      hasHighVol,
      breakoutConfirmLabel: vwapTierLabel,
      sortScore,
    });
  }

  evaluatedPairs.sort((x, y) => y.sortScore - x.sortScore);
  const strongWeakPool = evaluatedPairs.filter((p) => p.isStrongVsWeak);
  const pool =
    cfg.targetMode === "custom" && cfg.customPairs.length > 0
      ? evaluatedPairs.filter((p) => cfg.customPairs.includes(p.pair))
      : cfg.targetMode === "all28"
      ? strongWeakPool
      : (strongWeakPool.length >= 3 ? strongWeakPool : evaluatedPairs).slice(0, 3);

  summary.scanned = pool.length;

  const state = (kv ? await kv.get(TG_STATE_KEY, { type: "json" }).catch(() => null) : null) || {
    cooldowns: {},
    logs: [],
    lastScanAt: 0,
  };
  const now = Date.now();
  const cooldownMs = Math.max(5, cfg.cooldownMinutes) * 60000;
  let stateDirty = false;

  for (const [k, ts] of Object.entries(state.cooldowns || {})) {
    if (now - Number(ts) > 4 * 3600000) delete state.cooldowns[k];
  }

  const pushLog = (entry) => {
    state.logs = [
      { id: `cf_${now}_${Math.random().toString(36).slice(2, 6)}`, timestamp: now, timeWib: fmtWibFullTime(now), ...entry },
      ...(Array.isArray(state.logs) ? state.logs : []),
    ].slice(0, 25);
    stateDirty = true;
  };

  for (const item of pool) {
    if (!forceSendTop1 && cfg.requireAPlusQuality && !item.isAPlus) continue;

    let triggerType = "";
    let triggerReason = "";
    if (cfg.triggerOnRetestExpand && item.retestAgeMins <= 45 && (!cfg.requireAPlusQuality || item.isAPlus)) {
      triggerType = "retest_expand";
      triggerReason = `Pantulan Lanjut Setelah Retest · ${item.latestRawRetestWib}`;
    } else if (cfg.triggerOnStrongVwap && item.vwapConfirms && item.hasHighVol && item.swingAligned && item.intraAligned) {
      triggerType = "vwap_rvol_breakout";
      triggerReason = `Ekspansi Kuat Searah VWAP & RVOL ${item.vwapInfo.rvolNow}x`;
    } else if (cfg.triggerOnCross && item.crossAgeMins <= 45 && (!cfg.requireAPlusQuality || item.isAPlus)) {
      triggerType = "fresh_cross";
      triggerReason = `Cross Indikator Baru Terkonfirmasi · ${item.rawLineCrossWib}`;
    }
    if (!triggerType) continue;

    summary.candidates.push(`${item.pair} · ${triggerType}`);
    const cdKey = `${item.pair}::${item.direction}`;
    const lastSentAt = Number(state.cooldowns?.[cdKey] || 0);
    if (!forceSendTop1 && now - lastSentAt < cooldownMs) continue;

    try {
      await sendTelegramMessage(cfg.botToken, cfg.chatId, formatTelegramSignalMessage({ ...item, triggerReason }));
      state.cooldowns[cdKey] = now;
      summary.sent++;
      pushLog({ pair: item.pair, triggerType, direction: item.direction, detail: `${item.qualityLabel} · ${triggerReason}`, ok: true });
      if (forceSendTop1) break;
    } catch (e) {
      summary.errors.push(`${item.pair}: ${e.message}`);
      pushLog({ pair: item.pair, triggerType, direction: item.direction, detail: triggerReason, ok: false, error: e.message });
    }
  }

  if (cfg.triggerOnEarlyShift && !forceSendTop1) {
    const earlyCandidates = Object.values(earlyShiftByCode).sort((x, y) => y.priority - x.priority);
    const strongestCode = ccyStrengths[0]?.code || "USD";
    const weakestCode = ccyStrengths[ccyStrengths.length - 1]?.code || "JPY";
    for (const es of earlyCandidates.slice(0, 2)) {
      const cdKey = `${es.code}::early_${es.earlyWarning}`;
      const lastSentAt = Number(state.cooldowns?.[cdKey] || 0);
      if (now - lastSentAt < cooldownMs) continue;
      const partner = es.earlyWarning === "weakening" ? weakestCode : strongestCode;
      const candidateDirect = `${es.code}/${partner}`;
      const candidateInverse = `${partner}/${es.code}`;
      const recPair = ALL_28_FOREX_PAIRS.includes(candidateDirect)
        ? candidateDirect
        : ALL_28_FOREX_PAIRS.includes(candidateInverse)
        ? candidateInverse
        : "EUR/USD";
      const isBase = recPair.startsWith(es.code);
      const recAction =
        es.earlyWarning === "weakening"
          ? isBase
            ? "Waspada Potensi SELL atau Ambil Profit BUY"
            : "Waspada Potensi BUY atau Ambil Profit SELL"
          : isBase
          ? "Pantau Peluang Rebound BUY Awal"
          : "Pantau Peluang Rebound SELL Awal";
      try {
        await sendTelegramMessage(
          cfg.botToken,
          cfg.chatId,
          formatTelegramEarlyShiftMessage({ ...es, recommendedPair: recPair, recommendedAction: recAction })
        );
        state.cooldowns[cdKey] = now;
        summary.sent++;
        summary.candidates.push(`${es.code} · early_${es.earlyWarning}`);
        pushLog({
          pair: recPair,
          triggerType: `early_${es.earlyWarning}`,
          direction: es.earlyWarning === "weakening" ? "MELEMAH" : "MENGUAT",
          detail: es.detailText,
          ok: true,
        });
      } catch (e) {
        summary.errors.push(`${es.code}: ${e.message}`);
      }
    }
  }

  if (forceSendTop1 && summary.sent === 0 && pool.length > 0) {
    const top1 = pool.find((p) => p.isAPlus) || pool.find((p) => p.vwapConfirms) || pool[0];
    const reason = top1.isAPlus
      ? "Scan Manual 24/7: Setup Terkuat Grade A+ Konfluensi Penuh"
      : top1.vwapConfirms
      ? "Scan Manual 24/7: Setup Terkuat Searah VWAP"
      : "Scan Manual 24/7: Setup Terkuat Saat Ini";
    try {
      await sendTelegramMessage(cfg.botToken, cfg.chatId, formatTelegramSignalMessage({ ...top1, triggerReason: reason }));
      summary.sent++;
      summary.candidates.push(`${top1.pair} · manual_top1`);
      pushLog({ pair: top1.pair, triggerType: "manual_top1", direction: top1.direction, detail: `${top1.qualityLabel} · ${reason}`, ok: true });
    } catch (e) {
      summary.errors.push(e.message);
      pushLog({ pair: top1.pair, triggerType: "manual_top1", direction: top1.direction, detail: reason, ok: false, error: e.message });
    }
  }

  if (kv && stateDirty) {
    state.lastScanAt = now;
    await kv.put(TG_STATE_KEY, JSON.stringify(state)).catch(() => {});
  }

  return summary;
}

function getWorkerSecret(env) {
  return String(env?.FLOW_API_KEY || env?.API_KEY || "").trim();
}

async function constantTimeSecretEqual(candidate, secret) {
  if (typeof candidate !== "string" || typeof secret !== "string" || !candidate || !secret) {
    return false;
  }
  const enc = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(candidate)),
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = candidate.length ^ secret.length;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

async function checkWorkerAuth(request, env) {
  const secretKey = getWorkerSecret(env);
  if (!secretKey) return false;
  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const headerKey = (request.headers.get("X-Api-Key") || "").trim();
  const provided = headerKey || bearer;
  if (!provided) return false;
  return constantTimeSecretEqual(provided, secretKey);
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runWorkerTelegramScan(env, false).catch((err) =>
        console.error("CRON_TG_ERROR:", sanitizeWorkerText(err?.message || err))
      )
    );
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const kv = env.DASHBOARD_KV;
    const corsHeaders = resolveCorsHeaders(request, env);
    const requestOrigin = request.headers.get("Origin");
    const reply = (data, status = 200, extra = {}) => json(data, status, extra, corsHeaders);

    if (request.method === "OPTIONS") {
      if (requestOrigin && !isOriginAllowed(requestOrigin, env)) {
        return reply({ status: "error", message: "Origin tidak diizinkan." }, 403);
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (requestOrigin && !isOriginAllowed(requestOrigin, env)) {
      return reply({ status: "error", message: "Origin CORS tidak diizinkan." }, 403);
    }

    try {
      if (request.method === "GET" && path === "/") {
        return reply({
          status: "ok",
          service: "ArahMarket Flow Monitor & 24/7 Telegram Scanner",
          version: VERSION,
          mode: "15 Prime Assets + 24/7 Forex Cron",
          storage: "Cloudflare KV; shared view + 60s edge cache (secrets via Worker env)",
          binding: "DASHBOARD_KV",
          kvConfigured: Boolean(kv),
          apiKeyConfigured: Boolean(getWorkerSecret(env)),
          endpoints: {
            webhook: "POST /fm (Header: X-Api-Key)",
            alternative: "POST /webhook (Header: X-Api-Key)",
            latest: "GET /latest",
            history: "GET /history?limit=288",
            streaks: "GET /streaks",
            health: "GET /health",
            tgStatus: "GET /tg-status (Header: X-Api-Key)",
            tgConfig: "POST /tg-config (Header: X-Api-Key)",
            tgScan: "POST /tg-scan (Header: X-Api-Key)",
          },
        });
      }

      // --- 24/7 Telegram Cron Scanner Endpoints ---
      if (request.method === "GET" && path === "/tg-status") {
        if (!kv) fail("Binding KV DASHBOARD_KV belum terpasang.", 503);
        if (!getWorkerSecret(env)) fail("Secret FLOW_API_KEY belum dipasang.", 503);
        if (!(await checkWorkerAuth(request, env))) fail("API key tidak valid.", 401);
        const cfg = await getWorkerTgConfig(kv, env);
        const state = (await kv.get(TG_STATE_KEY, { type: "json" }).catch(() => null)) || { logs: [], lastScanAt: 0 };
        const marketStatus = await getMarketStatusForWorker(kv, []);
        return reply({
          ok: true,
          version: VERSION,
          alwaysOn247: true,
          enabled: cfg.enabled,
          configured: Boolean(cfg.botToken && cfg.chatId),
          maskedBotToken: cfg.botToken ? maskToken(cfg.botToken) : "",
          maskedChatId: cfg.chatId ? maskToken(cfg.chatId) : "",
          triggerOnCross: cfg.triggerOnCross,
          triggerOnRetestExpand: cfg.triggerOnRetestExpand,
          triggerOnStrongVwap: cfg.triggerOnStrongVwap,
          triggerOnEarlyShift: cfg.triggerOnEarlyShift,
          requireAPlusQuality: cfg.requireAPlusQuality,
          onlyLiquidSessions: cfg.onlyLiquidSessions,
          minRvol: cfg.minRvol,
          cooldownMinutes: cfg.cooldownMinutes,
          targetMode: cfg.targetMode,
          lastScanAt: state.lastScanAt || 0,
          logs: Array.isArray(state.logs) ? state.logs : [],
          marketStatus,
        });
      }

      if (request.method === "POST" && path === "/tg-config") {
        if (!kv) fail("Binding KV DASHBOARD_KV belum terpasang.", 503);
        if (!getWorkerSecret(env)) fail("Secret FLOW_API_KEY belum dipasang.", 503);
        if (!(await checkWorkerAuth(request, env))) fail("API key tidak valid.", 401);
        const body = await request.json().catch(() => ({}));
        const existing = await getWorkerTgConfig(kv, env);
        // Security hygiene: never store plaintext botToken or chatId in KV.
        const nextRules = {
          enabled: typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
          triggerOnCross: typeof body.triggerOnCross === "boolean" ? body.triggerOnCross : existing.triggerOnCross,
          triggerOnRetestExpand: typeof body.triggerOnRetestExpand === "boolean" ? body.triggerOnRetestExpand : existing.triggerOnRetestExpand,
          triggerOnStrongVwap: typeof body.triggerOnStrongVwap === "boolean" ? body.triggerOnStrongVwap : existing.triggerOnStrongVwap,
          triggerOnEarlyShift: typeof body.triggerOnEarlyShift === "boolean" ? body.triggerOnEarlyShift : existing.triggerOnEarlyShift,
          requireAPlusQuality: typeof body.requireAPlusQuality === "boolean" ? body.requireAPlusQuality : existing.requireAPlusQuality,
          onlyLiquidSessions: typeof body.onlyLiquidSessions === "boolean" ? body.onlyLiquidSessions : existing.onlyLiquidSessions,
          minRvol: Number.isFinite(Number(body.minRvol)) ? Number(body.minRvol) : existing.minRvol,
          cooldownMinutes: Number.isFinite(Number(body.cooldownMinutes)) ? Math.max(5, Math.min(240, Number(body.cooldownMinutes))) : existing.cooldownMinutes,
          targetMode: ["top3", "all28", "custom"].includes(body.targetMode) ? body.targetMode : existing.targetMode,
          customPairs: Array.isArray(body.customPairs) ? body.customPairs : existing.customPairs,
        };
        await kv.put(TG_CONFIG_KEY, JSON.stringify(nextRules));
        return reply({
          ok: true,
          enabled: nextRules.enabled,
          requireAPlusQuality: nextRules.requireAPlusQuality,
          onlyLiquidSessions: nextRules.onlyLiquidSessions,
          triggerOnEarlyShift: nextRules.triggerOnEarlyShift,
          configured: Boolean(existing.botToken && existing.chatId),
          maskedBotToken: existing.botToken ? maskToken(existing.botToken) : "",
          maskedChatId: existing.chatId ? maskToken(existing.chatId) : "",
          message: "Aturan operasional Telegram 24/7 tersimpan di Cloudflare KV (kredensial tetap aman di Worker Secrets).",
        });
      }

      if (request.method === "POST" && path === "/tg-scan") {
        if (!kv) fail("Binding KV DASHBOARD_KV belum terpasang.", 503);
        if (!getWorkerSecret(env)) fail("Secret FLOW_API_KEY belum dipasang.", 503);
        if (!(await checkWorkerAuth(request, env))) fail("API key tidak valid.", 401);
        const body = await request.json().catch(() => ({}));
        const result = await runWorkerTelegramScan(env, body.force !== false);
        return reply(result);
      }

      const writePaths = ["/fm", "/webhook"];
      const readPaths = ["/latest", "/history", "/streaks", "/health"];
      if (!writePaths.includes(path) && !readPaths.includes(path)) {
        return reply({ status: "error", message: "Not Found" }, 404);
      }
      const expectedMethod = writePaths.includes(path) ? "POST" : "GET";
      if (request.method !== expectedMethod) {
        return reply({ status: "error", message: `Gunakan metode ${expectedMethod}.` }, 405, { Allow: expectedMethod });
      }
      if (!kv) fail("Binding KV DASHBOARD_KV belum terpasang.", 503);

      if (request.method === "POST") {
        if (!getWorkerSecret(env)) fail("Secret FLOW_API_KEY belum dipasang.", 503);
        if (!(await checkWorkerAuth(request, env))) fail("API key tidak valid.", 401);

        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > MAX_BODY_BYTES) fail("Payload terlalu besar.", 413);
        let payload;
        try {
          payload = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          fail("Body harus berupa JSON yang valid.");
        }
        const snapshot = parsePayload(payload);

        let previous = [];
        try {
          const existingView = await kv.get(VIEW_KEY, { type: "json" });
          if (existingView && Array.isArray(existingView.history)) {
            previous = existingView.history;
          } else {
            previous = await readSnapshots(kv, 25);
          }
        } catch {
          previous = [];
        }

        const cutoff = Date.now() - RETENTION_SECONDS * 1000;
        const byTime = new Map(
          (Array.isArray(previous) ? previous : [])
            .filter((x) => x && typeof x.barTimestamp === "number" && x.barTimestamp >= cutoff)
            .map((x) => [x.barTimestamp, x])
        );
        byTime.set(snapshot.barTimestamp, snapshot);
        const history = [...byTime.values()].sort((a, b) => a.barTimestamp - b.barTimestamp).slice(-MAX_HISTORY);

        const view = { version: VERSION, history };
        await kv.put(barKey(snapshot.barTimestamp), JSON.stringify(snapshot), { expirationTtl: RETENTION_SECONDS });
        await kv.put(VIEW_KEY, JSON.stringify(view), { expirationTtl: RETENTION_SECONDS });

        try {
          const cache = globalThis.caches?.default;
          if (cache && ctx?.waitUntil) ctx.waitUntil(cache.delete(viewCacheKey(url)).catch(() => {}));
        } catch {}

        return reply({
          status: "ok",
          stored: true,
          received: snapshot.crypto.length + snapshot.metals.length + snapshot.inst.length,
          barTimestamp: snapshot.barTimestamp,
          complete: snapshot.complete,
          synchronized: snapshot.synchronized,
          mtfComplete: snapshot.mtfComplete,
          time: snapshot.time,
        });
      }

      let limit = MAX_HISTORY;
      if (path === "/history") {
        limit = Number(url.searchParams.get("limit") ?? "100");
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY) {
          fail(`limit harus angka bulat 1 sampai ${MAX_HISTORY}.`);
        }
      }
      const view = await readView(kv, url, ctx);
      const history = activeHistory(view);
      const latest = history.at(-1) || null;
      if (path === "/health") {
        return reply({
          status: "healthy",
          version: VERSION,
          kvConfigured: true,
          apiKeyConfigured: Boolean(getWorkerSecret(env)),
          timestamp: Date.now(),
          hasData: Boolean(latest),
          latestBarTimestamp: latest?.barTimestamp ?? null,
          lastReceivedAt: latest?.timestamp ?? null,
          viewReady: Boolean(view),
          edgeCacheSeconds: EDGE_TTL,
        });
      }
      if (path === "/latest") {
        if (!latest) {
          return reply({
            status: "waiting_for_data",
            message: "Menunggu webhook pertama atau data sudah kedaluwarsa.",
          });
        }
        return reply({
          ...latest,
          ageSeconds: Math.max(0, Math.floor((Date.now() - latest.timestamp) / 1000)),
          stale: Date.now() - latest.barTimestamp > BAR_MS * 3,
        });
      }
      if (path === "/history") return reply(history.slice(-limit));
      if (path === "/streaks") {
        return reply({
          status: "ok",
          barTimestamp: latest?.barTimestamp ?? null,
          definition: "Jumlah bar aset 5M berbeda dan berurutan dengan arah sama; timestamp berulang tidak menambah hitungan.",
          streaks: streaksFrom(history),
        });
      }
    } catch (error) {
      const status = error.status || 500;
      const safeMsg = sanitizeWorkerText(error.message || String(error));
      console.error(JSON.stringify({ event: "FLOW_ERROR", version: VERSION, status, message: safeMsg }));
      return reply({ status: "error", message: safeMsg }, status);
    }
  },
};
