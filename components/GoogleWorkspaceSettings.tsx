"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Cloud,
  CheckCircle2,
  Loader2,
  Unlink,
  ExternalLink,
  AlertCircle,
  CalendarDays,
  RefreshCw,
} from "lucide-react";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

type GoogleStatus = {
  configured: boolean;
  connected: boolean;
  email: string | null;
  scopes: string;
  hasCalendarScope?: boolean;
};

export default function GoogleWorkspaceSettings() {
  const { lang } = useAppPrefs();
  const tr = useCallback((idText: string, enText: string) => (lang === "en" ? enText : idText), [lang]);

  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(
    async (showSpinner = false): Promise<GoogleStatus | null> => {
      if (showSpinner) setLoading(true);
      try {
        const res = await fetch("/api/google/token", { cache: "no-store" });
        if (!res.ok) {
          let errMsg = tr(
            `Gagal memeriksa status Google Workspace (HTTP ${res.status}).`,
            `Failed to check Google Workspace status (HTTP ${res.status}).`,
          );
          try {
            const errJson = (await res.json()) as { error?: string };
            if (typeof errJson?.error === "string" && errJson.error.trim()) {
              errMsg = errJson.error.trim();
            }
          } catch {
            // Ignore non-JSON error body
          }
          setFetchError(errMsg);
          return null;
        }
        const data = (await res.json()) as GoogleStatus;
        setStatus(data);
        setFetchError(null);
        return data;
      } catch {
        setFetchError(
          tr(
            "Tidak dapat terhubung ke server untuk memeriksa status Google Workspace. Periksa koneksi jaringan Anda.",
            "Could not reach the server to check Google Workspace status. Check your network connection.",
          ),
        );
        return null;
      } finally {
        setLoading(false);
      }
    },
    [tr],
  );

  useEffect(() => {
    let active = true;
    fetch("/api/google/token", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          let errMsg = tr(
            `Gagal memeriksa status Google Workspace (HTTP ${res.status}).`,
            `Failed to check Google Workspace status (HTTP ${res.status}).`,
          );
          try {
            const errJson = (await res.json()) as { error?: string };
            if (typeof errJson?.error === "string" && errJson.error.trim()) {
              errMsg = errJson.error.trim();
            }
          } catch {
            // Ignore non-JSON error body
          }
          if (active) setFetchError(errMsg);
          return null;
        }
        return (await res.json()) as GoogleStatus;
      })
      .then((data: GoogleStatus | null) => {
        if (active && data) {
          setStatus(data);
          setFetchError(null);
        }
      })
      .catch(() => {
        if (active) {
          setFetchError(
            tr(
              "Tidak dapat terhubung ke server untuk memeriksa status Google Workspace. Periksa koneksi jaringan Anda.",
              "Could not reach the server to check Google Workspace status. Check your network connection.",
            ),
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data && ev.data.type === "LOCKIN_GOOGLE_CONNECTED") {
        stopPolling();
        setConnecting(false);
        void refreshStatus();
        setMsg({
          ok: true,
          text: tr(
            `Google Workspace terhubung (${ev.data.email || "akun Google"}).`,
            `Google Workspace connected (${ev.data.email || "Google account"}).`,
          ),
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      active = false;
      window.removeEventListener("message", onMessage);
      stopPolling();
    };
  }, [refreshStatus, stopPolling, tr]);

  const handleConnect = async (requireCalendarScope = false) => {
    setMsg(null);
    setConnecting(true);
    try {
      const res = await fetch("/api/google/auth?format=json&returnTo=/dashboard/settings");
      let data: { authUrl?: string; error?: string } = {};
      try {
        data = (await res.json()) as { authUrl?: string; error?: string };
      } catch {
        // Ignore JSON parse errors
      }
      if (!res.ok || !data.authUrl) {
        setConnecting(false);
        setMsg({
          ok: false,
          text:
            data.error ||
            tr(
              "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diisi di .env.",
              "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured in .env.",
            ),
        });
        return;
      }

      window.open(data.authUrl, "lockin_google_oauth", "width=540,height=680");

      stopPolling();
      pollRef.current = setInterval(async () => {
        const next = await refreshStatus();
        const ready = requireCalendarScope
          ? Boolean(next?.connected && next?.hasCalendarScope)
          : Boolean(next?.connected);
        if (ready && next) {
          stopPolling();
          setConnecting(false);
          setMsg({
            ok: true,
            text: requireCalendarScope
              ? tr(
                  `Google Workspace & Kalender 2 Arah aktif (${next.email || "akun Google"}).`,
                  `Google Workspace & 2-Way Calendar enabled (${next.email || "Google account"}).`,
                )
              : tr(
                  `Google Workspace terhubung (${next.email || "akun Google"}).`,
                  `Google Workspace connected (${next.email || "Google account"}).`,
                ),
          });
        }
      }, 2000);
      timeoutRef.current = setTimeout(() => {
        stopPolling();
        setConnecting(false);
      }, 120_000);
    } catch {
      setConnecting(false);
      setMsg({
        ok: false,
        text: tr("Gagal membuka otorisasi Google.", "Failed to start Google authorization."),
      });
    }
  };

  const handleDisconnect = async () => {
    setMsg(null);
    setDisconnecting(true);
    try {
      const res = await fetch("/api/google/disconnect", { method: "POST" });
      if (!res.ok) {
        let errText = tr(
          `Gagal memutus koneksi Google Workspace (HTTP ${res.status}).`,
          `Failed to disconnect Google Workspace (HTTP ${res.status}).`,
        );
        try {
          const errBody = (await res.json()) as { error?: string };
          if (typeof errBody?.error === "string" && errBody.error.trim()) {
            errText = errBody.error.trim();
          }
        } catch {
          // Ignore non-JSON error
        }
        setMsg({ ok: false, text: errText });
        return;
      }
      await refreshStatus();
      setMsg({
        ok: true,
        text: tr(
          "Koneksi Google Workspace diputus. File lokal privat di LockIn tetap aman.",
          "Google Workspace disconnected. Private local LockIn files remain intact.",
        ),
      });
    } catch {
      setMsg({
        ok: false,
        text: tr(
          "Terjadi kesalahan jaringan saat memutus koneksi Google Workspace.",
          "Network error occurred while disconnecting Google Workspace.",
        ),
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const hasCalendar = Boolean(status?.hasCalendarScope);

  return (
    <section className="mt-10 pt-8 border-t border-gray-100 dark:border-slate-800">
      <div className="flex items-start gap-3 mb-5">
        <Cloud className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
        <div>
          <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
            {tr(
              "Google Workspace (Drive, Docs, Sheets, Slides & Calendar)",
              "Google Workspace (Drive, Docs, Sheets, Slides & Calendar)",
            )}
          </h2>
          <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
            {tr(
              "Hubungkan akun Google agar file project langsung tersimpan di Drive, ekspor notulen ke Google Docs, dan sinkronisasi 2 arah dengan Google Calendar.",
              "Connect Google to store project files in Drive, export meeting notes to Google Docs, and enable 2-way Google Calendar sync.",
            )}
          </p>
        </div>
      </div>

      <div className="ml-0 md:ml-9 rounded-2xl border border-gray-200/80 dark:border-slate-700/80 bg-[#f8fafc] dark:bg-slate-800/60 p-5">
        {loading ? (
          <div className="flex items-center gap-2 text-xs font-semibold text-gray-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            {tr("Memeriksa status koneksi Google...", "Checking Google connection status...")}
          </div>
        ) : fetchError && !status ? (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/40 p-3.5"
          >
            <div className="flex items-start gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{fetchError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshStatus(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {tr("Coba Lagi", "Retry")}
            </button>
          </div>
        ) : status?.connected ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-100/80 dark:bg-emerald-950/60 px-3 py-1 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {tr("Terhubung", "Connected")}: {status.email || "Google Account"}
                </div>

                {/* Capability Badges */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/70">
                    <Cloud className="w-3 h-3" />
                    Drive + Docs / Sheets / Slides
                  </span>
                  {hasCalendar ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70">
                      <CalendarDays className="w-3 h-3" />
                      {tr("Google Calendar 2 Arah Aktif", "2-Way Google Calendar Active")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70">
                      <AlertCircle className="w-3 h-3" />
                      {tr("Izin Calendar 2 Arah Belum Aktif", "2-Way Calendar Scope Missing")}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleConnect(false)}
                  disabled={connecting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {connecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  {tr("Ganti Akun", "Switch Account")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  disabled={disconnecting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {disconnecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Unlink className="w-3.5 h-3.5" />
                  )}
                  {tr("Putuskan", "Disconnect")}
                </button>
              </div>
            </div>

            {!hasCalendar && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 p-3.5">
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
                  {tr(
                    "Koneksi Google Anda belum memiliki izin calendar.events. Hubungkan ulang untuk mengaktifkan baca & kirim acara 2 arah di halaman Jadwal.",
                    "Your Google connection does not yet have the calendar.events scope. Reconnect to enable reading & pushing events 2-way on the Schedule page.",
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => void handleConnect(true)}
                  disabled={connecting}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 px-3.5 py-2 text-xs font-bold transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {connecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CalendarDays className="w-3.5 h-3.5" />
                  )}
                  {tr("Hubungkan Ulang Kalender 2 Arah", "Reconnect to Enable 2-Way Calendar")}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-bold text-gray-700 dark:text-slate-200">
                {tr("Google Workspace belum terhubung", "Google Workspace is not connected")}
              </p>
              {status && !status.configured && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  {tr(
                    "Isi GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET di .env (lihat .env.example) untuk mengaktifkan login Google.",
                    "Set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env (see .env.example) to enable Google sign-in.",
                  )}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleConnect(false)}
              disabled={connecting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#2e42a5] dark:bg-blue-600 text-white px-4 py-2.5 text-xs font-bold hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
              {connecting
                ? tr("Menunggu izin Google...", "Waiting for Google...")
                : tr("Hubungkan Google Workspace", "Connect Google Workspace")}
            </button>
          </div>
        )}

        {fetchError && status && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{fetchError}</span>
          </div>
        )}

        {msg && (
          <div
            role={msg.ok ? "status" : "alert"}
            className={`mt-3 flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold ${
              msg.ok
                ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60"
                : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60"
            }`}
          >
            {msg.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{msg.text}</span>
          </div>
        )}
      </div>
    </section>
  );
}
