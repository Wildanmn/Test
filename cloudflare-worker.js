/**
 * ArahMarket KV v3.2 — compatible with Pine KV v3.1.
 * Binding: DASHBOARD_KV; secret: FLOW_API_KEY or API_KEY.
 * One active combined alert, every 5 minutes. No cron required.
 * Archive retained 48h; public history limited to 100 snapshots.
 * KV is eventually consistent: not an atomic multi-writer database.
 */
const VERSION = "3.2.1";
const VIEW_KEY = "arahmarket:v32:view";
const EDGE_TTL = 60;
const PREFIX = "arahmarket:v31:bar:";
const BAR_MS = 300000;
const RETENTION_SECONDS = 172800; // 48 jam
const MAX_HISTORY = 100;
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
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Api-Key",
};
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS,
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
function dir(value) {
  if (value === null || value === undefined) return null;
  return value > 0 ? "LONG" : value < 0 ? "SHORT" : "NEUTRAL";
}
function wib(timestamp) {
  return new Date(timestamp).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " WIB";
}
function barKey(timestamp) {
  return PREFIX + String(9999999999999 - timestamp).padStart(13, "0");
}
function parseItem(item, category) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    fail("Setiap item aset harus berupa object.");
  }
  const pair = String(item.p || item.pair || "")
    .trim()
    .toUpperCase();
  if (!PAIRS[category].includes(pair)) {
    fail(`Pair ${pair || "(kosong)"} tidak valid untuk ${category}.`);
  }
  const price = num(item.c ?? item.price);
  const open = num(item.o);
  if (price === null || price <= 0) {
    fail(`Harga ${pair} harus berupa angka positif.`);
  }
  if (
    item.tf !== undefined &&
    (!item.tf || typeof item.tf !== "object" || Array.isArray(item.tf))
  ) {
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
  if (
    !payload.categories ||
    typeof payload.categories !== "object" ||
    Array.isArray(payload.categories)
  ) {
    fail(
      "Kirim satu payload gabungan dengan categories: " +
      "{ macro: [...], metals: [...], crypto: [...] }."
    );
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
    if (!groups[category]) {
      fail(`Kategori ${category} belum dikirim.`);
    }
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
      missing: PAIRS[category].filter(
        (pair) => !groups[category].some((item) => item.pair === pair)
      ),
    };
  }
  const complete = Object.values(byCategory)
    .every((category) => category.missing.length === 0);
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
      limit: Math.min(limit, 30), // Batasi max 30 agar aman dari limit subrequest Cloudflare (50)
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
// Count distinct asset bars, never repeated closed-market snapshots.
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
  return new Request(url.origin + "/__am_internal_view_v32", { method: "GET" });
}

