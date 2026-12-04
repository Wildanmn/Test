import React, { useState, useEffect } from 'react';
import { apiRequest } from '../services/apiClient';

export interface CalendarEventItem {
  id?: string | number;
  title: string;
  country: string;
  date?: string;
  dateWib?: string;
  dayDateWib?: string;
  timeWib?: string;
  impact?: 'high' | 'medium' | 'med' | 'low';
  impactLabel?: string;
  actual?: string;
  forecast?: string;
  previous?: string;
  kind?: string;
  type?: 'data' | 'speech' | 'meeting' | 'minutes';
  focus?: string[];
  assets?: string[];
}

export interface AiAssetResult {
  name: string;
  impact: string;
  arrow: string;
  down: boolean;
}

export interface EnrichedEventConfig {
  kind: string;
  type: 'data' | 'speech' | 'meeting' | 'minutes';
  focus: string[];
  assets: string[];
  aiSummary: string;
  aiAssets: AiAssetResult[];
}

interface MarketImpactModalProps {
  event: CalendarEventItem | null;
  onClose: () => void;
}

// Helper to determine exact kind, type, focus points, and correlated assets
export function enrichEventData(ev: CalendarEventItem, overrideActual?: string): EnrichedEventConfig {
  const t = (ev.title || '').toLowerCase();
  const c = (ev.country || 'USD').toUpperCase();
  const act = (overrideActual !== undefined ? overrideActual : ev.actual) || '—';
  const fct = ev.forecast || '—';

  // Parse numbers to compare
  const parseN = (v: string) => {
    const num = parseFloat(v.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(num) ? num : null;
  };
  const actN = parseN(act);
  const fctN = parseN(fct);
  const isHigherThanForecast = actN !== null && fctN !== null ? actN > fctN : null;

  // 0. Trump / Tarif / Kebijakan Perdagangan
  if (t.includes('trump') || t.includes('tariff') || t.includes('trade war') || t.includes('white house') || t.includes('biden')) {
    return {
      kind: 'Pernyataan Kebijakan Tarif & Perdagangan',
      type: 'speech',
      focus: ['Kebijakan Tarif & Proteksi Dagang', 'Sentimen Dolar AS & Safe Haven', 'Dampak Pasangan Mata Uang'],
      assets: ['USD', 'XAU/USD', 'EUR/USD', 'US500'],
      aiSummary: 'Pernyataan terkait kebijakan tarif dan proteksi perdagangan luar negeri AS. Retorika tarif cenderung memicu volatilitas pada mitra dagang utama dan mengangkat aset safe haven.',
      aiAssets: [
        { name: 'USD', impact: 'Menguat jika sentimen proteksionisme', arrow: '↑', down: false },
        { name: 'XAU/USD', impact: 'Permintaan safe haven geopolitik', arrow: '↑', down: false },
        { name: 'EUR/USD', impact: 'Tertekan jika ada risiko tarif UE', arrow: '↓', down: true },
        { name: 'US500', impact: 'Volatil terhadap risiko rantai pasok', arrow: '↓', down: true },
      ],
    };
  }

  // 1. OPEC / JMMC / Oil Meeting
  if (t.includes('opec') || t.includes('jmmc') || t.includes('oil') || c === 'OIL') {
    return {
      kind: 'Rapat kebijakan komoditas',
      type: 'meeting',
      focus: ['Keputusan produksi', 'Kepatuhan kuota', 'Panduan pasokan'],
      assets: ['USOIL', 'UKOIL', 'CAD'],
      aiSummary: 'Pertemuan komite bersama menteri OPEC+ untuk mengevaluasi kepatuhan kuota pengurangan produksi minyak mentah dan menjaga stabilitas pasokan energi dunia.',
      aiAssets: [
        { name: 'USOIL', impact: 'Sensitif kuota', arrow: '↑', down: false },
        { name: 'UKOIL', impact: 'Sensitif kuota', arrow: '↑', down: false },
        { name: 'CAD', impact: 'Terdongkrak minyak', arrow: '↑', down: false },
      ],
    };
  }

  // 2. Speeches (BOJ Ueda, Fed Powell, ECB Lagarde, BOE Bailey)
  if (t.includes('speaks') || t.includes('speech') || t.includes('remarks') || t.includes('testifies')) {
    if (c === 'JPY' || t.includes('ueda') || t.includes('boj')) {
      return {
        kind: 'Pidato bank sentral',
        type: 'speech',
        focus: ['Komentar inflasi', 'Prospek ekonomi Jepang', 'Nada kebijakan BOJ'],
        assets: ['JPY', 'USD/JPY', 'Obligasi Jepang'],
        aiSummary: 'Gubernur Ueda mempertahankan sikap terbuka terhadap normalisasi suku bunga acuan lanjutan jika tren inflasi dan upah terus stabil.',
        aiAssets: [
          { name: 'JPY', impact: 'Berpotensi menguat', arrow: '↑', down: false },
          { name: 'USD/JPY', impact: 'Berpotensi tertekan', arrow: '↓', down: true },
          { name: 'Obligasi Jepang', impact: 'Yield naik', arrow: '↑', down: false },
        ],
      };
    }
    return {
      kind: 'Pidato bank sentral',
      type: 'speech',
      focus: ['Nada komunikasi moneter', 'Pandangan inflasi & pasar tenaga kerja', 'Sinyal waktu penyesuaian bunga'],
      assets: [c, `${c}/USD`, 'Imbal Hasil Obligasi'],
      aiSummary: `Komunikasi pejabat moneter ${c} memberikan arahan terkait proyeksi suku bunga dan penilaian stabilitas makroekonomi terkini.`,
      aiAssets: [
        { name: c, impact: 'Menguat jika nada hawkish', arrow: '↑', down: false },
        { name: `${c}/USD`, impact: 'Mengikuti arah retorika', arrow: '↑', down: false },
        { name: 'Imbal Hasil', impact: 'Sensitif suku bunga', arrow: '↑', down: false },
      ],
    };
  }

  // 3. FOMC / Central Bank Minutes
  if (t.includes('minutes') || t.includes('notulen')) {
    return {
      kind: 'Notulen bank sentral',
      type: 'minutes',
      focus: ['Pembahasan suku bunga', 'Pandangan inflasi dan tenaga kerja', 'Perbedaan pandangan anggota'],
      assets: ['USD', 'XAU/USD', 'US 10Y'],
      aiSummary: 'Notulen rapat dewan moneter merinci perdebatan internal mengenai keseimbangan risiko inflasi vs pendinginan pasar tenaga kerja.',
      aiAssets: [
        { name: 'USD', impact: 'Kuat jika hawkish', arrow: '↑', down: false },
        { name: 'XAU/USD', impact: 'Sensitif imbal hasil', arrow: '↓', down: true },
        { name: 'US 10Y', impact: 'Menyesuaikan arah bunga', arrow: '↑', down: false },
      ],
    };
  }

  // 4. Rate Decision
  if (t.includes('rate') || t.includes('suku bunga') || t.includes('fomc statement') || t.includes('monetary policy')) {
    return {
      kind: 'Keputusan suku bunga',
      type: 'meeting',
      focus: ['Keputusan besaran suku bunga', 'Pernyataan kebijakan (Statement)', 'Konferensi pers gubernur'],
      assets: [c, `${c}/USD`, 'Indeks Saham'],
      aiSummary: `Dewan moneter menetapkan tingkat suku bunga acuan ${c}, memandu likuiditas dan biaya pinjaman perbankan.`,
      aiAssets: [
        { name: c, impact: 'Menguat jika suku bunga bertahan/naik', arrow: '↑', down: false },
        { name: `${c}/USD`, impact: 'Reaksi selisih imbal hasil', arrow: '↑', down: false },
        { name: 'Indeks Saham', impact: 'Sensitif suku bunga tinggi', arrow: '↓', down: true },
      ],
    };
  }

  // 5. PMI Releases (Services PMI, Manufacturing PMI, Ivey PMI)
  if (t.includes('pmi')) {
    const isService = t.includes('service') || t.includes('jasa');
    const isIvey = t.includes('ivey');
    const kindLabel = isService ? 'PMI jasa' : isIvey ? 'PMI' : 'PMI manufaktur';

    const assets = c === 'CAD' ? ['CAD', 'USD/CAD', 'Obligasi Kanada'] : ['USD', 'US 10Y', 'Saham AS'];

    let summary = `Indeks ${ev.title} mengukur aktivitas bisnis di ${isService ? 'sektor jasa' : 'sektor manufaktur'} ${c}. Angka di atas 50 mencerminkan ekspansi, sedangkan di bawah 50 menandakan kontraksi.`;
    if (act !== '—') {
      summary = `Hasil rilis tercatat ${act} vs perkiraan ${fct}. Angka ini ${
        isHigherThanForecast === true ? 'melampaui ekspektasi' : isHigherThanForecast === false ? 'di bawah ekspektasi' : 'sesuai ekspektasi'
      }, mencerminkan ${actN !== null && actN >= 50 ? 'kondisi ekspansi bisnis' : 'kondisi kontraksi aktivitas'}.`;
    }

    const aiAssets: AiAssetResult[] =
      c === 'CAD'
        ? [
            { name: 'CAD', impact: isHigherThanForecast === false ? 'Melemah' : 'Menguat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
            { name: 'USD/CAD', impact: isHigherThanForecast === false ? 'Naik' : 'Tertekan', arrow: isHigherThanForecast === false ? '↑' : '↓', down: isHigherThanForecast !== false },
            { name: 'Obligasi Kanada', impact: 'Menyesuaikan data', arrow: '↑', down: false },
          ]
        : [
            { name: 'USD', impact: isHigherThanForecast === false ? 'Tertekan rilis lemah' : 'Didukung ekspansi kuat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
            { name: 'US 10Y', impact: isHigherThanForecast === false ? 'Imbal hasil melandai' : 'Imbal hasil naik', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
            { name: 'Saham AS', impact: isHigherThanForecast === false ? 'Khawatir perlambatan' : 'Terdongkrak optimisme', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
          ];

    return {
      kind: kindLabel,
      type: 'data',
      focus: ['PMI utama', 'Pesanan baru dan tenaga kerja', 'Komponen harga'],
      assets,
      aiSummary: summary,
      aiAssets,
    };
  }

  // 6. Employment (Employment Change, Unemployment Rate, Claims, NFP)
  if (t.includes('employment') || t.includes('payroll') || t.includes('nfp') || t.includes('unemployment') || t.includes('claims') || t.includes('pekerjaan')) {
    const isRate = t.includes('rate') || t.includes('tingkat');
    const isClaims = t.includes('claims') || t.includes('klaim');
    const kindLabel = isClaims ? 'Klaim pengangguran' : isRate ? 'Tingkat pengangguran' : 'Data tenaga kerja';

    const assets = c === 'CAD' ? ['CAD', 'USD/CAD', 'Obligasi Kanada'] : ['USD', 'XAU/USD', 'US 10Y'];

    return {
      kind: kindLabel,
      type: 'data',
      focus: isClaims
        ? ['Klaim aktual', 'Perubahan mingguan', 'Konteks tenaga kerja']
        : isRate
        ? ['Tingkat pengangguran aktual', 'Partisipasi kerja', 'Pertumbuhan upah']
        : ['Perubahan jumlah pekerjaan', 'Tingkat pengangguran', 'Pertumbuhan upah jika tersedia'],
      assets,
      aiSummary: `Publikasi ${ev.title} memberikan gambaran komprehensif penyerapan tenaga kerja di ${c}. Data ini menjadi barometer daya beli masyarakat dan waktu penyesuaian suku bunga.`,
      aiAssets: [
        { name: assets[0], impact: isHigherThanForecast === false ? 'Tertekan' : 'Menguat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
        { name: assets[1], impact: isHigherThanForecast === false ? 'Terangkat' : 'Tertekan', arrow: isHigherThanForecast === false ? '↑' : '↓', down: isHigherThanForecast !== false },
        { name: assets[2], impact: 'Sensitif data tenaga kerja', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
      ],
    };
  }

  // 7. Inflation (CPI, PPI, Inflation Expectations)
  if (t.includes('cpi') || t.includes('ppi') || t.includes('inflation') || t.includes('inflasi')) {
    return {
      kind: t.includes('expectations') ? 'Ekspektasi inflasi' : 'Indikator inflasi',
      type: 'data',
      focus: ['Laju inflasi tahunan', 'Inflasi inti (Core CPI)', 'Konteks prospek kebijakan'],
      assets: ['USD', 'XAU/USD', 'US 10Y'],
      aiSummary: `Indeks ${ev.title} mengukur perubahan harga dan daya beli konsumen di ${c}. Laju inflasi yang lebih panas dari perkiraan cenderung menopang mata uang.`,
      aiAssets: [
        { name: 'USD', impact: isHigherThanForecast === false ? 'Melemah' : 'Menguat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
        { name: 'XAU/USD', impact: isHigherThanForecast === false ? 'Terdongkrak' : 'Tertekan imbal hasil', arrow: isHigherThanForecast === false ? '↑' : '↓', down: isHigherThanForecast !== false },
        { name: 'US 10Y', impact: 'Sensitif inflasi', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
      ],
    };
  }

  // 8. Consumer Sentiment (UoM Sentiment)
  if (t.includes('sentiment') || t.includes('sentimen') || t.includes('confidence')) {
    return {
      kind: 'Sentimen konsumen',
      type: 'data',
      focus: ['Sentimen konsumen', 'Ekspektasi ekonomi', 'Konteks ekspektasi inflasi'],
      assets: ['USD', 'Saham AS', 'US 10Y'],
      aiSummary: `Survei ${ev.title} mengukur tingkat keyakinan konsumen terhadap kondisi perekonomian saat ini dan masa depan di ${c}.`,
      aiAssets: [
        { name: 'USD', impact: isHigherThanForecast === false ? 'Tertekan' : 'Menguat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
        { name: 'Saham AS', impact: isHigherThanForecast === false ? 'Melemah' : 'Terdongkrak optimisme', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
        { name: 'US 10Y', impact: 'Menyesuaikan sentimen', arrow: '↑', down: false },
      ],
    };
  }

  // 9. Generic Default
  return {
    kind: ev.kind || 'Data makroekonomi',
    type: 'data',
    focus: ['Angka aktual rilis', 'Deviasi terhadap forecast', 'Reaksi pasar jangka pendek'],
    assets: [c, `${c}/USD`, 'Pasar Terkait'],
    aiSummary: `Publikasi ${ev.title} dipantau pelaku pasar untuk mengevaluasi momentum ekonomi ${c}.`,
    aiAssets: [
      { name: c, impact: isHigherThanForecast === false ? 'Melemah' : 'Menguat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
      { name: `${c}/USD`, impact: isHigherThanForecast === false ? 'Tertekan' : 'Menguat', arrow: isHigherThanForecast === false ? '↓' : '↑', down: isHigherThanForecast === false },
      { name: 'Pasar Terkait', impact: 'Volatilitas rilis', arrow: '↑', down: false },
    ],
  };
}

export const MarketImpactModal: React.FC<MarketImpactModalProps> = ({ event, onClose }) => {
  const [aiAnalysis, setAiAnalysis] = useState<any | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);

  useEffect(() => {
    setAiAnalysis(null);

    if (event) {
      setAiLoading(true);
      apiRequest<any>('/api/analyze-event-news', {
        method: 'POST',
        body: { event, newsQuery: event.title },
        attachAuth: false,
      })
        .then(res => {
          if (res?.data) {
            setAiAnalysis(res.data);
          }
        })
        .catch(() => {})
        .finally(() => setAiLoading(false));
    }
  }, [event]);

  if (!event) return null;

  const effectiveActual = (event.actual || '—').trim();
  const isActualPresent = Boolean(effectiveActual && effectiveActual !== '—');

  const enriched = enrichEventData(event, effectiveActual);

  const rawImpact = (event.impact || 'medium').toLowerCase();
  const impactLabel = rawImpact === 'high' ? 'TINGGI' : rawImpact === 'low' ? 'RENDAH' : 'SEDANG';

  const timeLabel = event.dayDateWib ? `${event.dayDateWib} · ${event.timeWib || ''} WIB` : `${event.timeWib || ''} WIB`;

  // Parse numbers to compare
  const parseNum = (v: string) => {
    const num = parseFloat(v.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(num) ? num : null;
  };
  const actVal = parseNum(effectiveActual);
  const fctVal = parseNum(event.forecast || '');
  const isBeatForecast = actVal !== null && fctVal !== null ? actVal > fctVal : null;

  return (
    <div
      className="overlay"
      id="overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(20, 39, 30, 0.55)',
        display: 'grid',
        placeItems: 'center',
        padding: '18px',
        overflowY: 'auto',
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modalTitle"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(540px, 100%)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#ffffff',
          border: '1px solid #e5ebe7',
          borderRadius: '14px',
          boxShadow: '0 22px 60px rgba(12, 28, 18, 0.2)',
          overflow: 'hidden',
          fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif',
          color: '#20352c',
        }}
      >
        {/* Header */}
        <header
          className="mh"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '10px',
            padding: '15px 17px 12px',
            borderBottom: '1px solid #e3eae5',
          }}
        >
          <div>
            <div
              className="mtags"
              style={{
                display: 'flex',
                gap: '5px',
                flexWrap: 'wrap',
                marginBottom: '6px',
                alignItems: 'center',
              }}
            >
              <span
                className="tag"
                style={{
                  fontSize: '8px',
                  letterSpacing: '0.35px',
                  fontWeight: 850,
                  background: '#eaf3ed',
                  color: '#28704f',
                  borderRadius: '5px',
                  padding: '4px 6px',
                }}
              >
                {enriched.kind} · {event.country}
              </span>

              <span
                className="tag imp"
                style={{
                  fontSize: '8px',
                  letterSpacing: '0.35px',
                  fontWeight: 850,
                  background: '#fff3df',
                  color: '#94661f',
                  borderRadius: '5px',
                  padding: '4px 6px',
                }}
              >
                DAMPAK {impactLabel}
              </span>
            </div>

            <h2
              className="mtitle"
              id="modalTitle"
              style={{
                fontSize: '16px',
                lineHeight: 1.3,
                letterSpacing: '-0.2px',
                margin: 0,
                fontWeight: 750,
                color: '#20352c',
              }}
            >
              {event.title}
            </h2>

            <div
              className="mmeta"
              id="mMeta"
              style={{
                fontSize: '9px',
                color: '#78857e',
                marginTop: '4px',
              }}
            >
              {timeLabel}
            </div>
          </div>

          <button
            className="x"
            id="x"
            aria-label="Tutup"
            onClick={onClose}
            style={{
              width: '26px',
              height: '26px',
              border: '1px solid #e3eae5',
              borderRadius: '7px',
              background: '#f8faf8',
              color: '#66736c',
              cursor: 'pointer',
              display: 'grid',
              placeItems: 'center',
              fontSize: '15px',
            }}
          >
            ×
          </button>
        </header>

        {/* Modal Body */}
        <main
          className="mbody"
          style={{
            padding: '14px 18px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          {/* 1. JIKA EVENT KALENDER EKONOMI (DATA METRICS: ACTUAL, FORECAST, PREVIOUS) */}
          {enriched.type === 'data' || (event.forecast && event.forecast !== '—') || (event.previous && event.previous !== '—') ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '8px',
                }}
              >
                {/* ACTUAL */}
                <div
                  style={{
                    border: `1.5px solid ${isActualPresent ? (isBeatForecast === true ? '#237a4a' : isBeatForecast === false ? '#be3244' : '#28704f') : '#dbe5df'}`,
                    borderRadius: '8px',
                    padding: '8px 10px',
                    background: isActualPresent ? (isBeatForecast === true ? '#f0f9f3' : isBeatForecast === false ? '#fdf2f4' : '#f7fbf8') : '#fafbfa',
                  }}
                >
                  <div
                    style={{
                      fontSize: '8px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.4px',
                      fontWeight: 850,
                      color: isActualPresent ? (isBeatForecast === true ? '#1e7048' : isBeatForecast === false ? '#a63346' : '#28704f') : '#78867e',
                    }}
                  >
                    ACTUAL {isBeatForecast === true ? '▲ (BEAT)' : isBeatForecast === false ? '▼ (MISS)' : ''}
                  </div>
                  <div
                    style={{
                      fontSize: '14px',
                      fontWeight: 900,
                      color: isActualPresent ? (isBeatForecast === true ? '#1e7048' : isBeatForecast === false ? '#a63346' : '#20352c') : '#88968d',
                      marginTop: '3px',
                      fontFamily: 'monospace',
                    }}
                  >
                    {effectiveActual}
                  </div>
                </div>

                {/* FORECAST */}
                <div
                  style={{
                    border: '1px solid #dbe5df',
                    borderRadius: '8px',
                    padding: '8px 10px',
                    background: '#ffffff',
                  }}
                >
                  <div
                    style={{
                      fontSize: '8px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.4px',
                      fontWeight: 800,
                      color: '#78867e',
                    }}
                  >
                    FORECAST
                  </div>
                  <div
                    style={{
                      fontSize: '13px',
                      fontWeight: 800,
                      color: '#36493e',
                      marginTop: '3px',
                      fontFamily: 'monospace',
                    }}
                  >
                    {event.forecast || '—'}
                  </div>
                </div>

                {/* PREVIOUS */}
                <div
                  style={{
                    border: '1px solid #dbe5df',
                    borderRadius: '8px',
                    padding: '8px 10px',
                    background: '#ffffff',
                  }}
                >
                  <div
                    style={{
                      fontSize: '8px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.4px',
                      fontWeight: 800,
                      color: '#78867e',
                    }}
                  >
                    PREVIOUS
                  </div>
                  <div
                    style={{
                      fontSize: '13px',
                      fontWeight: 800,
                      color: '#36493e',
                      marginTop: '3px',
                      fontFamily: 'monospace',
                    }}
                  >
                    {event.previous || '—'}
                  </div>
                </div>
              </div>

              {/* Status Rilis Singkat */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  background: isActualPresent ? '#edf7f0' : '#fff9ee',
                  border: `1px solid ${isActualPresent ? '#cbe5d3' : '#faeccf'}`,
                  fontSize: '8.5px',
                  fontWeight: 700,
                  color: isActualPresent ? '#1e7048' : '#8c6827',
                }}
              >
                <span>
                  {isActualPresent
                    ? (actVal !== null && fctVal !== null
                        ? `Hasil rilis: ${effectiveActual} (Konsensus: ${event.forecast}). Deviasi aktif terhadap pasar.`
                        : `Data resmi telah dirilis (${effectiveActual}).`)
                    : 'Belum ada data aktual resmi (menunggu jadwal rilis).'}
                </span>
                <span style={{ fontWeight: 850 }}>
                  {isActualPresent ? (isBeatForecast === true ? 'HOTTER / BEAT' : isBeatForecast === false ? 'SOFTER / MISS' : 'IN LINE') : 'PENDING'}
                </span>
              </div>
            </div>
          ) : (
            /* JIKA EVENT BERITA / PERNYATAAN (NEWS / STATEMENT) */
            <div
              style={{
                border: '1px solid #dce6df',
                borderRadius: '8px',
                padding: '9px 12px',
                background: '#f8faf8',
              }}
            >
              <div style={{ fontSize: '8px', fontWeight: 850, color: '#2b7550', letterSpacing: '0.4px', textTransform: 'uppercase', marginBottom: '3px' }}>
                RINGKASAN PERISTIWA / BERITA
              </div>
              <div style={{ fontSize: '10.5px', color: '#20352c', lineHeight: 1.45, fontWeight: 600 }}>
                {event.actual && event.actual !== '—' && event.actual !== event.title
                  ? event.actual
                  : event.title}
              </div>
            </div>
          )}

          {/* 2. DAMPAK LANGSUNG TERHADAP PAIR / INSTRUMEN YANG BERSANGKUTAN */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: '4px',
                borderBottom: '1.5px solid #e3eae5',
              }}
            >
              <span style={{ fontSize: '9.5px', fontWeight: 900, color: '#1a3024', letterSpacing: '0.3px' }}>
                DAMPAK LANGSUNG TERHADAP PAIR TERKAIT
              </span>
              {aiLoading && (
                <span style={{ fontSize: '8px', color: '#2a704f', fontWeight: 700 }}>
                  Memproses dampak...
                </span>
              )}
            </div>

            {/* List Pair yang Terkena Dampak */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              {aiAnalysis?.impacted_pairs && aiAnalysis.impacted_pairs.length > 0 ? (
                aiAnalysis.impacted_pairs.map((p: any, idx: number) => {
                  const isBull = p.bias === 'BULLISH';
                  const isBear = p.bias === 'BEARISH';
                  const badgeBg = isBull ? '#eaf5ee' : isBear ? '#fdf0f2' : '#f0f4f1';
                  const badgeColor = isBull ? '#1b6b3e' : isBear ? '#b3263a' : '#576a5f';
                  const arrow = isBull ? '▲' : isBear ? '▼' : '—';

                  return (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        border: '1px solid #e2eae4',
                        borderRadius: '7px',
                        background: '#ffffff',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '95px' }}>
                        <span style={{ fontWeight: 900, fontSize: '11px', color: '#1a3024', fontFamily: 'monospace' }}>
                          {p.pair}
                        </span>
                      </div>

                      <div style={{ flex: 1, padding: '0 10px', fontSize: '8.5px', color: '#44574c', lineHeight: 1.35 }}>
                        {p.reason}
                      </div>

                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '4px',
                          background: badgeBg,
                          color: badgeColor,
                          fontWeight: 900,
                          fontSize: '8.5px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <span>{arrow}</span>
                        <span>{p.bias}</span>
                      </div>
                    </div>
                  );
                })
              ) : (
                /* Fallback Pair list jika AI analysis sedang memuat */
                (enriched.aiAssets && enriched.aiAssets.length > 0 ? enriched.aiAssets : enriched.assets.map(a => ({ name: a, impact: 'Menyesuaikan data', arrow: '↑', down: false }))).map((a: any, idx: number) => {
                  const isDown = a.down || a.arrow === '↓' || String(a.impact || '').toLowerCase().includes('turun') || String(a.impact || '').toLowerCase().includes('tertekan') || String(a.impact || '').toLowerCase().includes('melemah');
                  const biasLabel = isDown ? 'BEARISH' : 'BULLISH';
                  const badgeBg = isDown ? '#fdf0f2' : '#eaf5ee';
                  const badgeColor = isDown ? '#b3263a' : '#1b6b3e';

                  return (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 10px',
                        border: '1px solid #e2eae4',
                        borderRadius: '7px',
                        background: '#ffffff',
                      }}
                    >
                      <div style={{ fontWeight: 900, fontSize: '11px', color: '#1a3024', fontFamily: 'monospace', minWidth: '95px' }}>
                        {a.name || a}
                      </div>
                      <div style={{ flex: 1, padding: '0 10px', fontSize: '8.5px', color: '#44574c', lineHeight: 1.35 }}>
                        {a.impact || 'Reaksi langsung terhadap perkembangan rilis.'}
                      </div>
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '4px',
                          background: badgeBg,
                          color: badgeColor,
                          fontWeight: 900,
                          fontSize: '8.5px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <span>{isDown ? '▼' : '▲'}</span>
                        <span>{biasLabel}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 3. KESIMPULAN KAUSAL SINGKAT (1 KALIMAT) */}
          <div
            style={{
              padding: '8px 11px',
              borderRadius: '7px',
              background: '#f5f8f6',
              border: '1px solid #dce7df',
              fontSize: '8.5px',
              color: '#34473b',
              lineHeight: 1.45,
            }}
          >
            <b style={{ color: '#1b3b27' }}>Kesimpulan: </b>
            {aiAnalysis?.summary || enriched.aiSummary || 'Pergerakan pasar menyesuaikan ekspektasi terbaru.'}
          </div>
        </main>

        {/* Footer */}
        <footer
          className="mf"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 17px',
            borderTop: '1px solid #e3eae5',
            background: '#fbfcfb',
          }}
        >
          <span
            className="disclaimer"
            style={{
              fontSize: '7.5px',
              color: '#8b968f',
            }}
          >
            Potensi dampak bukan kepastian.
          </span>
          <button
            className="closebtn"
            id="close"
            onClick={onClose}
            style={{
              border: 0,
              borderRadius: '6px',
              background: '#28704f',
              color: '#ffffff',
              padding: '6px 10px',
              fontSize: '8.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            Tutup
          </button>
        </footer>
      </section>
    </div>
  );
};
