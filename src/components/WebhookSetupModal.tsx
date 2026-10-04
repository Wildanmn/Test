import React, { useState } from 'react';
import {
  X,
  Copy,
  Check,
  Zap,
  Server,
  Activity,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { testWorkerConnection } from '../services/flowMonitorEngine';
import { PINE_SCRIPT_V6_CODE } from '../constants/pineScriptCode';

interface WebhookSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  workerUrl: string;
  onSaveWorkerUrl: (url: string) => void;
}

export const WebhookSetupModal: React.FC<WebhookSetupModalProps> = ({
  isOpen,
  onClose,
  workerUrl,
  onSaveWorkerUrl,
}) => {
  const [urlInput, setUrlInput] = useState(workerUrl);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    endpointUsed?: string;
    latencyMs?: number;
    details?: any;
    error?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleTest = async () => {
    if (!urlInput.trim()) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testWorkerConnection(urlInput.trim());
      setTestResult(res);
      if (res.ok) {
        onSaveWorkerUrl(urlInput.trim());
      }
    } catch (err: any) {
      setTestResult({ ok: false, error: err.message });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="bg-[#0b101d] border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl text-slate-200">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-800 sticky top-0 bg-[#0b101d]/95 backdrop-blur-md z-10">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">
                Integrasi Pine Script & Cloudflare Worker
              </h3>
              <p className="text-xs text-slate-400">
                Hubungkan feed data live dari TradingView Pine Script v6 ke aplikasi
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Section 1: Cloudflare Worker Setup */}
          <div className="space-y-3 bg-slate-900/60 p-4 rounded-xl border border-slate-800">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-cyan-400" />
                <span>URL Cloudflare Worker Anda</span>
              </label>
              <span className="text-[11px] text-slate-400 font-mono">
                Contoh: https://biarmarket.danwil028.workers.dev
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://YOUR-WORKER.workers.dev"
                className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                onClick={handleTest}
                disabled={isTesting || !urlInput.trim()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-indigo-600/20 transition flex items-center gap-1.5 shrink-0"
              >
                {isTesting ? (
                  <span className="animate-spin">⌛</span>
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                <span>Test & Simpan</span>
              </button>
            </div>

            {/* Test Connection Output */}
            {testResult && (
              <div
                className={`p-3 rounded-xl border text-xs font-mono flex items-start gap-2 ${
                  testResult.ok
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                }`}
              >
                {testResult.ok ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-bold">
                    {testResult.ok ? 'Koneksi Berhasil!' : 'Koneksi Gagal'}
                  </div>
                  <div className="text-[11px] opacity-80 mt-0.5">
                    {testResult.ok
                      ? `Latensi: ${testResult.latencyMs}ms | Endpoint: ${testResult.endpointUsed}`
                      : testResult.error}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Panduan Setup TradingView Alert */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
              <span>🚀 Langkah Membuat Alert di TradingView</span>
            </h4>
            <div className="space-y-2 text-xs text-slate-300">
              <div className="flex items-start gap-2.5 bg-slate-900/40 p-3 rounded-xl border border-slate-800/80">
                <span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold text-[11px] shrink-0">
                  1
                </span>
                <div className="w-full">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-white">ArahMarket Flow 15 — KV v3.1</span> (Pine Script v6)
                    </div>
                    <button
                      onClick={() => handleCopy(PINE_SCRIPT_V6_CODE, 'pine_script')}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-300 hover:text-white border border-indigo-500/40 text-[11px] font-medium flex items-center gap-1.5 transition shrink-0"
                    >
                      {copiedKey === 'pine_script' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-300">Tersalin!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Salin Pine Script v6</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Buka Pine Editor di TradingView, hapus kode lama, paste kode ini, lalu klik <strong>"Add to chart"</strong> di timeframe <strong>5 Menit (5M)</strong>.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5 bg-slate-900/40 p-3 rounded-xl border border-slate-800/80">
                <span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold text-[11px] shrink-0">
                  2
                </span>
                <div>
                  Klik ikon jam alarm <strong>"Create Alert"</strong> di TradingView. Pada kolom <strong>Condition</strong>, pilih nama indikator Anda (misal: <strong>ArahMarket Flow 15</strong>) &rarr; pilih <code>Any alert() function call</code>.
                </div>
              </div>

              <div className="flex items-start gap-2.5 bg-slate-900/40 p-3 rounded-xl border border-slate-800/80">
                <span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold text-[11px] shrink-0">
                  3
                </span>
                <div className="w-full">
                  <div>
                    <span className="text-emerald-400 font-medium">Catatan Trigger:</span> Saat memilih <code>Any alert() function call</code>, opsi <em>"Once Per Bar Close"</em> otomatis diterapkan oleh script (<code>alert.freq_once_per_bar_close</code>). Centang <strong>"Webhook URL"</strong> dan masukkan:
                  </div>
                  <div className="mt-1.5 flex items-center justify-between bg-slate-950 p-2 rounded-lg border border-slate-800 font-mono text-[11px] text-cyan-300">
                    <span className="truncate">
                      {urlInput ? `${urlInput.replace(/\/+$/, '')}/fm?key=YOUR_API_KEY` : 'https://YOUR-WORKER.workers.dev/fm?key=YOUR_API_KEY'}
                    </span>
                    <button
                      onClick={() =>
                        handleCopy(
                          urlInput
                            ? `${urlInput.replace(/\/+$/, '')}/fm?key=YOUR_API_KEY`
                            : 'https://YOUR-WORKER.workers.dev/fm?key=YOUR_API_KEY',
                          'webhook_url'
                        )
                      }
                      className="ml-2 p-1 text-slate-400 hover:text-white"
                    >
                      {copiedKey === 'webhook_url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5 bg-slate-900/40 p-3 rounded-xl border border-slate-800/80">
                <span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold text-[11px] shrink-0">
                  4
                </span>
                <div>
                  Kosongkan kotak pesan <strong>Message</strong> karena Pine Script otomatis mengirim payload multi-timeframe terstruktur (5M, 10M, 15M, 1H, 2H, 3H, 4H, 6H, 8H, OHLCV) untuk 5 Indeks, 5 Komoditas, & 5 Crypto.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-800 bg-[#0b101d] flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
