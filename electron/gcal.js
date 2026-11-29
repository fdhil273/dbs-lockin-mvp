// Modul Google Calendar Hybrid untuk LockIn Dynamic Island (Murni Node.js, 0 dependency eksternal):
// 1. Feed resmi Google Calendar Hari Libur Nasional Indonesia + Hari Besar Internasional (aktif otomatis tanpa login)
// 2. Sinkronisasi Agenda Pribadi via Secret iCal (.ics) URL Google Calendar
// 3. Login OAuth 2.0 Google Calendar API v3 penuh (PKCE Loopback Desktop, baca & tulis 2 arah!)

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const dns = require("dns");
const net = require("net");

function getElectronSafeStorage() {
  try {
    const el = require("electron");
    return el && el.safeStorage ? el.safeStorage : null;
  } catch {
    return null;
  }
}

function isPrivateOrInternalIp(rawIp) {
  const clean = String(rawIp || "").replace(/^\[|\]$/g, "").split("%")[0].toLowerCase().trim();
  if (!clean) return true;
  if (net.isIPv4(clean)) {
    return (
      /^0\./.test(clean) ||
      /^10\./.test(clean) ||
      /^127\./.test(clean) ||
      /^169\.254\./.test(clean) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(clean) ||
      /^192\.168\./.test(clean) ||
      /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(clean) ||
      /^(192\.0\.0\.|192\.0\.2\.|198\.1[89]\.|22[4-9]\.|2[3-5]\d\.)/.test(clean)
    );
  }
  if (clean === "::" || clean === "::1") return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(clean) || /^fe[89ab][0-9a-f]:/i.test(clean) || /^ff/i.test(clean)) {
    return true;
  }
  const mappedMatch = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(clean);
  if (mappedMatch) return isPrivateOrInternalIp(mappedMatch[1]);
  if (clean.includes(":")) {
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(clean);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrInternalIp(v4);
    }
  }
  return false;
}

async function validateIcsUrl(rawUrl) {
  let url = String(rawUrl || "").trim();
  if (!url) return "";
  if (url.startsWith("webcal://")) url = "https://" + url.slice(9);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("URL .ics tidak valid");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("URL .ics harus menggunakan https:// atau http://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL .ics tidak boleh memuat kredensial");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) throw new Error("Host URL .ics kosong");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^metadata\./.test(host)
  ) {
    throw new Error("Host privat/internal tidak diizinkan untuk URL .ics");
  }
  if (net.isIP(host.split("%")[0])) {
    if (isPrivateOrInternalIp(host)) {
      throw new Error("IP privat/loopback tidak diizinkan untuk URL .ics");
    }
    return parsed.toString();
  }
  let addrs;
  try {
    addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("Host URL .ics tidak dapat di-resolve");
  }
  if (!addrs || addrs.length === 0) {
    throw new Error("Host URL .ics tidak dapat di-resolve");
  }
  for (const addr of addrs) {
    if (isPrivateOrInternalIp(addr.address)) {
      throw new Error("URL .ics mengarah ke IP privat/internal yang ditolak");
    }
  }
  return parsed.toString();
}

const FEED_NASIONAL_ID =
  "https://calendar.google.com/calendar/ical/id.indonesian%23holiday%40group.v.calendar.google.com/public/basic.ics";
const FEED_INTL_GOOGLE =
  "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics";

