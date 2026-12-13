import { Suspense, type ReactNode } from "react";
import { Shell } from "@/components/shell/shell";
import { DashboardProvider } from "@/lib/state";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <DashboardProvider>
        <Shell>{children}</Shell>
      </DashboardProvider>
    </Suspense>
  );
}
