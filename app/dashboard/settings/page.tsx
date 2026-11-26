"use client";

import { useState, useEffect, useRef } from "react";
import {
  UserCircle2,
  CalendarDays,
  Lock,
  Camera,
  Edit,
  LogOut,
  Save,
  X,
  Loader2,
  CheckCircle2,
  Palette,
  Monitor,
  Sun,
  Moon,
  Languages,
  Trash2,
} from "lucide-react";
import { getUserProfile, updateUserProfile, saveAvatar } from "@/app/actions/settings";
import { logoutUser } from "@/app/actions/auth";
import Toast from "@/components/Toast";
import AiEngineSettings from "@/components/AiEngineSettings";
import PillSetting from "@/components/PillSetting";
import { useAppPrefs, type ThemePref } from "@/components/AppPreferencesProvider";

export default function SettingsPage() {
  const { lang, setLang, theme, systemTheme, setTheme, t } = useAppPrefs();

  const [formData, setFormData] = useState({
    name: "",
    email: "",
    birthDate: "",
    password: "••••••••",
    currentPassword: "",
  });

  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [clearingLocal, setClearingLocal] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const fetchProfile = async () => {
      const user = await getUserProfile();
      if (user) {
        setFormData({
          name: user.name || t("sidebar.userFallback"),
          email: user.email || "",
          birthDate: user.birthDate || "",
          password: "••••••••",
          currentPassword: "",
        });
        if ((user as any).avatar) setAvatar((user as any).avatar);
      }
      setIsLoadingFetch(false);
    };
    fetchProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async () => {
    setIsSaving(true);

    const result = await updateUserProfile({
      name: formData.name,
      birthDate: formData.birthDate,
      password: formData.password,
      currentPassword: formData.currentPassword,
    });

    setIsSaving(false);

    if (result.success) {
      setToast({ ok: true, msg: t("settings.savedToast") });
      setIsEditing(false);
      setShowSuccess(true);
      setFormData((prev) => ({ ...prev, password: "••••••••", currentPassword: "" }));
      setTimeout(() => setShowSuccess(false), 3000);
    } else {
      setToast({ ok: false, msg: t("settings.saveFailToast") });
    }
  };

  const pilihFoto = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setToast({ ok: false, msg: t("settings.avatarFail") });
      return;
    }
    setUploading(true);
    try {
      const bmp = await createImageBitmap(file);
      try {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas context unavailable");
        const side = Math.min(bmp.width, bmp.height);
        ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        const r = await saveAvatar(dataUrl);
        if (r.success) {
          setAvatar(dataUrl);
          setToast({ ok: true, msg: t("settings.avatarUpdated") });
        } else {
          setToast({ ok: false, msg: t("settings.avatarFail") });
        }
      } finally {
        bmp.close?.();
      }
    } catch {
      setToast({ ok: false, msg: t("settings.avatarFail") });
    } finally {
      setUploading(false);
    }
  };

  const handleClearLocalData = async () => {
    setClearingLocal(true);
    try {
      const res = await window.lockinApp?.clearLocalData?.();
      if (res && res.ok === false) {
        setToast({ ok: false, msg: t("settings.clearLocalFail") });
        return;
      }
      try {
        const savedTheme = localStorage.getItem("color-scheme");
        const savedLang = localStorage.getItem("lockin-lang");
        sessionStorage.clear();
        localStorage.clear();
        if (savedTheme === "light" || savedTheme === "dark") localStorage.setItem("color-scheme", savedTheme);
        if (savedLang === "id" || savedLang === "en") localStorage.setItem("lockin-lang", savedLang);
      } catch {}
      setToast({ ok: true, msg: t("settings.clearLocalSuccess") });
    } catch {
      setToast({ ok: false, msg: t("settings.clearLocalFail") });
    } finally {
      setClearingLocal(false);
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
  };

  if (isLoadingFetch) {
    return (
      <div className="h-full flex items-center justify-center bg-[#f8fafc] dark:bg-[#0B101B]">
        <Loader2 className="w-8 h-8 animate-spin text-[#2e42a5] dark:text-blue-400" />
      </div>
    );
  }

  const themeOptions: { id: ThemePref; label: string; icon: typeof Monitor }[] = [
    {
      id: "system",
      label: systemTheme === "dark" ? t("settings.themeSystemDark") : t("settings.themeSystemLight"),
      icon: Monitor,
    },
    { id: "light", label: t("settings.themeLight"), icon: Sun },
    { id: "dark", label: t("settings.themeDark"), icon: Moon },
  ];

  return (
    <div className="h-full flex flex-col p-6 md:p-10 overflow-y-auto custom-scrollbar bg-[#f8fafc] dark:bg-[#0B101B] relative">
      {showSuccess && (
        <div className="absolute top-10 right-10 bg-green-100 dark:bg-emerald-950/90 border border-green-200 dark:border-emerald-700 text-green-700 dark:text-emerald-300 px-4 py-3 rounded-xl flex items-center gap-2 shadow-lg animate-in fade-in slide-in-from-top-5 z-50">
          <CheckCircle2 className="w-5 h-5" />
          <span className="text-sm font-bold">{t("settings.savedBanner")}</span>
        </div>
      )}

      <div className="max-w-4xl w-full mx-auto pb-20">
        <h1 className="text-2xl md:text-3xl font-extrabold text-[#1e2a5e] dark:text-slate-100 mb-6 tracking-tight">
          {t("settings.title")}
        </h1>

        <div className="bg-white dark:bg-[#111827] rounded-3xl shadow-sm border border-gray-100 dark:border-slate-800 p-8 md:p-12">
          <div className="flex justify-center mb-12">
            <div className="relative">
              <div className="w-24 h-24 bg-[#e0e7ff] dark:bg-blue-950 text-[#2e42a5] dark:text-blue-300 rounded-full flex items-center justify-center text-4xl font-bold overflow-hidden">
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatar} alt="Foto profil" className="w-full h-full object-cover" />
                ) : (
                  formData.name.charAt(0).toUpperCase()
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = "";
                  void pilihFoto(chosen);
                }}
              />
              <button
                onClick={() => fileRef.current?.click()}
                title={t("settings.changePhoto")}
                className="absolute bottom-0 right-0 p-1.5 rounded-full border-[3px] border-white dark:border-[#111827] transition-colors shadow-sm bg-blue-600 hover:bg-blue-700 cursor-pointer"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 text-white animate-spin" />
                ) : (
                  <Camera className="w-4 h-4 text-white" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-10">
            {/* Appearance & Language */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <Palette className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.appearanceTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.appearanceSub")}
                  </p>
                </div>
              </div>

              <div className="ml-0 md:ml-9 space-y-5">
                {/* 3-State Theme Selector */}
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.themeLabel")}
                  </label>
                  <div
                    role="radiogroup"
                    aria-label={t("settings.themeLabel")}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                  >
                    {themeOptions.map((opt) => {
                      const active = theme === opt.id;
                      const Icon = opt.icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setTheme(opt.id)}
                          className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-xs font-bold border transition-all text-left cursor-pointer ${
                            active
                              ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/60 text-[#1e2a5e] dark:text-blue-200 shadow-xs"
                              : "border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/70 text-gray-700 dark:text-slate-300 hover:border-gray-300 dark:hover:border-slate-600"
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Language Selector */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    <Languages className="w-3.5 h-3.5" />
                    {t("settings.langLabel")}
                  </label>
                  <div className="inline-flex rounded-xl border border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/70 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setLang("id")}
                      className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        lang === "id"
                          ? "bg-[#2e42a5] dark:bg-blue-600 text-white shadow-xs"
                          : "text-gray-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-slate-700"
                      }`}
                    >
                      {t("settings.langId")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLang("en")}
                      className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        lang === "en"
                          ? "bg-[#2e42a5] dark:bg-blue-600 text-white shadow-xs"
                          : "text-gray-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-slate-700"
                      }`}
                    >
                      {t("settings.langEn")}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Account Information */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <UserCircle2 className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.accountTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.accountSub")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 ml-0 md:ml-9">
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.username")}
                  </label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    disabled={!isEditing}
                    className={`w-full bg-[#f8fafc] dark:bg-slate-800/80 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3.5 text-sm outline-none transition-all ${
                      isEditing
                        ? "text-gray-900 dark:text-slate-100 ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                        : "text-gray-600 dark:text-slate-300"
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.email")}
                  </label>
                  <input
                    type="text"
                    value={formData.email}
                    disabled
                    className="w-full bg-[#f8fafc] dark:bg-slate-800/50 border border-transparent dark:border-slate-800 rounded-xl px-4 py-3.5 text-sm outline-none text-gray-500 dark:text-slate-400 cursor-not-allowed"
                  />
                </div>
              </div>
            </section>

            {/* Personal */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <CalendarDays className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.personalTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.personalSub")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 ml-0 md:ml-9">
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.birthDate")}
                  </label>
                  <input
                    type="date"
                    value={formData.birthDate}
                    onChange={(e) => setFormData({ ...formData, birthDate: e.target.value })}
                    disabled={!isEditing}
                    className={`w-full bg-[#f8fafc] dark:bg-slate-800/80 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3.5 text-sm outline-none transition-all ${
                      isEditing
                        ? "text-gray-900 dark:text-slate-100 ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                        : "text-gray-600 dark:text-slate-300"
                    }`}
                  />
                </div>

                {isEditing && formData.password && formData.password !== "••••••••" && (
                  <div>
                    <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                      {t("settings.currentPassword")}
                    </label>
                    <input
                      type="password"
                      value={formData.currentPassword}
                      onChange={(e) => setFormData({ ...formData, currentPassword: e.target.value })}
                      placeholder={t("settings.currentPasswordPlaceholder")}
                      className="w-full bg-[#f8fafc] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3.5 text-sm text-gray-900 dark:text-slate-100 outline-none ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                    />
                  </div>
                )}
              </div>
            </section>

            {/* Security */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <Lock className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.securityTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.securitySub")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 ml-0 md:ml-9">
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.password")}
                  </label>
                  <input
                    type={isEditing ? "text" : "password"}
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    disabled={!isEditing}
                    onFocus={() => {
                      if (formData.password === "••••••••") setFormData({ ...formData, password: "" });
                    }}
                    className={`w-full bg-[#f8fafc] dark:bg-slate-800/80 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3.5 text-sm outline-none transition-all ${
                      isEditing
                        ? "text-gray-900 dark:text-slate-100 ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                        : "text-gray-600 dark:text-slate-300"
                    }`}
                  />
                </div>
              </div>
            </section>
          </div>

          <PillSetting />

          <AiEngineSettings />

          <section className="mt-10 pt-8 border-t border-gray-100 dark:border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Trash2 className="w-6 h-6 text-rose-500 dark:text-rose-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.localDataTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.localDataSub")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClearLocalData}
                disabled={clearingLocal}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-xs font-bold hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {clearingLocal ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                {clearingLocal ? t("settings.clearingLocal") : t("settings.clearLocalBtn")}
              </button>
            </div>
          </section>

          <div className="mt-12 pt-6 flex flex-wrap items-center justify-end gap-4">
            {isEditing ? (
              <>
                <button
                  onClick={handleCancel}
                  disabled={isSaving}
                  className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-200 px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors shadow-sm cursor-pointer"
                >
                  <X className="w-4 h-4" /> {t("common.cancel")}
                </button>
                <button
                  onClick={handleSave}
                  disabled={isSaving}
                  className="bg-green-600 text-white px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-green-700 transition-colors shadow-sm min-w-[120px] justify-center cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Save className="w-4 h-4" /> {t("common.save")}
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setIsEditing(true)}
                  className="bg-[#2e42a5] dark:bg-blue-600 text-white px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors shadow-sm cursor-pointer"
                >
                  <Edit className="w-4 h-4" /> {t("common.edit")}
                </button>
                <button
                  onClick={async () => {
                    try {
                      await window.lockinApp?.clearLocalData?.();
                    } catch {
                      // Ignore bridge error during logout
                    }
                    await logoutUser();
                    window.location.href = "/login";
                  }}
                  className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-[#1e2a5e] dark:text-slate-200 px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors shadow-sm cursor-pointer"
                >
                  <LogOut className="w-4 h-4" /> {t("settings.logoutBtn")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      <Toast state={toast} onClose={() => setToast(null)} />
    </div>
  );
}
