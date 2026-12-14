"use server";

import { createClient } from "@supabase/supabase-js";
import { MIN_PASSWORD } from "@/lib/password";
import { LIVE, SUPABASE_URL } from "@/lib/supabase/env";

export type SignUpResult = "created" | "taken" | "invalid" | "failed";

/**
 * Creates an account that can sign in at once, with no verification email. The account is confirmed here
 * rather than by turning verification off in Supabase, which would also change other apps on the project.
 */
export async function createAccount(email: unknown, password: unknown): Promise<SignUpResult> {
  // Anyone can post to a server function, so nothing about the arguments is taken on trust.
  if (typeof email !== "string" || typeof password !== "string" || password.length < MIN_PASSWORD) return "invalid";
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!LIVE || !secret) return "failed";

  const admin = createClient(SUPABASE_URL, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await admin.auth.admin.createUser({ email: email.trim(), password, email_confirm: true });
  if (!error) return "created";
  if (error.code === "email_exists") return "taken";
  if (error.code === "validation_failed" || error.code === "weak_password") return "invalid";
  console.error("sign up failed:", error.code ?? error.status);
  return "failed";
}
