import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { LIVE, SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase/env";

/** Where the link in the sign-in email lands. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  let signedIn = false;

  if (LIVE && (code || tokenHash)) {
    const store = await cookies();
    const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          for (const { name, value, options } of list) store.set(name, value, options);
        },
      },
    });
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash as string });
    signedIn = !error;
  }

  return NextResponse.redirect(new URL(signedIn ? "/overview" : "/login?error=link", request.url));
}
