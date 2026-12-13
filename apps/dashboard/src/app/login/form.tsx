"use client";

import { useState } from "react";
import { Logo } from "@/components/shell/logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { supabase } from "@/lib/supabase/browser";

export function LoginForm({ linkFailed }: { linkFailed: boolean }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState(linkFailed ? "That link did not work. Request a new one, and open it in this browser." : "");

  const send = async () => {
    setState("sending");
    setError("");
    const result = await supabase().auth.signInWithOtp({
      email: email.trim(),
      // No accounts are created here. The Supabase project may be shared with other apps.
      options: { shouldCreateUser: false, emailRedirectTo: `${location.origin}/auth/callback` },
    });
    // An unknown address gets the same answer as a known one, so nobody can test who has an account.
    if (!result.error || result.error.code === "otp_disabled") return setState("sent");
    setError(result.error.status === 429 ? "Too many sign-in emails. Wait a while, then try again." : "The email could not be sent. Try again.");
    setState("idle");
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-4">
      <Logo />
      <h1 className="text-xl font-semibold tracking-tight">Sign in</h1>
      {state === "sent" ? (
        <p role="status" className="text-sm text-text-2">
          If {email.trim()} has an account, a sign-in link is on its way. Open it in this browser.
        </p>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <Field label="Email" error={error || undefined}>
            {(p) => <Input {...p} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <Button type="submit" variant="primary" disabled={state === "sending"}>
            {state === "sending" ? "Sending" : "Email me a sign-in link"}
          </Button>
        </form>
      )}
    </main>
  );
}
