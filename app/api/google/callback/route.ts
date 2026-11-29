import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import {
  cacheGoogleAccessToken,
  constantTimeEqualStrings,
  encryptSecret,
  exchangeCodeForTokens,
  GOOGLE_OAUTH_NONCE_COOKIE,
  isHttpsRequest,
  verifyOAuthNonceCookie,
  verifyOAuthState,
} from "@/lib/google-workspace";

type CallbackLang = "en" | "id";

function detectLang(req: NextRequest): CallbackLang {
  const cookieLang = req.cookies.get("lockin-lang")?.value;
  if (cookieLang === "id" || cookieLang === "en") return cookieLang;
  const acceptLang = req.headers.get("accept-language") || "";
  if (/^\s*id\b/i.test(acceptLang)) return "id";
  return "en";
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderResultHtml(opts: {
  ok: boolean;
  lang: CallbackLang;
  title: string;
  subtitle: string;
  email?: string;
  returnTo?: string;
}) {
  const safeEmailJson = JSON.stringify(opts.email || "").replaceAll("<", "\\u003c");
  const safeReturnTo = opts.returnTo || "/dashboard/settings";
  const accent = opts.ok ? "#059669" : "#dc2626";
  const icon = opts.ok ? "✓" : "!";
  const backLabel = opts.lang === "id" ? "Kembali ke LockIn" : "Back to LockIn";

  return `<!doctype html>
<html lang="${opts.lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(opts.title)} — LockIn</title>
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#0f172a; color:#f8fafc; font-family:Segoe UI,system-ui,sans-serif; padding:24px; }
    .card { max-width:440px; width:100%; background:#1e293b; border:1px solid rgba(148,163,184,0.2); border-radius:20px; padding:28px; text-align:center; box-shadow:0 24px 50px rgba(0,0,0,0.45); }
    .badge { width:52px; height:52px; border-radius:14px; margin:0 auto 14px; display:grid; place-items:center; font-size:24px; font-weight:800; background:${accent}; color:#fff; }
    h1 { margin:0 0 8px; font-size:20px; }
    p { margin:0 0 18px; font-size:13.5px; color:#cbd5e1; line-height:1.5; }
    a { display:inline-block; padding:10px 18px; border-radius:12px; background:#2563eb; color:#fff; text-decoration:none; font-weight:700; font-size:13px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${icon}</div>
    <h1>${escapeHtml(opts.title)}</h1>
    <p>${escapeHtml(opts.subtitle)}</p>
    <a href="${escapeHtml(safeReturnTo)}">${escapeHtml(backLabel)}</a>
  </div>
  ${
    opts.ok
      ? `<script>
    try {
      if (window.opener) {
        window.opener.postMessage({ type: "LOCKIN_GOOGLE_CONNECTED", email: ${safeEmailJson} }, window.location.origin);
        setTimeout(() => window.close(), 700);
      }
    } catch {}
  </script>`
      : ""
  }
</body>
</html>`;
}

function buildCallbackResponse(
  req: NextRequest,
  opts: Parameters<typeof renderResultHtml>[0],
  status: number,
  clearNonceCookie = true,
): NextResponse {
  const res = new NextResponse(renderResultHtml(opts), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
    },
  });
  if (clearNonceCookie) {
    res.cookies.set(GOOGLE_OAUTH_NONCE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/api/google/callback",
      maxAge: 0,
      secure: isHttpsRequest(req),
    });
  }
  return res;
}

function sanitizeCallbackError(error: unknown, lang: CallbackLang): string {
  const fallback =
    lang === "id"
      ? "Gagal menyelesaikan otorisasi Google. Silakan coba lagi dari Settings."
      : "Google authorization failed. Please try again from Settings.";
  if (!(error instanceof Error)) return fallback;
  const msg = error.message || "";
  if (/prisma|postgres|database|scrypt|secret|econnrefused|enotfound/i.test(msg)) {
    return fallback;
  }
  return msg.slice(0, 220) || fallback;
}