// Hari Peringatan Internasional Resmi PBB / UNESCO / WHO (melengkapi feed global Google)
const HARI_INTERNASIONAL_TAHUNAN = [
  ["01-24", "Hari Pendidikan Internasional"],
  ["01-27", "Hari Peringatan Holocaust Internasional"],
  ["02-04", "Hari Kanker Sedunia"],
  ["02-11", "Hari Perempuan & Anak Perempuan dalam Sains"],
  ["02-14", "Hari Kasih Sayang Internasional (Valentine)"],
  ["02-20", "Hari Keadilan Sosial Sedunia"],
  ["02-21", "Hari Bahasa Ibu Internasional"],
  ["03-03", "Hari Satwa Liar Sedunia"],
  ["03-08", "Hari Perempuan Internasional"],
  ["03-20", "Hari Kebahagiaan Internasional"],
  ["03-21", "Hari Hutan Internasional"],
  ["03-22", "Hari Air Sedunia"],
  ["04-02", "Hari Peduli Autisme Sedunia"],
  ["04-07", "Hari Kesehatan Dunia (WHO)"],
  ["04-22", "Hari Bumi Internasional (Earth Day)"],
  ["04-23", "Hari Buku & Hak Cipta Sedunia"],
  ["04-29", "Hari Tari Internasional"],
  ["05-03", "Hari Kebebasan Pers Sedunia"],
  ["05-08", "Hari Palang Merah Internasional"],
  ["05-15", "Hari Keluarga Internasional"],
  ["05-17", "Hari Telekomunikasi & Masyarakat Informasi Dunia"],
  ["05-22", "Hari Keanekaragaman Hayati Internasional"],
  ["06-05", "Hari Lingkungan Hidup Sedunia"],
  ["06-08", "Hari Laut Sedunia"],
  ["06-14", "Hari Donor Darah Sedunia"],
  ["06-21", "Hari Musik & Yoga Internasional"],
  ["07-11", "Hari Populasi Dunia"],
  ["07-30", "Hari Persahabatan Internasional"],
  ["08-12", "Hari Remaja Internasional"],
  ["08-19", "Hari Kemanusiaan Sedunia"],
  ["09-08", "Hari Aksara Internasional"],
  ["09-15", "Hari Demokrasi Internasional"],
  ["09-21", "Hari Perdamaian Internasional"],
  ["09-27", "Hari Pariwisata Dunia"],
  ["10-01", "Hari Kopi & Lansia Internasional"],
  ["10-05", "Hari Guru Sedunia (UNESCO)"],
  ["10-10", "Hari Kesehatan Mental Sedunia"],
  ["10-16", "Hari Pangan Sedunia"],
  ["10-24", "Hari Perserikatan Bangsa-Bangsa (PBB)"],
  ["11-10", "Hari Sains Sedunia untuk Perdamaian"],
  ["11-14", "Hari Diabetes Sedunia"],
  ["11-16", "Hari Toleransi Internasional"],
  ["11-17", "Hari Pelajar Internasional"],
  ["11-20", "Hari Anak Sedunia (UNICEF)"],
  ["11-25", "Hari Guru & Anti-Kekerasan Perempuan"],
  ["12-01", "Hari AIDS Sedunia"],
  ["12-03", "Hari Disabilitas Internasional"],
  ["12-09", "Hari Antikorupsi Hak Internasional"],
  ["12-10", "Hari Hak Asasi Manusia Sedunia"],
];

const US_LOKAL_SKIP = /tax day|presidents|memorial day|veterans|columbus|indigenous|thanksgiving|independence day|flag day|inauguration|election|martin luther|juneteenth|groundhog|patriot|labor day|armed forces|pearl harbor|cinco de mayo|kwanzaa|daylight saving/i;
const DUPLIKAT_ID_SKIP = /^(new year's day|new year's eve|christmas day|christmas eve|good friday|easter sunday)$/i;