async function readView(kv, url, ctx) {
  const cache = globalThis.caches?.default;
  const key = viewCacheKey(url);
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return await hit.json();
    } catch { /* Cache unavailable */ }
  }
  const view = await kv.get(VIEW_KEY, { type: "json" });
  if (view && cache && ctx?.waitUntil) {
    try {
      const response = new Response(JSON.stringify(view), {
        headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${EDGE_TTL}` }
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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const kv = env.DASHBOARD_KV;
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS,
      });
    }
    try {
      if (request.method === "GET" && path === "/") {
        return json({
          status: "ok",
          service: "ArahMarket Flow Monitor",
          version: VERSION,
          mode: "15 Prime Assets",
          storage: "Cloudflare KV; shared view + 60s edge cache",
          binding: "DASHBOARD_KV",
          kvConfigured: Boolean(kv),
          apiKeyConfigured: Boolean(env.FLOW_API_KEY || env.API_KEY),
          payloadMode: "single_combined_payload",
          retentionHours: 48,
          historyLimit: MAX_HISTORY,
          timeframes: {
            scalping: ["5M", "10M", "15M"],
            intraday: ["1H", "2H", "3H"],
            swing: ["4H", "6H", "8H"],
          },
          endpoints: {
            webhook: "POST /fm?key=SECRET",
            alternative: "POST /webhook?key=SECRET",
            latest: "GET /latest",
            history: "GET /history?limit=100",
            streaks: "GET /streaks",
            health: "GET /health",
          },
        });
      }
      const writePaths = ["/fm", "/webhook"];
      const readPaths = ["/latest", "/history", "/streaks", "/health"];
      if (!writePaths.includes(path) && !readPaths.includes(path)) {
        return json({ status: "error", message: "Not Found" }, 404);
      }
      const expectedMethod = writePaths.includes(path) ? "POST" : "GET";
      if (request.method !== expectedMethod) {
        return json(
          {
            status: "error",
            message: `Gunakan metode ${expectedMethod}.`,
          },
          405,
          { Allow: expectedMethod }
        );
      }
      if (!kv) {
        fail("Binding KV DASHBOARD_KV belum terpasang.", 503);
      }
      if (request.method === "POST") {
        const secretKey = env.FLOW_API_KEY || env.API_KEY;
        if (!secretKey) {
          fail("Secret FLOW_API_KEY belum dipasang.", 503);
        }
        const auth = request.headers.get("Authorization") || "";
        const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : null;
        const key = request.headers.get("X-Api-Key") || bearer || url.searchParams.get("key");
        if (key !== secretKey) {
          fail("API key tidak valid.", 401);
        }
        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > MAX_BODY_BYTES) {
          fail("Payload terlalu besar.", 413);
        }
        let payload;
        try {
          payload = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          fail("Body harus berupa JSON yang valid.");
        }
        const snapshot = parsePayload(payload);
        
        // Baca history yang tersimpan (1 call ke VIEW_KEY, aman dari subrequest limit 50)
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
        const history = [...byTime.values()]
          .sort((a, b) => a.barTimestamp - b.barTimestamp)
          .slice(-MAX_HISTORY);

        const view = { version: VERSION, history };
        await kv.put(barKey(snapshot.barTimestamp), JSON.stringify(snapshot), {
          expirationTtl: RETENTION_SECONDS,
        });
        await kv.put(VIEW_KEY, JSON.stringify(view), {
          expirationTtl: RETENTION_SECONDS,
        });

        // Invalidate cache secara aman (hindari ReferenceError jika caches tidak di scope)
        try {
          const cache = globalThis.caches?.default;
          if (cache && ctx?.waitUntil) {
            ctx.waitUntil(cache.delete(viewCacheKey(url)).catch(() => {}));
          }
        } catch {}

        return json({
          status: "ok",
          stored: true,
          received:
            snapshot.crypto.length +
            snapshot.metals.length +
            snapshot.inst.length,
          barTimestamp: snapshot.barTimestamp,
          complete: snapshot.complete,
          synchronized: snapshot.synchronized,
          mtfComplete: snapshot.mtfComplete,
          time: snapshot.time,
        });
      }
      // Validate parameters before reading KV.
      let limit = MAX_HISTORY;
      if (path === "/history") {
        limit = Number(url.searchParams.get("limit") ?? "100");
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY) {
          fail("limit harus angka bulat 1 sampai 100.");
        }
      }
      const view = await readView(kv, url, ctx);
      const history = activeHistory(view);
      const latest = history.at(-1) || null;
      if (path === "/health") {
        return json({
          status: "healthy",
          version: VERSION,
          kvConfigured: true,
          apiKeyConfigured: Boolean(env.FLOW_API_KEY || env.API_KEY),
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
          return json({
            status: "waiting_for_data",
            message: "Menunggu webhook pertama v3.2 atau data sudah kedaluwarsa.",
          });
        }
        return json({
          ...latest,
          ageSeconds: Math.max(0, Math.floor((Date.now() - latest.timestamp) / 1000)),
          stale: Date.now() - latest.barTimestamp > BAR_MS * 3,
        });
      }
      if (path === "/history") return json(history.slice(-limit));
      if (path === "/streaks") {
        return json({
          status: "ok",
          barTimestamp: latest?.barTimestamp ?? null,
          definition:
            "Jumlah bar aset 5M berbeda dan berurutan dengan arah sama; timestamp berulang tidak menambah hitungan. Terbatas history 100 snapshot.",
          streaks: streaksFrom(history),
        });
      }
    } catch (error) {
      const status = error.status || 500;
      console.error(
        JSON.stringify({
          event: "FLOW_ERROR",
          version: VERSION,
          status,
          name: error.name || "Error",
          message: error.message || String(error),
          stack: error.stack || null,
        })
      );
      return json(
        {
          status: "error",
          message: error.message || String(error),
        },
        status
      );
    }
  },
};
