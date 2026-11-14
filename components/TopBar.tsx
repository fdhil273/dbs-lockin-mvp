"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { countUnread } from "@/app/actions/notification";

// Bar atas: notifikasi pindah ke kanan atas (sidebar sudah terlalu padat).
export default function TopBar() {
  const [n, setN] = useState(0);

  useEffect(() => {
    countUnread().then(setN).catch(() => {});
    const t = setInterval(() => countUnread().then(setN).catch(() => {}), 30000);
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
    </div>
  );
}