function buatGcalManager({ userDataDir, envGetter, protect = null, unprotect = null, userId = "" }) {
  // ponytail: config & cache per akun supaya jadwal Google tidak menempel ke
  // akun lain setelah ganti akun. Berkas lama tanpa akhiran akun diabaikan;
  // isinya cache dan bisa diambil ulang dari Google/ICS.
  let aktifUser = String(userId || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);

  function cfgPath() {
    return path.join(userDataDir, aktifUser ? `gcal-config.${aktifUser}.json` : "gcal-config._anon.json");
  }
  function cachePath() {
    return path.join(userDataDir, aktifUser ? `gcal-cache.${aktifUser}.json` : "gcal-cache._anon.json");
  }
  function setUser(next) {
    const n = String(next || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
    if (n === aktifUser) return false;
    aktifUser = n;
    muatConfig();
    muatCache();
    return true;
  }
  function getUser() {
    return aktifUser;
  }

  let sessionClientSecret = "";
  let config = {
    enableNasional: true,
    enableInternasional: true,
    icsUrl: "",
    clientId: "",
    tokens: null, // { access_token, refresh_token, expiry_date, email }
  };

  let cache = {
    holidayTs: 0,
    nasional: [],      // [{ id, date: "YYYY-MM-DD", endDate: "YYYY-MM-DD", title, allDay: true, source: "nasional" }]
    internasional: [], // [{ id, date: "YYYY-MM-DD", endDate: "YYYY-MM-DD", title, allDay: true, source: "internasional" }]
    icsTs: 0,
    icsEvents: [],     // [{ id, date: "YYYY-MM-DD", endDate: "YYYY-MM-DD", at, endAt, title, allDay, source: "gcal-ics" }]
    oauthMonths: {},   // { "2026-11": { ts, events: [...] } }
  };

  function protectTokenPayload(text) {
    if (typeof protect === "function") {
      try {
        const res = protect(text);
        if (typeof res === "string" && res.length > 0) return res;
      } catch {}
    }
    const storage = getElectronSafeStorage();
    try {
      if (storage && typeof storage.isEncryptionAvailable === "function" && storage.isEncryptionAvailable()) {
        return storage.encryptString(String(text)).toString("base64");
      }
    } catch {}
    return null;
  }

  function unprotectTokenPayload(b64) {
    if (typeof unprotect === "function") {
      try {
        const res = unprotect(b64);
        if (typeof res === "string" && res.length > 0) return res;
      } catch {}
    }
    const storage = getElectronSafeStorage();
    try {
      if (storage && typeof storage.decryptString === "function") {
        return storage.decryptString(Buffer.from(String(b64), "base64"));
      }
    } catch {}
    return null;
  }

  function simpanConfig() {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const diskObj = {
        enableNasional: !!config.enableNasional,
        enableInternasional: !!config.enableInternasional,
        icsUrl: config.icsUrl || "",
        clientId: config.clientId || "",
      };
      if (config.tokens) {
        const enc = protectTokenPayload(JSON.stringify(config.tokens));
        if (enc) {
          diskObj.tokensEnc = enc;
        } else {
          diskObj.tokens = config.tokens;
        }
      }
      const tmp = `${cfgPath()}.tmp.${process.pid}.${Date.now()}`;
      const json = JSON.stringify(diskObj, null, 2);
      fs.writeFileSync(tmp, json, { encoding: "utf8", mode: 0o600 });
      try {
        fs.renameSync(tmp, cfgPath());
      } catch {
        fs.writeFileSync(cfgPath(), json, { encoding: "utf8", mode: 0o600 });
        try { fs.unlinkSync(tmp); } catch {}
      }
      try { fs.chmodSync(cfgPath(), 0o600); } catch {}
    } catch {}
  }

  function muatConfig() {
    config = {
      enableNasional: true,
      enableInternasional: true,
      icsUrl: "",
      clientId: "",
      tokens: null,
    };
    // Config lama `gcal-config.json` sengaja TIDAK diadopsi: pemiliknya tidak
    // bisa dipastikan, jadi akun mana pun yang membukanya lebih dulu akan
    // mewarisi kalender akun lain. Tiap akun mengisi ulang icsUrl sendiri.
    let needsMigrationSave = false;
    try {
      if (fs.existsSync(cfgPath())) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath(), "utf8"));
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.enableNasional === "boolean") config.enableNasional = parsed.enableNasional;
          if (typeof parsed.enableInternasional === "boolean") config.enableInternasional = parsed.enableInternasional;
          if (typeof parsed.icsUrl === "string") config.icsUrl = parsed.icsUrl;
          if (typeof parsed.clientId === "string") config.clientId = parsed.clientId;
          if (typeof parsed.clientSecret === "string" && parsed.clientSecret) {
            needsMigrationSave = true;
          }
          if (typeof parsed.tokensEnc === "string" && parsed.tokensEnc) {
            const dec = unprotectTokenPayload(parsed.tokensEnc);
            if (dec) {
              try { config.tokens = JSON.parse(dec); } catch {}
            }
          } else if (parsed.tokens && typeof parsed.tokens === "object") {
            config.tokens = parsed.tokens;
            needsMigrationSave = true;
          }
        }
      }
    } catch {}
    if (needsMigrationSave) simpanConfig();
  }

  function muatCache() {
    cache = { holidayTs: 0, nasional: [], internasional: [], icsTs: 0, icsEvents: [], oauthMonths: {} };
    // Tanpa akun aktif, jangan tampilkan cache akun mana pun (termasuk `_anon`
    // sisa sesi sebelumnya) supaya tidak bocor setelah logout.
    if (!aktifUser) return;
    try {
      if (fs.existsSync(cachePath())) {
        cache = { ...cache, ...JSON.parse(fs.readFileSync(cachePath(), "utf8")) };
      }
    } catch {}
  }

  muatConfig();
  muatCache();

  function simpanCache() {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const tmp = `${cachePath()}.tmp.${process.pid}.${Date.now()}`;
      const json = JSON.stringify(cache);
      fs.writeFileSync(tmp, json, "utf8");
      try {
        fs.renameSync(tmp, cachePath());
      } catch {
        fs.writeFileSync(cachePath(), json, "utf8");
        try { fs.unlinkSync(tmp); } catch {}
      }
    } catch {}
  }

  function ambilKredensial() {
    const cid = config.clientId || (envGetter && envGetter("GOOGLE_CLIENT_ID")) || "";
    const sec = sessionClientSecret || (envGetter && envGetter("GOOGLE_CLIENT_SECRET")) || "";
    return { clientId: cid.trim(), clientSecret: sec.trim() };
  }

  // ==================== PARSER RFC 5545 ICAL (.ICS) ====================
  function unescapeIcs(s) {
    return String(s || "")
      .replace(/\\n/gi, " ")
      .replace(/\\,/g, ",")
      .replace(/\\;/g, ";")
      .replace(/\\\\/g, "\\")
      .trim();
  }

  function formatYmd(d) {
    return (
      d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }

  function kurangiSatuHariYmd(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ""));
    if (!m) return String(ymd || "");
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
    dt.setUTCDate(dt.getUTCDate() - 1);
    return dt.toISOString().slice(0, 10);
  }

  function shiftYmdYear(ymd, yearDiff) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ""));
    if (!m) return String(ymd || "");
    const newY = Number(m[1]) + yearDiff;
    const mo = Number(m[2]);
    let da = Number(m[3]);
    if (mo === 2 && da === 29) {
      const isLeap = (newY % 4 === 0 && newY % 100 !== 0) || newY % 400 === 0;
      if (!isLeap) da = 28;
    }
    return `${String(newY).padStart(4, "0")}-${m[2]}-${String(da).padStart(2, "0")}`;
  }

  function shiftIsoYear(iso, yearDiff) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const newY = d.getUTCFullYear() + yearDiff;
    if (d.getUTCMonth() === 1 && d.getUTCDate() === 29) {
      const isLeap = (newY % 4 === 0 && newY % 100 !== 0) || newY % 400 === 0;
      if (!isLeap) d.setUTCMonth(1, 28);
    }
    d.setUTCFullYear(newY);
    return d.toISOString();
  }

  function tzWallToDate(y, mo, da, hh, mm, ss, tzId) {
    try {
      const utcGuess = Date.UTC(y, mo - 1, da, hh, mm, ss);
      const dtf = new Intl.DateTimeFormat("en-CA", {
        timeZone: tzId,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const getWallUtc = (ms) => {
        const parts = dtf.formatToParts(new Date(ms));
        const map = {};
        for (const p of parts) {
          if (p.type !== "literal") map[p.type] = Number(p.value);
        }
        return Date.UTC(map.year, map.month - 1, map.day, map.hour % 24, map.minute, map.second);
      };
      const offset1 = getWallUtc(utcGuess) - utcGuess;
      let exact = utcGuess - offset1;
      const offset2 = getWallUtc(exact) - exact;
      if (offset2 !== offset1) exact = utcGuess - offset2;
      return new Date(exact);
    } catch {
      return new Date(y, mo - 1, da, hh, mm, ss);
    }
  }

  function uraiWaktuIcs(nilaiRaw, keyRaw = "") {
    const val = String(nilaiRaw || "").trim();
    if (/^\d{8}$/.test(val)) {
      const y = val.slice(0, 4), m = val.slice(4, 6), d = val.slice(6, 8);
      return { date: `${y}-${m}-${d}`, at: "", allDay: true };
    }
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(val);
    if (m) {
      const [, y, mo, da, hh, mm, ss, isUtc] = m;
      const tzMatch = /;TZID=([^;:]+)/i.exec(String(keyRaw || ""));
      const tzId = tzMatch ? tzMatch[1].replace(/^"|"$/g, "").trim() : "";
      let dt;
      if (isUtc) {
        dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(da), Number(hh), Number(mm), Number(ss)));
      } else if (tzId) {
        dt = tzWallToDate(Number(y), Number(mo), Number(da), Number(hh), Number(mm), Number(ss), tzId);
      } else {
        dt = new Date(Number(y), Number(mo) - 1, Number(da), Number(hh), Number(mm), Number(ss));
      }
      return { date: formatYmd(dt), at: dt.toISOString(), allDay: false };
    }
    return null;
  }

  function parseIcsText(icsRaw, sourceTag) {
    // Unfold RFC 5545 continuation lines (\r\n diikuti spasi/tab)
    const unfolded = String(icsRaw || "").replace(/\r?\n[ \t]/g, "");
    const lines = unfolded.split(/\r?\n/);
    const hasil = [];
    let cur = null;

    for (const line of lines) {
      if (line === "BEGIN:VEVENT") {
        cur = {};
        continue;
      }
      if (line === "END:VEVENT") {
        if (cur && cur.start && cur.summary && cur.status !== "CANCELLED") {
          const isTanggalMerah =
            sourceTag === "nasional" &&
            (/^hari libur/i.test(cur.desc || "") || (!cur.desc && !/malam /i.test(cur.summary || "")) || /cuti bersama/i.test(cur.summary || ""));

          let endDate = cur.start.date;
          let endAt = "";
          if (cur.start.allDay) {
            if (cur.end && cur.end.date) {
              endDate = kurangiSatuHariYmd(cur.end.date);
              if (endDate < cur.start.date) endDate = cur.start.date;
            }
          } else {
            endDate = (cur.end && cur.end.date) || cur.start.date;
            if (endDate < cur.start.date) endDate = cur.start.date;
            endAt = (cur.end && cur.end.at) || "";
          }

          const item = {
            id: sourceTag + ":" + (cur.uid || cur.start.date + ":" + cur.summary),
            date: cur.start.date,
            endDate,
            at: cur.start.at,
            endAt,
            allDay: cur.start.allDay,
            title: cur.summary,
            tanggalMerah: isTanggalMerah,
            rrule: cur.rrule || "",
            source: sourceTag,
          };
          hasil.push(item);

          // Ekspansi sederhana untuk RRULE:FREQ=YEARLY ke tahun sekitar (2025..2028)
          if (/FREQ=YEARLY/i.test(item.rrule)) {
            const startYr = Number(item.date.slice(0, 4));
            for (const yr of [2025, 2026, 2027, 2028]) {
              const yearDiff = yr - startYr;
              const targetDate = shiftYmdYear(item.date, yearDiff);
              if (targetDate !== item.date) {
                let targetEndDate = shiftYmdYear(item.endDate || item.date, yearDiff);
                if (targetEndDate < targetDate) targetEndDate = targetDate;
                hasil.push({
                  ...item,
                  id: item.id + ":" + yr,
                  date: targetDate,
                  endDate: targetEndDate,
                  at: item.at ? shiftIsoYear(item.at, yearDiff) : "",
                  endAt: item.endAt ? shiftIsoYear(item.endAt, yearDiff) : "",
                });
              }
            }
          }
        }
        cur = null;
        continue;
      }
      if (!cur) continue;
      const sep = line.indexOf(":");
      if (sep < 0) continue;
      const rawKeyPart = line.slice(0, sep);
      const keyPart = rawKeyPart.toUpperCase();
      const valPart = line.slice(sep + 1);
      const prop = keyPart.split(";")[0];

      if (prop === "SUMMARY") cur.summary = unescapeIcs(valPart);
      else if (prop === "DESCRIPTION") cur.desc = unescapeIcs(valPart);
      else if (prop === "UID") cur.uid = valPart.trim();
      else if (prop === "STATUS") cur.status = valPart.trim().toUpperCase();
      else if (prop === "RRULE") cur.rrule = valPart.trim();
      else if (prop === "DTSTART") cur.start = uraiWaktuIcs(valPart, rawKeyPart);
      else if (prop === "DTEND") cur.end = uraiWaktuIcs(valPart, rawKeyPart);
    }
    return hasil;
  }

  // ==================== 1. SINKRON LIBUR NASIONAL & INTERNASIONAL GOOGLE ====================
  let sedangMuatLibur = null;
  async function pastikanLiburSegar(paksa = false) {
    const umur = Date.now() - (cache.holidayTs || 0);
    const perluUpgradeLibur =
      cache.nasional.some((x) => !x.endDate) || cache.internasional.some((x) => !x.endDate);
    if (!paksa && !perluUpgradeLibur && umur < 6 * 3600_000 && cache.nasional.length > 0) return;
    if (sedangMuatLibur) return sedangMuatLibur;

    sedangMuatLibur = (async () => {
      try {
        const [rId, rIntl] = await Promise.all([
          fetch(FEED_NASIONAL_ID, { signal: AbortSignal.timeout(9000) }).catch(() => null),
          fetch(FEED_INTL_GOOGLE, { signal: AbortSignal.timeout(9000) }).catch(() => null),
        ]);

        if (rId && rId.ok) {
          const teksId = await rId.text();
          const parsed = parseIcsText(teksId, "nasional");
          if (parsed.length > 0) cache.nasional = parsed;
        }

        const intlGabung = [];
        const sudahAda = new Set();
        if (rIntl && rIntl.ok) {
          const teksIntl = await rIntl.text();
          for (const ev of parseIcsText(teksIntl, "internasional")) {
            if (US_LOKAL_SKIP.test(ev.title) || DUPLIKAT_ID_SKIP.test(ev.title)) continue;
            const k = ev.date + "|" + ev.title.toLowerCase();
            if (!sudahAda.has(k)) {
              sudahAda.add(k);
              intlGabung.push(ev);
            }
          }
        }
        // Tambahkan hari peringatan internasional PBB (2025..2028)
        for (const yr of [2025, 2026, 2027, 2028]) {
          for (const [mmdd, nama] of HARI_INTERNASIONAL_TAHUNAN) {
            const dt = `${yr}-${mmdd}`;
            const k = dt + "|" + nama.toLowerCase();
            if (!sudahAda.has(k)) {
              sudahAda.add(k);
              intlGabung.push({
                id: `intl:${dt}:${nama}`,
                date: dt,
                endDate: dt,
                at: "",
                endAt: "",
                allDay: true,
                title: nama,
                source: "internasional",
              });
            }
          }
        }
        if (intlGabung.length > 0) cache.internasional = intlGabung;
        cache.holidayTs = Date.now();
        simpanCache();
      } catch {}
      sedangMuatLibur = null;
    })();
    return sedangMuatLibur;
  }

  // ==================== 2. SINKRON LINK .ICS PRIBADI GOOGLE CALENDAR ====================
  async function sinkronIcsPribadi(paksa = false) {
    let url = String(config.icsUrl || "").trim();
    if (!url) {
      cache.icsEvents = [];
      return { ok: true, count: 0 };
    }
    try {
      url = await validateIcsUrl(url);
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
    const umur = Date.now() - (cache.icsTs || 0);
    const perluUpgradeIcs = cache.icsEvents.some((x) => !x.endDate);
    if (!paksa && !perluUpgradeIcs && umur < 3 * 60_000 && cache.icsEvents.length > 0) {
      return { ok: true, count: cache.icsEvents.length };
    }

    try {
      const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!r.ok) return { ok: false, error: "Gagal mengambil URL .ics (HTTP " + r.status + ")" };
      const teks = await r.text();
      if (!teks.includes("BEGIN:VCALENDAR")) {
        return { ok: false, error: "URL bukan berkas iCal (.ics) Google Calendar yang valid" };
      }
      cache.icsEvents = parseIcsText(teks, "gcal-ics");
      cache.icsTs = Date.now();
      simpanCache();
      return { ok: true, count: cache.icsEvents.length };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  }

  // ==================== 3. OAUTH 2.0 GOOGLE CALENDAR API V3 (2 ARAH!) ====================
  async function pastikanTokenValid() {
    const tok = config.tokens;
    if (!tok || !tok.access_token) return null;
    if (tok.expiry_date && Date.now() < tok.expiry_date - 45_000) return tok.access_token;
    if (!tok.refresh_token) return tok.access_token;

    const { clientId, clientSecret } = ambilKredensial();
    if (!clientId) return null;

    try {
      const body = new URLSearchParams({
        client_id: clientId,
        refresh_token: tok.refresh_token,
        grant_type: "refresh_token",
      });
      if (clientSecret) body.set("client_secret", clientSecret);

      const r = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return null;
      const j = await r.json();
      config.tokens = {
        ...tok,
        access_token: j.access_token,
        expiry_date: Date.now() + (Number(j.expires_in) || 3500) * 1000,
      };
      simpanConfig();
      return config.tokens.access_token;
    } catch {
      return null;
    }
  }

  async function loginOAuth(shell) {
    const { clientId, clientSecret } = ambilKredensial();
    if (!clientId) {
      return {
        ok: false,
        error: "Masukkan Google Client ID terlebih dahulu (atau gunakan link .ics instan di bawahnya).",
      };
    }

    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const state = crypto.randomBytes(16).toString("hex");

    return new Promise((resolve) => {
      let selesai = false;
      const akhiri = (hasil, srv) => {
        if (selesai) return;
        selesai = true;
        try { srv.close(); } catch {}
        resolve(hasil);
      };

      const server = http.createServer(async (req, res) => {
        try {
          const u = new URL(req.url, "http://127.0.0.1");
          if (u.pathname !== "/oauth2callback") {
            res.writeHead(404);
            res.end();
            return;
          }
          const code = u.searchParams.get("code");
          const st   = u.searchParams.get("state");
          const err  = u.searchParams.get("error");

          if (err || !code || st !== state) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<body style='background:#0b0e11;color:#ff7b88;font-family:sans-serif;display:grid;place-items:center;height:90vh'><div><h2>Login dibatalkan</h2><p>Silakan kembali ke LockIn Dynamic Island.</p></div></body>");
            return akhiri({ ok: false, error: err || "Otorisasi gagal" }, server);
          }

          const port = server.address().port;
          const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
          const body = new URLSearchParams({
            code,
            client_id: clientId,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
            code_verifier: verifier,
          });
          if (clientSecret) body.set("client_secret", clientSecret);

          const tr = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: body.toString(),
          });
          const tj = await tr.json();
          if (!tr.ok || !tj.access_token) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end("<body style='background:#0b0e11;color:#ff7b88;font-family:sans-serif;display:grid;place-items:center;height:90vh'><div><h2>Gagal menukar token</h2><p>" + String(tj.error_description || tj.error || "Periksa Client Secret") + "</p></div></body>");
            return akhiri({ ok: false, error: tj.error_description || tj.error || "Gagal token" }, server);
          }

          // Ambil alamat email akun Google
          let email = "Akun Google";
          try {
            const ur = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
              headers: { Authorization: "Bearer " + tj.access_token },
            });
            if (ur.ok) {
              const uj = await ur.json();
              if (uj.email) email = uj.email;
            }
          } catch {}

          config.tokens = {
            access_token: tj.access_token,
            refresh_token: tj.refresh_token || (config.tokens && config.tokens.refresh_token) || "",
            expiry_date: Date.now() + (Number(tj.expires_in) || 3500) * 1000,
            email,
          };
          cache.oauthMonths = {};
          simpanConfig();
          simpanCache();

          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<body style='background:#0b0e11;color:#a5f0f5;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:90vh;text-align:center'><div><h2>✓ Google Calendar Terhubung!</h2><p style='color:#ccc'>Akun <b>" + email + "</b> siap disinkronkan.<br>Kamu bisa menutup tab browser ini.</p></div></body>");
          akhiri({ ok: true, email }, server);
        } catch (e) {
          akhiri({ ok: false, error: String(e.message || e) }, server);
        }
      });

      server.listen(0, "127.0.0.1", () => {
        const port = server.address().port;
        const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
        const authParams = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: "openid email https://www.googleapis.com/auth/calendar.events",
          access_type: "offline",
          prompt: "consent",
          state,
          code_challenge: challenge,
          code_challenge_method: "S256",
        });
        shell.openExternal("https://accounts.google.com/o/oauth2/v2/auth?" + authParams.toString());
      });

      setTimeout(() => akhiri({ ok: false, error: "Waktu tunggu login habis (2 menit)" }, server), 120_000);
    });
  }

  async function ambilEventOAuthBulan(ym, paksa = false) {
    const token = await pastikanTokenValid();
    if (!token) return [];
    const entry = cache.oauthMonths[ym];
    const perluUpgradeOauth =
      entry && Array.isArray(entry.events) && entry.events.some((x) => !x.endDate);
    if (!paksa && !perluUpgradeOauth && entry && Date.now() - entry.ts < 2 * 60_000) return entry.events;

    try {
      const [th, bl] = ym.split("-").map(Number);
      const tMin = new Date(th, bl - 1, -7).toISOString();
      const tMax = new Date(th, bl, 10).toISOString();
      const q = new URLSearchParams({
        timeMin: tMin,
        timeMax: tMax,
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "250",
      });
      const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?" + q.toString(), {
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return (entry && entry.events) || [];
      const j = await r.json();
      const events = [];
      for (const it of j.items || []) {
        if (it.status === "cancelled" || !it.summary) continue;
        const st = it.start || {};
        const en = it.end || {};
        if (st.date) {
          let endDate = en.date ? kurangiSatuHariYmd(en.date) : st.date;
          if (endDate < st.date) endDate = st.date;
          events.push({
            id: "gcal:" + it.id,
            date: st.date,
            endDate,
            at: "",
            endAt: "",
            allDay: true,
            title: it.summary,
            source: "gcal-oauth",
          });
        } else if (st.dateTime) {
          const dt = new Date(st.dateTime);
          if (Number.isNaN(dt.getTime())) continue;
          const startDate = formatYmd(dt);
          const endDt = en.dateTime ? new Date(en.dateTime) : null;
          const validEnd = endDt && !Number.isNaN(endDt.getTime());
          let endDate = validEnd ? formatYmd(endDt) : startDate;
          if (endDate < startDate) endDate = startDate;
          events.push({
            id: "gcal:" + it.id,
            date: startDate,
            endDate,
            at: dt.toISOString(),
            endAt: validEnd ? endDt.toISOString() : "",
            allDay: false,
            title: it.summary,
            source: "gcal-oauth",
          });
        }
      }
      cache.oauthMonths[ym] = { ts: Date.now(), events };
      simpanCache();
      return events;
    } catch {
      return (entry && entry.events) || [];
    }
  }

  // Tulis balik jadwal/tugas baru ke Google Calendar utama pengguna bila OAuth terhubung!
  async function tambahEventKeOAuth({ title, when }) {
    const token = await pastikanTokenValid();
    if (!token || !title || !when) return { synced: false };
    try {
      const startDt = new Date(when.length === 16 ? when + ":00" : when);
      const endDt = new Date(startDt.getTime() + 3600_000);
      const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          summary: title,
          start: { dateTime: startDt.toISOString() },
          end: { dateTime: endDt.toISOString() },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return { synced: false };
      cache.oauthMonths = {};
      return { synced: true };
    } catch {
      return { synced: false };
    }
  }

  // ==================== GABUNGKAN SEMUA AGENDA KE BULAN KALENDER ====================
  async function ambilDataBulanGabungan(ym, paksa = false) {
    await Promise.all([
      pastikanLiburSegar(paksa),
      config.icsUrl ? sinkronIcsPribadi(paksa) : Promise.resolve(),
    ]);
    const oauthEvents = config.tokens ? await ambilEventOAuthBulan(ym, paksa) : [];

    // Ambil rentang sekitar bulan ym supaya sel tanggal luar bulan (42 hari) juga terisi penuh!
    const [th, bl] = ym.split("-").map(Number);
    const batasAwal  = formatYmd(new Date(th, bl - 1, -10));
    const batasAkhir = formatYmd(new Date(th, bl, 14));

    const petaHari = {}; // { "YYYY-MM-DD": { acara: [], libur: [] } }
    const catat = (ev, sebagaiLibur) => {
      if (!ev.date || ev.date < batasAwal || ev.date > batasAkhir) return;
      if (!petaHari[ev.date]) petaHari[ev.date] = { acara: [], libur: [] };
      if (sebagaiLibur) {
        if (!petaHari[ev.date].libur.some((x) => x.title.toLowerCase() === ev.title.toLowerCase())) {
          petaHari[ev.date].libur.push(ev);
        }
      } else {
        if (!petaHari[ev.date].acara.some((x) => x.title === ev.title && x.at === ev.at)) {
          petaHari[ev.date].acara.push(ev);
        }
      }
    };

    if (config.enableNasional) {
      for (const ev of cache.nasional) catat(ev, true);
    }
    if (config.enableInternasional) {
      for (const ev of cache.internasional) catat(ev, true);
    }
    // ICS hanya ditampilkan kalau akun ini memang punya icsUrl aktif; kalau
    // tidak, cache bisa berisi kalender akun lain dari versi sebelumnya.
    if (config.icsUrl) {
      for (const ev of cache.icsEvents) catat(ev, false);
    }
    for (const ev of oauthEvents) catat(ev, false);

    // Daftar libur mendatang lintas tahun untuk countdown "Libur: ..."
    const semuaLibur = []
      .concat(config.enableNasional ? cache.nasional : [])
      .concat(config.enableInternasional ? cache.internasional : [])
      .sort((a, b) => a.date.localeCompare(b.date));

    return { petaHari, semuaLibur };
  }

  function statusRingkas() {
    const { clientId, clientSecret } = ambilKredensial();
    return {
      enableNasional: !!config.enableNasional,
      enableInternasional: !!config.enableInternasional,
      nasionalCount: cache.nasional.length,
      internasionalCount: cache.internasional.length,
      icsUrl: config.icsUrl || "",
      icsCount: cache.icsEvents.length,
      hasClientId: !!clientId,
      clientId: config.clientId || "",
      hasClientSecret: !!clientSecret,
      oauthConnected: !!(config.tokens && config.tokens.access_token),
      oauthEmail: (config.tokens && config.tokens.email) || "",
    };
  }

  async function perbaruiSetelan(baru) {
    if (typeof baru.enableNasional === "boolean") config.enableNasional = baru.enableNasional;
    if (typeof baru.enableInternasional === "boolean") config.enableInternasional = baru.enableInternasional;
    if (typeof baru.clientId === "string") config.clientId = baru.clientId.trim();
    if (typeof baru.clientSecret === "string") sessionClientSecret = baru.clientSecret.trim();
    let hasilIcs = { ok: true };
    if (typeof baru.icsUrl === "string") {
      const candidate = baru.icsUrl.trim();
      if (candidate) {
        try {
          const validUrl = await validateIcsUrl(candidate);
          const berubah = validUrl !== config.icsUrl;
          config.icsUrl = validUrl;
          if (berubah) {
            cache.icsTs = 0;
            hasilIcs = await sinkronIcsPribadi(true);
          }
        } catch (e) {
          simpanConfig();
          return { ok: false, error: String(e.message || e), status: statusRingkas() };
        }
      } else {
        if (config.icsUrl) {
          config.icsUrl = "";
          cache.icsTs = 0;
          hasilIcs = await sinkronIcsPribadi(true);
        }
      }
    }
    simpanConfig();
    if (!hasilIcs.ok) return { ok: false, error: hasilIcs.error, status: statusRingkas() };
    return { ok: true, status: statusRingkas() };
  }

  function putuskanOAuth() {
    config.tokens = null;
    cache.oauthMonths = {};
    simpanConfig();
    simpanCache();
    return { ok: true, status: statusRingkas() };
  }

  // Mulai pemanasan cache libur Google di background saat start
  pastikanLiburSegar(false);

  return {
    statusRingkas,
    setUser,
    getUser,
    perbaruiSetelan,
    loginOAuth,
    putuskanOAuth,
    ambilDataBulanGabungan,
    tambahEventKeOAuth,
    sinkronSekarang: async (ym) => {
      await pastikanLiburSegar(true);
      if (config.icsUrl) await sinkronIcsPribadi(true);
      if (config.tokens && ym) await ambilEventOAuthBulan(ym, true);
      return { ok: true, status: statusRingkas() };
    },
  };
}

module.exports = { buatGcalManager };
