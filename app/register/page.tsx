"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LayoutGrid, Sparkles, Quote, Loader2, AlertCircle, Moon, Sun } from "lucide-react";
import { registerUser } from "@/app/actions/auth";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function RegisterPage() {
  const router = useRouter();
  const { lang, setLang, resolvedTheme, setTheme, t } = useAppPrefs();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const targetTheme = resolvedTheme === "dark" ? "light" : "dark";
  const toggleTheme = () => {
    const osTheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    if (targetTheme === osTheme) setTheme("system");
    else setTheme(targetTheme);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    if (!username || !email || !password) {
      setError(t("auth.registerEmpty"));
      setIsLoading(false);
      return;
    }

    const result = await registerUser(username, email, password);

    if (result?.error) {
      setError(result.error);
      setIsLoading(false);
    } else {
      router.push("/login?baru=1");
    }
  };

  return (
    <div className="h-screen w-full flex flex-col md:flex-row-reverse font-sans selection:bg-planetary selection:text-white overflow-hidden">
      {/* SISI KANAN: Formulir */}
      <div className="w-full md:w-1/2 h-full flex flex-col justify-center items-center p-6 lg:p-10 bg-white dark:bg-[#0B101B] overflow-y-auto relative">
        <div className="absolute top-4 right-4 flex items-center gap-2">
          <div className="inline-flex items-center rounded-xl bg-gray-100 dark:bg-slate-800 p-0.5 border border-gray-200/70 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setLang("id")}
              className={`px-2 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                lang === "id"
                  ? "bg-white dark:bg-slate-700 text-planetary dark:text-blue-300 shadow-xs"
                  : "text-galaxy/60 dark:text-slate-400"
              }`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => setLang("en")}
              className={`px-2 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                lang === "en"
                  ? "bg-white dark:bg-slate-700 text-planetary dark:text-blue-300 shadow-xs"
                  : "text-galaxy/60 dark:text-slate-400"
              }`}
            >
              EN
            </button>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={targetTheme === "dark" ? t("topbar.switchToDarkAria") : t("topbar.switchToLightAria")}
            className="p-2 rounded-xl border border-gray-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 text-galaxy/80 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
          >
            {targetTheme === "dark" ? (
              <Moon size={14} className="text-planetary dark:text-blue-400" />
            ) : (
              <Sun size={14} className="text-amber-500" />
            )}
          </button>
        </div>

        <div className="w-full max-w-md">
          <div className="flex flex-col items-center mb-6 text-center">
            <Link href="/" className="flex items-center space-x-3 mb-4 hover:opacity-80 transition-opacity">
              <Image src="/logo_Lockin.png" alt="LockIn Logo" width={32} height={32} className="object-contain" />
              <span className="text-xl font-bold text-planetary dark:text-blue-400 tracking-widest uppercase">
                LockIn
              </span>
            </Link>
            <h1 className="text-2xl md:text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-2 tracking-tight">
              {t("auth.registerTitle")}
            </h1>
            <p className="text-galaxy/60 dark:text-slate-400 text-sm">{t("auth.registerSub")}</p>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-xl flex items-center gap-3 text-red-600 dark:text-red-300 animate-in fade-in slide-in-from-top-2">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-semibold">{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-bold text-galaxy dark:text-slate-300 mb-1.5 ml-1">
                {t("auth.fullName")}
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("auth.namePlaceholder")}
                className="w-full bg-meteor/30 dark:bg-slate-800/80 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-planetary/50"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-galaxy dark:text-slate-300 mb-1.5 ml-1">
                {t("auth.email")}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("auth.emailPlaceholder")}
                className="w-full bg-meteor/30 dark:bg-slate-800/80 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-planetary/50"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-galaxy dark:text-slate-300 mb-1.5 ml-1">
                {t("auth.password")}
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("auth.registerPasswordPlaceholder")}
                className="w-full bg-meteor/30 dark:bg-slate-800/80 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-planetary/50"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className={`w-full text-white rounded-xl px-5 py-3.5 font-bold text-base transition-all shadow-md flex items-center justify-center group mt-6 cursor-pointer ${
                isLoading
                  ? "bg-galaxy dark:bg-blue-700 cursor-not-allowed opacity-80"
                  : "bg-planetary dark:bg-blue-600 hover:bg-galaxy dark:hover:bg-blue-500"
              }`}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 mr-3 animate-spin" /> {t("auth.registering")}
                </>
              ) : (
                <>
                  <ArrowRight className="mr-2 w-5 h-5 group-hover:-translate-x-1 transition-transform" />{" "}
                  {t("auth.registerSubmit")}
                </>
              )}
            </button>
          </form>

          <div className="mt-6 text-center text-sm font-medium text-galaxy/70 dark:text-slate-400">
            {t("auth.hasAccount")}{" "}
            <Link
              href="/login"
              className="text-planetary dark:text-blue-400 hover:text-universe font-bold transition-colors"
            >
              {t("auth.loginHere")}
            </Link>
          </div>
        </div>
      </div>

      {/* SISI KIRI: Visual */}
      <div className="hidden md:flex w-1/2 h-full bg-milkyway dark:bg-[#0F172A] relative flex-col items-center justify-center p-8 lg:p-12 overflow-hidden border-r border-venus/30 dark:border-slate-800 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]">
        <div className="absolute top-0 left-0 w-full h-full bg-planetary/[0.02] pointer-events-none z-0" />
        <div className="absolute top-1/3 right-1/4 w-96 h-96 bg-planetary/15 blur-[100px] rounded-full" />

        <div className="relative z-10 w-full max-w-sm mb-6">
          <div className="bg-white dark:bg-[#111827] p-5 rounded-3xl shadow-2xl border border-venus/40 dark:border-slate-700 hover:scale-105 transition-transform duration-500">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 bg-universe dark:bg-blue-600 rounded-2xl flex items-center justify-center text-white shadow-inner">
                <LayoutGrid className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-galaxy dark:text-slate-100">
                  {t("auth.heroPriorityTitle")}
                </p>
                <p className="text-xs text-galaxy/55 dark:text-slate-400">{t("auth.heroPrioritySub")}</p>
              </div>
              <Sparkles className="w-4 h-4 text-planetary dark:text-blue-400 ml-auto animate-pulse" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="bg-red-50 dark:bg-red-950/40 h-20 rounded-2xl border border-red-100 dark:border-red-900/50 p-3">
                <div className="w-2.5 h-2.5 rounded-full bg-red-500 mb-2 shadow-[0_0_8px_rgba(239,68,68,0.5)]" />
                <div className="h-1.5 w-full bg-red-200 dark:bg-red-800/70 rounded mb-1.5" />
                <div className="h-1.5 w-1/2 bg-red-200 dark:bg-red-800/70 rounded" />
              </div>
              <div className="bg-blue-50 dark:bg-blue-950/40 h-20 rounded-2xl border border-blue-100 dark:border-blue-900/50 p-3">
                <div className="w-2.5 h-2.5 rounded-full bg-blue-500 mb-2 shadow-[0_0_8px_rgba(59,130,246,0.5)]" />
                <div className="h-1.5 w-full bg-blue-200 dark:bg-blue-800/70 rounded" />
              </div>
              <div className="bg-amber-50 dark:bg-amber-950/40 h-20 rounded-2xl border border-amber-100 dark:border-amber-900/50 p-3">
                <div className="w-2.5 h-2.5 rounded-full bg-amber-500 mb-2 shadow-[0_0_8px_rgba(245,158,11,0.5)]" />
                <div className="h-1.5 w-2/3 bg-amber-200 dark:bg-amber-800/70 rounded" />
              </div>
              <div className="bg-slate-50 dark:bg-slate-800/80 h-20 rounded-2xl border border-slate-200 dark:border-slate-700 p-3">
                <div className="w-2.5 h-2.5 rounded-full bg-slate-400 mb-2" />
                <div className="h-1.5 w-3/4 bg-slate-300 dark:bg-slate-600 rounded" />
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 w-full max-w-sm mt-2 bg-white/70 dark:bg-[#111827]/80 backdrop-blur-md p-5 rounded-3xl border border-white dark:border-slate-700 shadow-md transform -rotate-1">
          <Quote className="w-6 h-6 text-universe/30 dark:text-blue-400/40 mb-2" />
          <p className="text-sm text-galaxy/80 dark:text-slate-200 font-medium italic mb-4 leading-relaxed">
            {t("auth.registerQuote")}
          </p>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-sky dark:bg-blue-600 flex items-center justify-center text-planetary dark:text-white text-xs font-bold shadow-inner">
              A
            </div>
            <div>
              <p className="text-xs font-bold text-galaxy dark:text-slate-100">Andi S.</p>
              <p className="text-[10px] text-galaxy/55 dark:text-slate-400 uppercase tracking-widest font-semibold mt-0.5">
                Software Engineer
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
