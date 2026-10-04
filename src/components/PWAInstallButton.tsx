import React, { useState } from 'react';
import { Download, Share, PlusSquare, X, Check, Smartphone, Monitor } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [installedSuccess, setInstalledSuccess] = useState(false);

  // If already installed in standalone mode, hide
  if (isInstalled && !installedSuccess) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        setInstalledSuccess(true);
        setTimeout(() => setInstalledSuccess(false), 4000);
      }
    } else if (isIOS) {
      setShowIOSGuide(true);
    } else {
      // Fallback for desktop/unsupported browser prompt
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      <button
        onClick={handleInstallClick}
        title="Pasang aplikasi ke layar utama / desktop"
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:border-emerald-500/50 shadow-sm transition active:scale-95 ${className}`}
      >
        {installedSuccess ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-300" />
            <span className="text-emerald-300">Terpasang!</span>
          </>
        ) : (
          <>
            <Download className="w-3.5 h-3.5" />
            <span>Install App</span>
          </>
        )}
      </button>

      {/* Guide Dialog for iOS or Desktop Manual Add */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in text-slate-200">
          <div className="bg-[#0b101d] border border-slate-800 rounded-2xl w-full max-w-sm p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Pasang FlowMonitor PWA</h3>
                  <p className="text-[11px] text-slate-400">Jalankan fullscreen tanpa browser bar</p>
                </div>
              </div>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300">
              {isIOS ? (
                <>
                  <div className="flex items-start gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
                    <span className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400 shrink-0">
                      <Share className="w-4 h-4" />
                    </span>
                    <div>
                      <strong className="text-white">Langkah 1:</strong> Tekan tombol{' '}
                      <strong>Share / Bagikan</strong> di bilah bawah browser Safari Anda.
                    </div>
                  </div>
                  <div className="flex items-start gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
                    <span className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-400 shrink-0">
                      <PlusSquare className="w-4 h-4" />
                    </span>
                    <div>
                      <strong className="text-white">Langkah 2:</strong> Geser ke bawah lalu pilih{' '}
                      <strong>"Add to Home Screen" (Tambah ke Layar Utama)</strong>.
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
                    <span className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400 shrink-0">
                      <Monitor className="w-4 h-4" />
                    </span>
                    <div>
                      <strong className="text-white">Desktop / Chrome / Edge:</strong> Klik ikon install{' '}
                      (komputer/tanda panah) di sebelah kanan address bar browser untuk memasang aplikasi.
                    </div>
                  </div>
                  <div className="flex items-start gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
                    <span className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-400 shrink-0">
                      <Smartphone className="w-4 h-4" />
                    </span>
                    <div>
                      <strong className="text-white">Android:</strong> Tekan menu titik tiga (⋮) di Chrome &rarr; pilih <strong>"Install app"</strong> atau <strong>"Add to Home screen"</strong>.
                    </div>
                  </div>
                </>
              )}
            </div>

            <button
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};
