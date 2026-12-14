import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { LIVE, SUPABASE_KEY, SUPABASE_URL } from "./lib/supabase/env";

/** Pages whose address is itself a secret. */
const LINKS = /^\/(share|invite)\//;

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  // Scripts need the nonce. Inline style attributes stay allowed because charts and menus position with them.
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // Project favicons come from the tracked sites themselves.
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    `connect-src 'self'${LIVE ? ` ${new URL(SUPABASE_URL).origin}` : ""}${dev ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  let response = NextResponse.next({ request: { headers } });

  if (LIVE) {
    const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        // A refreshed session has to reach both this request and the browser.
        setAll: (cookies, cacheHeaders) => {
          for (const { name, value } of cookies) request.cookies.set(name, value);
          headers.set("cookie", request.cookies.toString());
          response = NextResponse.next({ request: { headers } });
          for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
          for (const [name, value] of Object.entries(cacheHeaders ?? {})) response.headers.set(name, value);
        },
      },
    });
    const { data } = await supabase.auth.getClaims();
    const path = request.nextUrl.pathname;
    // A shared page is for anyone with its link, and an invitation asks for sign-in itself.
    if (!data?.claims && path !== "/login" && !LINKS.test(path)) {
      response = NextResponse.redirect(new URL("/login", request.url));
    }
  }

  response.headers.set("Content-Security-Policy", csp);
  if (LINKS.test(request.nextUrl.pathname)) {
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex");
  }
  return response;
}

// Files are left out: tracked sites load /paddie.js without signing in.
export const config = { matcher: ["/((?!_next/static|_next/image|.*\\.(?:js|svg|png|ico|webp|txt)$).*)"] };
