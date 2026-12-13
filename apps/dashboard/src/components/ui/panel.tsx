import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";

export function Panel({
  id,
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  id?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section id={id} aria-label={title} className={cn("flex min-w-0 flex-col rounded-lg border border-border bg-surface", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {subtitle && <p className="text-xs text-text-3">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1">{actions}</div>}
      </header>
      <div className={cn("min-w-0 flex-1 px-4 pb-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("skeleton", className)} />;
}

export function EmptyState({ icon, title, children, action }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Icon icon={icon} className="text-text-3" />
      <p className="text-base font-semibold">{title}</p>
      <div className="max-w-md text-sm text-text-3">{children}</div>
      {action}
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "positive" | "negative" | "warning" | "accent"; children: ReactNode }) {
  const tones = {
    neutral: "bg-solid-neutral",
    positive: "bg-positive-solid",
    negative: "bg-negative-solid",
    warning: "bg-warning-solid",
    accent: "bg-(--solid-1)",
  };
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-on-solid", tones[tone])}>{children}</span>;
}
