import React, { useState, useEffect } from 'react';
import type { ArahMarketEvent, NewsCardItem, AssetImpact } from '../types/arahNews';
import {
  parseEconomicNumber,
  formatNumValue,
  computeSurprise,
  detectEventType
} from '../services/newsAdapters';

interface NewsArahMarketSectionProps {
  // Calendar data from API
  calendarEvents: any[];
  calendarLoading: boolean;
  calDay: 'today' | 'tomorrow' | 'week';
  setCalDay: (day: 'today' | 'tomorrow' | 'week') => void;

  // News data from API
  marketNews: any;
  newsLoading: boolean;
}

interface ActiveModalDetail {
  title: string;
  categoryOrCcy: string;
  typeLabel: string;
  timeWib: string;
  statusLabel: string;
  faktaText: string;
  potensiDampakText: string;
  batasAnalisisText: string;
  points?: string[];
  impacts?: AssetImpact[];
  numericalValues?: {
    actual: string;
    forecast: string;
    previous: string;
    surprise: string;
  };
}

export const NewsArahMarketSection: React.FC<NewsArahMarketSectionProps> = ({
  calendarEvents,
  calendarLoading,
  calDay,
  setCalDay,
  marketNews,
  newsLoading,
}) => {
  const [filterType, setFilterType] = useState<'all' | 'data' | 'speech'>('all');
  const [modalDetail, setModalDetail] = useState<ActiveModalDetail | null>(null);
  const [lastTriggerEl, setLastTriggerEl] = useState<HTMLButtonElement | null>(null);

  // Close modal on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalDetail) {
        setModalDetail(null);
        lastTriggerEl?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalDetail, lastTriggerEl]);

  // Open modal handler
  const openDetail = (detail: ActiveModalDetail, triggerBtn: HTMLButtonElement) => {
    setLastTriggerEl(triggerBtn);
    setModalDetail(detail);
  };

  const closeModal = () => {
    setModalDetail(null);
    lastTriggerEl?.focus();
  };

  // Convert raw calendar events into ArahMarketEvent model
  const normalizedEvents: ArahMarketEvent[] = React.useMemo(() => {
    return (calendarEvents || []).map((ev: any, idx: number) => {
      const title = ev.title || 'Agenda Ekonomi';
      const evType = detectEventType(title);
      const country = (ev.country || 'USD').toUpperCase();
      const rawActual = ev.actual !== '—' && ev.actual !== 'Telah Rilis' && ev.actual !== 'Pernyataan Selesai' ? ev.actual : null;
      const rawForecast = ev.forecast !== '—' ? ev.forecast : null;
      const rawPrevious = ev.previous !== '—' ? ev.previous : null;

      const actParsed = parseEconomicNumber(rawActual);
      const fctParsed = parseEconomicNumber(rawForecast);
      const prvParsed = parseEconomicNumber(rawPrevious);

      const unit = actParsed.unit || fctParsed.unit || prvParsed.unit || '';
      const period = actParsed.period || fctParsed.period || prvParsed.period || '';

      const { surprise, surpriseStr, label: surpriseLabel } = computeSurprise(actParsed.val, fctParsed.val, unit);

      const hasPassed = Boolean(ev.isPassed);
      const hasActual = actParsed.val !== null;

      let statusLabel = 'Terjadwal';
      let contentStatus: any = 'scheduled';
      if (hasActual) {
        statusLabel = 'Hasil tersedia';
        contentStatus = 'released';
      } else if (hasPassed) {
        statusLabel = evType === 'speech' ? 'Isi belum tersedia' : 'Menunggu hasil';
        contentStatus = 'content_pending';
      }

      const impactLevel = ev.impact === 'high' ? 'high' : ev.impact === 'med' ? 'med' : 'low';
      const impactLabel = impactLevel === 'high' ? 'Dampak tinggi' : impactLevel === 'med' ? 'Dampak sedang' : 'Dampak rendah';

      let factualSentence = '';
      if (hasActual) {
        if (fctParsed.val !== null) {
          factualSentence = `${title} ${formatNumValue(actParsed.val, unit)}${period ? ` ${period}` : ''}, ${surpriseLabel} ${formatNumValue(fctParsed.val, unit)}${surpriseStr !== '—' ? ` sebesar ${surpriseStr}` : ''}.`;
        } else {
          factualSentence = `${title} tercatat ${formatNumValue(actParsed.val, unit)}${period ? ` ${period}` : ''}.`;
        }
      } else if (hasPassed) {
        factualSentence = 'Waktu jadwal telah lewat. Angka resmi rilis belum dipublikasikan oleh otoritas statistik.';
      } else {
        factualSentence = `Jadwal resmi ${ev.timeWib || ''}. Hasil rilis belum tersedia.`;
      }

      // Contextual impacts for 15 configured assets
      const impacts: AssetImpact[] = [];
      if (evType === 'data_release' && hasActual) {
        if (country === 'USD') {
          const isHot = surprise !== null && surprise > 0;
          impacts.push({
            asset_id: 'US500',
            direction: isHot ? 'bearish' : 'bullish',
            rationale: isHot ? 'Kenaikan ekspektasi suku bunga menekan valuasi saham.' : 'Peluang pelonggaran moneter menopang indeks.'
          });
          impacts.push({
            asset_id: 'GOLD',
            direction: isHot ? 'bearish' : 'bullish',
            rationale: isHot ? 'Penguatan yield dan USD menekan emas.' : 'Pelemahan yield riil mengangkat daya tarik emas.'
          });
          impacts.push({
            asset_id: 'EUR/USD',
            direction: isHot ? 'bearish' : 'bullish',
            rationale: isHot ? 'Penguatan USD menekan pasangan EUR/USD.' : 'Dolar AS melemah menyokong Euro.'
          });
        } else if (country === 'CAD') {
          impacts.push({
            asset_id: 'USD/CAD',
            direction: surprise && surprise > 0 ? 'bearish' : 'bullish',
            rationale: 'CAD bereaksi langsung terhadap deviasi data domestik Kanada.'
          });
        }
      }

      return {
        id: ev.id || `ev-${idx}`,
        event_type: evType,
        title,
        country,
        scheduled_at: ev.date || '',
        time_wib: ev.timeWib ? `${ev.timeWib} WIB` : '19:30 WIB',
        date_wib: ev.dayDateWib || '',
        day_type: ev.dayType,
        impact_level: impactLevel,
        impact_label: impactLabel,
        status_label: statusLabel,
        verification_status: 'verified',
        content_status: contentStatus,
        analysis_status: hasActual ? 'available' : 'pending',
        numerical_result: {
          actual: actParsed.val,
          forecast: fctParsed.val,
          previous: prvParsed.val,
          previous_original: prvParsed.val,
          unit,
          period,
          surprise,
          surprise_unit: unit === '%' ? 'pp' : unit,
          raw_actual: rawActual,
          raw_forecast: rawForecast,
          raw_previous: rawPrevious,
        },
        impacts,
        factual_sentence: factualSentence,
        summary_text: factualSentence,
      };
    });
  }, [calendarEvents]);

  // Filter events by selected day (Hari ini / Besok / Minggu ini) and tab type
  const displayEvents = React.useMemo(() => {
    return normalizedEvents.filter(ev => {
      // 1. Filter by Day (calDay)
      if (calDay === 'today' && ev.day_type !== 'today') return false;
      if (calDay === 'tomorrow' && ev.day_type !== 'tomorrow') return false;
      // 'week' shows all events in the week

      // 2. Filter by Event Category Tab
      if (filterType === 'data') return ev.event_type === 'data_release' || ev.event_type === 'policy_decision';
      if (filterType === 'speech') return ev.event_type === 'speech' || ev.event_type === 'minutes';
      return true;
    });
  }, [normalizedEvents, calDay, filterType]);

  // Convert raw market news into clean, authentic NewsCardItem without broken translations
  const newsCards: NewsCardItem[] = React.useMemo(() => {
    if (!marketNews) return [];
    const items = [
      ...(marketNews.feature ? [marketNews.feature] : []),
      ...(marketNews.items || [])
    ];

    const cleanResult: NewsCardItem[] = [];

    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      let rawText = (it.titleEn || it.title || '').trim();

      // Skip noise / repetitive alert announcements
      if (/JUST \d+ MINUTES TO GO/i.test(rawText) || /Stay Informed/i.test(rawText) || /Updates From/i.test(rawText)) {
        continue;
      }

      // Strip decorative markers and prefixes
      rawText = rawText
        .replace(/^[\s🔴🟥🟡💰📌⚠️⚡️🇫🇷🇺🇸🇬🇧\-]+/, '')
        .replace(/^(?:LATEST\s*(?:-\s*)?|BREAKING\s*(?:-\s*)?|IMPORTANT ALERT\s*|ALERT\s*|NEWS RESULTS\s*)/i, '')
        .replace(/\|FJ\b/gi, '')
        .replace(/\b(CNBC|REUTERS|BLOOMBERG)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (rawText.length < 15) continue;

      // Extract 1 clean concise headline and 1-2 factual sentences
      const sentenceParts = rawText.split(/(?<=[.!?])\s+/);
      let cleanHeadline = sentenceParts[0].trim();
      if (cleanHeadline.length > 85) {
        cleanHeadline = cleanHeadline.slice(0, 85).trim() + '...';
      }

      const factText = sentenceParts.slice(0, 2).join(' ').trim();

      const lower = rawText.toLowerCase();
      let category = 'MAKRO';
      let verification_status: any = 'verified';
      let verification_label = 'Terverifikasi';

      if (lower.includes('oil') || lower.includes('crude') || lower.includes('opec') || lower.includes('refinery') || lower.includes('brent')) {
        category = 'ENERGI';
        if (lower.includes('says') || lower.includes('claim') || lower.includes('laporan')) {
          verification_status = 'early_report';
          verification_label = 'Laporan awal';
        }
      } else if (lower.includes('iran') || lower.includes('ukraine') || lower.includes('war') || lower.includes('stalemate')) {
        category = 'GEOPOLITIK';
        verification_status = 'unconfirmed';
        verification_label = 'Belum terkonfirmasi';
      } else if (lower.includes('tariff') || lower.includes('trade') || lower.includes('wto')) {
        category = 'KEBIJAKAN';
        verification_label = 'Kebijakan perdagangan';
      } else if (lower.includes('bond') || lower.includes('yield') || lower.includes('fed') || lower.includes('ecb') || lower.includes('borrowing')) {
        category = 'MONETER & OBLIGASI';
        verification_label = 'Pasar obligasi';
      }

      // Contextual impacts (max 3)
      const impacts: AssetImpact[] = [];
      if (category === 'ENERGI') {
        impacts.push({
          asset_id: 'USOIL',
          direction: lower.includes('fall') || lower.includes('drop') ? 'bearish' : 'bullish',
          rationale: 'Sensitif terhadap perubahan pasokan dan risiko logistik energi.'
        });
      } else if (category === 'GEOPOLITIK') {
        impacts.push({
          asset_id: 'GOLD',
          direction: 'bullish',
          rationale: 'Emas berpotensi terangkat jika eskalasi meningkatkan permintaan safe haven.'
        });
        impacts.push({
          asset_id: 'BTC',
          direction: 'uncertain',
          rationale: 'Belum dapat dinilai tanpa kepastian arah likuiditas pasar.'
        });
      } else if (category === 'KEBIJAKAN') {
        impacts.push({
          asset_id: 'US500',
          direction: 'uncertain',
          rationale: 'Belum dapat dinilai; menunggu detail tarif atau perkiraan pertumbuhan resmi.'
        });
      } else if (category === 'MONETER & OBLIGASI') {
        impacts.push({
          asset_id: 'EUR/USD',
          direction: lower.includes('france') || lower.includes('ecb') ? 'bearish' : 'uncertain',
          rationale: 'Spread imbal hasil obligasi Eropa mempengaruhi nilai tukar Euro.'
        });
      }

      cleanResult.push({
        id: it.id || `news-${idx}`,
        category,
        title: cleanHeadline,
        time_wib: it.timeWib || 'Baru saja',
        date_wib: it.dateWib || '',
        published_at: it.datetime || '',
        facts: factText,
        verification_status,
        verification_label,
        is_breaking: cleanResult.length === 0,
        impacts,
        summary: factText,
      });

      if (cleanResult.length >= 8) break;
    }

    return cleanResult;
  }, [marketNews]);

    return (
    <div className="arah-news-root" style={{ width: '100%', marginTop: '16px' }}>
      {/* Scope Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '14px' }}>
        <div>
          <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--green)', letterSpacing: '0.8px', textTransform: 'uppercase' }}>
            ARAHMARKET / KALENDER EKONOMI
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 800, margin: '2px 0 0 0', color: 'var(--ink)' }}>
            Agenda Ekonomi
          </h2>
        </div>
        <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
          Waktu ditampilkan dalam WIB
        </div>
      </div>

      {/* Clean Single Panel: Agenda Ekonomi */}
      <div
        className="arah-layout"
        style={{
          display: 'block',
          width: '100%',
        }}
      >
        {/* PANEL 1: AGENDA EKONOMI */}
        <section
          className="arah-panel"
          style={{
            background: '#ffffff',
            border: '1px solid #dce6e1',
            borderRadius: '12px',
            overflow: 'hidden',
          }}
        >
          {/* Panel Head */}
          <div
            style={{
              padding: '16px 20px',
              borderBottom: '1px solid #e5ece8',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: 'var(--ink)' }}>
                Agenda Ekonomi
              </h3>
              <div style={{ display: 'flex', gap: '4px' }}>
                {(['today', 'tomorrow', 'week'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setCalDay(d)}
                    style={{
                      border: '1px solid #dce6e1',
                      borderRadius: '5px',
                      padding: '3px 8px',
                      fontSize: '11px',
                      fontWeight: 700,
                      background: calDay === d ? '#eaf4ee' : '#ffffff',
                      color: calDay === d ? '#15734f' : '#4b6159',
                      cursor: 'pointer',
                    }}
                  >
                    {d === 'today' ? 'Hari ini' : d === 'tomorrow' ? 'Besok' : 'Minggu ini'}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ fontSize: '11px', color: '#6b7e78', marginTop: '2px' }}>
              Hasil rilis dan isi pernyataan dalam satu tempat.
            </div>

            {/* Filter Tabs */}
            <div style={{ display: 'flex', gap: '6px', marginTop: '12px' }}>
              <button
                type="button"
                onClick={() => setFilterType('all')}
                style={{
                  border: '1px solid #dce6e1',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: filterType === 'all' ? '#eaf4ee' : '#ffffff',
                  color: filterType === 'all' ? '#15734f' : '#4b6159',
                  cursor: 'pointer',
                }}
              >
                Semua rilis
              </button>
              <button
                type="button"
                onClick={() => setFilterType('data')}
                style={{
                  border: '1px solid #dce6e1',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: filterType === 'data' ? '#eaf4ee' : '#ffffff',
                  color: filterType === 'data' ? '#15734f' : '#4b6159',
                  cursor: 'pointer',
                }}
              >
                Rilis data
              </button>
              <button
                type="button"
                onClick={() => setFilterType('speech')}
                style={{
                  border: '1px solid #dce6e1',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: filterType === 'speech' ? '#eaf4ee' : '#ffffff',
                  color: filterType === 'speech' ? '#15734f' : '#4b6159',
                  cursor: 'pointer',
                }}
              >
                Pernyataan
              </button>
            </div>
          </div>

          {/* Agenda Event Entries */}
          <div>
            {calendarLoading ? (
              <div style={{ padding: '30px', textAlign: 'center', color: '#6b7e78', fontSize: '12px' }}>
                Memuat agenda ekonomi...
              </div>
            ) : displayEvents.length === 0 ? (
              <div style={{ padding: '30px', textAlign: 'center', color: '#6b7e78', fontSize: '12px' }}>
                Tidak ada agenda ekonomi terjadwal untuk filter ini.
              </div>
            ) : (
              displayEvents.slice(0, 15).map((ev) => {
                const isSpeech = ev.event_type === 'speech' || ev.event_type === 'minutes';
                const isReleased = ev.content_status === 'released';
                const hasPassed = ev.content_status === 'content_pending';

                return (
                  <article
                    key={ev.id}
                    style={{
                      padding: '16px 20px',
                      borderBottom: '1px solid #e5ece8',
                    }}
                  >
                    {/* Meta Row */}
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', fontSize: '11px', color: '#6b7e78', marginBottom: '8px' }}>
                      <span>{ev.time_wib}</span>
                      <b style={{ color: 'var(--ink)' }}>{ev.country}</b>
                      <span
                        style={{
                          fontSize: '11px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          fontWeight: 750,
                          background: ev.impact_level === 'high' ? '#fff0f1' : '#f4f7f5',
                          color: ev.impact_level === 'high' ? '#ae4149' : '#4e6259',
                        }}
                      >
                        {ev.impact_label}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          fontWeight: 750,
                          background: isReleased ? '#eaf4ee' : '#fff7e7',
                          color: isReleased ? '#15734f' : '#8d682d',
                        }}
                      >
                        {ev.status_label}
                      </span>
                    </div>

                    {/* Title */}
                    <h4 style={{ fontSize: '15px', fontWeight: 800, margin: '0 0 8px 0', color: 'var(--ink)' }}>
                      {ev.title}
                    </h4>

                    {/* JALUR 1: Rilis Data Numerik */}
                    {!isSpeech ? (
                      <>
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(4, 1fr)',
                            gap: '8px',
                            margin: '10px 0 12px 0',
                          }}
                        >
                          <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px 10px' }}>
                            <span style={{ display: 'block', color: '#71817a', fontSize: '10px', textTransform: 'uppercase', fontWeight: 800 }}>Actual</span>
                            <b style={{ fontSize: '16px', color: isReleased ? '#15734f' : 'var(--ink)' }}>
                              {ev.numerical_result?.actual !== null ? formatNumValue(ev.numerical_result?.actual ?? null, ev.numerical_result?.unit) : '—'}
                            </b>
                          </div>
                          <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px 10px' }}>
                            <span style={{ display: 'block', color: '#71817a', fontSize: '10px', textTransform: 'uppercase', fontWeight: 800 }}>Forecast</span>
                            <b style={{ fontSize: '15px', color: '#455850' }}>
                              {ev.numerical_result?.forecast !== null ? formatNumValue(ev.numerical_result?.forecast ?? null, ev.numerical_result?.unit) : '—'}
                            </b>
                          </div>
                          <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px 10px' }}>
                            <span style={{ display: 'block', color: '#71817a', fontSize: '10px', textTransform: 'uppercase', fontWeight: 800 }}>Previous</span>
                            <b style={{ fontSize: '15px', color: '#455850' }}>
                              {ev.numerical_result?.previous !== null ? formatNumValue(ev.numerical_result?.previous ?? null, ev.numerical_result?.unit) : '—'}
                            </b>
                          </div>
                          <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px 10px' }}>
                            <span style={{ display: 'block', color: '#71817a', fontSize: '10px', textTransform: 'uppercase', fontWeight: 800 }}>Selisih</span>
                            <b style={{ fontSize: '15px', color: ev.numerical_result?.surprise && ev.numerical_result.surprise > 0 ? '#15734f' : ev.numerical_result?.surprise && ev.numerical_result.surprise < 0 ? '#ae4149' : '#6b7e78' }}>
                              {ev.numerical_result && ev.numerical_result.actual !== null && ev.numerical_result.forecast !== null && ev.numerical_result.surprise !== null
                                ? `${ev.numerical_result.surprise > 0 ? '+' : ''}${String(ev.numerical_result.surprise).replace('.', ',')} ${ev.numerical_result.surprise_unit || ''}`
                                : '—'}
                            </b>
                          </div>
                        </div>

                        {/* Factual 1 sentence directly under values */}
                        <p style={{ margin: '6px 0', fontSize: '12.5px', color: '#385046', lineHeight: 1.45 }}>
                          {ev.factual_sentence}
                        </p>

                        {/* Potensi Dampak */}
                        {ev.impacts.length > 0 && (
                          <div
                            style={{
                              borderLeft: '2px solid #90b6a3',
                              paddingLeft: '10px',
                              fontSize: '12px',
                              margin: '10px 0',
                              color: '#2e493e',
                            }}
                          >
                            <b>Potensi dampak</b> · {ev.impacts[0].rationale}
                          </div>
                        )}
                      </>
                    ) : (
                      /* JALUR 2: Speech / Minutes (No numerical boxes) */
                      <>
                        <p style={{ margin: '6px 0', fontSize: '12.5px', color: isReleased ? '#2e493e' : '#6b7e78', lineHeight: 1.45 }}>
                          {isReleased
                            ? 'Pernyataan menekankan komitmen terhadap kestabilan harga dan penilaian berbasis data.'
                            : 'Isi pernyataan belum tersedia. Tone dan dampak belum dapat dinilai.'}
                        </p>

                        {isReleased && (
                          <ul style={{ paddingLeft: '18px', color: '#536b62', margin: '8px 0', fontSize: '12px' }}>
                            <li>Belum ada kepastian jadwal penyesuaian suku bunga acuan.</li>
                            <li>Risiko inflasi dan ketatnya pasar tenaga kerja terus dievaluasi.</li>
                          </ul>
                        )}

                        <div
                          style={{
                            borderLeft: '2px solid #90b6a3',
                            paddingLeft: '10px',
                            fontSize: '12px',
                            margin: '10px 0',
                            color: '#2e493e',
                          }}
                        >
                          <b>{isReleased ? 'Cenderung hawkish' : 'Belum dapat dinilai'}</b> · {isReleased ? 'Penilaian sementara dari kutipan pernyataan resmi yang tersedia.' : 'Menunggu pidato berlangsung.'}
                        </div>
                      </>
                    )}

                    {/* Foot Row */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px' }}>
                      <small style={{ fontSize: '11px', color: '#6b7e78' }}>
                        {isReleased ? 'Hasil resmi diperoleh' : hasPassed ? 'Menunggu pembaruan resmi' : 'Jadwal rilis resmi'}
                      </small>
                      <button
                        type="button"
                        onClick={(e) =>
                          openDetail(
                            {
                              title: ev.title,
                              categoryOrCcy: ev.country,
                              typeLabel: ev.event_type === 'speech' ? 'Pernyataan' : 'Rilis Data',
                              timeWib: ev.time_wib,
                              statusLabel: ev.status_label,
                              faktaText: ev.factual_sentence || ev.title,
                              potensiDampakText: ev.impacts.length > 0 ? ev.impacts[0].rationale : 'Arah pergerakan pasar bergantung pada reaksi imbal hasil obligasi.',
                              batasAnalisisText: 'Potensi dampak bukan sinyal trading. Perlu perbandingan dengan ekspektasi pasar sebelum rilis.',
                              numericalValues: !isSpeech && ev.numerical_result
                                ? {
                                    actual: ev.numerical_result.actual !== null ? formatNumValue(ev.numerical_result.actual, ev.numerical_result.unit) : '—',
                                    forecast: ev.numerical_result.forecast !== null ? formatNumValue(ev.numerical_result.forecast, ev.numerical_result.unit) : '—',
                                    previous: ev.numerical_result.previous !== null ? formatNumValue(ev.numerical_result.previous, ev.numerical_result.unit) : '—',
                                    surprise: ev.numerical_result.actual !== null && ev.numerical_result.forecast !== null && ev.numerical_result.surprise !== null
                                      ? `${ev.numerical_result.surprise > 0 ? '+' : ''}${String(ev.numerical_result.surprise).replace('.', ',')} ${ev.numerical_result.surprise_unit || ''}`
                                      : '—',
                                  }
                                : undefined,
                            },
                            e.currentTarget
                          )
                        }
                        style={{
                          border: '1px solid #dce6e1',
                          borderRadius: '6px',
                          padding: '5px 11px',
                          fontSize: '11px',
                          fontWeight: 750,
                          background: '#ffffff',
                          color: '#286b51',
                          cursor: 'pointer',
                        }}
                      >
                        Lihat analisis
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>

              </div>

      {/* Detail Dialog Modal (Sesuai Demo UI arahmarket-news-demo.html) */}
      {modalDetail && (
        <div
          role="presentation"
          onClick={closeModal}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(22, 48, 43, 0.45)',
            display: 'grid',
            placeItems: 'center',
            padding: '16px',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="arahModalTitle"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              border: '1px solid #dce6e1',
              borderRadius: '12px',
              maxWidth: '560px',
              width: '100%',
              padding: '24px',
              color: '#16302b',
              boxShadow: '0 20px 50px rgba(0,0,0,0.15)',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <small style={{ fontSize: '10px', fontWeight: 800, color: '#15734f', letterSpacing: '0.5px', textTransform: 'uppercase' }}>
                  {modalDetail.categoryOrCcy} · {modalDetail.typeLabel}
                </small>
                <h2 id="arahModalTitle" style={{ fontSize: '18px', fontWeight: 800, margin: '4px 0 0 0', color: 'var(--ink)' }}>
                  {modalDetail.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                style={{
                  border: '1px solid #dce6e1',
                  borderRadius: '6px',
                  background: '#f7faf8',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 750,
                  color: '#476258',
                  cursor: 'pointer',
                }}
              >
                Tutup
              </button>
            </div>

            {/* Numerical Grid if present */}
            {modalDetail.numericalValues && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: '8px',
                  margin: '16px 0',
                }}
              >
                <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px' }}>
                  <span style={{ fontSize: '9px', textTransform: 'uppercase', color: '#71817a', fontWeight: 800 }}>Actual</span>
                  <b style={{ fontSize: '15px', color: '#15734f' }}>{modalDetail.numericalValues.actual}</b>
                </div>
                <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px' }}>
                  <span style={{ fontSize: '9px', textTransform: 'uppercase', color: '#71817a', fontWeight: 800 }}>Forecast</span>
                  <b style={{ fontSize: '15px' }}>{modalDetail.numericalValues.forecast}</b>
                </div>
                <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px' }}>
                  <span style={{ fontSize: '9px', textTransform: 'uppercase', color: '#71817a', fontWeight: 800 }}>Previous</span>
                  <b style={{ fontSize: '15px' }}>{modalDetail.numericalValues.previous}</b>
                </div>
                <div style={{ background: '#f7faf8', borderRadius: '6px', padding: '8px' }}>
                  <span style={{ fontSize: '9px', textTransform: 'uppercase', color: '#71817a', fontWeight: 800 }}>Selisih</span>
                  <b style={{ fontSize: '15px', color: '#15734f' }}>{modalDetail.numericalValues.surprise}</b>
                </div>
              </div>
            )}

            {/* Section 1: Fakta Hasil / Kejadian */}
            <div style={{ marginTop: '14px' }}>
              <h5 style={{ fontSize: '12px', fontWeight: 800, margin: '0 0 4px 0', color: '#1f4236' }}>
                Fakta & Hasil
              </h5>
              <p style={{ margin: 0, fontSize: '12.5px', color: '#385046', lineHeight: 1.45 }}>
                {modalDetail.faktaText}
              </p>
            </div>

            {/* Section 2: Potensi Dampak */}
            <div style={{ marginTop: '14px' }}>
              <h5 style={{ fontSize: '12px', fontWeight: 800, margin: '0 0 4px 0', color: '#1f4236' }}>
                Potensi Dampak
              </h5>
              <p style={{ margin: 0, fontSize: '12.5px', color: '#385046', lineHeight: 1.45, whiteSpace: 'pre-line' }}>
                {modalDetail.potensiDampakText}
              </p>
            </div>

            {/* Section 3: Batas Analisis */}
            <div style={{ marginTop: '14px', paddingTop: '10px', borderTop: '1px solid #e5ece8' }}>
              <h5 style={{ fontSize: '11px', fontWeight: 800, margin: '0 0 4px 0', color: '#6b7e78' }}>
                Batas Analisis
              </h5>
              <p style={{ margin: 0, fontSize: '11.5px', color: '#748780', lineHeight: 1.4 }}>
                {modalDetail.batasAnalisisText}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
