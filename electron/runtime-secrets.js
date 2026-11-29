const fs = require("fs");
const path = require("path");

const SERVER_ENV_KEYS = [
  "DATABASE_URL",
  "DIRECT_URL",
  "GEMINI_API_KEY",
  "DEEPGRAM_API_KEY",
  "GEMINI_MODEL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "GOOGLE_TOKEN_SECRET",
  "NEXT_PUBLIC_GOOGLE_API_KEY",
];

function getElectronRefs() {
  try {
    return require("electron");
  } catch {
    return {};
  }
}

function writeJsonAtomic(filePath, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const serialized = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, serialized, { encoding: "utf8", mode });
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    fs.writeFileSync(filePath, serialized, { encoding: "utf8", mode });
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
  try {
    fs.chmodSync(filePath, mode);
  } catch {}
}

/**
 * Parses .env file lines, handling optional `export ` prefix and single/double quotes.
 * Normalizes NEXT_PUBLIC_DEEPGRAM_API_KEY -> DEEPGRAM_API_KEY.
 */
function parseDotEnv(raw) {
  const out = {};
  const lines = String(raw || "").split(/\r?\n/);
  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (/^export\s+/i.test(line)) {
      line = line.replace(/^export\s+/i, "").trim();
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      const quote = val[0];
      val = val.slice(1, -1);
      if (quote === '"') {
        val = val
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    } else {
      val = val.replace(/\s+#.*$/, "").trim();
    }
    out[key] = val;
  }

  if (!out.DEEPGRAM_API_KEY && out.NEXT_PUBLIC_DEEPGRAM_API_KEY) {
    out.DEEPGRAM_API_KEY = out.NEXT_PUBLIC_DEEPGRAM_API_KEY;
  }
  return out;
}

function readDotEnvFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return {};
    return parseDotEnv(fs.readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
}

function createRuntimeSecrets({ sharedDir, isPackaged, safeStorage, rootDir } = {}) {
  const el = getElectronRefs();
  const dir = sharedDir || process.env.LOCKIN_SHARED_DIR || (el.app && el.app.getPath("userData"));
  if (!dir) throw new Error("sharedDir is required for runtime-secrets");

  const packaged = typeof isPackaged === "boolean" ? isPackaged : Boolean(el.app && el.app.isPackaged);
  const storage = safeStorage || el.safeStorage || null;
  const repoRoot = rootDir || path.join(__dirname, "..");

  const secretsPath = path.join(dir, "runtime-secrets.json");
  const sharedEnvPath = path.join(dir, ".env");
  const devEnvPath = path.join(repoRoot, ".env");

  function canEncrypt() {
    try {
      return Boolean(storage && typeof storage.isEncryptionAvailable === "function" && storage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  function encryptEntry(plainValue) {
    const str = String(plainValue);
    if (canEncrypt()) {
      return { enc: storage.encryptString(str).toString("base64") };
    }
    return { plain: str };
  }

  function decryptEntry(entry) {
    if (typeof entry === "string") return entry;
    if (!entry || typeof entry !== "object") return "";
    if (typeof entry.enc === "string" && entry.enc) {
      try {
        if (storage && typeof storage.decryptString === "function") {
          return storage.decryptString(Buffer.from(entry.enc, "base64"));
        }
      } catch {
        return "";
      }
      return "";
    }
    if (typeof entry.plain === "string") return entry.plain;
    return "";
  }

  function readRawStoredMap() {
    try {
      if (!fs.existsSync(secretsPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(secretsPath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return parsed;
    } catch {
      return {};
    }
  }

  function readStoredSecrets() {
    const raw = readRawStoredMap();
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k === "v") continue;
      const val = decryptEntry(v).trim();
      if (val) out[k] = val;
    }
    if (!out.DEEPGRAM_API_KEY && out.NEXT_PUBLIC_DEEPGRAM_API_KEY) {
      out.DEEPGRAM_API_KEY = out.NEXT_PUBLIC_DEEPGRAM_API_KEY;
    }
    return out;
  }

  function loadRuntimeSecrets() {
    const devEnv = packaged ? {} : readDotEnvFile(devEnvPath);
    const sharedEnv = readDotEnvFile(sharedEnvPath);
    const procEnv = {};
    for (const key of [...SERVER_ENV_KEYS, "NEXT_PUBLIC_DEEPGRAM_API_KEY"]) {
      if (process.env[key] && String(process.env[key]).trim()) {
        procEnv[key] = String(process.env[key]).trim();
      }
    }
    if (!procEnv.DEEPGRAM_API_KEY && procEnv.NEXT_PUBLIC_DEEPGRAM_API_KEY) {
      procEnv.DEEPGRAM_API_KEY = procEnv.NEXT_PUBLIC_DEEPGRAM_API_KEY;
    }

    const stored = readStoredSecrets();
    const merged = {
      ...devEnv,
      ...sharedEnv,
      ...procEnv,
      ...stored,
    };

    if (!merged.DEEPGRAM_API_KEY && merged.NEXT_PUBLIC_DEEPGRAM_API_KEY) {
      merged.DEEPGRAM_API_KEY = merged.NEXT_PUBLIC_DEEPGRAM_API_KEY;
    }
    return merged;
  }

  function getSecret(key) {
    const all = loadRuntimeSecrets();
    if (key === "DEEPGRAM_API_KEY" || key === "NEXT_PUBLIC_DEEPGRAM_API_KEY") {
      return String(all.DEEPGRAM_API_KEY || all.NEXT_PUBLIC_DEEPGRAM_API_KEY || "").trim();
    }
    return String(all[key] || "").trim();
  }

  function getServerEnvOverrides() {
    const all = loadRuntimeSecrets();
    const envOut = {};
    for (const key of SERVER_ENV_KEYS) {
      const val = String(all[key] || "").trim();
      if (val) envOut[key] = val;
    }
    if (!envOut.GEMINI_MODEL) {
      envOut.GEMINI_MODEL = "gemini-3.5-flash-lite";
    }
    return envOut;
  }

  function getRuntimeKeysStatus() {
    return {
      hasGemini: Boolean(getSecret("GEMINI_API_KEY")),
      hasDeepgram: Boolean(getSecret("DEEPGRAM_API_KEY")),
    };
  }

  function saveRuntimeKeys(keys = {}) {
    const raw = readRawStoredMap();
    let changed = false;

    if (keys && (keys.clearGemini === true || keys.geminiApiKey === null)) {
      delete raw.GEMINI_API_KEY;
      changed = true;
    } else if (keys && typeof keys.geminiApiKey === "string") {
      const g = keys.geminiApiKey.trim();
      if (g) {
        raw.GEMINI_API_KEY = encryptEntry(g);
        changed = true;
      }
    }

    if (keys && (keys.clearDeepgram === true || keys.deepgramApiKey === null)) {
      delete raw.DEEPGRAM_API_KEY;
      delete raw.NEXT_PUBLIC_DEEPGRAM_API_KEY;
      changed = true;
    } else if (keys && typeof keys.deepgramApiKey === "string") {
      const d = keys.deepgramApiKey.trim();
      if (d) {
        raw.DEEPGRAM_API_KEY = encryptEntry(d);
        delete raw.NEXT_PUBLIC_DEEPGRAM_API_KEY;
        changed = true;
      }
    }

    if (changed || !fs.existsSync(secretsPath)) {
      writeJsonAtomic(secretsPath, raw, 0o600);
    }

    return {
      ok: true,
      ...getRuntimeKeysStatus(),
    };
  }

  return {
    secretsPath,
    sharedEnvPath,
    loadRuntimeSecrets,
    getSecret,
    getServerEnvOverrides,
    getRuntimeKeysStatus,
    saveRuntimeKeys,
  };
}

module.exports = {
  SERVER_ENV_KEYS,
  parseDotEnv,
  createRuntimeSecrets,
};
