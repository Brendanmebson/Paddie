"use client";

import { useState } from "react";
import { Logo } from "@/components/shell/logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { MIN_PASSWORD } from "@/lib/password";
import { supabase } from "@/lib/supabase/browser";
import { createAccount } from "./actions";

const COPY = {
  signIn: { title: "Sign in", submit: "Sign in", busy: "Signing in", other: "New here? Create an account" },
  signUp: { title: "Create an account", submit: "Create account", busy: "Creating account", other: "Have an account? Sign in" },
};

const PROBLEMS = {
  taken: "That email already has an account. Sign in instead.",
  invalid: `Enter a valid email and a password of at least ${MIN_PASSWORD} characters.`,
  failed: "The account could not be created. Try again.",
};

export function LoginForm() {
  const [mode, setMode] = useState<keyof typeof COPY>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const copy = COPY[mode];

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (mode === "signUp") {
        const made = await createAccount(email, password);
        if (made !== "created") {
          setError(PROBLEMS[made]);
          return setBusy(false);
        }
      }
      const result = await supabase().auth.signInWithPassword({ email: email.trim(), password });
      // The button stays busy while the dashboard loads.
      if (!result.error) {
        // Back to the invitation that sent them here. No other address is followed.
        const next = new URLSearchParams(window.location.search).get("next") ?? "";
        return window.location.replace(/^\/invite\/[0-9a-f]{64}$/.test(next) ? next : "/overview");
      }
      setError(result.error.status === 429 ? "Too many attempts. Wait a while, then try again." : "Wrong email or password.");
    } catch {
      setError("The server could not be reached. Try again.");
    }
    setBusy(false);
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-4">
      <Logo />
      <h1 className="text-xl font-semibold tracking-tight">{copy.title}</h1>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Email">
          {(p) => <Input {...p} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Password" hint={mode === "signUp" ? `At least ${MIN_PASSWORD} characters` : undefined}>
          {(p) => (
            <Input
              {...p}
              type="password"
              required
              // Only new passwords are held to the minimum: an older, shorter one must still sign in.
              minLength={mode === "signUp" ? MIN_PASSWORD : undefined}
              autoComplete={mode === "signUp" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? copy.busy : copy.submit}
        </Button>
      </form>
      <button
        type="button"
        className="self-start text-sm text-text-2 underline underline-offset-4 hover:text-text"
        onClick={() => {
          setMode(mode === "signIn" ? "signUp" : "signIn");
          setError("");
        }}
      >
        {copy.other}
      </button>
    </main>
  );
}
