"use client";

import { useRouter, usePathname } from "next/navigation";
import { logoutUser } from "@/app/actions/auth";
import { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { countUnread } from "@/app/actions/notification";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import {
  LayoutDashboard,
  CheckSquare,
  BrainCircuit,
  Folder,
  FileText,
  Calendar,
  Wallet,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
} from "lucide-react";

export default function Sidebar() {
  const router = useRouter();
  const { t } = useAppPrefs();
  const [belumDibaca, setBelumDibaca] = useState(0);
  useEffect(() => {
    countUnread().then(setBelumDibaca).catch(() => {});
  }, []);
  const pathname = usePathname();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  // STATE UNTUK DATA USER DINAMIS
  const [userName, setUserName] = useState<string | null>(null);
  const [userInitial, setUserInitial] = useState("-");
  const [userRole, setUserRole] = useState("MEMBER");
  const [userAvatar, setUserAvatar] = useState<string | null>(null);

  // AMBIL DATA DARI DATABASE SAAT SIDEBAR MUNCUL
  useEffect(() => {
    setIsMobileOpen(false); // Tutup sidebar mobile otomatis saat pindah halaman

    const fetchUser = async () => {
      try {
        const { getUserProfile } = await import("@/app/actions/settings");
        const user = await getUserProfile();

        if (user) {
          const name = user.name || t("sidebar.userFallback");
          setUserName(name);
          setUserInitial(name.charAt(0).toUpperCase());
          setUserRole(user.role || "MEMBER");
          setUserAvatar((user as any).avatar || null);
        } else {
          setUserName(t("sidebar.guest"));
          setUserInitial("T");
          setUserRole("-");
        }
      } catch {
        setUserName("User");
        setUserInitial("U");
        setUserRole("MEMBER");
      }
    };

    fetchUser();
  }, [pathname, t]);

  const menuItems = [
    { name: t("nav.dashboard"), icon: LayoutDashboard, path: "/dashboard" },
    { name: t("nav.task"), icon: CheckSquare, path: "/dashboard/task" },
    { name: t("nav.aiAgent"), icon: BrainCircuit, path: "/dashboard/ai-agent" },
    { name: t("nav.project"), icon: Folder, path: "/dashboard/project" },
    { name: t("nav.notes"), icon: FileText, path: "/dashboard/notes" },
    { name: t("nav.schedule"), icon: Calendar, path: "/dashboard/jadwal" },
    { name: t("nav.finance"), icon: Wallet, path: "/dashboard/keuangan" },
  ];

  return (
    <>
      {/* TOMBOL HAMBURGER MENGAMBANG DI HP */}
      <button
        onClick={() => setIsMobileOpen(true)}
        aria-label={t("sidebar.openMenu")}
        className={`md:hidden fixed bottom-6 right-6 z-[90] p-4 bg-[#1e2a5e] dark:bg-blue-600 text-white rounded-full shadow-2xl active:scale-95 transition-all ${
          isMobileOpen ? "opacity-0 pointer-events-none" : "opacity-100"
        }`}
      >
        <Menu className="w-6 h-6" />
      </button>

      {/* OVERLAY GELAP SAAT MENU HP TERBUKA */}
      {isMobileOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/60 z-[95] backdrop-blur-sm transition-opacity"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      {/* SIDEBAR UTAMA */}
      <aside
        className={`fixed md:relative top-0 left-0 z-[100] h-[100dvh] bg-planetary dark:bg-[#0F172A] dark:border-r dark:border-slate-800 text-milkyway flex flex-col justify-between shrink-0 transition-transform duration-300 ease-in-out shadow-2xl md:shadow-none
        ${isCollapsed ? "w-20" : "w-64"} 
        ${isMobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}
      >
        <button
          onClick={() => setIsMobileOpen(false)}
          aria-label={t("sidebar.closeMenu")}
          className="md:hidden absolute top-4 right-4 p-2 text-white/50 hover:text-white"
        >
          <X className="w-6 h-6" />
        </button>

        <button
          onClick={() => setIsCollapsed(!isCollapsed)}
          aria-label={isCollapsed ? t("sidebar.expand") : t("sidebar.collapse")}
          className="hidden md:flex absolute -right-3 top-10 bg-white dark:bg-slate-800 text-planetary dark:text-blue-400 w-6 h-6 rounded-full border border-venus/50 dark:border-slate-700 items-center justify-center shadow-md hover:scale-110 transition-transform z-50"
        >
          {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>

        <div>
          <div
            className={`flex items-center justify-center border-b border-white/10 mb-6 transition-all duration-300 mt-6 md:mt-0 ${
              isCollapsed ? "h-20" : "h-24 flex-col"
            }`}
          >
            <Image
              src="/logo_Lockin.png"
              alt="LockIn Logo"
              width={isCollapsed ? 28 : 36}
              height={isCollapsed ? 28 : 36}
              className={`object-contain transition-all duration-300 ${isCollapsed ? "" : "mb-2"}`}
            />
            {!isCollapsed && (
              <span className="text-xl font-bold tracking-widest text-sky uppercase animate-in fade-in duration-300">
                LockIn
              </span>
            )}
          </div>

          <nav className="px-3 space-y-2 overflow-y-auto max-h-[60vh] custom-scrollbar">
            {menuItems.map((item) => {
              const isActive =
                item.path === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(item.path);

              return (
                <Link
                  key={item.path}
                  href={item.path}
                  title={isCollapsed ? item.name : ""}
                  className={`flex items-center py-3 rounded-xl font-medium transition-all duration-200 ${
                    isCollapsed ? "justify-center px-0" : "px-4"
                  } ${
                    isActive
                      ? "bg-white/15 dark:bg-blue-500/20 text-white shadow-sm"
                      : "text-sky/70 dark:text-slate-400 hover:bg-white/5 dark:hover:bg-slate-800/70 hover:text-white"
                  }`}
                >
                  <item.icon
                    className={`w-5 h-5 ${isCollapsed ? "" : "mr-4"} shrink-0 ${
                      isActive ? "text-white dark:text-blue-400" : "text-sky/70 dark:text-slate-400"
                    }`}
                  />
                  {!isCollapsed && (
                    <span className="animate-in fade-in duration-300 whitespace-nowrap">
                      {item.name}
                      {item.path === "/dashboard/notifikasi" && belumDibaca > 0 ? ` (${belumDibaca})` : ""}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="p-3 mb-4 md:mb-0">
          <Link
            href="/dashboard/settings"
            title={isCollapsed ? t("nav.settings") : ""}
            className={`bg-white/10 dark:bg-slate-800/80 rounded-2xl flex items-center group hover:bg-white/15 dark:hover:bg-slate-800 transition-colors cursor-pointer mb-2 ${
              isCollapsed ? "p-2 justify-center" : "p-3 justify-between"
            }`}
          >
            <div className="flex items-center overflow-hidden">
              {userAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={userAvatar}
                  alt="foto profil"
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-white/20"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-milkyway dark:bg-blue-600 text-planetary dark:text-white flex items-center justify-center font-bold text-lg shrink-0">
                  {userInitial}
                </div>
              )}
              {!isCollapsed && (
                <div className="ml-3 truncate animate-in fade-in duration-300">
                  <p className="text-sm font-bold text-white truncate">{userName ?? t("sidebar.loading")}</p>
                  <p className="text-[10px] text-sky/70 dark:text-slate-400 truncate uppercase tracking-wider">
                    {userRole}
                  </p>
                </div>
              )}
            </div>
            {!isCollapsed && (
              <Settings className="w-4 h-4 text-sky/70 dark:text-slate-400 group-hover:text-white shrink-0 ml-2" />
            )}
          </Link>

          <button
            onClick={async () => {
              await logoutUser();
              router.push("/login");
            }}
            title={isCollapsed ? t("sidebar.logout") : ""}
            className={`w-full flex items-center py-3 text-sky/70 dark:text-slate-400 hover:bg-red-500/20 hover:text-red-300 rounded-xl font-medium transition-colors cursor-pointer ${
              isCollapsed ? "justify-center px-0" : "px-4 justify-center"
            }`}
          >
            <LogOut className={`w-5 h-5 ${isCollapsed ? "" : "mr-3"} shrink-0`} />
            {!isCollapsed && (
              <span className="animate-in fade-in duration-300 whitespace-nowrap">{t("sidebar.logout")}</span>
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
