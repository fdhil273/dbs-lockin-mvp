import { redirect } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // User baru: sekali saja lewat halaman perkenalan (pilih mesin AI + peran).
  const userId = await getSessionUserId();
  if (userId) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { persona: true } });
    if (u && !u.persona) redirect("/onboarding");
  }

  return (
    // Latar belakang aplikasi menggunakan abu-abu super muda (light) / obsidian slate (dark) agar kartu menonjol
    <div className="flex h-screen bg-[#F8F9FB] dark:bg-[#0B101B] text-galaxy dark:text-slate-100 overflow-hidden font-sans selection:bg-planetary selection:text-white">
      <Sidebar />
      {/* Area utama (panggung) yang bisa di-scroll */}
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar />
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
