import React, { useState, useEffect } from 'react';
import { PairAlertRule, PairAlertCondition } from '../services/firebase';

interface WatchlistAlertsPanelProps {
  allPairs: Array<any>;
  selectedPair: string;
  activeHorizonsLabel: string;
  watchlistPairs: string[];
  alerts: PairAlertRule[];
  soundEnabled: boolean;
  onToggleSound: () => void;
  onSelectPair: (pair: string) => void;
  onToggleWatchlist: (pair: string) => void;
  onAddBatchWatchlist: (pairs: string[]) => void;
  onAddAlert: (rule: Omit<PairAlertRule, 'id' | 'createdAt' | 'triggered'>) => void;
  onToggleAlertActive: (id: string) => void;
  onResetAlert: (id: string) => void;
  onDeleteAlert: (id: string) => void;
  externalPrefillPair?: string | null;
}

export const WatchlistAlertsPanel: React.FC<WatchlistAlertsPanelProps> = ({
  allPairs,
  selectedPair,
  activeHorizonsLabel,
  watchlistPairs,
  alerts,
  soundEnabled,
  onToggleSound,
  onSelectPair,
  onToggleWatchlist,
  onAddBatchWatchlist,
  onAddAlert,
  onToggleAlertActive,
  onResetAlert,
  onDeleteAlert,
  externalPrefillPair,
}) => {
  const [quickAddPair, setQuickAddPair] = useState<string>('');
  const [alertPair, setAlertPair] = useState<string>(selectedPair || 'EUR/USD');
  const [alertType, setAlertType] = useState<'divergence' | 'price'>('divergence');
  const [alertCondition, setAlertCondition] = useState<PairAlertCondition>('abs_gte');
  const [alertThreshold, setAlertThreshold] = useState<string>('0.20');
  const [alertNote, setAlertNote] = useState<string>('');

  const fmt = (n: number, d = 2) =>
    n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (n: number, d = 2) => (n > 0 ? '+' : '') + fmt(n, d);

  const getPriceDecimals = (pair: string, price?: number) => {
    if (pair.includes('JPY') || (price && price > 20)) return 2;
    return 4;
  };

  // Sync alertPair when externalPrefillPair is triggered
  useEffect(() => {
    if (externalPrefillPair) {
      setAlertPair(externalPrefillPair);
      const match = allPairs.find(p => p.pair === externalPrefillPair);
      if (alertType === 'price' && match?.price) {
        const dec = getPriceDecimals(externalPrefillPair, match.price);
        setAlertThreshold(Number(match.price).toFixed(dec));
      }
    }
  }, [externalPrefillPair]);

  const currentAlertPairObj = allPairs.find(p => p.pair === alertPair) || allPairs[0];

  const handleSwitchType = (nextType: 'divergence' | 'price') => {
    setAlertType(nextType);
    if (nextType === 'divergence') {
      setAlertCondition('abs_gte');
      const curAbs = Math.abs(currentAlertPairObj?.value || 0);
      const suggested = Math.max(0.15, Number((curAbs + 0.08).toFixed(2)));
      setAlertThreshold(String(suggested));
    } else {
      setAlertCondition('price_above');
      const baseP = currentAlertPairObj?.price;
      if (baseP && baseP > 0) {
        const dec = getPriceDecimals(alertPair, baseP);
        const pipStep = dec === 2 ? 0.15 : 0.0015;
        setAlertThreshold((baseP + pipStep).toFixed(dec));
      } else {
        setAlertThreshold('');
      }
    }
  };

  const handlePairSelectChange = (newPair: string) => {
    setAlertPair(newPair);
    const found = allPairs.find(p => p.pair === newPair);
    if (alertType === 'price') {
      if (found?.price && found.price > 0) {
        const dec = getPriceDecimals(newPair, found.price);
        const pipStep = dec === 2 ? 0.15 : 0.0015;
        setAlertThreshold(
          (alertCondition === 'price_below' ? found.price - pipStep : found.price + pipStep).toFixed(dec)
        );
      } else {
        setAlertThreshold('');
      }
    }
  };

  const handleCreateAlert = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(alertThreshold.replace(',', '.'));
    const thresholdVal = alertCondition === 'rank_extreme' ? 6 : (isNaN(parsed) ? 0.2 : parsed);

    onAddAlert({
      pair: alertPair,
      type: alertType,
      condition: alertCondition,
      threshold: Number(thresholdVal),
      note: alertNote.trim() || undefined,
      active: true,
    });
    setAlertNote('');
  };

  const unpinnedPairs = allPairs.filter(p => !watchlistPairs.includes(p.pair));
  const watchlistItems = watchlistPairs
    .map(pairKey => {
      const idx = allPairs.findIndex(p => p.pair === pairKey);
      if (idx === -1) return null;
      return { ...allPairs[idx], rank: idx + 1 };
    })
    .filter(Boolean);

  const triggeredCount = alerts.filter(a => a.triggered).length;
  const activeCount = alerts.filter(a => a.active && !a.triggered).length;

  const formatConditionLabel = (rule: PairAlertRule) => {
    switch (rule.condition) {
      case 'abs_gte':
        return `|Disparitas| ≥ ${fmt(Math.abs(rule.threshold), 2)}%`;
      case 'bull_gte':
        return `Bullish Spread ≥ +${fmt(Math.abs(rule.threshold), 2)}%`;
      case 'bear_lte':
        return `Bearish Spread ≤ -${fmt(Math.abs(rule.threshold), 2)}%`;
      case 'rank_extreme':
        return `Kuat (#1–#2) vs Lemah (#7–#8)`;
      case 'price_above': {
        const dec = getPriceDecimals(rule.pair, rule.threshold);
        return `Harga ≥ ${fmt(rule.threshold, dec)}`;
      }
      case 'price_below': {
        const dec = getPriceDecimals(rule.pair, rule.threshold);
        return `Harga ≤ ${fmt(rule.threshold, dec)}`;
      }
      default:
        return `${rule.threshold}`;
    }
  };

  // Sort alerts: triggered first, then active, then paused
  const sortedAlerts = [...alerts].sort((a, b) => {
    if (a.triggered !== b.triggered) return a.triggered ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return (
    <section id="watchlistAlerts" className="panel wl-alerts-section" aria-label="Watchlist dan Alert Pair Forex">
      {/* Top Section Header */}
      <div className="wl-section-head">
        <div>
          <span className="eyebrow">Pantauan &amp; Peringatan</span>
          <h2>Watchlist &amp; Alert Pair</h2>
        </div>

        <div className="wl-head-badges">
          <span className="wl-stat-pill">
            <span>Watchlist:</span>
            <strong>{watchlistItems.length}</strong>
          </span>
          <span className="wl-stat-pill">
            <span>Alert Aktif:</span>
            <strong>{activeCount}</strong>
          </span>
          {triggeredCount > 0 && (
            <span className="wl-stat-pill triggered">
              <span>Terpicu:</span>
              <strong>{triggeredCount}</strong>
            </span>
          )}
          <button
            type="button"
            className={`wl-sound-btn ${soundEnabled ? 'on' : 'off'}`}
            onClick={onToggleSound}
            title={soundEnabled ? 'Suara notifikasi alert aktif (Klik untuk matikan)' : 'Suara notifikasi dimatikan (Klik untuk aktifkan)'}
          >
            {soundEnabled ? 'Suara: Aktif' : 'Suara: Mati'}
          </button>
        </div>
      </div>

      {/* Main 2-Column Content Grid */}
      <div className="wl-alerts-grid">
        {/* LEFT COLUMN: WATCHLIST */}
        <div className="wl-card">
          <div className="wl-card-head">
            <div>
              <h3>Watchlist Pair</h3>
              <span className="small muted">Skor mengikuti style aktif ({activeHorizonsLabel})</span>
            </div>
            {allPairs.length > 0 && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  const top3 = allPairs.slice(0, 3).map(p => p.pair);
                  onAddBatchWatchlist(top3);
                }}
                title="Tambahkan 3 pair Terkuat vs Terlemah teratas ke Watchlist"
              >
                + Tambah Top 3 Pair
              </button>
            )}
          </div>

          {/* Quick Add Watchlist Bar */}
          <div className="wl-add-bar">
            <select
              value={quickAddPair}
              onChange={e => setQuickAddPair(e.target.value)}
              aria-label="Pilih pair untuk ditambahkan ke Watchlist"
            >
              <option value="">Pilih pair untuk ditambahkan ke Watchlist…</option>
              {unpinnedPairs.map(p => (
                <option key={p.pair} value={p.pair}>
                  {p.pair} — {p.matchupText || p.name} ({signed(p.value || 0)}%)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="wl-btn-primary"
              disabled={!quickAddPair}
              onClick={() => {
                if (quickAddPair) {
                  onToggleWatchlist(quickAddPair);
                  setQuickAddPair('');
                }
              }}
            >
              + Tambah
            </button>
          </div>

          {/* Watchlist Items */}
          <div className="wl-list">
            {watchlistItems.length > 0 ? (
              watchlistItems.map((item: any) => {
                const isSelected = selectedPair === item.pair;
                const isBull = (item.value || 0) > 0.01;
                const isBear = (item.value || 0) < -0.01;
                const priceDec = getPriceDecimals(item.pair, item.price);
                return (
                  <div
                    key={item.pair}
                    className={`wl-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectPair(item.pair)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectPair(item.pair);
                      }
                    }}
                  >
                    <div className="wl-item-main">
                      <span className={`pair-rank-badge ${item.rank <= 3 ? 'top-rank' : ''}`}>
                        #{item.rank}
                      </span>
                      <div className="wl-item-titles">
                        <div className="wl-item-pair-row">
                          <strong>{item.pair}</strong>
                          {item.isExtremeMatch && (
                            <span className="extreme-match-tag">#1 vs #8</span>
                          )}
                          {item.price && (
                            <span className="wl-item-price mono">
                              {fmt(item.price, priceDec)}
                            </span>
                          )}
                        </div>
                        <small>{item.matchupText || item.name}</small>
                      </div>
                    </div>

                    <div className="wl-item-right">
                      <div className={`wl-item-score ${isBull ? 'green' : isBear ? 'red' : ''}`}>
                        <span className="mono">{signed(item.value || 0)}%</span>
                        <small>{isBull ? '▲ Bullish' : isBear ? '▼ Bearish' : '— Netral'}</small>
                      </div>

                      <div className="wl-item-actions" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className="wl-action-small"
                          title={`Pilih ${item.pair} di formulir Alert`}
                          onClick={() => {
                            handlePairSelectChange(item.pair);
                          }}
                        >
                          Alert
                        </button>
                        <button
                          type="button"
                          className="wl-icon-btn remove"
                          title={`Hapus ${item.pair} dari Watchlist`}
                          onClick={() => onToggleWatchlist(item.pair)}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="wl-empty">
                <strong>Watchlist masih kosong</strong>
                <p>
                  Pilih pair pada menu di atas atau klik <b>+ Tambah Top 3 Pair</b> untuk memantau pasangan mata uang pilihan Anda.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: ALERTS CREATOR & ACTIVE ALERTS */}
        <div className="wl-card">
          <div className="wl-card-head">
            <div>
              <h3>Alert Disparitas &amp; Harga</h3>
              <span className="small muted">Evaluasi otomatis mengikuti data pasar live</span>
            </div>
          </div>

          {/* Alert Creation Form */}
          <form className="wl-alert-form" onSubmit={handleCreateAlert}>
            <div className="wl-form-row">
              <div className="wl-field">
                <label htmlFor="alertPairSelect">Pair Forex</label>
                <select
                  id="alertPairSelect"
                  value={alertPair}
                  onChange={e => handlePairSelectChange(e.target.value)}
                >
                  {allPairs.map((p, idx) => (
                    <option key={p.pair} value={p.pair}>
                      #{idx + 1} {p.pair} ({signed(p.value || 0)}%)
                    </option>
                  ))}
                </select>
              </div>

              <div className="wl-field">
                <label>Jenis Trigger</label>
                <div className="wl-type-tabs">
                  <button
                    type="button"
                    className={alertType === 'divergence' ? 'active' : ''}
                    onClick={() => handleSwitchType('divergence')}
                  >
                    Kekuatan
                  </button>
                  <button
                    type="button"
                    className={alertType === 'price' ? 'active' : ''}
                    onClick={() => handleSwitchType('price')}
                  >
                    Harga
                  </button>
                </div>
              </div>
            </div>

            {/* Live Reference Context Bar for Selected Alert Pair */}
            {currentAlertPairObj && (
              <div className="wl-pair-live-context">
                <span>
                  Posisi Saat Ini: <strong>{currentAlertPairObj.matchupText}</strong>
                </span>
                <span className="mono">
                  Disparitas: <b className={currentAlertPairObj.value >= 0 ? 'green' : 'red'}>{signed(currentAlertPairObj.value || 0)}%</b>
                  {currentAlertPairObj.price ? ` • Harga: ${fmt(currentAlertPairObj.price, getPriceDecimals(currentAlertPairObj.pair, currentAlertPairObj.price))}` : ''}
                </span>
              </div>
            )}

            <div className="wl-form-row">
              <div className="wl-field">
                <label htmlFor="alertConditionSelect">Kondisi Trigger</label>
                {alertType === 'divergence' ? (
                  <select
                    id="alertConditionSelect"
                    value={alertCondition}
                    onChange={e => setAlertCondition(e.target.value as PairAlertCondition)}
                  >
                    <option value="abs_gte">|Disparitas| ≥ Target % (Bullish / Bearish)</option>
                    <option value="bull_gte">Bullish Spread ≥ +Target % (Buy Base)</option>
                    <option value="bear_lte">Bearish Spread ≤ -Target % (Sell Base)</option>
                    <option value="rank_extreme">Masuk Zona Terkuat (#1–#2) vs Terlemah (#7–#8)</option>
                  </select>
                ) : (
                  <select
                    id="alertConditionSelect"
                    value={alertCondition}
                    onChange={e => setAlertCondition(e.target.value as PairAlertCondition)}
                  >
                    <option value="price_above">Harga Naik Menembus ≥ Target</option>
                    <option value="price_below">Harga Turun Menembus ≤ Target</option>
                  </select>
                )}
              </div>

              {alertCondition !== 'rank_extreme' && (
                <div className="wl-field">
                  <label htmlFor="alertThresholdInput">
                    {alertType === 'divergence' ? 'Ambang Disparitas (%)' : 'Level Harga Target'}
                  </label>
                  <input
                    id="alertThresholdInput"
                    type="number"
                    step={alertType === 'divergence' ? '0.01' : getPriceDecimals(alertPair, currentAlertPairObj?.price) === 2 ? '0.01' : '0.0001'}
                    value={alertThreshold}
                    onChange={e => setAlertThreshold(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>

            <div className="wl-form-submit-row">
              <input
                type="text"
                className="wl-note-input"
                placeholder="Catatan opsional (mis. Tunggu konfirmasi sesi London)…"
                value={alertNote}
                onChange={e => setAlertNote(e.target.value)}
                maxLength={120}
              />
              <button type="submit" className="wl-btn-primary">
                + Pasang Alert
              </button>
            </div>
          </form>

          {/* Active & Triggered Alerts List */}
          <div className="wl-alerts-list">
            {sortedAlerts.length > 0 ? (
              sortedAlerts.map(rule => {
                const livePair = allPairs.find(p => p.pair === rule.pair);
                const liveVal =
                  rule.type === 'divergence'
                    ? livePair?.value ?? 0
                    : livePair?.price ?? 0;
                const priceDec = getPriceDecimals(rule.pair, livePair?.price || rule.threshold);

                return (
                  <div
                    key={rule.id}
                    className={`wl-alert-item ${rule.triggered ? 'is-triggered' : !rule.active ? 'is-paused' : ''}`}
                  >
                    <div
                      className="wl-alert-main"
                      onClick={() => onSelectPair(rule.pair)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className="wl-alert-top">
                        <strong>{rule.pair}</strong>
                        <span className="wl-cond-badge">{formatConditionLabel(rule)}</span>
                        {rule.triggered ? (
                          <span className="wl-status-tag triggered">
                            Terpicu {rule.triggeredAt ? `• ${rule.triggeredAt}` : ''}
                          </span>
                        ) : rule.active ? (
                          <span className="wl-status-tag active">● Aktif</span>
                        ) : (
                          <span className="wl-status-tag paused">Dijeda</span>
                        )}
                      </div>

                      <div className="wl-alert-sub">
                        {livePair && (
                          <span>
                            Live saat ini:{' '}
                            <b className="mono">
                              {rule.type === 'divergence'
                                ? `${signed(liveVal, 2)}% (${livePair.matchupText})`
                                : fmt(liveVal, priceDec)}
                            </b>
                          </span>
                        )}
                        {rule.note && <span className="wl-alert-note">“{rule.note}”</span>}
                      </div>
                    </div>

                    <div className="wl-alert-actions">
                      {rule.triggered ? (
                        <button
                          type="button"
                          className="wl-action-small"
                          onClick={() => onResetAlert(rule.id)}
                          title="Aktifkan ulang alert ini"
                        >
                          ↻ Reset
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="wl-action-small"
                          onClick={() => onToggleAlertActive(rule.id)}
                          title={rule.active ? 'Jeda pantauan alert' : 'Aktifkan kembali alert'}
                        >
                          {rule.active ? 'Jeda' : 'Aktifkan'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="wl-icon-btn remove"
                        onClick={() => onDeleteAlert(rule.id)}
                        title="Hapus alert"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="wl-empty">
                <strong>Belum ada alert yang dipasang</strong>
                <p>
                  Pilih pair di formulir atas untuk menerima peringatan otomatis ketika disparitas kekuatan mata uang melebar atau harga menyentuh level target Anda.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
