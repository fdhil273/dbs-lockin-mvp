"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, UserCircle2 } from "lucide-react";
import { countUnread } from "@/app/actions/notification";

// Bar atas: notifikasi (kanan atas) + foto profil.
export default function TopBar() {
  const [n, setN] = useState(0);
  const [aku, setAku] = useState<{ nama: string; avatar: string | null }>({ nama: "", avatar: null });

  useEffect(() => {
    countUnread().then(setN).catch(() => {});
    fetch("/api/prefs").then((r) => r.json()).then(setAku).catch(() => {});
    const t = setInterval(() => {
      countUnread().then(setN).catch(() => {});
      fetch("/api/prefs").then((r) => r.json()).then(setAku).catch(() => {});
    }, 30000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="h-12 shrink-0 border-b border-gray-100 bg-white/70 backdrop-blur flex items-center justify-end gap-3 px-5">
      <Link
        href="/dashboard/notifikasi"
        className="relative inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-bold text-galaxy/70 hover:bg-gray-100"
      >
        <Bell size={16} />
        Notifikasi
        {n > 0 && (
          <span className="ml-0.5 rounded-full bg-rose-500 text-white text-[10px] px-1.5 py-0.5 leading-none">
            {n > 99 ? "99+" : n}
          </span>
        )}
      </Link>

      <Link href="/dashboard/settings" className="flex items-center gap-2 rounded-xl px-2 py-1 hover:bg-gray-100" title="Pengaturan profil">
        {aku.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={aku.avatar} alt="foto profil" className="w-7 h-7 rounded-full object-cover border border-gray-200" />
        ) : (
          <UserCircle2 size={26} className="text-galaxy/40" />
        )}
        <span className="text-xs font-bold text-galaxy/70 max-w-[110px] truncate">{aku.nama || "Profil"}</span>
      </Link>
    </div>
  );
}
