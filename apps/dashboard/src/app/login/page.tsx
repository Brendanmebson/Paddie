import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LIVE } from "@/lib/supabase/env";
import { LoginForm } from "./form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  if (!LIVE) redirect("/overview");
  return <LoginForm />;
}
