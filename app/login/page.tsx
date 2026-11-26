"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, BrainCircuit, CheckCircle2, Quote, Loader2, AlertCircle, Moon, Sun } from "lucide-react";
import { loginUser } from "@/app/actions/auth";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function LoginPage() {
  const router = useRouter();
  const { lang, setLang, resolvedTheme, setTheme, t } = useAppPrefs();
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

    if (!email || !password) {
      setError(t("auth.loginEmpty"));
      setIsLoading(false);
      return;
    }

    try {
      const result = await loginUser(email, password);
      // Jangan bawa state akun sebelumnya ke akun baru, namun pertahankan preferensi tema & bahasa.
      if ((result as any)?.success) {
        try {
          const savedTheme = localStorage.getItem("color-scheme");
          const savedLang = localStorage.getItem("lockin-lang");
          localStorage.clear();
          sessionStorage.clear();
          if (savedTheme === "light" || savedTheme === "dark") localStorage.setItem("color-scheme", savedTheme);
          if (savedLang === "id" || savedLang === "en") localStorage.setItem("lockin-lang", savedLang);
        } catch {}
      }

      if (result?.error) {
        setError(result.error);
        setIsLoading(false);
      } else {
        router.push("/dashboard");
      }
    } catch (err: unknown) {
      const pesan = err instanceof Error ? err.message : String(err ?? "");
      setError(
        /Server Action|not found/i.test(pesan)
          ? t("auth.loginOldVersion")
          : t(
              "auth.loginGenericError",
              lang === "en"
                ? "Unable to sign in right now. Please try again."
                : "Gagal masuk. Silakan coba lagi.",
            )
      );
      setIsLoading(false);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col md:flex-row font-sans selection:bg-planetary selection:text-white overflow-hidden">
      {/* SISI KIRI: Formulir */}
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
          <div className="flex flex-col items-center mb-8 text-center">
            <Link href="/" className="flex items-center space-x-3 mb-6 hover:opacity-80 transition-opacity">
              <Image src="/logo_Lockin.png" alt="LockIn Logo" width={32} height={32} className="object-contain" />
              <span className="text-2xl font-bold text-planetary dark:text-blue-400 tracking-widest uppercase">
                LockIn
              </span>
            </Link>
            <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-2 tracking-tight">
              {t("auth.loginTitle")}
            </h1>
            <p className="text-galaxy/60 dark:text-slate-400 text-sm">{t("auth.loginSub")}</p>
          </div>

          {error && (
            <div className="mb-6 p-3.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-xl flex items-start gap-3 text-red-600 dark:text-red-300 animate-in fade-in slide-in-from-top-2">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <p className="text-sm font-semibold leading-relaxed">{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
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
              <div className="flex justify-between items-center mb-1.5 ml-1 mr-1">
                <label className="block text-xs font-bold text-galaxy dark:text-slate-300">
                  {t("auth.password")}
                </label>
                <Link
                  href="#"
                  className="text-[10px] font-bold text-planetary dark:text-blue-400 hover:text-universe transition-colors"
                >
                  {t("auth.forgotPassword")}
                </Link>
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("auth.passwordPlaceholder")}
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
                  <Loader2 className="w-5 h-5 mr-3 animate-spin" />
                  {t("auth.checking")}
                </>
              ) : (
                <>
                  {t("auth.loginSubmit")}
                  <ArrowRight className="ml-2 w-5 h-5 group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </button>
          </form>

          <div className="mt-8 text-center text-sm font-medium text-galaxy/70 dark:text-slate-400">
            {t("auth.noAccount")}{" "}
            <Link
              href="/register"
              className="text-planetary dark:text-blue-400 hover:text-universe font-bold transition-colors"
            >
              {t("auth.registerNow")}
            </Link>
          </div>
        </div>
      </div>

      {/* SISI KANAN: Visual */}
      <div className="hidden md:flex w-1/2 h-full bg-milkyway dark:bg-[#0F172A] relative flex-col items-center justify-center p-8 lg:p-12 overflow-hidden border-l border-venus/30 dark:border-slate-800 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]">
        <div className="absolute top-0 left-0 w-full h-full bg-planetary/[0.02] pointer-events-none z-0" />
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-planetary/15 blur-[100px] rounded-full" />
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-universe/10 blur-[100px] rounded-full" />

        <div className="relative z-10 w-full max-w-sm mb-8">
          <div className="bg-white dark:bg-[#111827] p-5 rounded-3xl shadow-2xl border border-venus/40 dark:border-slate-700 transform -rotate-2 hover:rotate-0 transition-transform duration-500 hover:scale-105">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-planetary dark:bg-blue-600 rounded-2xl flex items-center justify-center text-white shadow-inner">
                  <BrainCircuit className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-galaxy dark:text-slate-100">{t("auth.heroAiTitle")}</p>
                  <p className="text-[10px] text-galaxy/55 dark:text-slate-400">{t("auth.heroAiSub")}</p>
                </div>
              </div>
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.5)]" />
            </div>
            <div className="space-y-3">
              <div className="h-1.5 w-full bg-galaxy/5 dark:bg-slate-800 rounded-full overflow-hidden">
                <div className="h-full bg-planetary dark:bg-blue-500 w-3/4 rounded-full" />
              </div>
              <div className="flex gap-2">
                <div className="h-16 w-1/2 bg-red-50 dark:bg-red-950/40 rounded-2xl border border-red-100 dark:border-red-900/50 p-2.5">
                  <div className="w-2 h-2 rounded-full bg-red-400 mb-2" />
                  <div className="h-1.5 w-3/4 bg-red-200 dark:bg-red-800/70 rounded mb-1.5" />
                  <div className="h-1.5 w-1/2 bg-red-200 dark:bg-red-800/70 rounded" />
                </div>
                <div className="h-16 w-1/2 bg-blue-50 dark:bg-blue-950/40 rounded-2xl border border-blue-100 dark:border-blue-900/50 p-2.5">
                  <div className="w-2 h-2 rounded-full bg-blue-400 mb-2" />
                  <div className="h-1.5 w-2/3 bg-blue-200 dark:bg-blue-800/70 rounded mb-1.5" />
                </div>
              </div>
            </div>
          </div>
          <div className="absolute -bottom-6 -right-6 bg-white dark:bg-[#182235] p-4 rounded-2xl shadow-xl border border-venus/40 dark:border-slate-700 flex items-center gap-3 transform translate-x-4 rotate-3 hover:rotate-0 transition-transform duration-500">
            <CheckCircle2 className="w-6 h-6 text-emerald-500" />
            <div>
              <p className="text-sm font-bold text-galaxy dark:text-slate-100">{t("auth.heroMatrixReady")}</p>
              <p className="text-[10px] text-galaxy/55 dark:text-slate-400">{t("auth.heroMatrixSub")}</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 w-full max-w-sm mt-2 bg-white/70 dark:bg-[#111827]/80 backdrop-blur-md p-5 rounded-3xl border border-white dark:border-slate-700 shadow-md">
          <Quote className="w-6 h-6 text-planetary/30 dark:text-blue-400/40 mb-2" />
          <p className="text-sm text-galaxy/80 dark:text-slate-200 font-medium italic mb-4 leading-relaxed">
            {t("auth.loginQuote")}
          </p>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-galaxy dark:bg-blue-600 flex items-center justify-center text-white text-xs font-bold shadow-inner">
              R
            </div>
            <div>
              <p className="text-xs font-bold text-galaxy dark:text-slate-100">Rama J.</p>
              <p className="text-[10px] text-galaxy/55 dark:text-slate-400 uppercase tracking-widest font-semibold mt-0.5">
                Product Manager
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
