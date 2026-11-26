import type { Metadata } from "next";
import "./globals.css";
import ElectronGuard from "@/components/ElectronGuard";
import { AppPreferencesProvider } from "@/components/AppPreferencesProvider";

// Font dari sistem, bukan Google Fonts: build offline tetap jalan dan tidak ada
// permintaan jaringan saat start. (Inter/Geist diganti stack lokal.)
export const metadata: Metadata = {
  title: "LockIn — Ubah Catatan Rapat Jadi Matriks Prioritas",
  description:
    "LockIn membedah transkrip rapat menjadi tugas terstruktur dengan metode 4 Kuadran Eisenhower, plus ruang kerja tim.",
};

const FOUC_PREFS_SCRIPT =
  'try{var v=localStorage.getItem("color-scheme");var t=(v==="light"||v==="dark")?v:"system";document.documentElement.setAttribute("data-theme",t);var metas=document.querySelectorAll(\'meta[name="color-scheme"]\');var m=metas[0];if(!m){m=document.createElement("meta");m.name="color-scheme";document.head.appendChild(m);}for(var i=1;i<metas.length;i++)metas[i].remove();m.content=t==="system"?"light dark":t;var lg=localStorage.getItem("lockin-lang");if(lg==="en"||lg==="id")document.documentElement.lang=lg;}catch{}';

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      suppressHydrationWarning
      className="h-full antialiased"
      style={
        {
          "--font-inter": 'system-ui, "Segoe UI Variable Text", "Segoe UI", Roboto, Arial, sans-serif',
          "--font-geist-mono": 'ui-monospace, "Cascadia Mono", Consolas, monospace',
          fontFamily: "var(--font-inter)",
        } as React.CSSProperties
      }
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: FOUC_PREFS_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-[#F8F9FB] text-galaxy dark:bg-[#0B101B] dark:text-slate-100">
        <AppPreferencesProvider>
          <ElectronGuard />
          {children}
        </AppPreferencesProvider>
      </body>
    </html>
  );
}
