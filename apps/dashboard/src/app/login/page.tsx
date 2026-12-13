import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LIVE } from "@/lib/supabase/env";
import { LoginForm } from "./form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!LIVE) redirect("/overview");
  return <LoginForm linkFailed={(await searchParams).error === "link"} />;
}
