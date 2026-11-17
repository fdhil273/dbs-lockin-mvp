import type { Metadata } from "next";
import "./globals.css";
import ElectronGuard from "@/components/ElectronGuard";

// Font dari sistem, bukan Google Fonts: build offline tetap jalan dan tidak ada
// permintaan jaringan saat start. (Inter/Geist diganti stack lokal.)
export const metadata: Metadata = {
  title: "LockIn — Ubah Catatan Rapat Jadi Matriks Prioritas",
  description:
    "LockIn membedah transkrip rapat menjadi tugas terstruktur dengan metode 4 Kuadran Eisenhower, plus ruang kerja tim.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      className="h-full antialiased"
      style={
        {
          "--font-inter": 'system-ui, "Segoe UI Variable Text", "Segoe UI", Roboto, Arial, sans-serif',
          "--font-geist-mono": 'ui-monospace, "Cascadia Mono", Consolas, monospace',
          fontFamily: "var(--font-inter)",
        } as React.CSSProperties
      }
    >
      <body className="min-h-full flex flex-col">
        <ElectronGuard />
        {children}
      </body>
    </html>
  );
}
