export const PINE_SCRIPT_V6_CODE = `//@version=6
indicator("ArahMarket Flow 15 — KV v3.1", shorttitle="AM Flow15", overlay=false, max_bars_back=300, dynamic_requests=true)

// ============================================================
// CONFIGURATION
// ============================================================

sendWebhook = input.bool(true, "Aktifkan pengiriman webhook", group="Webhook")
allowClosedMarket = input.bool(true, "Kirim harga penutupan terakhir saat pasar libur / tutup", group="Webhook")
showHud = input.bool(true, "Tampilkan tabel", group="Tampilan")

spxSym = input.symbol("OANDA:SPX500USD", "US500", group="Indeks")
nsxSym = input.symbol("OANDA:NAS100USD", "US100", group="Indeks")
djiSym = input.symbol("OANDA:US30USD", "US30", group="Indeks")
rutSym = input.symbol("OANDA:US2000USD", "US2000", group="Indeks")
daxSym = input.symbol("OANDA:DE30EUR", "GER40", group="Indeks")

xauSym = input.symbol("OANDA:XAUUSD", "XAUUSD", group="Komoditas")
xagSym = input.symbol("OANDA:XAGUSD", "XAGUSD", group="Komoditas")
copSym = input.symbol("OANDA:XCUUSD", "COPPER", group="Komoditas")
oilSym = input.symbol("TVC:USOIL", "USOIL", group="Komoditas")
bcoSym = input.symbol("TVC:UKOIL", "UKOIL", group="Komoditas")

btcSym = input.symbol("BINANCE:BTCUSDT", "BTC", group="Crypto")
ethSym = input.symbol("BINANCE:ETHUSDT", "ETH", group="Crypto")
solSym = input.symbol("BINANCE:SOLUSDT", "SOL", group="Crypto")
bnbSym = input.symbol("BINANCE:BNBUSDT", "BNB", group="Crypto")
xrpSym = input.symbol("BINANCE:XRPUSDT", "XRP", group="Crypto")

if timeframe.period != "5"
    runtime.error("Gunakan chart timeframe 5 menit / 5M.")

// ============================================================
// DATA OBJECT
// ============================================================

type FeedData
    int t
    float c
    float o
    float h
    float l
    float v
    float m5
    float m10
    float m15
    float h1
    float h2
    float h3
    float h4
    float h6
    float h8

// Perubahan dari open bar pertama sampai close bar terakhir.
// History harus berurutan tanpa celah waktu.
//
// Contoh 1H:
// 12 bar 5M, dari open 11 bar lalu sampai close sekarang.

f_change(int bars) =>
    float base = open[bars - 1]
    bool contiguous = not na(time[bars - 1]) and time - time[bars - 1] == (bars - 1) * 300000
    bool valid = contiguous and not na(close) and not na(base) and base > 0
    valid ? ((close - base) / base) * 100.0 : na

f_pack() =>
    FeedData.new(time, close, open, high, low, volume, f_change(1), f_change(2), f_change(3), f_change(12), f_change(24), f_change(36), f_change(48), f_change(72), f_change(96))

f_get(string symbol) =>
    request.security(symbol, "5", f_pack(), gaps=barmerge.gaps_off, lookahead=barmerge.lookahead_off, ignore_invalid_symbol=true)

// ============================================================
// JSON HELPERS
// ============================================================

f_num(float value) =>
    na(value) ? "null" : str.tostring(value, "0.########")

f_escape(string value) =>
    string escaped = str.replace_all(value, "\\\\", "\\\\\\\\")
    str.replace_all(escaped, "\\"", "\\\\\\\"")

f_item(string pair, string symbol, FeedData d, int chartTime, bool allowClosed) =>
    string result = ""

    if not na(d)
        // Jika allowClosed aktif, saat pasar tutup (akhir pekan) tetap membaca bar penutupan terakhir
        bool fresh = allowClosed ? true : (d.t == chartTime)
        float pct5 = not na(d.m5) ? d.m5 : (not na(d.o) and d.o > 0 ? ((d.c - d.o) / d.o) * 100.0 : 0.0)
        bool valid = fresh and not na(d.c) and d.c > 0 and not na(pct5)

        if valid
            string tfJson = "{\\"5M\\":" + f_num(pct5) + ",\\"10M\\":" + f_num(d.m10) + ",\\"15M\\":" + f_num(d.m15) + ",\\"1H\\":" + f_num(d.h1) + ",\\"2H\\":" + f_num(d.h2) + ",\\"3H\\":" + f_num(d.h3) + ",\\"4H\\":" + f_num(d.h4) + ",\\"6H\\":" + f_num(d.h6) + ",\\"8H\\":" + f_num(d.h8) + "}"
            result := "{\\"p\\":\\"" + f_escape(pair) + "\\",\\"src\\":\\"" + f_escape(symbol) + "\\",\\"t\\":" + str.tostring(d.t) + ",\\"c\\":" + f_num(d.c) + ",\\"o\\":" + f_num(d.o) + ",\\"h\\":" + f_num(d.h) + ",\\"l\\":" + f_num(d.l) + ",\\"v\\":" + f_num(d.v) + ",\\"chg\\":" + f_num(pct5) + ",\\"tf\\":" + tfJson + "}"

    result

f_display(float value) =>
    na(value) ? "—" : str.tostring(value, "0.###") + "%"

f_color(float value) =>
    na(value) ? color.gray : value > 0.01 ? color.lime : value < -0.01 ? color.red : color.silver

// ============================================================
// ASSET LIST
// ============================================================

var array<string> symbols = array.from(spxSym, nsxSym, djiSym, rutSym, daxSym, xauSym, xagSym, copSym, oilSym, bcoSym, btcSym, ethSym, solSym, bnbSym, xrpSym)
var array<string> pairs = array.from("US500", "US100", "US30", "US2000", "GER40", "XAUUSD", "XAGUSD", "COPPER", "USOIL", "UKOIL", "BTC", "ETH", "SOL", "BNB", "XRP")

// Dibangun ulang pada setiap eksekusi.
array<string> macroItems = array.new_string()
array<string> metalsItems = array.new_string()
array<string> cryptoItems = array.new_string()

var table hud = table.new(position.bottom_left, 4, 17, bgcolor=color.new(color.black, 15), border_width=1)

if showHud and barstate.islast
    table.cell(hud, 0, 0, "PAIR", text_color=color.white)
    table.cell(hud, 1, 0, "FEED 5M", text_color=color.white)
    table.cell(hud, 2, 0, "5M %", text_color=color.white)
    table.cell(hud, 3, 0, "8H %", text_color=color.white)

// ============================================================
// FETCH AND BUILD CATEGORIES
// ============================================================

for i = 0 to 14
    string symbol = array.get(symbols, i)
    string pair = array.get(pairs, i)
    FeedData d = f_get(symbol)

    string item = f_item(pair, symbol, d, time, allowClosedMarket)
    bool included = item != ""

    if included
        if i < 5
            array.push(macroItems, item)
        else if i < 10
            array.push(metalsItems, item)
        else
            array.push(cryptoItems, item)

    if showHud and barstate.islast
        float value5 = na
        float value8 = na

        if included
            value5 := not na(d.m5) ? d.m5 : (not na(d.o) and d.o > 0 ? ((d.c - d.o) / d.o) * 100.0 : 0.0)
            value8 := d.h8

        table.cell(hud, 0, i + 1, pair, text_color=color.white)
        table.cell(hud, 1, i + 1, included ? "TERSEDIA" : "TIDAK ADA", text_color=included ? color.lime : color.orange)
        table.cell(hud, 2, i + 1, f_display(value5), text_color=f_color(value5))
        table.cell(hud, 3, i + 1, f_display(value8), text_color=f_color(value8))

int assetCount = array.size(macroItems) + array.size(metalsItems) + array.size(cryptoItems)

string payload = "{\\"t\\":" + str.tostring(time) + ",\\"tf\\":\\"5\\",\\"categories\\":{\\"macro\\":[" + array.join(macroItems, ",") + "],\\"metals\\":[" + array.join(metalsItems, ",") + "],\\"crypto\\":[" + array.join(cryptoItems, ",") + "]}}"

// ============================================================
// SINGLE WEBHOOK PER BAR CLOSE
// ============================================================

if sendWebhook and barstate.isrealtime and barstate.isconfirmed and assetCount > 0
    alert(payload, alert.freq_once_per_bar_close)

// Tabel hanya menunjukkan ketersediaan feed.
// Tabel tidak membuktikan webhook sudah diterima Worker.

if showHud and barstate.islast
    table.cell(hud, 0, 16, "FEED: " + str.tostring(assetCount) + "/15", text_color=color.white)
    table.cell(hud, 1, 16, "CHART 5M", text_color=color.white)
    table.cell(hud, 2, 16, sendWebhook ? "KIRIM AKTIF" : "KIRIM OFF", text_color=sendWebhook ? color.lime : color.orange)
    table.cell(hud, 3, 16, "ROLLING %", text_color=color.silver)
`;
