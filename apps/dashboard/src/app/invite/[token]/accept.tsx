"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase/browser";

export function Accept({ token }: { token: string }) {
  // Undefined while it is not yet known who is signed in.
  const [email, setEmail] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void supabase().auth.getUser().then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);

  if (email === undefined) return <p role="status" className="text-sm text-text-3">Checking your sign-in</p>;
  if (email === null) {
    return (
      <>
        <p className="text-sm">Sign in, or create an account, with the email address the invitation was made for. You will come back here.</p>
        <Button asChild variant="primary">
          <Link href={`/login?next=/invite/${token}`}>Sign in to accept</Link>
        </Button>
      </>
    );
  }
  return (
    <>
      <p className="text-sm">You are signed in as {email}.</p>
      {error && <p role="alert" className="text-sm text-negative">{error}</p>}
      <Button
        variant="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          const { data, error: failure } = await supabase().rpc("accept_invitation", { p_token: token });
          if (!failure) return window.location.replace(`/overview?project=${data as string}`);
          setError(failure.message);
          setBusy(false);
        }}
      >
        Join the project
      </Button>
      <button
        type="button"
        className="self-start text-sm text-text-2 underline underline-offset-4"
        onClick={async () => {
          await supabase().auth.signOut();
          setEmail(null);
        }}
      >
        Use another account
      </button>
    </>
  );
}
