import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

/** Every icon in the product goes through here, so size and stroke stay the same. */
export function Icon({ icon: Glyph, className }: { icon: LucideIcon; className?: string }) {
  return <Glyph size={16} strokeWidth={1.75} aria-hidden focusable={false} className={cn("shrink-0", className)} />;
}
