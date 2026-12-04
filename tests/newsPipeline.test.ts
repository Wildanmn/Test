import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSurprise,
  detectEventType,
  parseEconomicNumber,
} from '../src/services/newsAdapters.ts';
import {
  decodeHtmlEntities,
  evaluateRealHeadlineForPair,
  generateServerMacroAnalysis,
  parseRssItems,
  parseTelegramNewsHtml,
  sanitizeHeadlineText,
  stripEmojis,
} from '../server/services/newsPipelineService.ts';
import {
  fetchWithCircuitAndRetry,
  getCircuitState,
  resetAllCircuits,
} from '../server/utils/http.ts';
import { AppError } from '../server/utils/errors.ts';

describe('Economic Adapters & Text Sanitization', () => {
  it('parses numbers, computes surprise, and classifies event types', () => {
    const parsed = parseEconomicNumber('0.3% m/m');
    assert.equal(parsed.val, 0.3);
    assert.equal(parsed.unit, '%');
    assert.equal(parsed.period, 'm/m');

    const nullParsed = parseEconomicNumber('—');
    assert.equal(nullParsed.val, null);

    const surp = computeSurprise(0.4, 0.2, '%');
    assert.equal(surp.surprise, 0.2);
    assert.equal(surp.surpriseStr, '+0,2 pp');
    assert.equal(surp.label, 'di atas perkiraan');

    assert.equal(detectEventType('Fed Chair Powell Speaks'), 'speech');
    assert.equal(detectEventType('FOMC Meeting Minutes'), 'minutes');
    assert.equal(detectEventType('Core CPI m/m'), 'data_release');
    assert.equal(detectEventType('ECB Interest Rate Decision'), 'policy_decision');
  });

  it('sanitizes HTML entities, emojis, and @handles cleanly', () => {
    assert.equal(decodeHtmlEntities('US CPI &amp; GDP &gt; 2&#39;s'), "US CPI & GDP > 2's");
    assert.equal(stripEmojis('🔥 Breaking News 🚀'), 'Breaking News');
    assert.equal(sanitizeHeadlineText('<b>ALERT</b> @channel Fed holds rates 🔥'), 'ALERT Fed holds rates');
  });
});

describe('Telegram & RSS News Pipeline Parsers', () => {
  it('parses Telegram channel HTML, drops promotional spam, and deduplicates headlines', () => {
    const sampleHtml = `
      <div class="tgme_widget_message_wrap">
        <div class="tgme_widget_message_text">KEY EVENTS TO WATCH THIS WEEK</div>
      </div>
      <div class="tgme_widget_message_wrap">
        <time datetime="2026-04-07T12:30:00Z"></time>
        <div class="tgme_widget_message_text">NEWS RESULTS • USD Core CPI m/m • Previously: 0.2% • Forecast: 0.3% • Current: 0.4% • Result: Hawkish USD</div>
      </div>
      <div class="tgme_widget_message_wrap">
        <time datetime="2026-04-07T12:35:00Z"></time>
        <div class="tgme_widget_message_text">NEWS RESULTS • USD Core CPI m/m • Previously: 0.2% • Forecast: 0.3% • Current: 0.4%</div>
      </div>
      <div class="tgme_widget_message_wrap">
        <time datetime="2026-04-07T12:40:00Z"></time>
        <div class="tgme_widget_message_text">BREAKING - Crude oil surges above $85 after OPEC tightening</div>
      </div>
    `;

    const parsed = parseTelegramNewsHtml(sampleHtml, '');
    assert.ok(parsed.feature);
    assert.equal(parsed.feature.title, 'USD Core CPI m/m: 0.4%');
    assert.equal(parsed.total, 2); // spam dropped, duplicate CPI removed
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].category, 'ENERGI · MINYAK');
  });

  it('filters stock tickers & invalid links from RSS XML and evaluates pair sentiment', () => {
    const sampleXml = `
      <rss><channel>
        <item>
          <title><![CDATA[NYSE: AAPL Stock Looks Strong Today]]></title>
          <description><![CDATA[Equity noise]]></description>
          <link>https://example.com/stock</link>
        </item>
        <item>
          <title><![CDATA[XSS Test Headline Dollar Gains]]></title>
          <description><![CDATA[Euro falls while Dollar rises sharply on Fed hawkish comments]]></description>
          <pubDate>Tue, 07 Apr 2026 12:00:00 GMT</pubDate>
          <link>javascript:alert(1)</link>
        </item>
      </channel></rss>
    `;

    const items = parseRssItems(sampleXml, 'Yahoo Finance', 'EUR', 'USD');
    assert.equal(items.length, 1);
    assert.equal(items[0].link, ''); // unsafe javascript: link stripped
    assert.equal(items[0].direction, 'bearish'); // EUR falls while USD rises => bearish EUR/USD

    const directEval = evaluateRealHeadlineForPair('ECB hawkish comments boost Euro', 'Bund yields climb', 'EUR', 'USD');
    assert.equal(directEval.direction, 'bullish');
  });

  it('applies macro domain rules including inverted Unemployment Claims & CPI in server fallback analyzer', () => {
    // Higher claims (240K vs 210K forecast) => worse for USD => EUR/USD BULLISH
    const claimsRes = generateServerMacroAnalysis({
      title: 'Unemployment Claims',
      country: 'USD',
      actual: '240K',
      forecast: '210K',
      previous: '205K',
    });
    assert.equal(claimsRes.surprise, 'LEBIH BAIK DARI PERKIRAAN');
    const eurusdClaim = claimsRes.impacted_pairs.find(p => p.pair === 'EUR/USD');
    assert.ok(eurusdClaim);
    assert.equal(eurusdClaim.bias, 'BULLISH');

    // Hotter CPI (0.5% vs 0.3% forecast) => EUR/USD BEARISH, USD/JPY BULLISH
    const cpiRes = generateServerMacroAnalysis({
      title: 'Core CPI m/m',
      country: 'USD',
      actual: '0.5%',
      forecast: '0.3%',
      previous: '0.3%',
    });
    assert.equal(cpiRes.impacted_pairs.find(p => p.pair === 'USD/JPY')?.bias, 'BULLISH');
    assert.equal(cpiRes.impacted_pairs.find(p => p.pair === 'EUR/USD')?.bias, 'BEARISH');
  });
});

describe('Upstream Circuit Breaker & Retries', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetAllCircuits();
  });

  it('opens circuit breaker after repeated failures and fast-fails with UPSTREAM_UNAVAILABLE', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('Upstream error', { status: 503 });
    }) as typeof fetch;

    await fetchWithCircuitAndRetry('https://example.com/feed', {}, { breakerName: 'test-feed', retries: 0, failureThreshold: 2 });
    await fetchWithCircuitAndRetry('https://example.com/feed', {}, { breakerName: 'test-feed', retries: 0, failureThreshold: 2 });

    assert.equal(calls, 2);
    const snap = getCircuitState('test-feed');
    assert.equal(snap.state, 'open');

    await assert.rejects(
      () => fetchWithCircuitAndRetry('https://example.com/feed', {}, { breakerName: 'test-feed' }),
      (err: unknown) => err instanceof AppError && err.code === 'UPSTREAM_UNAVAILABLE'
    );
    // Still 2 calls: fast-failed without hitting fetch!
    assert.equal(calls, 2);
  });
});
