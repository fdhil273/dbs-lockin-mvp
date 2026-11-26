"use client";

import { useEffect } from "react";
import { CheckCircle2, AlertTriangle, X } from "lucide-react";

export type ToastState = { ok: boolean; msg: string } | null;

// Notifikasi kecil: hijau = berhasil, merah = gagal.
export default function Toast({ state, onClose }: { state: ToastState; onClose: () => void }) {
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [state, onClose]);

  if (!state) return null;
  const hijau = state.ok;

  return (
    <div className="fixed bottom-6 right-6 z-[120] animate-in slide-in-from-bottom-2 fade-in">
      <div
        className={`flex items-start gap-3 max-w-sm px-4 py-3 rounded-2xl shadow-lg border ${
          hijau
            ? "bg-emerald-50 dark:bg-emerald-950/90 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
            : "bg-red-50 dark:bg-red-950/90 border-red-200 dark:border-red-800 text-red-700 dark:text-red-200"
        }`}
      >
        {hijau ? <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" /> : <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />}
        <p className="text-xs font-bold leading-relaxed">{state.msg}</p>
        <button onClick={onClose} className="ml-1 opacity-60 hover:opacity-100">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