export async function GET(req: NextRequest) {
  const lang = detectLang(req);
  const tr = (idText: string, enText: string) => (lang === "id" ? idText : enText);

  const err = req.nextUrl.searchParams.get("error");
  const code = req.nextUrl.searchParams.get("code");
  const stateParam = req.nextUrl.searchParams.get("state");

  if (err) {
    return buildCallbackResponse(
      req,
      {
        ok: false,
        lang,
        title: tr("Koneksi Google Dibatalkan", "Google Connection Cancelled"),
        subtitle: tr(
          `Otorisasi dibatalkan atau ditolak (${err}). Kamu bisa kembali ke LockIn dan mencoba lagi.`,
          `Authorization was cancelled or denied (${err}). You can return to LockIn and try again.`,
        ),
      },
      400,
    );
  }

  const parsedState = verifyOAuthState(stateParam);
  if (!parsedState || !code) {
    return buildCallbackResponse(
      req,
      {
        ok: false,
        lang,
        title: tr("Sesi OAuth Tidak Valid atau Kedaluwarsa", "Invalid or Expired OAuth State"),
        subtitle: tr(
          "Sesi login kedaluwarsa atau tidak valid. Silakan kembali ke Settings LockIn dan hubungkan ulang.",
          "The login session expired or was invalid. Please return to LockIn Settings and connect again.",
        ),
      },
      400,
    );
  }

  const sessionUserId = await getSessionUserId();
  const nonceCookie = req.cookies.get(GOOGLE_OAUTH_NONCE_COOKIE)?.value;
  const sessionBound = Boolean(
    sessionUserId && constantTimeEqualStrings(sessionUserId, parsedState.uid),
  );
  const csrfValid = verifyOAuthNonceCookie(nonceCookie, parsedState.nonce, parsedState.uid);

  if (!sessionBound || !csrfValid) {
    return buildCallbackResponse(
      req,
      {
        ok: false,
        lang,
        title: tr(
          "Verifikasi Sesi atau Keamanan OAuth Gagal",
          "OAuth Session or CSRF Verification Failed",
        ),
        subtitle: tr(
          "Permintaan OAuth ini tidak cocok dengan sesi LockIn aktif atau token CSRF browser tidak valid. Pastikan kamu login ke akun yang sama dan ulangi dari Settings.",
          "This OAuth callback did not match your active LockIn session or browser CSRF cookie. Sign in to the same LockIn account and start again from Settings.",
        ),
        returnTo: "/dashboard/settings",
      },
      403,
    );
  }

  try {
    const tokens = await exchangeCodeForTokens({
      code,
      verifier: parsedState.verifier,
      origin: req.nextUrl.origin,
    });

    const existing = await prisma.googleConnection.findUnique({
      where: { userId: parsedState.uid },
    });

    const encryptedRefreshToken = tokens.refreshToken
      ? encryptSecret(tokens.refreshToken)
      : existing?.encryptedRefreshToken || "";

    if (!encryptedRefreshToken) {
      return buildCallbackResponse(
        req,
        {
          ok: false,
          lang,
          title: tr("Refresh Token Tidak Tersedia", "Missing Refresh Token"),
          subtitle: tr(
            "Google tidak mengembalikan offline refresh token. Hapus akses LockIn di keamanan Akun Google kamu lalu hubungkan ulang.",
            "Google did not return an offline refresh token. Please remove app access in your Google Account security settings and connect again.",
          ),
          returnTo: parsedState.returnTo,
        },
        400,
      );
    }

    await prisma.googleConnection.upsert({
      where: { userId: parsedState.uid },
      create: {
        userId: parsedState.uid,
        googleEmail: tokens.email,
        encryptedRefreshToken,
        scopes: tokens.scope,
      },
      update: {
        googleEmail: tokens.email,
        encryptedRefreshToken,
        scopes: tokens.scope,
      },
    });

    cacheGoogleAccessToken(parsedState.uid, tokens.accessToken, tokens.expiresIn);

    return buildCallbackResponse(
      req,
      {
        ok: true,
        lang,
        title: tr("Google Workspace Terhubung!", "Google Workspace Connected!"),
        subtitle: tr(
          `Terhubung sebagai ${tokens.email}. Kamu dapat menutup tab ini dan kembali ke LockIn.`,
          `Connected as ${tokens.email}. You can close this tab and return to LockIn.`,
        ),
        email: tokens.email,
        returnTo: parsedState.returnTo,
      },
      200,
    );
  } catch (error) {
    return buildCallbackResponse(
      req,
      {
        ok: false,
        lang,
        title: tr("Koneksi Google Gagal", "Google Connection Failed"),
        subtitle: sanitizeCallbackError(error, lang),
        returnTo: parsedState.returnTo,
      },
      500,
    );
  }
}
