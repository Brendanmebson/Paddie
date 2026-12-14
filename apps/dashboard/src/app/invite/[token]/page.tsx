import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Logo } from "@/components/shell/logo";
import { LIVE } from "@/lib/supabase/env";
import { Accept } from "./accept";

export const metadata: Metadata = { title: "Invitation", robots: { index: false, follow: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!LIVE || !/^[0-9a-f]{64}$/.test(token)) notFound();
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-4">
      <Logo />
      <h1 className="text-xl font-semibold tracking-tight">You have been invited</h1>
      <Accept token={token} />
    </main>
  );
}
