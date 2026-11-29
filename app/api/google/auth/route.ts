import { NextRequest, NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/session";
import {
  createOAuthNonceCookieValue,
  createOAuthStateAndUrl,
  GOOGLE_OAUTH_NONCE_COOKIE,
  isGoogleOAuthConfigured,
  isHttpsRequest,
} from "@/lib/google-workspace";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
};

export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json(
      { ok: false, error: "Anda belum login!" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const format = req.nextUrl.searchParams.get("format");
  const returnTo = req.nextUrl.searchParams.get("returnTo");

  if (!isGoogleOAuthConfigured()) {
    if (format === "json") {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          error: "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diatur di .env.",
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.redirect(
      new URL("/dashboard/settings?google=not_configured", req.nextUrl.origin),
    );
  }

  try {
    const { authUrl, nonce } = createOAuthStateAndUrl({
      userId,
      origin: req.nextUrl.origin,
      returnTo,
    });
    const nonceCookieValue = createOAuthNonceCookieValue(nonce, userId);

    const res =
      format === "json"
        ? NextResponse.json({ ok: true, authUrl }, { headers: NO_STORE_HEADERS })
        : NextResponse.redirect(authUrl, { headers: NO_STORE_HEADERS });

    res.cookies.set(GOOGLE_OAUTH_NONCE_COOKIE, nonceCookieValue, {
      httpOnly: true,
      sameSite: "lax",
      path: "/api/google/callback",
      maxAge: 600,
      secure: isHttpsRequest(req),
    });

    return res;
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal memulai OAuth Google.";
    if (format === "json") {
      return NextResponse.json(
        { ok: false, error: msg },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.redirect(new URL("/dashboard/settings?google=error", req.nextUrl.origin));
  }
}
