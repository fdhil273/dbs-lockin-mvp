"use client";

import { useEffect, useState } from "react";
import { Bell, CheckCheck, Loader2, ExternalLink } from "lucide-react";
import Link from "next/link";
import { getNotifications, markAllRead } from "@/app/actions/notification";

export default function NotifikasiPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const muat = async () => {
    setLoading(true);
    setRows(await getNotifications());
    setLoading(false);
  };

  useEffect(() => { muat(); }, []);

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-4">
      <header className="flex items-center gap-3">
        <Bell className="text-planetary" size={24} />
        <div className="flex-1">
          <h1 className="text-2xl font-semibold text-galaxy">Notifikasi</h1>
          <p className="text-sm text-galaxy/60">Aktivitas project dan pengingat</p>
        </div>
        <button
          onClick={async () => { await markAllRead(); await muat(); }}
          className="inline-flex items-center gap-2 rounded-xl border border-planetary/30 text-planetary px-3 py-2 text-xs font-semibold"
        >
          <CheckCheck size={14} /> Tandai semua dibaca
        </button>
      </header>

      {loading && <p className="text-sm text-galaxy/50 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> memuat…</p>}
      {!loading && rows.length === 0 && <p className="text-sm text-galaxy/50">Belum ada notifikasi.</p>}

      <div className="space-y-2">
        {rows.map((n) => (
          <div
            key={n.id}
            className={`rounded-2xl border p-4 ${n.read ? "border-planetary/10 bg-white" : "border-planetary/30 bg-planetary/5"}`}
          >
            <div className="flex items-start gap-3">
              <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.read ? "bg-galaxy/20" : "bg-planetary"}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-galaxy">{n.title}</p>
                {n.body && <p className="text-xs text-galaxy/60 mt-0.5">{n.body}</p>}
                <p className="text-[10px] text-galaxy/40 mt-1">
                  {new Date(n.createdAt).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </p>
              </div>
              {n.link && (
                <Link href={n.link} className="text-planetary text-xs font-bold flex items-center gap-1 shrink-0">
                  buka <ExternalLink size={12} />
                </Link>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
